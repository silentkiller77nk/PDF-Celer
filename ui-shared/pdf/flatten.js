import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { loadPdfJs } from "./pdfjs.js";
import { MAX_CANVAS_PIXELS, computeRasterSize } from "./compress.js";

// Full visual flatten renders pages as JPEGs at this quality.
export const FLATTEN_JPEG_QUALITY = 0.88;
export const FLATTEN_DEFAULT_DPI = 150;
export const FLATTEN_HIGH_DPI = 200;

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

function loadError(error) {
  if (isEncryptedPdfError(error)) {
    return new Error("Encrypted PDFs are not supported yet.");
  }
  return new Error("This file is corrupt or not a PDF.");
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  return new Uint8Array(value);
}

async function loadSource(input) {
  const { PDFDocument } = await loadPdfLib();
  try {
    return await PDFDocument.load(input, { updateMetadata: false });
  } catch (error) {
    throw loadError(error);
  }
}

// Quick structural probe used by the workflow's Step 2 so the UI can show
// whether fillable AcroForm fields exist before the user picks a mode.
export async function inspectFlattenTarget(bytes) {
  if (!bytes || !bytes.byteLength) {
    throw new Error("This file is empty (0 bytes).");
  }
  let source = await loadSource(toBytes(bytes));
  try {
    const pageCount = source.getPageCount();
    let formFieldCount = 0;
    try {
      formFieldCount = source.getForm().getFields().length;
    } catch {
      formFieldCount = 0;
    }
    return { pageCount, formFieldCount };
  } finally {
    source = null;
  }
}

// Mode "forms": flatten only the AcroForm fields. Text stays selectable.
// Honesty rule: a PDF without fillable fields is NOT silently "flattened";
// the caller gets a clear error pointing at Full visual flatten instead.
async function flattenForms({ input, signal, onProgress }) {
  let source = await loadSource(input);
  try {
    if (signal?.aborted) throw abortError();
    const form = source.getForm();
    const fields = form.getFields();
    if (!fields.length) {
      throw new Error("No interactive form fields found in this PDF. Choose Full visual flatten to lock the whole page instead.");
    }
    onProgress?.({ currentPage: 1, totalPages: 1 });
    form.flatten();
    if (signal?.aborted) throw abortError();
    const bytes = toBytes(await source.save({ useObjectStreams: true }));
    if (signal?.aborted) throw abortError();
    return {
      bytes,
      size: bytes.byteLength,
      pageCount: source.getPageCount(),
      mode: "forms",
      flattenedPages: source.getPageCount(),
      formFieldCount: fields.length,
      clampedPages: []
    };
  } finally {
    source = null;
  }
}

// Browser rasterizer: one page at a time through lazy PDF.js, JPEG encoded,
// canvas zeroed immediately after encoding so the raster memory is released.
async function createBrowserRasterizer(input) {
  const pdfjsLib = await loadPdfJs();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(input) });
  const doc = await loadingTask.promise;

  return {
    async rasterize({ pageNumber, widthPx, heightPx, scale, quality, signal }) {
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
        const viewport = page.getViewport({ scale });
        canvas = document.createElement("canvas");
        canvas.width = Math.max(1, widthPx);
        canvas.height = Math.max(1, heightPx);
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
            "image/jpeg",
            quality
          );
        });
        return new Uint8Array(await blob.arrayBuffer());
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
          // Ignore cleanup errors if the document was already destroyed.
        }
      }
    },
    async destroy() {
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore cleanup errors on an already-destroyed document.
      }
    }
  };
}

// Mode "full": render every page to a JPEG (one at a time, capped at
// MAX_CANVAS_PIXELS per page) and rebuild the PDF with exact upright page
// dimensions, so forms, annotations, stamps, and layers all become inert.
async function flattenFull({ input, dpi, signal, onProgress, rasterizePage }) {
  const targetDpi = Math.min(600, Math.max(36, Number(dpi) || FLATTEN_DEFAULT_DPI));
  const { PDFDocument } = await loadPdfLib();
  if (signal?.aborted) throw abortError();

  let source = null;
  let session = null;
  let ownsSession = false;

  try {
    source = await loadSource(input);
    const pageCount = source.getPageCount();
    if (pageCount < 1) throw new Error("The PDF contains no pages.");

    let renderPage = rasterizePage;
    if (typeof renderPage !== "function") {
      if (typeof document === "undefined") {
        throw new Error("Full visual flatten requires a page rasterizer.");
      }
      session = await createBrowserRasterizer(input);
      ownsSession = true;
      renderPage = (request) => session.rasterize(request);
    }

    const output = await PDFDocument.create();
    const clampedPages = [];

    for (let index = 0; index < pageCount; index += 1) {
      if (signal?.aborted) throw abortError();

      const sourcePage = source.getPage(index);
      const { width, height } = sourcePage.getSize();
      const rotation = ((sourcePage.getRotation().angle % 360) + 360) % 360;
      // Render at the upright page size so rotated pages come out upright.
      const uprightWidth = rotation === 90 || rotation === 270 ? height : width;
      const uprightHeight = rotation === 90 || rotation === 270 ? width : height;

      const raster = computeRasterSize(uprightWidth, uprightHeight, targetDpi, MAX_CANVAS_PIXELS);
      if (raster.clamped) clampedPages.push(index + 1);

      let jpeg = await renderPage({
        pageNumber: index + 1,
        totalPages: pageCount,
        widthPt: uprightWidth,
        heightPt: uprightHeight,
        widthPx: raster.widthPx,
        heightPx: raster.heightPx,
        scale: raster.scale,
        quality: FLATTEN_JPEG_QUALITY,
        signal
      });

      // A late page result after cancellation is discarded, not embedded.
      if (signal?.aborted) {
        jpeg = null;
        throw abortError();
      }
      if (!jpeg || !jpeg.byteLength) throw new Error("Could not render page images.");

      const jpegBytes = new Uint8Array(jpeg);
      jpeg = null;
      const image = await output.embedJpg(jpegBytes);
      const page = output.addPage([uprightWidth, uprightHeight]);
      page.drawImage(image, { x: 0, y: 0, width: uprightWidth, height: uprightHeight });

      onProgress?.({ currentPage: index + 1, totalPages: pageCount });
    }

    if (signal?.aborted) throw abortError();
    const outputBytes = toBytes(await output.save({ useObjectStreams: true }));
    if (signal?.aborted) throw abortError();

    return {
      bytes: outputBytes,
      size: outputBytes.byteLength,
      pageCount,
      mode: "full",
      flattenedPages: pageCount,
      dpi: targetDpi,
      clampedPages
    };
  } finally {
    source = null;
    if (ownsSession && session) {
      try {
        await session.destroy();
      } catch {
        // Ignore cleanup errors on an already-destroyed document.
      }
    }
    session = null;
  }
}

// Flatten a PDF in one of two honest modes:
//   "forms" - flatten AcroForm fields only (text stays selectable); refuses
//             cleanly when the PDF has no fillable fields.
//   "full"  - rasterize every page to a JPEG and rebuild the PDF, locking
//             forms, annotations, stamps, and layers.
// `rasterizePage(request)` may be injected for Node tests; the browser
// default is created lazily only for "full" mode.
export async function flattenPdf({
  bytes,
  mode = "forms",
  dpi = FLATTEN_DEFAULT_DPI,
  signal,
  onProgress,
  rasterizePage
} = {}) {
  if (!bytes || !bytes.byteLength) {
    throw new Error("This file is empty (0 bytes).");
  }
  if (signal?.aborted) throw abortError();

  const input = toBytes(bytes);
  const normalizedMode = mode === "full" ? "full" : "forms";

  try {
    if (normalizedMode === "full") {
      return await flattenFull({ input, dpi, signal, onProgress, rasterizePage });
    }
    return await flattenForms({ input, signal, onProgress });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    if (/password/i.test(error?.name ?? "") || /password/i.test(error?.message ?? "")) {
      throw new Error("Encrypted PDFs are not supported yet.");
    }
    throw error;
  }
}
