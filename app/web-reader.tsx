"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReadingContext, ReadingQuote } from "./assistant-types";
import { ReaderOutline, type Chapter } from "./reader-outline";
import type { WebBlock } from "./reader-types";

type QuoteAction = { blockId: string; text: string; left: number; top: number };

function selectedText(selection: Selection, range: Range, block: HTMLElement) {
  const table = block.querySelector("table");
  if (!table) return selection.toString();
  // Match the server's table text, which separates adjacent cells with spaces.
  return Array.from(table.rows).flatMap(row => Array.from(row.cells)).filter(cell => range.intersectsNode(cell)).map(cell => {
    const portion = document.createRange();
    portion.selectNodeContents(cell);
    if (range.compareBoundaryPoints(Range.START_TO_START, portion) > 0) {
      portion.setStart(range.startContainer, range.startOffset);
    }
    if (range.compareBoundaryPoints(Range.END_TO_END, portion) < 0) {
      portion.setEnd(range.endContainer, range.endOffset);
    }
    return portion.toString();
  }).join(" ");
}

function structure(blocks: WebBlock[]) {
  const roots: Chapter[] = [];
  const stack: { level: number; chapter: Chapter }[] = [];
  const rootForBlock = new Map<string, string>();
  for (const block of blocks) {
    if (block.type === "heading") {
      const chapter: Chapter = { id: block.id, title: block.text, children: [] };
      while (stack.length && stack[stack.length - 1].level >= block.level) stack.pop();
      (stack.at(-1)?.chapter.children ?? roots).push(chapter);
      stack.push({ level: block.level, chapter });
    }
    if (stack[0]) rootForBlock.set(block.id, stack[0].chapter.id);
  }
  return { roots, rootForBlock };
}

function Block({ block }: { block: WebBlock }) {
  switch (block.type) {
    case "heading": {
      const headings = ["h2", "h2", "h3", "h4", "h5", "h6"] as const;
      const Heading = headings[block.level - 1] ?? "h2";
      return <Heading>{block.text}</Heading>;
    }
    case "code": return <pre><code>{block.text}</code></pre>;
    case "quote": return <blockquote>{block.text}</blockquote>;
    case "image": return block.src.startsWith("https://") ? (
      <figure><img src={block.src} alt={block.alt} referrerPolicy="no-referrer" loading="lazy" /></figure>
    ) : null;
    case "table": return <div className="article-table"><table><tbody>{block.rows.map((row, index) => (
      <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>
    ))}</tbody></table></div>;
    default: return <p>{block.text}</p>;
  }
}

export function WebReader({ title, url, blocks, initialBlock, onPosition, onContextChange, onQuote, onHome, jumpRequest }: {
  title: string;
  url: string | null;
  blocks: WebBlock[];
  initialBlock?: string;
  onPosition: (blockId: string) => void;
  onContextChange?: (source: ReadingContext | null) => void;
  onQuote?: (quote: ReadingQuote) => void;
  onHome?: () => void;
  jumpRequest?: { blockId: string; id: number };
}) {
  const { roots, rootForBlock } = useMemo(() => structure(blocks), [blocks]);
  const host = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const position = useRef(initialBlock);
  const initialPosition = useRef(initialBlock);
  const positionListener = useRef(onPosition);
  const contextListener = useRef(onContextChange);
  const handledJump = useRef<number>(undefined);
  const jumpScrollTop = useRef<number>(undefined);
  const [current, setCurrent] = useState<string>();
  const [highlight, setHighlight] = useState<string>();
  const [quoteAction, setQuoteAction] = useState<QuoteAction>();
  const highlightTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    positionListener.current = onPosition;
    contextListener.current = onContextChange;
  }, [onPosition, onContextChange]);

  useEffect(() => {
    const saved = initialPosition.current;
    const id = saved && elements.current.has(saved) ? saved : blocks[0]?.id;
    const node = id && elements.current.get(id);
    const scroller = host.current;
    if (id === saved && node && scroller) {
      const target = scroller.scrollTop + node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
      scroller.scrollTop = target;
      jumpScrollTop.current = scroller.scrollTop;
    }
    position.current = id;
    setCurrent(id ? rootForBlock.get(id) : undefined);
    setQuoteAction(undefined);
    contextListener.current?.(blocks.length ? { kind: "web", blockId: id } : null);
    return () => {
      clearTimeout(highlightTimer.current);
      contextListener.current?.(null);
    };
  }, [blocks, rootForBlock]);

  const publish = useCallback((id: string) => {
    if (id === position.current) return;
    position.current = id;
    setCurrent(rootForBlock.get(id));
    positionListener.current(id);
    contextListener.current?.({ kind: "web", blockId: id });
  }, [rootForBlock]);

  function onScroll() {
    setQuoteAction(undefined);
    const scroller = host.current;
    if (!scroller) return;
    const isJump = scroller.scrollTop === jumpScrollTop.current;
    jumpScrollTop.current = undefined;
    if (isJump) return;
    const top = scroller.getBoundingClientRect().top + 24;
    let left = 0;
    let right = blocks.length - 1;
    let index = 0;
    while (left <= right) {
      const middle = Math.floor((left + right) / 2);
      const node = elements.current.get(blocks[middle].id);
      if (node && node.getBoundingClientRect().top <= top) {
        index = middle;
        left = middle + 1;
      } else right = middle - 1;
    }
    if (blocks[index]) publish(blocks[index].id);
  }

  const jumpTo = useCallback((id: string) => {
    const node = elements.current.get(id);
    const scroller = host.current;
    if (!scroller || !node) return false;
    setQuoteAction(undefined);
    scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
    jumpScrollTop.current = scroller.scrollTop;
    node.focus({ preventScroll: true });
    publish(id);
    setHighlight(id);
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlight(undefined), 1500);
    return true;
  }, [publish]);

  useEffect(() => {
    if (!jumpRequest || handledJump.current === jumpRequest.id) return;
    if (jumpTo(jumpRequest.blockId)) handledJump.current = jumpRequest.id;
  }, [jumpRequest, jumpTo]);

  useEffect(() => {
    if (!onQuote) return;
    function updateQuote() {
      const selection = window.getSelection();
      const bounds = host.current?.getBoundingClientRect();
      const anchor = selection?.anchorNode;
      const element = anchor instanceof Element ? anchor : anchor?.parentElement;
      const section = element?.closest<HTMLElement>("[data-reader-block]");
      const blockId = section?.dataset.readerBlock;
      if (!selection?.rangeCount || selection.isCollapsed || !bounds || !section || !blockId ||
        elements.current.get(blockId) !== section || !section.contains(selection.focusNode)) {
        setQuoteAction(undefined);
        return;
      }
      const range = selection.getRangeAt(0);
      const text = selectedText(selection, range, section).replace(/\s+/g, " ").trim().slice(0, 2000);
      const rect = range.getBoundingClientRect();
      if (!text || rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
        setQuoteAction(undefined);
        return;
      }
      const right = Math.min(bounds.right, window.innerWidth);
      setQuoteAction({ text, blockId,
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

  return <div className="reader-view">
    <div className="reader-top">
      <div className="rt-title-row">
        {onHome && <button type="button" className="icon-btn sm" title="返回阅读空间" onClick={onHome}>
          <span aria-hidden="true" style={{ fontSize: "18px", lineHeight: 1 }}>‹</span>
        </button>}
        <div>
          <h1>{title}</h1>
          <p>网页正文</p>
        </div>
      </div>
      <div className="rt-center">
        <span className="reader-kind">网页正文</span>
      </div>
      <div className="rt-right">
        {url && url.startsWith("https://") && (
          <a className="btn ghost sm" href={url} target="_blank" rel="noopener noreferrer">打开原网页 ↗</a>
        )}
      </div>
    </div>
    <ReaderOutline chapters={roots} current={current} onJump={chapter => jumpTo(chapter.id)} />
    <div className="reader-scroll" ref={host} onScroll={onScroll}>
      <article className="web-article">
        <h1>{title}</h1>
        {blocks.map(block => <section key={block.id} className={block.id === highlight ? "jump-highlight" : undefined}
          ref={node => { if (node) elements.current.set(block.id, node); else elements.current.delete(block.id); }}
          data-reader-block={block.id} tabIndex={-1}><Block block={block} /></section>)}
      </article>
    </div>
    {quoteAction && onQuote && <button type="button" className="reader-quote-action"
      style={{ left: quoteAction.left, top: quoteAction.top }}
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        onQuote({ text: quoteAction.text, source: { kind: "web", blockId: quoteAction.blockId } });
        setQuoteAction(undefined);
        window.getSelection()?.removeAllRanges();
      }}>引用到助手</button>}
  </div>;
}
