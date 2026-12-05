import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { getPageViewerBox, viewerToPdfPoint } from "./stamp.js";

// Signature placements are stored in the same "viewer" coordinate space used
// by the stamp and editor engines: the origin is the bottom-left of the
// rotated CropBox, x grows right and y grows up. This makes the mapping code
// independent from the PDF.js canvas coordinate system (top-left, y-down).
export const SIGNATURE_MIN_WIDTH = 12;
export const SIGNATURE_WHITE_THRESHOLD = 235;
export const SIGNATURE_DEFAULT_STRENGTH = 55;
export const SIGNATURE_MIN_STRENGTH = 0;
export const SIGNATURE_MAX_STRENGTH = 100;

// Paper photos are rarely pure white: phone cameras add grey, warm, and
// shadowed paper with low colour saturation. The estimator samples the border
// where a signature image almost always shows paper, then takes a high
// percentile so ink touching an edge does not drag the estimate down.
const PAPER_SATURATION_LIMIT = 70;
const PAPER_ALPHA_FLOOR = 16;
const PAPER_MIN_SAMPLES = 8;

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

function assertNotAborted(signal) {
  if (signal?.aborted) throw abortError();
}

function finite(value) {
  return Number.isFinite(Number(value));
}

/**
 * Return the tight bounds of pixels whose alpha is above `alphaThreshold`.
 * `data` is RGBA data as produced by CanvasRenderingContext2D.getImageData().
 * Returns null when the bitmap is fully transparent.
 */
export function computeAlphaBounds(width, height, data, alphaThreshold = 8) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return null;
  if (!data || data.length < w * h * 4) return null;
  const threshold = Math.min(255, Math.max(0, Number(alphaThreshold) || 0));

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y += 1) {
    const row = y * w * 4;
    for (let x = 0; x < w; x += 1) {
      if (data[row + x * 4 + 3] <= threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1
  };
}

/**
 * Legacy pure-white helper kept for callers that only have RGBA data.
 * New uploads use removePaperBackground(), which handles real paper photos.
 */
export function removeWhiteBackground(data, threshold = SIGNATURE_WHITE_THRESHOLD) {
  if (!data) return 0;
  const limit = Math.min(255, Math.max(0, Number(threshold) || 0));
  let changed = 0;
  for (let index = 0; index + 3 < data.length; index += 4) {
    if (data[index + 3] === 0) continue;
    const luminance = data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
    if (luminance >= limit) {
      data[index + 3] = 0;
      changed += 1;
    }
  }
  return changed;
}

function bitmapIsValid(width, height, data) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return null;
  if (!data || data.length < w * h * 4) return null;
  return { w, h };
}

function pixelLuminance(r, g, b) {
  return r * 0.299 + g * 0.587 + b * 0.114;
}

function pixelChroma(r, g, b) {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/**
 * Estimate the paper brightness of a photo. The border band is sampled first
 * (paper usually fills the edges); a high percentile avoids dark ink that
 * touches the crop. Fully transparent borders mean there is no paper to
 * remove, so the estimator returns null.
 */
export function estimatePaperLuminance(width, height, data) {
  const size = bitmapIsValid(width, height, data);
  if (!size) return null;
  const { w, h } = size;
  const band = Math.min(16, Math.max(1, Math.round(Math.min(w, h) * 0.05)));

  let borderTotal = 0;
  let borderOpaque = 0;
  const samples = [];
  for (let y = 0; y < h; y += 1) {
    const onVerticalEdge = y < band || y >= h - band;
    for (let x = 0; x < w; x += 1) {
      const onBorder = onVerticalEdge || x < band || x >= w - band;
      if (!onBorder) continue;
      borderTotal += 1;
      const index = (y * w + x) * 4;
      const alpha = data[index + 3];
      if (alpha <= PAPER_ALPHA_FLOOR) continue;
      borderOpaque += 1;
      const r = data[index];
      const g = data[index + 1];
      const b = data[index + 2];
      if (pixelChroma(r, g, b) > PAPER_SATURATION_LIMIT) continue;
      samples.push(pixelLuminance(r, g, b));
    }
  }

  // A mostly transparent border is a cut-out PNG, not a paper photo.
  if (borderTotal > 0 && borderOpaque / borderTotal < 0.25) return null;

  if (samples.length < PAPER_MIN_SAMPLES) {
    // Tight crops can put ink on every border. Fall back to sampled opaque,
    // low-saturation pixels across the whole image.
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 20000)));
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const index = (y * w + x) * 4;
        if (data[index + 3] <= PAPER_ALPHA_FLOOR) continue;
        const r = data[index];
        const g = data[index + 1];
        const b = data[index + 2];
        if (pixelChroma(r, g, b) > PAPER_SATURATION_LIMIT) continue;
        samples.push(pixelLuminance(r, g, b));
      }
    }
  }

  if (samples.length < PAPER_MIN_SAMPLES) return null;
  samples.sort((a, b) => a - b);
  return samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.8))];
}

/**
 * Remove a real paper background from RGBA upload pixels.
 *
 * `strength` (0-100) widens the brightness band around the estimated paper
 * level: higher values clean darker shadows, lower values keep faint pencil.
 * Pixels are faded with a smooth alpha ramp instead of a hard threshold, and
 * saturated blue/red ink is excluded so it stays solid. Returns the number of
 * pixels whose alpha changed.
 */
export function removePaperBackground(width, height, data, options = {}) {
  const size = bitmapIsValid(width, height, data);
  if (!size) return 0;
  const { w, h } = size;

  const strength = Math.min(
    SIGNATURE_MAX_STRENGTH,
    Math.max(SIGNATURE_MIN_STRENGTH, Number(options.strength ?? SIGNATURE_DEFAULT_STRENGTH) || 0)
  );
  const paper = Number.isFinite(Number(options.paperLuminance))
    ? Math.min(255, Math.max(0, Number(options.paperLuminance)))
    : estimatePaperLuminance(w, h, data);
  if (paper == null || !Number.isFinite(paper)) return 0;

  const tolerance = 16 + strength * 0.52;
  const feather = 10 + strength * 0.16;
  const high = paper - tolerance + feather / 2;
  const low = paper - tolerance - feather / 2;
  const span = Math.max(1, high - low);
  const saturationLow = 45;
  const saturationHigh = 70;

  let changed = 0;
  for (let index = 0; index + 3 < data.length; index += 4) {
    const alpha = data[index + 3];
    if (alpha === 0) continue;
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];

    const chroma = pixelChroma(r, g, b);
    if (chroma >= saturationHigh) continue;

    const luminance = pixelLuminance(r, g, b);
    if (luminance <= low) continue;

    const luminanceFactor = luminance >= high ? 1 : (luminance - low) / span;
    const saturationFactor = chroma <= saturationLow
      ? 1
      : (saturationHigh - chroma) / (saturationHigh - saturationLow);
    const paperness = luminanceFactor * saturationFactor;
    if (paperness <= 0) continue;

    const nextAlpha = Math.round(alpha * (1 - paperness));
    if (nextAlpha < alpha) {
      data[index + 3] = nextAlpha;
      changed += 1;
    }
  }
  return changed;
}

/**
 * Map a viewer-space placement to pdf-lib drawImage options.
 * The placement x/y is the bottom-left corner in viewer space.
 */
export function signaturePlacementToPdf(box, rot, placement) {
  if (!box) throw new Error("A page box is required to place a signature.");
  const x = Number(placement?.x);
  const y = Number(placement?.y);
  const width = Number(placement?.width);
  const height = Number(placement?.height);
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width <= 0 || height <= 0) {
    throw new Error("Each signature needs a positive size and position.");
  }
  const normalized = ((Math.round(Number(rot) || 0) % 360) + 360) % 360;
  const point = viewerToPdfPoint(box, normalized, x, y, 0);
  return {
    x: point.x,
    y: point.y,
    width,
    height,
    rotation: (360 - normalized) % 360
  };
}

export function normalizeSignaturePlacement(placement, pageCount) {
  const page = Math.floor(Number(placement?.page));
  if (!Number.isInteger(page) || page < 1) {
    throw new Error("Each signature needs a valid page number.");
  }
  if (Number.isInteger(pageCount) && page > pageCount) {
    throw new Error(`Signature page ${page} is outside this PDF (${pageCount} page${pageCount === 1 ? "" : "s"}).`);
  }
  const x = Number(placement?.x);
  const y = Number(placement?.y);
  const width = Number(placement?.width);
  const height = Number(placement?.height);
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width < SIGNATURE_MIN_WIDTH || height <= 0) {
    throw new Error("Each signature needs a positive size and position.");
  }
  return {
    page,
    x,
    y,
    width,
    height,
    imageId: String(placement.imageId ?? placement.signatureId ?? "signature"),
    bytes: placement.bytes ?? placement.pngBytes ?? null
  };
}

function readBytes(value) {
  if (!value) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

/**
 * Embed each unique signature PNG once and draw every placement on the
 * requested page. The returned bytes are a new PDF; the input is untouched.
 */
export async function applySignatures({ bytes, placements, signal, onProgress } = {}) {
  const source = readBytes(bytes);
  if (!source || source.byteLength === 0) {
    throw new Error("The PDF is empty.");
  }
  if (!Array.isArray(placements) || placements.length === 0) {
    throw new Error("Place at least one signature before saving.");
  }
  assertNotAborted(signal);

  const { PDFDocument, degrees } = await loadPdfLib();
  assertNotAborted(signal);

  let pdfDoc;
  try {
    pdfDoc = await PDFDocument.load(source, { updateMetadata: false });
  } catch (error) {
    throw new Error(isEncryptedPdfError(error)
      ? "Encrypted PDFs are not supported yet."
      : "This file is corrupt or not a PDF.");
  }

  const pageCount = pdfDoc.getPageCount();
  if (pageCount < 1) throw new Error("The PDF contains no pages.");

  const prepared = placements.map((placement, index) => {
    const normalized = normalizeSignaturePlacement(placement, pageCount);
    if (!normalized.bytes) {
      throw new Error(`Signature ${index + 1} is missing its image.`);
    }
    return normalized;
  });

  const unique = new Map();
  for (const placement of prepared) {
    if (!unique.has(placement.imageId)) {
      const png = readBytes(placement.bytes);
      if (!png || png.byteLength === 0) {
        throw new Error(`Signature ${placement.imageId} is missing its image.`);
      }
      unique.set(placement.imageId, png);
    }
  }

  const images = new Map();
  try {
    for (const [imageId, png] of unique) {
      assertNotAborted(signal);
      images.set(imageId, await pdfDoc.embedPng(png));
      assertNotAborted(signal);
    }

    const signedPages = new Set();
    for (let index = 0; index < prepared.length; index += 1) {
      assertNotAborted(signal);
      const placement = prepared[index];
      const page = pdfDoc.getPage(placement.page - 1);
      const viewer = getPageViewerBox(page);
      const mapped = signaturePlacementToPdf(viewer.box, viewer.rot, placement);
      page.drawImage(images.get(placement.imageId), {
        x: mapped.x,
        y: mapped.y,
        width: mapped.width,
        height: mapped.height,
        rotate: degrees(mapped.rotation)
      });
      signedPages.add(placement.page);
      onProgress?.({ done: index + 1, total: prepared.length });
    }

    assertNotAborted(signal);
    const output = await pdfDoc.save();
    assertNotAborted(signal);
    const pages = [...signedPages].sort((a, b) => a - b);
    return {
      bytes: output,
      pageCount,
      signaturesPlaced: prepared.length,
      signaturesEmbedded: unique.size,
      pagesSigned: pages.length,
      pages
    };
  } finally {
    images.clear();
    unique.clear();
    prepared.length = 0;
  }
}
