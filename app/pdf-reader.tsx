"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask, TextLayer } from "pdfjs-dist";
import type { PdfReadingContext, ReadingQuote } from "./assistant-types";
import { startPdfDocument } from "./pdf-document";
import { ReaderOutline, type Chapter } from "./reader-outline";

type Outline = NonNullable<Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>>;
type Destination = Outline[number]["dest"];
type QuoteAction = { text: string; left: number; top: number };

function capturePage(source: HTMLCanvasElement) {
  const scale = Math.min(1, 1560 / Math.max(source.width, source.height));
  const image = document.createElement("canvas");
  image.width = Math.max(1, Math.round(source.width * scale));
  image.height = Math.max(1, Math.round(source.height * scale));
  const context = image.getContext("2d");
  if (!context) return;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, image.width, image.height);
  context.drawImage(source, 0, 0, image.width, image.height);
  for (const quality of [0.82, 0.65, 0.45]) {
    const jpeg = image.toDataURL("image/jpeg", quality);
    if (jpeg.startsWith("data:image/jpeg;base64,") && jpeg.length <= 650000) return jpeg;
  }
}

function mapOutline(outline: Outline, destinations: Map<string, Destination>, prefix = "pdf"): Chapter[] {
  return outline.map((entry, index) => {
    const id = prefix + "-" + index;
    destinations.set(id, entry.dest);
    return { id, title: entry.title, jumpable: Boolean(entry.dest), children: mapOutline(entry.items, destinations, id) };
  });
}

export function PdfReader({ url, title, initialPage, onPageChange, onContextChange, onQuote, onHome, jumpRequest }: {
  url: string;
  title: string;
  initialPage: number;
  onPageChange: (page: number) => void;
  onContextChange?: (source: PdfReadingContext | null) => void;
  onQuote?: (quote: ReadingQuote) => void;
  onHome?: () => void;
  jumpRequest?: { page: number; id: number };
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [width, setWidth] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [failure, setFailure] = useState("");
  const [pageFailure, setPageFailure] = useState("");
  const [outline, setOutline] = useState<Chapter[]>();
  const [outlineFailed, setOutlineFailed] = useState(false);
  const [active, setActive] = useState<string>();
  const [pageDraft, setPageDraft] = useState("");
  const [quoteAction, setQuoteAction] = useState<QuoteAction>();
  const dimensions = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const start = useRef(initialPage);
  const navigation = useRef(0);
  const handledJump = useRef<number>(undefined);
  const destinations = useRef(new Map<string, Destination>());
  const source = useRef<PdfReadingContext | null>(null);
  const contextListener = useRef(onContextChange);
  const progressListener = useRef(onPageChange);

  useEffect(() => {
    contextListener.current = onContextChange;
    progressListener.current = onPageChange;
  }, [onContextChange, onPageChange]);

  const publishContext = useCallback((next: PdfReadingContext | null) => {
    if (source.current === next) return;
    source.current = next;
    contextListener.current?.(next);
  }, []);

  useEffect(() => {
    let disposed = false;
    let task: PDFDocumentLoadingTask | undefined;
    publishContext(null);
    setPdf(undefined);
    setFailure("");
    setOutline(undefined);
    setOutlineFailed(false);
    setActive(undefined);
    destinations.current.clear();
    async function load() {
      try {
        const pdfjs = await import("pdfjs-dist");
        if (disposed) return;
        task = startPdfDocument(pdfjs, { url });
        const document = await task.promise;
        if (disposed) return;
        const initial = Math.min(document.numPages, Math.max(1, start.current));
        setPage(initial);
        setPageDraft(String(initial));
        setPdf(document);
        try {
          const rawOutline = await document.getOutline();
          if (!disposed) setOutline(mapOutline(rawOutline ?? [], destinations.current));
        } catch {
          if (!disposed) setOutlineFailed(true);
        }
      } catch (error) {
        if (!disposed) setFailure(error instanceof Error && error.name === "PasswordException"
          ? "此 PDF 受密码保护，请导入可直接打开的副本。" : "无法打开 PDF，请重新打开文献。");
      }
    }
    void load();
    return () => { disposed = true; navigation.current++; void task?.destroy().catch(() => undefined); };
  }, [url, publishContext]);

  useEffect(() => {
    const host = dimensions.current;
    if (!host) return;
    const measure = () => setWidth(host.clientWidth);
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const host = surface.current;
    if (!pdf || !host || !width) return;
    let disposed = false;
    let render: RenderTask | undefined;
    let textLayer: TextLayer | undefined;
    publishContext(null);
    setQuoteAction(undefined);
    setLoadingPage(true);
    setPageFailure("");
    async function draw(document: PDFDocumentProxy, target: HTMLDivElement) {
      try {
        const pdfPage = await document.getPage(page);
        if (disposed) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const scale = (Math.max(1, Math.min(1050, width - 56)) / base.width) * (zoom / 100);
        const viewport = pdfPage.getViewport({ scale });
        const density = Math.min(window.devicePixelRatio || 1, 2, 8192 / Math.max(viewport.width, viewport.height),
          Math.sqrt(16000000 / (viewport.width * viewport.height)));
        const canvas = window.document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width * density));
        canvas.height = Math.max(1, Math.floor(viewport.height * density));
        canvas.style.width = viewport.width + "px";
        canvas.style.height = viewport.height + "px";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", "PDF 第 " + page + " 页");
        render = pdfPage.render({ canvas, viewport, transform: [canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0] });
        await render.promise;
        if (disposed) return;

        const frame = window.document.createElement("div");
        frame.className = "pdf-page";
        frame.style.width = viewport.width + "px";
        frame.append(canvas);
        target.replaceChildren(frame);
        setLoadingPage(false);

        let text = "";
        try {
          const content = await pdfPage.getTextContent();
          if (disposed) return;
          for (const item of content.items) {
            if (!("str" in item)) continue;
            text += item.str + (item.hasEOL ? "\n" : "");
            if (text.length >= 12000) break;
          }
          text = text.slice(0, 12000).trim();
          if (text) {
            const { TextLayer } = await import("pdfjs-dist");
            if (disposed) return;
            const container = window.document.createElement("div");
            container.className = "pdf-text-layer";
            container.style.setProperty("--total-scale-factor", String(viewport.scale * viewport.userUnit));
            container.style.setProperty("--scale-round-x", "1px");
            container.style.setProperty("--scale-round-y", "1px");
            textLayer = new TextLayer({ textContentSource: content, container, viewport });
            await textLayer.render();
            if (!disposed) frame.append(container);
          }
        } catch {
          // The page remains readable even when embedded text cannot be extracted or placed.
        }
        if (!disposed) publishContext({
          kind: "pdf", page, text,
          captureImage: () => {
            if (disposed || !canvas.isConnected) return;
            try { return capturePage(canvas); } catch { return; }
          },
        });
      } catch {
        if (!disposed) { target.replaceChildren(); setPageFailure("无法显示这一页，请尝试翻页或重新打开文献。"); }
      } finally {
        if (!disposed) setLoadingPage(false);
      }
    }
    void draw(pdf, host);
    return () => {
      disposed = true;
      render?.cancel();
      textLayer?.cancel();
      publishContext(null);
    };
  }, [pdf, page, zoom, width, publishContext]);

  useEffect(() => {
    if (!onQuote) return;
    function updateQuote() {
      const selection = window.getSelection();
      const layer = surface.current?.querySelector(".pdf-text-layer");
      const bounds = dimensions.current?.getBoundingClientRect();
      if (!source.current || !layer || !bounds || !selection?.rangeCount || selection.isCollapsed ||
        !layer.contains(selection.anchorNode) || !layer.contains(selection.focusNode)) {
        setQuoteAction(undefined);
        return;
      }
      const text = selection.toString().replace(/\s+/g, " ").trim().slice(0, 2000);
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      if (!text || rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
        setQuoteAction(undefined);
        return;
      }
      const right = Math.min(bounds.right, window.innerWidth);
      setQuoteAction({
        text,
        left: Math.max(8, bounds.left + 8, Math.min(rect.left, right - 128)),
        top: Math.max(bounds.top + 6, Math.min(rect.bottom + 6, bounds.bottom - 38)),
      });
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setQuoteAction(undefined);
    }
    document.addEventListener("selectionchange", updateQuote);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("selectionchange", updateQuote);
      document.removeEventListener("keydown", onKey);
    };
  }, [onQuote]);

  const go = useCallback((target: number) => {
    if (!pdf || !Number.isFinite(target)) return;
    const next = Math.min(pdf.numPages, Math.max(1, Math.trunc(target)));
    setPageDraft(String(next));
    setQuoteAction(undefined);
    dimensions.current?.scrollTo({ top: 0, left: 0 });
    if (next !== page) {
      publishContext(null);
      setPage(next);
      progressListener.current(next);
    }
  }, [pdf, page, publishContext]);

  const turn = useCallback((target: number) => {
    navigation.current++;
    setActive(undefined);
    go(target);
  }, [go]);

  useEffect(() => {
    if (!pdf || !jumpRequest || handledJump.current === jumpRequest.id) return;
    handledJump.current = jumpRequest.id;
    turn(jumpRequest.page);
  }, [pdf, jumpRequest, turn]);

  async function jump(chapter: Chapter) {
    if (!pdf) return false;
    const id = ++navigation.current;
    const destination = destinations.current.get(chapter.id);
    const value = typeof destination === "string" ? await pdf.getDestination(destination) : destination;
    const ref = value?.[0];
    let index: number;
    if (typeof ref === "number") index = ref;
    else if (ref && typeof ref === "object" && "num" in ref && "gen" in ref)
      index = await pdf.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
    else return false;
    if (id !== navigation.current || !Number.isInteger(index) || index < 0 || index >= pdf.numPages) return false;
    go(index + 1);
    setActive(chapter.id);
    return true;
  }

  return <div className="reader-view">
    <div className="reader-top">
      <div className="rt-title-row">
        {onHome && <button type="button" className="icon-btn sm" title="返回阅读空间" onClick={onHome}>
          <span aria-hidden="true" style={{ fontSize: "18px", lineHeight: 1 }}>‹</span>
        </button>}
        <div>
          <h1>{title}</h1>
          <p>原版 PDF · 第 {page} 页</p>
        </div>
      </div>
      <div className="rt-center">
        <span className="reader-kind">原版 PDF</span>
        <div className="rt-divider" />
        <form className="reader-pagination" onSubmit={event => { event.preventDefault(); if (pageDraft.trim()) turn(Number(pageDraft)); }}>
          <button type="button" aria-label="上一页" disabled={!pdf || page <= 1} onClick={() => turn(page - 1)}>‹</button>
          <input type="number" min={1} max={pdf?.numPages} aria-label="跳转页码" value={pageDraft} disabled={!pdf}
            onChange={event => setPageDraft(event.target.value)} />
          <span>/ {pdf?.numPages ?? "—"}</span>
          <button type="button" aria-label="下一页" disabled={!pdf || page >= pdf.numPages} onClick={() => turn(page + 1)}>›</button>
        </form>
        <div className="rt-divider" />
        <div className="reader-zoom">
          <button type="button" aria-label="缩小" disabled={!pdf || zoom <= 50} onClick={() => setZoom(zoom - 25)}>−</button>
          <span>{zoom}%</span>
          <button type="button" aria-label="放大" disabled={!pdf || zoom >= 200} onClick={() => setZoom(zoom + 25)}>+</button>
        </div>
      </div>
    </div>
    {outline && <ReaderOutline chapters={outline} current={active} onJump={jump} />}
    {outlineFailed && <p className="reader-status" role="status">无法读取内置目录</p>}
    <div className="reader-scroll pdf-scroll" ref={dimensions} aria-busy={loadingPage} onScroll={() => setQuoteAction(undefined)}>
      {!pdf && !failure && <p className="reader-status" role="status">正在加载 PDF…</p>}
      {(failure || pageFailure) && <p className="reader-status inline-error" role="alert">{failure || pageFailure}</p>}
      {loadingPage && <p className="reader-status" role="status">正在绘制第 {page} 页…</p>}
      <div className="pdf-surface" ref={surface} hidden={!pdf || loadingPage || Boolean(pageFailure)} />
      {quoteAction && onQuote && <button type="button" className="reader-quote-action"
        style={{ left: quoteAction.left, top: quoteAction.top }}
        onMouseDown={event => event.preventDefault()}
        onClick={() => {
          const current = source.current;
          if (current?.page === page) onQuote({ text: quoteAction.text, source: current });
          setQuoteAction(undefined);
          window.getSelection()?.removeAllRanges();
        }}>引用到助手</button>}
    </div>
  </div>;
}
