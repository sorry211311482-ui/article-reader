"use client";

import { useEffect, useRef, useState } from "react";

export type Chapter = { id: string; title: string; children: Chapter[]; jumpable?: boolean };
type Panel = { mode: "tree" } | { mode: "branch"; path: Chapter[] };

export function ReaderOutline({ chapters, current, onJump }: {
  chapters: Chapter[];
  current?: string;
  onJump: (chapter: Chapter) => boolean | Promise<boolean>;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const bar = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const breadcrumbs = useRef<HTMLDivElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState("");
  const activation = useRef(0);

  useEffect(() => {
    if (!panel) return;
    if (breadcrumbs.current) breadcrumbs.current.scrollLeft = breadcrumbs.current.scrollWidth;
    firstAction.current?.focus({ preventScroll: true });
    function outside(event: PointerEvent) {
      if (!bar.current?.contains(event.target as Node)) {
        activation.current++;
        setPanel(null);
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      activation.current++;
      setPanel(null);
      opener.current?.focus();
    }
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [panel]);

  function show(next: Panel, button: HTMLButtonElement) {
    activation.current++;
    const sameButton = button === opener.current && panel !== null;
    opener.current = button;
    setFailure("");
    setPanel(sameButton ? null : next);
  }

  async function jump(chapter: Chapter) {
    const request = ++activation.current;
    setFailure("");
    try {
      if (!(await onJump(chapter))) throw new Error();
      if (request === activation.current) setPanel(null);
    } catch {
      if (request === activation.current) setFailure("这个目录项无法定位。");
    }
  }

  function toggle(id: string) {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function title(chapter: Chapter) {
    return <button className="chapter-title" type="button" title={chapter.title}
      disabled={chapter.jumpable === false}
      aria-current={chapter.id === current ? "location" : undefined}
      onClick={() => void jump(chapter)}>{chapter.title}</button>;
  }

  function rows(nodes: Chapter[], tree: boolean, depth = 0) {
    return nodes.map(chapter => (
      <div key={chapter.id} className="chapter-row" style={{ paddingLeft: tree ? Math.min(depth, 4) * 14 : 0 }}>
        <div className="chapter-item">
          {tree && chapter.children.length > 0 && (
            <button className="chapter-arrow" type="button" aria-label={chapter.title + " 的子目录"}
              aria-expanded={expanded.has(chapter.id)} onClick={() => toggle(chapter.id)}>
              {expanded.has(chapter.id) ? "⌄" : "›"}
            </button>
          )}
          {title(chapter)}
          {!tree && chapter.children.length > 0 && panel?.mode === "branch" && (
            <button className="chapter-arrow" type="button" aria-label={"查看 " + chapter.title + " 的子目录"}
              onClick={() => setPanel({ mode: "branch", path: [...panel.path, chapter] })}>›</button>
          )}
        </div>
        {tree && expanded.has(chapter.id) && rows(chapter.children, true, depth + 1)}
      </div>
    ));
  }

  if (!chapters.length) return <div className="reader-outline empty-outline">此文献未提供章节目录</div>;
  return (
    <div className="reader-outline" ref={bar}>
      <div className="chapter-strip">
        <button type="button" className="outline-trigger" aria-haspopup="dialog" aria-expanded={panel?.mode === "tree"}
          onClick={event => show({ mode: "tree" }, event.currentTarget)}>文档大纲</button>
        {chapters.map(chapter => <div className="chapter-item" key={chapter.id}>
          {title(chapter)}
          {chapter.children.length > 0 && <button className="chapter-arrow" type="button" aria-haspopup="dialog"
            aria-label={"展开 " + chapter.title + " 的下级目录"}
            aria-expanded={panel?.mode === "branch" && panel.path[0].id === chapter.id}
            onClick={event => show({ mode: "branch", path: [chapter] }, event.currentTarget)}>⌄</button>}
        </div>)}
      </div>
      {failure && !panel && <p className="inline-error" role="alert">{failure}</p>}
      {panel && <div className="outline-popover" role="dialog" aria-label={panel.mode === "tree" ? "完整文档大纲" : "章节导航"}>
        <header>
          <strong>{panel.mode === "tree" ? "完整文档大纲" : "章节导航"}</strong>
          <button type="button" ref={firstAction} aria-label="关闭目录" onClick={() => {
            activation.current++;
            setPanel(null);
            opener.current?.focus();
          }}>×</button>
        </header>
        {panel.mode === "branch" && <div className="outline-path">
          <button type="button" disabled={panel.path.length < 2}
            onClick={() => setPanel({ mode: "branch", path: panel.path.slice(0, -1) })}>‹ 返回</button>
          <div ref={breadcrumbs}>{panel.path.map((chapter, index) => (
            <button key={chapter.id} type="button" title={chapter.title}
              onClick={() => setPanel({ mode: "branch", path: panel.path.slice(0, index + 1) })}>{chapter.title}</button>
          ))}</div>
        </div>}
        <div className="outline-list">
          {panel.mode === "tree" ? rows(chapters, true) : rows(panel.path.at(-1)?.children ?? [], false)}
          {failure && <p className="inline-error" role="alert">{failure}</p>}
        </div>
      </div>}
    </div>
  );
}
