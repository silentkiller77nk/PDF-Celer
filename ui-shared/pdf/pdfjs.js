// pdfjs-dist is ~430 kB (+ worker), so it is loaded lazily only when the
// Viewer or PDF to Image needs it. The promise is cached to avoid loading twice.
let pdfjsPromise = null;

export function loadPdfJs() {
  pdfjsPromise ??= Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url")
  ]).then(([pdfjsLib, worker]) => {
    pdfjsLib.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjsLib;
  });
  return pdfjsPromise;
}
