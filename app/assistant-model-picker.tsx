"use client";

import { useEffect, useRef, useState } from "react";
import type { AssistantChoice, AssistantConfig, ChatGPTStatus } from "./assistant-types";
import "./reading-assistant.css";

type Props = {
  ownerId: string;
  accessToken: string;
  config: AssistantConfig | null;
  onChoice: (choice: AssistantChoice | null) => void;
};
type Provider = AssistantChoice["provider"];
type Preferences = { provider?: Provider; apiModel?: string; chatgptModel?: string };
type Action = "login" | "logout";

function loadPreferences(key: string): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}") as Preferences | null;
    return {
      provider: value?.provider === "api" || value?.provider === "chatgpt" ? value.provider : undefined,
      apiModel: typeof value?.apiModel === "string" ? value.apiModel : undefined,
      chatgptModel: typeof value?.chatgptModel === "string" ? value.chatgptModel : undefined,
    };
  } catch {
    return {};
  }
}

function officialLoginUrl(value: unknown) {
  let url: URL;
  try {
    if (typeof value !== "string") throw new Error();
    url = new URL(value);
  } catch {
    throw new Error("无法打开 ChatGPT 登录页。");
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      (url.hostname !== "auth.openai.com" && url.hostname !== "chatgpt.com")) {
    throw new Error("ChatGPT 授权地址无效。");
  }
  return url.href;
}

export function AssistantModelPicker(props: Props) {
  return <ModelPicker key={props.ownerId} {...props} />;
}

function ModelPicker({ ownerId, accessToken, config, onChoice }: Props) {
  const storageKey = "article-reader.ai.model.v1:" + ownerId;
  const [preferences, setPreferences] = useState<Preferences>(() => loadPreferences(storageKey));
  const [account, setAccount] = useState<ChatGPTStatus>();
  const [authUrl, setAuthUrl] = useState<string>();
  const [refreshCount, setRefreshCount] = useState(0);
  const [checking, setChecking] = useState(false);
  const [action, setAction] = useState<Action>();
  const [statusError, setStatusError] = useState("");
  const [actionError, setActionError] = useState("");
  const actionRequest = useRef<AbortController>(null);
  const notify = useRef(onChoice);

  const provider = preferences.provider ?? (config?.configured ? "api" : "chatgpt");
  const ready = provider === "chatgpt" ? account?.connected === true : config?.configured === true;
  const models = (provider === "chatgpt" ? account?.models : config?.models) ?? [];
  const savedModel = provider === "chatgpt" ? preferences.chatgptModel : preferences.apiModel;
  const model = models.find(entry => entry.id === savedModel) ?? models[0];
  const modelId = model?.id;
  const vision = model?.vision ?? (provider === "api" && config?.vision === true);

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch { /* Preferences are optional. */ }
  }, [preferences, storageKey]);

  useEffect(() => { notify.current = onChoice; }, [onChoice]);
  useEffect(() => {
    notify.current(ready ? { provider, model: modelId, vision } : null);
  }, [ready, provider, modelId, vision]);

  useEffect(() => {
    if (provider !== "chatgpt" || action) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let remaining = authUrl ? 100 : 1;

    async function check() {
      remaining--;
      try {
        const response = await fetch("/api/assistant/account", {
          headers: { Authorization: "Bearer " + accessToken },
          cache: "no-store",
          signal: controller.signal,
        });
        const state = await response.json().catch(() => null) as (ChatGPTStatus & { error?: string }) | null;
        if (controller.signal.aborted) return;
        if (!response.ok || !state || typeof state.available !== "boolean" ||
            typeof state.connected !== "boolean" || !Array.isArray(state.models)) {
          throw new Error(state?.error ?? "无法检查 ChatGPT 连接。");
        }
        setAccount(state);
        setStatusError("");
        if (state.connected) {
          setAuthUrl(undefined);
          return;
        }
        if (authUrl && !state.pending) {
          setAuthUrl(undefined);
          return;
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        setAccount(undefined);
        setStatusError(failure instanceof Error ? failure.message : "无法检查 ChatGPT 连接。");
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
      if (remaining > 0) timer = setTimeout(() => void check(), 3000);
      else if (authUrl) setAuthUrl(undefined);
    }

    setChecking(true);
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [accessToken, action, authUrl, provider, refreshCount]);

  useEffect(() => () => {
    const request = actionRequest.current;
    actionRequest.current = null;
    request?.abort();
  }, []);

  async function changeAccount(next: Action) {
    if (actionRequest.current) return;
    const controller = new AbortController();
    actionRequest.current = controller;
    setAction(next);
    setActionError("");
    try {
      const response = await fetch("/api/assistant/account", {
        method: "POST",
        headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
        body: JSON.stringify({ action: next }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null) as { url?: unknown; error?: string } | null;
      if (actionRequest.current !== controller) return;
      if (!response.ok) throw new Error(result?.error ?? "账号操作失败，请重试。");
      if (next === "login") {
        setPreferences(previous => ({ ...previous, provider: "chatgpt" }));
        setAuthUrl(officialLoginUrl(result?.url));
      } else {
        setAuthUrl(undefined);
        setAccount(previous => previous ? { ...previous, connected: false, models: [] } : undefined);
      }
    } catch (failure) {
      if (actionRequest.current !== controller) return;
      setActionError(failure instanceof Error ? failure.message : "账号操作失败，请重试。");
    } finally {
      if (actionRequest.current === controller) {
        actionRequest.current = null;
        setAction(undefined);
      }
    }
  }

  const connected = account?.connected === true;
  const error = actionError || statusError;
  const status = action === "login" ? "正在准备授权…" : action === "logout" ? "正在退出…"
    : connected ? account?.plan ? "已连接 · " + account.plan : "已连接"
    : authUrl || account?.pending ? "等待授权"
    : checking ? "检查连接中…"
    : account?.available === false ? "订阅登录暂不可用" : "未连接";

  return <section className="assistant-model-picker" aria-label="模型设置">
    <div className="assistant-model-controls">
      <label>服务
        <select aria-label="模型服务" value={provider}
          onChange={event => setPreferences(previous => ({ ...previous, provider: event.target.value === "api" ? "api" : "chatgpt" }))}>
          <option value="chatgpt">ChatGPT 订阅</option>
          <option value="api">API 服务</option>
        </select>
      </label>
      <label>模型
        <select aria-label="阅读助手模型" value={ready ? modelId ?? "" : ""} disabled={!ready || !models.length}
          onChange={event => {
            const id = event.target.value;
            setPreferences(previous => provider === "chatgpt"
              ? { ...previous, chatgptModel: id }
              : { ...previous, apiModel: id });
          }}>
          {ready && models.length
            ? models.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)
            : <option value="">{ready ? "服务默认" : "等待连接"}</option>}
        </select>
      </label>
    </div>

    {provider === "chatgpt"
      ? <div className="assistant-account">
        <span className={connected ? "assistant-connection connected" : "assistant-connection"} role="status">{status}</span>
        <div className="assistant-account-actions">
          {connected
            ? <button type="button" onClick={() => void changeAccount("logout")} disabled={Boolean(action)}>退出 ChatGPT</button>
            : <>
              {authUrl
                ? <a href={authUrl} target="_blank" rel="noopener noreferrer">打开 ChatGPT 登录页 <span aria-hidden="true">↗</span></a>
                : <button type="button" onClick={() => void changeAccount("login")}
                  disabled={!account?.available || Boolean(action)}>登录 ChatGPT</button>}
              <button type="button" onClick={() => {
                setActionError("");
                setRefreshCount(value => value + 1);
              }}
                disabled={checking || Boolean(action)}>刷新连接</button>
            </>}
        </div>
        {error && <p role="alert" className="inline-error assistant-account-error">{error}</p>}
      </div>
      : <p className={ready ? "assistant-connection connected" : "assistant-connection"} role="status">
        {config === null ? "检查 API 配置中…" : ready ? "API 已配置" : "API 服务未配置"}
      </p>}
  </section>;
}
