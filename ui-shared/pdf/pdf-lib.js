// pdf-lib is ~500 kB, so it is loaded only after the user starts a real
// Merge or Split. The promise is cached to avoid loading it twice.
let pdfLibPromise = null;

export function loadPdfLib() {
  pdfLibPromise ??= import("pdf-lib");
  return pdfLibPromise;
}
