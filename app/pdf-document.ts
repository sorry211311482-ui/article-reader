export function startPdfDocument(
  pdfjs: typeof import("pdfjs-dist"),
  options: { url: string; disableStream?: boolean; disableAutoFetch?: boolean },
) {
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const resources = new URL("/pdfjs/" + pdfjs.version + "/", window.location.origin);
  return pdfjs.getDocument({
    ...options,
    wasmUrl: new URL("wasm/", resources).href,
    cMapUrl: new URL("cmaps/", resources).href,
    standardFontDataUrl: new URL("standard_fonts/", resources).href,
    iccUrl: new URL("iccs/", resources).href,
    stopAtErrors: false,
  });
}
