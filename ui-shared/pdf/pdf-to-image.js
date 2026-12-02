import { loadPdfJs } from "./pdfjs.js";
import { parsePageRanges } from "./split.js";
import { createZip } from "./zip.js";

export const MAX_CANVAS_PIXELS = 16_000_000;

export function parsePdfToImageRange(input, pageCount, mode = "range") {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    return { error: "The PDF has no pages to export." };
  }
  const text = String(input ?? "").trim();
  if (mode === "all" || text.toLowerCase() === "all") {
    return {
      pages: Array.from({ length: pageCount }, (_, index) => index + 1)
    };
  }
  const parsed = parsePageRanges(text, pageCount);
  if (parsed.error) return { error: parsed.error };

  const seen = new Set();
  const pages = [];
  for (const range of parsed.ranges) {
    for (const index of range.indices) {
      const pageNumber = index + 1;
      if (!seen.has(pageNumber)) {
        seen.add(pageNumber);
        pages.push(pageNumber);
      }
    }
  }
  return pages.length ? { pages } : { error: "Enter at least one page or range." };
}

export function computeRenderScale(pageWidth, pageHeight, requestedScale, maxPixels = MAX_CANVAS_PIXELS) {
  const w = Math.max(1, Number(pageWidth) || 1);
  const h = Math.max(1, Number(pageHeight) || 1);
  const scale = Math.max(0.1, Number(requestedScale) || 1);
  const pixels = w * scale * h * scale;
  if (pixels <= maxPixels) {
    return { scale, clamped: false };
  }
  const adjusted = scale * Math.sqrt(maxPixels / pixels);
  return { scale: adjusted, clamped: true };
}

export async function openPdfForImages(file, { onPassword } = {}) {
  const data = await file.arrayBuffer();
  const pdfjsLib = await loadPdfJs();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(data) });
  if (onPassword) {
    loadingTask.onPassword = (updatePassword, reason) => {
      onPassword(updatePassword, reason, pdfjsLib.PasswordResponses);
    };
  }
  const doc = await loadingTask.promise;
  return { doc, loadingTask };
}

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

export async function renderPdfPagesToImages({
  doc,
  name,
  pages,
  format = "png",
  quality = 85,
  scale = 2,
  onProgress,
  signal
}) {
  if (!doc || !Array.isArray(pages) || pages.length === 0) {
    throw new Error("Choose at least one page to export.");
  }

  const ext = String(format).toLowerCase() === "jpeg" ? "jpg" : "png";
  const mime = ext === "jpg" ? "image/jpeg" : "image/png";
  const jpegQuality = Math.min(1, Math.max(0.1, (Number(quality) || 85) / 100));
  const base = String(name || "document.pdf").replace(/\.pdf$/i, "");
  const padWidth = String(doc.numPages || pages.length).length;

  const outputs = [];
  const clampedPages = [];

  for (let index = 0; index < pages.length; index += 1) {
    if (signal?.aborted) throw abortError();

    const pageNumber = pages[index];
    const page = await doc.getPage(pageNumber);
    let canvas = null;
    let renderTask = null;
    const onAbort = () => {
      try {
        renderTask?.cancel();
      } catch {
        // Ignore cancellation errors on already-finished tasks.
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const { scale: effectiveScale, clamped } = computeRenderScale(
        baseViewport.width,
        baseViewport.height,
        scale
      );
      if (clamped) clampedPages.push(pageNumber);

      const viewport = page.getViewport({ scale: effectiveScale });
      canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not create a drawing context.");

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);

      renderTask = page.render({ canvasContext: context, viewport });
      await renderTask.promise;
      if (signal?.aborted) throw abortError();

      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (result) => (result ? resolve(result) : reject(new Error("Could not encode page image."))),
          mime,
          ext === "jpg" ? jpegQuality : undefined
        );
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const fileName = pages.length === 1
        ? `${base} - page ${pageNumber}.${ext}`
        : `${base} - page ${String(pageNumber).padStart(padWidth, "0")}.${ext}`;

      outputs.push({
        name: fileName,
        pageNumber,
        bytes,
        size: bytes.byteLength
      });
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas = null;
      }
      try {
        const cleaned = page.cleanup();
        if (cleaned && typeof cleaned.catch === "function") cleaned.catch(() => {});
      } catch {
        // Ignore cleanup errors if the document was destroyed.
      }
    }

    onProgress?.({ done: index + 1, total: pages.length });
  }

  const single = outputs.length === 1;
  const resultBytes = single
    ? outputs[0].bytes
    : createZip(outputs.map((output) => ({ name: output.name, data: output.bytes })));
  if (!single) {
    for (const output of outputs) output.bytes = null;
  }

  return {
    name: single ? outputs[0].name : `${base} - images.zip`,
    bytes: resultBytes,
    size: resultBytes.byteLength,
    pageCount: outputs.length,
    outputs,
    multiFile: !single,
    clampedPages,
    format: ext.toUpperCase()
  };
}
