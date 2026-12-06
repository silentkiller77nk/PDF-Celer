import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { loadPdfJs } from "./pdfjs.js";

// A single rendered page must never allocate more than 16M pixels (~64 MB at
// 4 bytes per pixel) so 2-3 GB RAM phones cannot be pushed into an OOM crash.
export const MAX_CANVAS_PIXELS = 16_000_000;

// Strong mode presets. `dpi` is the target raster resolution and `quality` is
// the JPEG encoder quality (0-1).
export const STRONG_PRESETS = {
  high: { dpi: 180, quality: 0.8 },
  balanced: { dpi: 144, quality: 0.68 },
  smallest: { dpi: 110, quality: 0.52 }
};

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

// Convert a page size in points to a pixel raster at the requested DPI,
// reducing the scale automatically if the result would exceed `maxPixels`.
export function computeRasterSize(widthPt, heightPt, dpi, maxPixels = MAX_CANVAS_PIXELS) {
  const width = Math.max(1, Number(widthPt) || 1);
  const height = Math.max(1, Number(heightPt) || 1);
  const targetDpi = Math.min(600, Math.max(36, Number(dpi) || 144));
  const ptToPx = targetDpi / 72;
  let widthPx = Math.max(1, Math.round(width * ptToPx));
  let heightPx = Math.max(1, Math.round(height * ptToPx));
  let clamped = false;

  if (widthPx * heightPx > maxPixels) {
    const factor = Math.sqrt(maxPixels / (widthPx * heightPx));
    widthPx = Math.max(1, Math.floor(widthPx * factor));
    heightPx = Math.max(1, Math.floor(heightPx * factor));
    clamped = true;
  }

  return { widthPx, heightPx, scale: widthPx / width, clamped };
}

// Honest savings check: if the produced file is not smaller, keep the original
// bytes and report 0% saved. Never hand back a larger "compressed" file.
function finalizeSavings({ outputBytes, originalBytes, mode, preset, pageCount, clampedPages = [] }) {
  const originalSize = originalBytes.byteLength;
  const producedSize = outputBytes.byteLength;

  if (producedSize >= originalSize) {
    return {
      bytes: originalBytes,
      originalSize,
      outputSize: originalSize,
      savedBytes: 0,
      savedPercent: 0,
      alreadyOptimized: true,
      mode,
      preset,
      pageCount,
      clampedPages
    };
  }

  const savedBytes = originalSize - producedSize;
  return {
    bytes: outputBytes,
    originalSize,
    outputSize: producedSize,
    savedBytes,
    savedPercent: Math.round((savedBytes / originalSize) * 100),
    alreadyOptimized: false,
    mode,
    preset,
    pageCount,
    clampedPages
  };
}

async function compressLossless({ input, signal, onProgress }) {
  const { PDFDocument } = await loadPdfLib();
  if (signal?.aborted) throw abortError();

  let source = null;
  try {
    try {
      source = await PDFDocument.load(input, { updateMetadata: false });
    } catch (error) {
      throw loadError(error);
    }

    const pageCount = source.getPageCount();
    if (pageCount < 1) throw new Error("The PDF contains no pages.");
    onProgress?.({ currentPage: 1, totalPages: 1 });
    if (signal?.aborted) throw abortError();

    // Object streams compress the document structure (and drop the unused
    // cross-reference table) while keeping every page's text and links intact.
    const outputBytes = toBytes(await source.save({ useObjectStreams: true }));
    if (signal?.aborted) throw abortError();

    return finalizeSavings({
      outputBytes,
      originalBytes: input,
      mode: "lossless",
      preset: null,
      pageCount
    });
  } finally {
    source = null;
  }
}

async function createBrowserRasterizer(input) {
  const pdfjsLib = await loadPdfJs();
  // pdf.js transfers the buffer it receives to its worker, so give it a copy
  // to keep `input` usable for the pdf-lib pass.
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
        // Zero the canvas immediately so the raster memory is released before
        // the next page is rendered.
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

async function compressStrong({ input, preset, rasterizer, signal, onProgress }) {
  const presetKey = Object.prototype.hasOwnProperty.call(STRONG_PRESETS, preset) ? preset : "balanced";
  const presetDefinition = STRONG_PRESETS[presetKey];
  const { PDFDocument } = await loadPdfLib();
  if (signal?.aborted) throw abortError();

  let session = null;
  let ownsSession = false;
  let source = null;

  try {
    try {
      source = await PDFDocument.load(input, { updateMetadata: false });
    } catch (error) {
      throw loadError(error);
    }

    const pageCount = source.getPageCount();
    if (pageCount < 1) throw new Error("The PDF contains no pages.");

    let renderPage = rasterizer;
    if (typeof renderPage !== "function") {
      if (typeof document === "undefined") {
        throw new Error("Strong mode requires a page rasterizer.");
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
      // Render to the original upright page size so rotated pages come out
      // upright instead of sideways.
      const uprightWidth = rotation === 90 || rotation === 270 ? height : width;
      const uprightHeight = rotation === 90 || rotation === 270 ? width : height;

      const raster = computeRasterSize(uprightWidth, uprightHeight, presetDefinition.dpi);
      if (raster.clamped) clampedPages.push(index + 1);

      let jpeg = await renderPage({
        pageNumber: index + 1,
        totalPages: pageCount,
        widthPt: uprightWidth,
        heightPt: uprightHeight,
        widthPx: raster.widthPx,
        heightPx: raster.heightPx,
        scale: raster.scale,
        quality: presetDefinition.quality,
        signal
      });

      // The user may have cancelled while this page was rendering. Discard the
      // late result instead of embedding it.
      if (signal?.aborted) {
        jpeg = null;
        throw abortError();
      }
      if (!jpeg || !jpeg.byteLength) throw new Error("Could not render page images.");

      // pdf-lib reads JPEG bytes from the start of the underlying buffer, so
      // copy pooled/offset views (e.g. Node Buffers) into a fresh array.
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

    return finalizeSavings({
      outputBytes,
      originalBytes: input,
      mode: "strong",
      preset: presetKey,
      pageCount,
      clampedPages
    });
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

// Compress a PDF in one of two honest modes:
//   lossless - re-saves with pdf-lib object streams; text stays selectable.
//   strong   - rasterizes every page to a JPEG at a preset DPI/quality.
// `rasterizer(request)` may be injected for Node tests. The browser default is
// created lazily only for Strong mode.
export async function compressPdf({
  bytes,
  name = "document.pdf",
  mode = "lossless",
  preset = "balanced",
  rasterizer,
  signal,
  onProgress
} = {}) {
  if (!bytes || !bytes.byteLength) {
    throw new Error("This file is empty (0 bytes).");
  }
  if (signal?.aborted) throw abortError();

  const input = toBytes(bytes);
  const normalizedMode = mode === "strong" ? "strong" : "lossless";

  try {
    if (normalizedMode === "strong") {
      return await compressStrong({ input, preset, rasterizer, signal, onProgress });
    }
    return await compressLossless({ input, signal, onProgress });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    // Map raw pdf-lib / pdf.js failures to the app's clean messages.
    if (/password/i.test(error?.name ?? "") || /password/i.test(error?.message ?? "")) {
      throw new Error("Encrypted PDFs are not supported yet.");
    }
    throw error;
  }
}
