"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type {
  AssistantChoice,
  AssistantConfig,
  AssistantMessage,
  AssistantRequest,
  ReadingContext,
  ReadingLocation,
  ReadingQuote,
} from "./assistant-types";
import type { OpenDocument } from "./reader-types";
import "./reading-assistant.css";

type Props = {
  document: Pick<OpenDocument, "id" | "versionId" | "title" | "kind">;
  ownerId: string;
  accessToken: string;
  source: ReadingContext | null;
  quote: ReadingQuote | null;
  onClearQuote: () => void;
  onJump: (location: ReadingLocation) => void;
  config: AssistantConfig | null;
  choice: AssistantChoice | null;
  focusRequest?: number;
};

type Question = {
  id: string;
  text: string;
  quote?: string;
  location: ReadingLocation;
  image: boolean;
  provider?: AssistantChoice["provider"];
  model?: string;
};
type Turn = Question & { answer: string };
type Attempt = {
  question: Question;
  request: AssistantRequest;
  status: "pending" | "failed" | "stopped";
  error?: string;
};

const MAX_HISTORY = 16;
const MAX_QUESTION = 2000;

function sourceLocation(source: ReadingContext): ReadingLocation {
  return source.kind === "pdf"
    ? { kind: "pdf", page: source.page }
    : { kind: "web", blockId: source.blockId };
}

function sourceLabel(location: ReadingLocation) {
  return location.kind === "pdf" ? "第 " + location.page + " 页"
    : location.blockId ? "原文段落" : "文章开头";
}

function recoverHistory(key: string): Turn[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((turn): turn is Turn => {
      if (!turn || typeof turn !== "object") return false;
      const location = turn.location;
      const validLocation = location?.kind === "pdf" && Number.isInteger(location.page) && location.page > 0
        || location?.kind === "web" && (location.blockId === undefined || typeof location.blockId === "string");
      return typeof turn.id === "string" && typeof turn.text === "string" &&
        typeof turn.answer === "string" && typeof turn.image === "boolean" &&
        (turn.quote === undefined || typeof turn.quote === "string") &&
        (turn.provider === undefined || turn.provider === "api" || turn.provider === "chatgpt") &&
        (turn.model === undefined || typeof turn.model === "string") && validLocation;
    }).slice(-MAX_HISTORY);
  } catch {
    return [];
  }
}

function historyMessages(turns: Turn[], provider: AssistantChoice["provider"]): AssistantMessage[] {
  return turns.filter(turn => (turn.provider ?? "api") === provider).slice(-5).flatMap(turn => [
    {
      role: "user",
      content: (
        turn.text + (turn.quote ? "\n\n引用（" + sourceLabel(turn.location) + "）\n" + turn.quote : "")
      ).slice(0, 4000),
    },
    { role: "assistant", content: turn.answer.slice(0, 4000) },
  ]);
}

function SourceChip({ location, onJump }: {
  location: ReadingLocation;
  onJump: Props["onJump"];
}) {
  return <button type="button" className="assistant-source-chip"
    aria-label={"跳回" + sourceLabel(location)} onClick={() => onJump(location)}>
    <span aria-hidden="true">↖</span> {sourceLabel(location)}
  </button>;
}

function Prompt({ question, onJump }: { question: Question; onJump: Props["onJump"] }) {
  return <article className="assistant-turn assistant-question" aria-label="你的问题">
    {question.quote && <blockquote>{question.quote}</blockquote>}
    <p className="assistant-message-text">{question.text}</p>
    <div className="assistant-turn-sources">
      <SourceChip location={question.location} onJump={onJump} />
      {question.image && <span>附当前页截图</span>}
      {question.provider && <span title={question.model}>
        {question.provider === "chatgpt" ? "ChatGPT" : "API"}{question.model ? " · " + question.model : ""}
      </span>}
    </div>
  </article>;
}

export function ReadingAssistant(props: Props) {
  const threadKey = "article-reader.ai.v1:" + props.ownerId + ":" + props.document.versionId;
  return <Conversation key={threadKey} {...props} threadKey={threadKey} />;
}

function Conversation({
  document, accessToken, source, quote, onClearQuote, onJump, config, choice, focusRequest, threadKey,
}: Props & { threadKey: string }) {
  const [history, setHistory] = useState<Turn[]>(() => recoverHistory(threadKey));
  const [draft, setDraft] = useState("");
  const [attempt, setAttempt] = useState<Attempt>();
  const [composerError, setComposerError] = useState("");
  const [imageSource, setImageSource] = useState<ReadingContext | null>(null);
  const inFlight = useRef<AbortController>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const active = quote?.source ?? source ?? (document.kind === "web" ? { kind: "web" as const } : null);
  const location = active && sourceLocation(active);
  const captureImage = choice?.vision && source?.kind === "pdf" && active?.kind === "pdf" &&
    source.page === active.page ? source.captureImage : undefined;
  const sendImage = Boolean(captureImage && imageSource === source);
  const pending = attempt?.status === "pending";
  const configured = choice !== null;

  useEffect(() => {
    try { sessionStorage.setItem(threadKey, JSON.stringify(history)); } catch { /* Tab storage is optional. */ }
  }, [threadKey, history]);

  useEffect(() => {
    if (focusRequest) textarea.current?.focus({ preventScroll: true });
  }, [focusRequest]);

  useEffect(() => {
    const host = log.current;
    if (host) host.scrollTop = host.scrollHeight;
  }, [history, attempt]);

  useEffect(() => () => {
    const request = inFlight.current;
    inFlight.current = null;
    request?.abort();
  }, []);

  async function run(next: Pick<Attempt, "question" | "request">) {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setAttempt({ ...next, status: "pending" });
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + accessToken },
        body: JSON.stringify(next.request),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null) as { error?: unknown; answer?: unknown } | null;
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : "模型请求失败，请重试。");
      }
      if (typeof result?.answer !== "string" || !result.answer.trim()) {
        throw new Error("模型没有返回内容，请重试。");
      }
      if (inFlight.current !== controller) return;
      const answer = result.answer.trim().slice(0, 12000);
      setHistory(previous => [...previous, { ...next.question, answer }].slice(-MAX_HISTORY));
      setAttempt(undefined);
    } catch (error) {
      if (inFlight.current !== controller) return;
      setAttempt({
        ...next,
        status: "failed",
        error: error instanceof Error ? error.message : "模型请求失败，请重试。",
      });
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
    }
  }

  function stop() {
    const controller = inFlight.current;
    inFlight.current = null;
    controller?.abort();
    setAttempt(previous => previous?.status === "pending" ? { ...previous, status: "stopped" } : previous);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !active || !location || !choice || inFlight.current) return;
    setComposerError("");
    let image: string | undefined;
    if (sendImage && captureImage) {
      try { image = captureImage(); } catch { /* Canvas may have been replaced during navigation. */ }
      if (!image) {
        setComposerError("暂时无法附上当前页截图。请等页面显示后重试，或取消勾选截图。");
        return;
      }
    }
    const selected = quote?.text.trim().slice(0, 2000) || undefined;
    const context: AssistantRequest["context"] = active.kind === "pdf"
      ? { kind: "pdf", page: active.page, text: active.text.slice(0, 12000), image }
      : { kind: "web", blockId: active.blockId };
    const question: Question = {
      id: crypto.randomUUID(), text, quote: selected, location, image: Boolean(image),
      provider: choice.provider, model: choice.model,
    };
    setDraft("");
    setImageSource(null);
    if (quote) onClearQuote();
    void run({
      question,
      request: {
        documentId: document.id,
        versionId: document.versionId,
        provider: choice.provider,
        model: choice.model,
        context,
        quote: selected,
        messages: [...historyMessages(history, choice.provider), { role: "user", content: text }],
      },
    });
  }

  const prompts = quote
    ? ["解释这段话", "用一个例子说明"]
    : active?.kind === "pdf" && !active.text && !sendImage
      ? []
      : ["概括这一部分", "解释这里的关键概念"];

  return <section className="reading-assistant" aria-label="与阅读助手对话">
    <div className="assistant-context">
      <span className="assistant-context-label" title={document.title}>
        {location ? sourceLabel(location) : "等待原文加载"}
      </span>
    </div>

    <div className="assistant-log" role="log" aria-label="对话记录" ref={log}>
      {!history.length && !attempt && <div className="assistant-empty">
        {!configured
          ? <p>{config === null ? "正在检查模型服务…" : "点击右上角的设置，连接 ChatGPT 或选择已配置的 API 服务。"}</p>
          : <p>围绕正在读的内容提问，或选中原文加入引用。</p>}
      </div>}
      {history.map(turn => <div className="assistant-exchange" key={turn.id}>
        <Prompt question={turn} onJump={onJump} />
        <article className="assistant-turn assistant-answer" aria-label="阅读助手回答">
          <span className="assistant-answer-label">阅读助手</span>
          <p className="assistant-message-text">{turn.answer}</p>
        </article>
      </div>)}
      {attempt && <div className="assistant-exchange">
        <Prompt question={attempt.question} onJump={onJump} />
        {pending
          ? <p className="assistant-reply-state" role="status">正在等待模型回答…</p>
          : <div className="assistant-reply-state">
            <p className={attempt.status === "failed" ? "inline-error" : undefined}
              role={attempt.status === "failed" ? "alert" : "status"}>
              {attempt.error ?? "已停止等待回答。"}
            </p>
            <div className="assistant-retry">
              <button type="button" onClick={() => void run(attempt)}>重试</button>
              <button type="button" onClick={() => setAttempt(undefined)}>移除</button>
            </div>
          </div>}
      </div>}
    </div>

    <form className="assistant-composer" onSubmit={submit}>
      {quote && <div className="assistant-quote-preview">
        <div className="assistant-quote-head">
          <SourceChip location={sourceLocation(quote.source)} onJump={onJump} />
          <button type="button" className="assistant-remove-quote" onClick={onClearQuote} aria-label="移除引用">×</button>
        </div>
        <blockquote>{quote.text}</blockquote>
      </div>}
      {!history.length && !attempt && configured && active && prompts.length > 0 && <div className="assistant-prompts" aria-label="建议提问">
        {prompts.map(prompt => <button type="button" key={prompt} onClick={() => {
          setDraft(prompt);
          textarea.current?.focus();
        }}>{prompt}</button>)}
      </div>}
      {active?.kind === "pdf" && !active.text && !quote && (
        <p className="assistant-source-note">
          {captureImage ? "本页没有可提取文字，可附上截图提问。" : "本页没有可提取文字，可提问一般概念。"}
        </p>
      )}
      {captureImage && <label className="assistant-image-option">
        <input type="checkbox" checked={sendImage} disabled={pending || !configured}
          onChange={event => setImageSource(event.target.checked ? source : null)} />
        附当前页截图
      </label>}
      <textarea ref={textarea} name="question" rows={3} maxLength={MAX_QUESTION}
        placeholder={configured ? "输入你的问题…" : "连接模型服务后可提问"}
        aria-label="向阅读助手提问" disabled={!configured}
        value={draft} onChange={event => { setDraft(event.target.value); setComposerError(""); }}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }} />
      {composerError && <p className="inline-error assistant-source-note" role="alert">{composerError}</p>}
      <div className="assistant-actions">
        <small>发送时会附带当前原文上下文</small>
        {pending
          ? <button type="button" onClick={stop}>停止</button>
          : <button type="submit" className="primary" disabled={!configured || !active || !draft.trim()}>发送</button>}
      </div>
    </form>
  </section>;
}
