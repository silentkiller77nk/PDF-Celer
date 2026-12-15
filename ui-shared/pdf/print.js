import { loadPdfJs } from "./pdfjs.js";
import { parsePageRanges } from "./split.js";
import { pdfFailureMessage } from "./errors.js";

export const PRINT_DPI = 150;
export const PRINT_MAX_PIXELS = 16_000_000;
export const PRINT_PAPER = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 }
};

const PRINT_ROOT_SELECTOR = "[data-print-root]";
const DEFAULT_MARGIN = 36; // 0.5 inch in PDF points

let activePrintSession = null;

export function resolvePrintPages(pageCount, scope = "all", range = "") {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    return { error: "The PDF has no pages to print." };
  }
  if (scope !== "range") {
    return { pages: Array.from({ length: pageCount }, (_, index) => index + 1) };
  }
  const text = String(range ?? "").trim();
  if (!text) return { error: "Enter a page or range to print." };
  const parsed = parsePageRanges(text, pageCount);
  if (parsed.error) return { error: parsed.error };

  const seen = new Set();
  const pages = [];
  for (const item of parsed.ranges) {
    for (const index of item.indices) {
      const pageNumber = index + 1;
      if (seen.has(pageNumber)) continue;
      seen.add(pageNumber);
      pages.push(pageNumber);
    }
  }
  return pages.length ? { pages } : { error: "Enter at least one page or range." };
}

export function computePrintRenderScale(pageWidth, pageHeight, { dpi = PRINT_DPI, maxPixels = PRINT_MAX_PIXELS } = {}) {
  const width = Math.max(1, Number(pageWidth) || 1);
  const height = Math.max(1, Number(pageHeight) || 1);
  const requestedDpi = Math.max(36, Number(dpi) || PRINT_DPI);
  let scale = requestedDpi / 72;
  let pixelWidth = Math.max(1, Math.floor(width * scale));
  let pixelHeight = Math.max(1, Math.floor(height * scale));
  let clamped = false;

  if (pixelWidth * pixelHeight > maxPixels) {
    clamped = true;
    scale *= Math.sqrt(maxPixels / (pixelWidth * pixelHeight));
    pixelWidth = Math.max(1, Math.floor(width * scale));
    pixelHeight = Math.max(1, Math.floor(height * scale));
  }

  return { scale, dpi: requestedDpi, pixelWidth, pixelHeight, clamped };
}

export function computePrintLayout(pageWidth, pageHeight, layout = "fit", { paper = "a4", margin = DEFAULT_MARGIN } = {}) {
  const width = Math.max(1, Number(pageWidth) || 1);
  const height = Math.max(1, Number(pageHeight) || 1);
  const sheet = typeof paper === "string" ? PRINT_PAPER[paper] ?? PRINT_PAPER.a4 : paper;
  const safeMargin = Math.max(0, Number(margin) || 0);
  const availableWidth = Math.max(1, sheet.width - safeMargin * 2);
  const availableHeight = Math.max(1, sheet.height - safeMargin * 2);
  const fitScale = Math.min(availableWidth / width, availableHeight / height);
  const scale = layout === "actual" ? 1 : fitScale;
  const widthPoints = width * scale;
  const heightPoints = height * scale;
  return {
    layout: layout === "actual" ? "actual" : "fit",
    scale,
    width: widthPoints,
    height: heightPoints,
    widthIn: widthPoints / 72,
    heightIn: heightPoints / 72,
    cssWidth: `${(widthPoints / 72).toFixed(4)}in`,
    cssHeight: `${(heightPoints / 72).toFixed(4)}in`
  };
}

function abortError() {
  const error = new Error("Printing cancelled.");
  error.name = "AbortError";
  return error;
}

function zeroCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function cleanupPrintSession(current = activePrintSession) {
  if (!current || current.cleaned) return;
  current.cleaned = true;
  if (current.fallbackTimer) {
    clearTimeout(current.fallbackTimer);
    current.fallbackTimer = null;
  }
  if (current.afterPrintHandler && typeof window !== "undefined") {
    window.removeEventListener("afterprint", current.afterPrintHandler);
    current.afterPrintHandler = null;
  }
  try {
    current.renderTask?.cancel?.();
  } catch {
    // The render task may already have finished.
  }
  current.renderTask = null;

  for (const canvas of current.canvases ?? []) zeroCanvas(canvas);
  current.canvases = [];

  if (current.container) {
    current.container.querySelectorAll("canvas").forEach(zeroCanvas);
    current.container.remove();
    current.container = null;
  }
  for (const url of current.objectUrls ?? []) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // A revoked URL is harmless.
    }
  }
  current.objectUrls?.clear?.();

  try {
    current.doc?.destroy?.().catch?.(() => {});
  } catch {
    // The document may already be destroyed.
  }
  try {
    current.loadingTask?.destroy?.().catch?.(() => {});
  } catch {
    // The loading task may already be destroyed.
  }
  current.doc = null;
  current.loadingTask = null;
  current.file = null;

  if (activePrintSession === current) activePrintSession = null;
}

export function destroyPrintSession() {
  cleanupPrintSession(activePrintSession);
}

export function printSessionState() {
  if (!activePrintSession) return null;
  return {
    file: activePrintSession.file?.name ?? "",
    hasDoc: Boolean(activePrintSession.doc),
    pages: activePrintSession.renderedPages,
    cleaned: activePrintSession.cleaned
  };
}

export async function printPdf({
  file,
  pages,
  layout = "fit",
  dpi = PRINT_DPI,
  signal,
  onProgress
} = {}) {
  if (typeof document === "undefined" || typeof window === "undefined") {
    throw new Error("Printing requires a browser.");
  }
  if (!file) throw new Error("Choose a PDF to print.");
  if (file.size === 0) throw new Error("This file is empty (0 bytes).");
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error("Choose at least one page to print.");
  }
  if (signal?.aborted) throw abortError();

  destroyPrintSession();

  const container = document.createElement("div");
  container.className = "print-root";
  container.dataset.printRoot = "1";
  container.setAttribute("aria-hidden", "true");
  document.body.appendChild(container);

  const current = {
    file,
    doc: null,
    loadingTask: null,
    renderTask: null,
    container,
    canvases: [],
    objectUrls: new Set(),
    afterPrintHandler: null,
    fallbackTimer: null,
    renderedPages: 0,
    cleaned: false
  };
  activePrintSession = current;

  const onAbort = () => {
    try {
      current.renderTask?.cancel?.();
    } catch {
      // Ignore cancellation errors on finished tasks.
    }
    // Also unblock document loading/text extraction waits; cleanup is idempotent.
    cleanupPrintSession(current);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const data = new Uint8Array(await file.arrayBuffer());
    if (signal?.aborted) throw abortError();
    const pdfjsLib = await loadPdfJs();
    if (signal?.aborted) throw abortError();

    const loadingTask = pdfjsLib.getDocument({ data });
    loadingTask.onPassword = () => {
      const passwordError = new Error("Encrypted PDFs are not supported yet.");
      passwordError.name = "PasswordException";
      throw passwordError;
    };
    current.loadingTask = loadingTask;
    current.doc = await loadingTask.promise;
    if (signal?.aborted) throw abortError();

    for (let index = 0; index < pages.length; index += 1) {
      if (signal?.aborted) throw abortError();
      const pageNumber = pages[index];
      const page = await current.doc.getPage(pageNumber);
      let renderTask = null;
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const renderSize = computePrintRenderScale(baseViewport.width, baseViewport.height, { dpi });
        const viewport = page.getViewport({ scale: renderSize.scale });
        const pageLayout = computePrintLayout(baseViewport.width, baseViewport.height, layout);

        const canvas = document.createElement("canvas");
        canvas.width = renderSize.pixelWidth;
        canvas.height = renderSize.pixelHeight;
        canvas.style.width = "100%";
        canvas.style.height = "auto";
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Could not create a drawing context.");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);

        const printPage = document.createElement("div");
        printPage.className = "print-page";
        printPage.dataset.printPage = String(pageNumber);
        printPage.style.width = pageLayout.cssWidth;
        printPage.style.height = pageLayout.cssHeight;
        printPage.appendChild(canvas);

        renderTask = page.render({ canvasContext: context, viewport });
        current.renderTask = renderTask;
        await renderTask.promise;
        current.renderTask = null;
        if (signal?.aborted) {
          zeroCanvas(canvas);
          throw abortError();
        }
        container.appendChild(printPage);
        current.canvases.push(canvas);
        current.renderedPages += 1;
        onProgress?.({ done: index + 1, total: pages.length, pageNumber });
      } finally {
        try {
          const cleaned = page.cleanup();
          if (cleaned && typeof cleaned.catch === "function") cleaned.catch(() => {});
        } catch {
          // Ignore cleanup errors on destroyed documents.
        }
        if (renderTask && current.renderTask === renderTask) current.renderTask = null;
      }
    }

    if (signal?.aborted) throw abortError();

    current.afterPrintHandler = () => cleanupPrintSession(current);
    window.addEventListener("afterprint", current.afterPrintHandler, { once: true });
    // If a browser never fires afterprint (or the dialog is dismissed without
    // an event), remove the hidden nodes without interrupting an active dialog.
    current.fallbackTimer = setTimeout(() => cleanupPrintSession(current), 60_000);
    window.print();
    return {
      pageCount: current.renderedPages,
      cleanup: () => cleanupPrintSession(current)
    };
  } catch (error) {
    cleanupPrintSession(current);
    if (signal?.aborted || error?.name === "AbortError" || error?.name === "RenderingCancelledException") {
      throw abortError();
    }
    throw new Error(pdfFailureMessage(error));
  } finally {
    signal?.removeEventListener("abort", onAbort);
    // Keep the session alive after window.print() so afterprint can clean it.
  }
}

export { PRINT_ROOT_SELECTOR };
