"use client";

import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { getPdfCoverUrl } from "./cloud";
import { startPdfDocument } from "./pdf-document";

export function PdfCover({ client, documentId }: { client: SupabaseClient; documentId: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let loading: PDFDocumentLoadingTask | undefined;
    let render: RenderTask | undefined;
    setReady(false);

    function releaseDocument() {
      const task = loading;
      loading = undefined;
      void task?.destroy().catch(() => undefined);
    }

    async function draw() {
      try {
        const [url, pdfjs] = await Promise.all([
          getPdfCoverUrl(client, documentId, signal), import("pdfjs-dist"),
        ]);
        if (signal.aborted) return;
        loading = startPdfDocument(pdfjs, { url, disableStream: true, disableAutoFetch: true });
        const pdf = await loading.promise;
        if (signal.aborted) return;
        const page = await pdf.getPage(1);
        const target = canvas.current;
        if (signal.aborted || !target) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 300 / Math.max(base.width, base.height) });
        target.width = Math.max(1, Math.ceil(viewport.width));
        target.height = Math.max(1, Math.ceil(viewport.height));
        render = page.render({ canvas: target, viewport });
        await render.promise;
        if (!signal.aborted) setReady(true);
      } catch {
        // Keep the cover placeholder if the PDF or its first page is unavailable.
      } finally {
        render = undefined;
        releaseDocument();
      }
    }

    void draw();
    return () => {
      controller.abort();
      render?.cancel();
      releaseDocument();
    };
  }, [client, documentId]);

  return <canvas ref={canvas} className="pdf-cover-page" hidden={!ready} />;
}
