"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent, type ReactNode } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { AssistantModelPicker } from "./assistant-model-picker";
import type { AssistantChoice, AssistantConfig, ReadingContext, ReadingLocation, ReadingQuote } from "./assistant-types";
import { connectCloud, importPdf, importWeb, listDocuments, openDocument, savePosition } from "./cloud";
import { PdfCover } from "./pdf-cover";
import { PdfReader } from "./pdf-reader";
import { ReadingAssistant } from "./reading-assistant";
import { WebReader } from "./web-reader";
import type { DocumentInfo, OpenDocument, Position } from "./reader-types";

type Side = "left" | "right";
type PanelSettings = { left: number; right: number; leftClosed: boolean; rightClosed: boolean };
type IconName =
  | "pages" | "search" | "settings" | "chevron" | "chevronLeft" | "expand" | "plus" | "link"
  | "globe" | "file" | "spark" | "panelLeft" | "panelRight" | "arrow" | "upload";
const defaults: PanelSettings = { left: 288, right: 360, leftClosed: false, rightClosed: false };
const minWidth = { left: 220, right: 300 };
const maxWidth = { left: 360, right: 520 };
const params = "article-reader.panels.v2";
const errorText = (error: unknown) => error instanceof Error ? error.message : "暂时无法完成操作，请重试。";
let cloudClient: SupabaseClient | null | undefined;

const iconPaths: Record<IconName, ReactNode> = {
  pages: <><path d="M7 4h7l5 5v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" /><path d="M14 4v5h5" /><path d="M9 13h6M9 16.5h4" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M16.2 16.2 21 21" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /></>,
  chevron: <path d="m6 9 6 6 6-6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  expand: <><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M16 3h3a2 2 0 0 1 2 2v3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /><path d="M8 21H5a2 2 0 0 1-2-2v-3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  link: <><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5" /><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" /></>,
  file: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z" /><path d="M14 3v6h6" /></>,
  spark: <path d="M12 3.5 13.8 9l5.2 1.8-5.2 1.8L12 18l-1.8-5.4L5 10.8 10.2 9 12 3.5Z" />,
  panelLeft: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  panelRight: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>,
  arrow: <><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></>,
  upload: <><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 20h16" /></>,
};

function Icon({ name }: { name: IconName }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{iconPaths[name]}</svg>;
}

function SiteHeader({ account, signOut, onSearch, onFocus, focusMode }: {
  account?: string;
  signOut?: () => void;
  onSearch?: () => void;
  onFocus?: () => void;
  focusMode?: boolean;
}) {
  return <header className="site-header">
    <div className="brand-zone">
      <span className="brand-icon" aria-hidden="true"><Icon name="pages" /></span>
      <span className="brand"><strong>页间</strong><small>个人阅读工作台</small></span>
    </div>
    <nav className="primary-nav" aria-label="主导航">
      <span className="nav-item is-active" aria-current="page">阅读</span>
      <span className="nav-item is-muted" title="后续版本开放">Wiki</span>
    </nav>
    <div className="top-actions">
      {onSearch && <button type="button" className="search-trigger" onClick={onSearch}>
        <Icon name="search" /><span>搜索文献</span><kbd>⌘K</kbd>
      </button>}
      {onFocus && <button type="button" className={"icon-btn focus-toggle" + (focusMode ? " is-on" : "")}
        title={focusMode ? "恢复左右栏" : "收起左右栏"}
        aria-controls="library-panel assistant-panel" aria-expanded={!focusMode} onClick={onFocus}>
        <Icon name="expand" />{focusMode ? "退出专注" : "专注阅读"}
      </button>}
      {account && <>
        <div className="top-divider" />
        <details className="account-menu">
          <summary title={account}>
            <span className="avatar">{account.trim().charAt(0).toUpperCase()}</span>
            <Icon name="chevron" />
          </summary>
          <div className="account-popover">
            <p title={account}>{account}</p>
            {signOut && <button type="button" onClick={signOut}>退出登录</button>}
          </div>
        </details>
      </>}
    </div>
  </header>;
}

export default function Page() {
  const [client, setClient] = useState<SupabaseClient | null>();
  const [session, setSession] = useState<Session | null>();
  const [authIssue, setAuthIssue] = useState("");
  useEffect(() => {
    let connected: SupabaseClient | null;
    try { connected = cloudClient ??= connectCloud(); }
    catch { setClient(null); setAuthIssue("Supabase 项目地址或公开密钥配置有误。"); return; }
    setClient(connected);
    if (!connected) return;
    const { data: { subscription } } = connected.auth.onAuthStateChange((_event, current) => {
      setSession(current);
      setAuthIssue("");
    });
    return () => subscription.unsubscribe();
  }, []);

  if (client && session) {
    const signOut = () => void client.auth.signOut().then(({ error }) => {
      if (error) setAuthIssue("退出失败，请重试。");
    });
    return <>
      {authIssue && <div className="global-error" role="alert">{authIssue}</div>}
      <Workspace key={session.user.id} client={client} session={session} signOut={signOut} />
    </>;
  }

  return <><SiteHeader /><main className="landing">
    {client === null ? <div className="auth-card"><h1>连接云端文献库</h1><p>{authIssue || "请配置 Supabase 项目地址和公开 API 密钥后重新启动。"}</p></div>
      : client && session === null ? <SignIn client={client} />
      : <p role="status">正在检查登录状态…</p>}
  </main></>;
}

function SignIn({ client }: { client: SupabaseClient }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      const result = await client.auth.signInWithPassword({ email: String(data.get("email")).trim(), password: String(data.get("password")) });
      if (result.error) setError("登录失败，请检查邮箱和密码。");
    } catch { setError("无法连接登录服务，请重试。"); }
    finally { setBusy(false); }
  }
  return <form className="auth-card" onSubmit={event => void submit(event)}>
    <h1>登录文献库</h1>
    <label>邮箱<input required type="email" name="email" autoComplete="username" /></label>
    <label>密码<input required type="password" name="password" autoComplete="current-password" /></label>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <button className="primary" type="submit" disabled={busy}>{busy ? "登录中…" : "登录"}</button>
  </form>;
}

type ProgressJob = { next?: Position; failed?: Position; task?: Promise<void> };
type SyncState = "saving" | "saved" | "failed";

function Workspace({ client, session, signOut }: { client: SupabaseClient; session: Session; signOut: () => void }) {
  const [items, setItems] = useState<DocumentInfo[]>([]);
  const [selected, setSelected] = useState<DocumentInfo>();
  const [opened, setOpened] = useState<OpenDocument>();
  const [search, setSearch] = useState("");
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [openingError, setOpeningError] = useState("");
  const [importError, setImportError] = useState("");
  const [importing, setImporting] = useState(false);
  const [importMode, setImportMode] = useState<"pdf" | "web">("pdf");
  const [progress, setProgress] = useState<Record<string, SyncState>>({});
  const [panels, setPanels] = useState(defaults);
  const [settingsReady, setSettingsReady] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [assistantConfig, setAssistantConfig] = useState<AssistantConfig | null>(null);
  const [assistantChoice, setAssistantChoice] = useState<AssistantChoice | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | "pdf" | "web">("all");
  const [modelOpen, setModelOpen] = useState(false);
  const [readingContext, setReadingContext] = useState<{ version: string; source: ReadingContext }>();
  const [readingQuote, setReadingQuote] = useState<{ version: string; quote: ReadingQuote }>();
  const [focusRequest, setFocusRequest] = useState(0);
  const [jumpRequest, setJumpRequest] = useState<{ id: number; location: ReadingLocation }>();
  const selection = useRef(0);
  const jobs = useRef(new Map<string, ProgressJob>());
  const dialog = useRef<HTMLDialogElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const drag = useRef<{ side: Side; start: number; width: number }>(undefined);
  const owner = session.user.id;
  const version = opened?.versionId;

  const updateReadingContext = useCallback((source: ReadingContext | null) => {
    if (!version) return;
    setReadingContext(previous => source ? { version, source } : previous?.version === version ? undefined : previous);
  }, [version]);
  const quoteToAssistant = useCallback((quote: ReadingQuote) => {
    if (!version) return;
    setReadingQuote({ version, quote });
    setPanels(previous => previous.rightClosed ? { ...previous, rightClosed: false } : previous);
    setFocusRequest(previous => previous + 1);
  }, [version]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/assistant", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.ok && !controller.signal.aborted) setAssistantConfig(await response.json());
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(params) ?? "{}") as Partial<PanelSettings>;
      setPanels({
        left: typeof stored.left === "number" ? Math.max(minWidth.left, Math.min(maxWidth.left, stored.left)) : defaults.left,
        right: typeof stored.right === "number" ? Math.max(minWidth.right, Math.min(maxWidth.right, stored.right)) : defaults.right,
        leftClosed: stored.leftClosed === true, rightClosed: stored.rightClosed === true,
      });
    } catch { /* Use default widths when browser preferences are unavailable. */ }
    setSettingsReady(true);
  }, []);
  useEffect(() => {
    if (!settingsReady) return;
    try { localStorage.setItem(params, JSON.stringify(panels)); } catch { /* Preferences are optional. */ }
  }, [panels, settingsReady]);
  useEffect(() => {
    let current = true;
    listDocuments(client).then(data => {
      if (current) setItems(data);
    }).catch(error => {
      if (current) setLibraryError(errorText(error));
    }).finally(() => { if (current) setLibraryLoading(false); });
    return () => { current = false; selection.current++; };
  }, [client]);

  function persist(document: OpenDocument, next: Position) {
    const id = document.id;
    const job = jobs.current.get(id) ?? {};
    jobs.current.set(id, job);
    job.next = next;
    job.failed = undefined;
    if (job.task) return;
    setProgress(previous => ({ ...previous, [id]: "saving" }));
    async function drain() {
      try {
        while (job.next) {
          const position = job.next;
          job.next = undefined;
          try { await savePosition(client, owner, document, position); }
          catch {
            if (job.next) continue;
            job.failed = position;
            setProgress(previous => ({ ...previous, [id]: "failed" }));
            return;
          }
        }
        setProgress(previous => ({ ...previous, [id]: "saved" }));
        jobs.current.delete(id);
      } finally { job.task = undefined; }
    }
    job.task = drain();
  }

  async function select(document: DocumentInfo) {
    const request = ++selection.current;
    setSelected(document);
    setOpened(undefined);
    setReadingContext(undefined);
    setReadingQuote(undefined);
    setFocusRequest(0);
    setJumpRequest(undefined);
    setOpeningError("");
    setOpening(true);
    try {
      await jobs.current.get(document.id)?.task;
      const data = await openDocument(client, document);
      if (request === selection.current) setOpened(data);
    } catch (error) {
      if (request === selection.current) setOpeningError(errorText(error));
    } finally {
      if (request === selection.current) setOpening(false);
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (importing) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setImportError("");
    setImporting(true);
    try {
      const file = fields.get("pdf");
      const document = importMode === "pdf"
        ? await importPdf(client, owner, file instanceof File ? file : new File([], ""))
        : await importWeb(client, session, String(fields.get("url") ?? "").trim());
      setItems(previous => previous.some(item => item.id === document.id) ? previous : [document, ...previous]);
      setSearch("");
      form.reset();
      dialog.current?.close();
      void select(document);
    } catch (error) { setImportError(errorText(error)); }
    finally { setImporting(false); }
  }

  function openImport(mode: "pdf" | "web") {
    setImportMode(mode);
    setImportError("");
    dialog.current?.showModal();
  }

  function focusSearch() {
    setPanels(previous => previous.leftClosed ? { ...previous, leftClosed: false } : previous);
    requestAnimationFrame(() => searchInput.current?.focus());
  }

  function toggleFocus() {
    setPanels(previous => previous.leftClosed && previous.rightClosed
      ? { ...previous, leftClosed: false, rightClosed: false }
      : { ...previous, leftClosed: true, rightClosed: true });
  }

  function goHome() {
    selection.current++;
    setSelected(undefined);
    setOpened(undefined);
    setReadingContext(undefined);
    setReadingQuote(undefined);
    setOpening(false);
    setOpeningError("");
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPanels(previous => previous.leftClosed ? { ...previous, leftClosed: false } : previous);
        requestAnimationFrame(() => searchInput.current?.focus());
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function adjust(side: Side, width: number) {
    const other = side === "left" ? (panels.rightClosed ? 0 : panels.right) : (panels.leftClosed ? 0 : panels.left);
    const limit = Math.min(maxWidth[side], (workspace.current?.clientWidth ?? 1400) - other - 360);
    const bounded = Math.max(minWidth[side], Math.min(limit, Math.round(width)));
    setPanels(previous => ({ ...previous, [side]: bounded }));
  }

  function startDrag(event: PointerEvent<HTMLDivElement>, side: Side) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { side, start: event.clientX, width: panels[side] };
    setDragging(true);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start) adjust(start.side, start.width + (event.clientX - start.start) * (start.side === "left" ? 1 : -1));
  }

  function separator(side: Side) {
    return <div className={"resize-rail resize-" + side} role="separator" tabIndex={0}
      aria-label={side === "left" ? "调整文献库宽度" : "调整阅读助手宽度"} aria-orientation="vertical"
      aria-valuemin={minWidth[side]} aria-valuemax={maxWidth[side]} aria-valuenow={panels[side]}
      onPointerDown={event => startDrag(event, side)} onPointerMove={moveDrag}
      onLostPointerCapture={() => { drag.current = undefined; setDragging(false); }}
      onDoubleClick={() => setPanels(defaults)} onKeyDown={event => {
        if (event.key === "Enter") { event.preventDefault(); setPanels(defaults); return; }
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        adjust(side, panels[side] + (event.key === "ArrowRight" ? 1 : -1) * (side === "left" ? 12 : -12));
      }} />;
  }

  const style = {
    "--left-width": panels.left + "px", "--right-width": panels.right + "px",
    "--left-visible": (panels.leftClosed ? 0 : panels.left) + "px",
    "--right-visible": (panels.rightClosed ? 0 : panels.right) + "px",
  } as CSSProperties;
  const visible = items.filter(item =>
    (kindFilter === "all" || item.kind === kindFilter) &&
    item.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const status = opened ? progress[opened.id] : undefined;
  const latest = items[0];
  const focusMode = panels.leftClosed && panels.rightClosed;
  const pdfCount = items.filter(item => item.kind === "pdf").length;
  const webCount = items.length - pdfCount;
  const statusLabel = status === "saving" ? "正在同步阅读进度…"
    : status === "failed" ? "阅读进度同步失败"
    : status === "saved" ? "阅读进度已同步"
    : "云端已同步";
  const statusClass = status === "failed" ? " error" : status === "saving" ? " warn" : "";

  return <>
    <SiteHeader account={session.user.email} signOut={signOut} onSearch={focusSearch}
      onFocus={toggleFocus} focusMode={focusMode} />
    <div className="workspace-frame"><div ref={workspace} style={style}
      className={"workspace" + (panels.leftClosed ? " left-closed" : "") + (panels.rightClosed ? " right-closed" : "") + (focusMode ? " focus" : "") + (dragging ? " dragging" : "")}>
      <aside className="panel library-slot" id="library-panel" inert={panels.leftClosed}>
        <div className="panel-content library">
          <div className="library-head">
            <div><span className="eyebrow">Library</span><h2>我的文献库</h2></div>
          </div>
          <button type="button" className="add-document" disabled={libraryLoading || !!libraryError}
            onClick={() => openImport("pdf")}>
            <Icon name="plus" />导入文献
          </button>
          <button type="button" className="import-link" disabled={libraryLoading || !!libraryError}
            onClick={() => openImport("web")}>
            <Icon name="link" />从链接导入
          </button>
          <input ref={searchInput} className="search" aria-label="搜索文章" placeholder="搜索标题、作者"
            type="search" value={search} onChange={event => setSearch(event.target.value)} />
          <div className="kind-filter" role="group" aria-label="文献类型">
            {([
              ["all", "全部", items.length],
              ["pdf", "PDF", pdfCount],
              ["web", "网页", webCount],
            ] as const).map(([value, label, count]) => (
              <button key={value} type="button" aria-pressed={kindFilter === value}
                onClick={() => setKindFilter(value)}>{label}<em>{count}</em></button>
            ))}
          </div>
          <div className="library-label"><span>最近阅读</span><span>{visible.length}</span></div>
          {libraryLoading && <p className="panel-message" role="status">正在读取文献库…</p>}
          {libraryError && <p className="panel-message inline-error" role="alert">{libraryError}</p>}
          {!libraryLoading && !libraryError && !visible.length && (
            <p className="panel-message">{items.length ? "没有匹配的文献。" : "还没有文献，先导入一篇 PDF 或文章链接。"}</p>
          )}
          <ul className="document-list">{visible.map(item => <li key={item.id}>
            <button type="button" className="document" aria-current={selected?.id === item.id ? "true" : undefined}
              onClick={() => void select(item)}>
              <span className="doc-top">
                <span className={"doc-kind " + item.kind}>{item.kind === "pdf" ? "PDF" : "网页"}</span>
                <span className="doc-time">{item.kind === "pdf" ? "PDF 文献" : "网页文章"}</span>
              </span>
              <strong>{item.title}</strong>
              <small>{item.source_url ? "打开原文与阅读助手" : "继续阅读"}</small>
            </button>
          </li>)}</ul>
          <div className="library-foot">
            <span className={"sync-dot" + statusClass} />
            <span>{statusLabel}{items.length ? " · " + items.length + " 篇" : ""}</span>
            {status === "failed" && opened && <button type="button" onClick={() => {
              const failed = jobs.current.get(opened.id)?.failed;
              if (failed) persist(opened, failed);
            }}>重试</button>}
          </div>
        </div>
      </aside>
      <main className="reading-pane">
        {opening && <p className="reader-status" role="status">正在加载文章…</p>}
        {openingError && <p className="reader-status inline-error" role="alert">{openingError} {selected && (
          <button type="button" onClick={() => void select(selected)}>重试</button>
        )}</p>}
        {!selected && <div className="home-view">
          <div className="home-head">
            <div>
              <span className="eyebrow">阅读空间</span>
              <h1>{items.length ? "继续阅读" : "开始阅读"}</h1>
              <p>{items.length ? "从上次停下的地方继续，或导入新的文献。" : "导入第一篇文献，建立你的阅读工作台。"}</p>
            </div>
            <button type="button" className="btn ghost" onClick={() => openImport("pdf")}>
              <Icon name="plus" />导入文献
            </button>
          </div>
          {latest ? (
            <section className="continue-card">
              <div className="cover" aria-hidden="true">
                <span className="cover-kicker">{latest.kind === "pdf" ? "PDF" : "WEB"}</span>
                <span className="cover-title">{latest.title}</span>
                {latest.kind === "pdf" && <PdfCover key={latest.id} client={client} documentId={latest.id} />}
              </div>
              <div className="continue-main">
                <div className="meta-row">
                  <span className={"doc-kind " + latest.kind}>{latest.kind === "pdf" ? "PDF" : "网页"}</span>
                  <span>{latest.kind === "pdf" ? "原版阅读" : "网页正文"}</span>
                </div>
                <h2>{latest.title}</h2>
                <p className="author">{latest.source_url ?? "本地 PDF · 保留原排版"}</p>
                <div className="resume-line"><span>继续上次的位置</span><span className="sep">·</span><span>原文引用与阅读助手保持同步</span></div>
              </div>
              <div className="continue-action">
                <button type="button" className="btn primary lg" onClick={() => void select(latest)}>
                  继续阅读<Icon name="arrow" />
                </button>
                <button type="button" className="btn ghost" onClick={() => openImport("web")}>添加链接</button>
              </div>
            </section>
          ) : (
            <section className="empty-home">
              <span className="upload-orb"><Icon name="upload" /></span>
              <h2>把第一篇论文放进来</h2>
              <p>支持 25 MB 内的文本型 PDF，也可以粘贴公开文章链接。导入后会保留原文、阅读位置和引用。</p>
              <div className="drop-actions">
                <button type="button" className="btn primary" onClick={() => openImport("pdf")}>选择 PDF</button>
                <button type="button" className="btn ghost" onClick={() => openImport("web")}>从链接导入</button>
              </div>
            </section>
          )}
          <div className="home-grid">
            <section className="card recent">
              <header><h3>最近添加</h3><span>{items.length} 篇</span></header>
              <ul>
                {items.slice(0, 3).map(item => <li key={item.id}>
                  <button type="button" onClick={() => void select(item)}>
                    <span className={"file-icon " + item.kind}><Icon name={item.kind === "pdf" ? "file" : "globe"} /></span>
                    <span className="recent-copy">
                      <strong>{item.title}</strong>
                      <small>{item.kind === "pdf" ? "PDF 文献" : "网页文章"}{item.source_url ? " · " + item.source_url : ""}</small>
                    </span>
                    <Icon name="arrow" />
                  </button>
                </li>)}
                {!items.length && <li><p className="panel-message">还没有文献。</p></li>}
              </ul>
            </section>
            <section className="card quick">
              <header><h3>快速开始</h3></header>
              <div className="dropzone">
                <span className="upload-orb"><Icon name="upload" /></span>
                <strong>拖入 PDF 或粘贴文章链接</strong>
                <p>支持 25 MB 内的文本型 PDF，网页自动提取正文。</p>
                <div className="drop-actions">
                  <button type="button" className="btn primary sm" onClick={() => openImport("pdf")}>选择 PDF</button>
                  <button type="button" className="btn ghost sm" onClick={() => openImport("web")}>从链接导入</button>
                </div>
              </div>
            </section>
          </div>
          <footer className="home-foot">
            <span>{items.length} 篇文献</span><span className="dot" /><span>阅读进度同步到云端</span>
          </footer>
        </div>}
        {opened?.kind === "pdf" && <PdfReader key={opened.versionId} url={opened.pdfUrl} initialPage={opened.initialPage}
          title={opened.title} onHome={goHome}
          onPageChange={page => persist(opened, { kind: "pdf", page })}
          onContextChange={updateReadingContext} onQuote={quoteToAssistant}
          jumpRequest={jumpRequest?.location.kind === "pdf" ? { id: jumpRequest.id, page: jumpRequest.location.page } : undefined} />}
        {opened?.kind === "web" && <WebReader key={opened.versionId} title={opened.title} url={opened.source_url}
          blocks={opened.blocks} initialBlock={opened.initialBlock} onHome={goHome}
          onPosition={blockId => persist(opened, { kind: "web", blockId })}
          onContextChange={updateReadingContext} onQuote={quoteToAssistant}
          jumpRequest={jumpRequest?.location.kind === "web" && jumpRequest.location.blockId
            ? { id: jumpRequest.id, blockId: jumpRequest.location.blockId } : undefined} />}
      </main>
      <aside className="panel assistant-slot" id="assistant-panel" inert={panels.rightClosed}>
        <div className="panel-content assistant">
          <header className="assistant-head">
            <span className="assistant-mark"><Icon name="spark" /></span>
            <div className="assistant-title">
              <strong>阅读助手</strong>
              <span>{opened ? "围绕当前文献提问" : "打开文献后开始"}</span>
            </div>
            <span className={"status-pill" + (assistantChoice ? "" : " muted")}>
              <i />{assistantChoice ? "已连接" : "未连接"}
            </span>
            <button type="button" className="icon-btn sm" title="模型设置"
              aria-expanded={modelOpen} onClick={() => setModelOpen(value => !value)}>
              <Icon name="settings" />
            </button>
          </header>
          {(modelOpen || !assistantChoice) && <AssistantModelPicker ownerId={owner}
            accessToken={session.access_token} config={assistantConfig} onChoice={setAssistantChoice} />}
          {opened ? <ReadingAssistant key={opened.versionId} document={opened} ownerId={owner}
            accessToken={session.access_token} config={assistantConfig} choice={assistantChoice}
            focusRequest={focusRequest}
            source={readingContext?.version === version ? readingContext?.source ?? null : null}
            quote={readingQuote?.version === version ? readingQuote?.quote ?? null : null}
            onClearQuote={() => setReadingQuote(undefined)}
            onJump={location => setJumpRequest(previous => ({ id: (previous?.id ?? 0) + 1, location }))} />
            : <div className="assistant-empty-home">
              <span className="assistant-orb"><Icon name="spark" /></span>
              <h3>打开一篇文献，开始对话</h3>
              <p>选中原文可直接引用，也可以围绕当前页提问。回答会保留出处，随时点回原页。</p>
              <div className="assistant-prompt-list">
                <button type="button" onClick={() => openImport("pdf")}>导入一篇文献<Icon name="arrow" /></button>
                <button type="button" onClick={focusSearch}>在文献库中搜索<Icon name="arrow" /></button>
              </div>
            </div>}
        </div>
      </aside>
      {!panels.leftClosed && separator("left")}
      {!panels.rightClosed && separator("right")}
      {(["left", "right"] as const).map(side => {
        const field = side === "left" ? "leftClosed" : "rightClosed";
        const isLeft = side === "left";
        const closed = panels[field];
        const label = (closed ? "展开" : "收起") + (isLeft ? "文献库" : "阅读助手");
        return <button type="button" key={side} className={"pane-toggle toggle-" + side} aria-label={label} title={label}
          aria-controls={isLeft ? "library-panel" : "assistant-panel"} aria-expanded={!closed}
          onClick={() => setPanels(previous => ({ ...previous, [field]: !previous[field] }))}>
          <Icon name={isLeft ? "panelLeft" : "panelRight"} />
        </button>;
      })}
    </div></div>
    <dialog ref={dialog} onCancel={event => { if (importing) event.preventDefault(); }}>
      <form onSubmit={event => void add(event)}>
        <div className="dialog-head"><h2>添加文章</h2><button type="button" aria-label="关闭" disabled={importing} onClick={() => dialog.current?.close()}>×</button></div>
        <div className="import-tabs" aria-label="文章来源">
          <button type="button" aria-pressed={importMode === "pdf"} disabled={importing} onClick={() => { setImportMode("pdf"); setImportError(""); }}>上传 PDF</button>
          <button type="button" aria-pressed={importMode === "web"} disabled={importing} onClick={() => { setImportMode("web"); setImportError(""); }}>网页链接</button>
        </div>
        {importMode === "pdf" ? <label>PDF 文件（最多 25 MB）<input required type="file" accept="application/pdf,.pdf" name="pdf" disabled={importing} /></label>
          : <label>公开文章网址<input required type="url" name="url" placeholder="https://…" disabled={importing} /></label>}
        {importError && <p className="inline-error" role="alert">{importError}</p>}
        <button type="submit" className="primary" disabled={importing}>{importing ? "正在导入…" : "导入文章"}</button>
      </form>
    </dialog>
  </>;
}
