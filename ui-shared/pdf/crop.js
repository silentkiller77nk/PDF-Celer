import { pdfFailureMessage } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { getPageViewerBox, resolveTargetPages, viewerToPdfPoint } from "./stamp.js";

export const PDF_CROP_MIN_SIZE = 0.05;
export const FULL_PDF_CROP = Object.freeze({ left: 0, top: 0, width: 1, height: 1 });

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export function normalizePdfCrop(crop) {
  const width = Math.max(PDF_CROP_MIN_SIZE, Math.min(1, Number(crop?.width)));
  const height = Math.max(PDF_CROP_MIN_SIZE, Math.min(1, Number(crop?.height)));
  let left = clamp01(crop?.left);
  let top = clamp01(crop?.top);
  if (left + width > 1) left = 1 - width;
  if (top + height > 1) top = 1 - height;
  return { left, top, width, height };
}

export function pdfCropRectForViewerCrop(box, rot, crop) {
  const c = normalizePdfCrop(crop);
  const rotation = ((Math.trunc(Number(rot) || 0) % 360) + 360) % 360;
  const viewerWidth = rotation === 90 || rotation === 270 ? box.height : box.width;
  const viewerHeight = rotation === 90 || rotation === 270 ? box.width : box.height;
  const vx1 = c.left * viewerWidth;
  const vx2 = (c.left + c.width) * viewerWidth;
  const vyBottom = (1 - c.top - c.height) * viewerHeight;
  const vyTop = (1 - c.top) * viewerHeight;
  const p1 = viewerToPdfPoint(box, rotation, vx1, vyBottom);
  const p2 = viewerToPdfPoint(box, rotation, vx2, vyTop);
  return {
    x: Math.min(p1.x, p2.x),
    y: Math.min(p1.y, p2.y),
    width: Math.abs(p2.x - p1.x),
    height: Math.abs(p2.y - p1.y)
  };
}

export function movePdfCropHandle(crop, handle, dx, dy) {
  const next = { ...normalizePdfCrop(crop) };
  const min = PDF_CROP_MIN_SIZE;
  if (handle === "nw" || handle === "sw") next.left = Math.min(next.left + dx, next.left + next.width - min);
  if (handle === "ne" || handle === "se") next.width = Math.max(min, Math.min(1 - next.left, next.width + dx));
  if (handle === "nw" || handle === "ne") next.top = Math.min(next.top + dy, next.top + next.height - min);
  if (handle === "sw" || handle === "se") next.height = Math.max(min, Math.min(1 - next.top, next.height + dy));
  return normalizePdfCrop(next);
}

export function setPdfCropInset(crop, side, value) {
  const next = { ...normalizePdfCrop(crop) };
  const amount = clamp01(value);
  const opposite = {
    left: 1 - next.left - next.width,
    right: next.left,
    top: 1 - next.top - next.height,
    bottom: next.top
  };
  const room = {
    left: 1 - opposite.left - opposite.right - PDF_CROP_MIN_SIZE,
    right: 1 - opposite.left - opposite.right - PDF_CROP_MIN_SIZE,
    top: 1 - opposite.top - opposite.bottom - PDF_CROP_MIN_SIZE,
    bottom: 1 - opposite.top - opposite.bottom - PDF_CROP_MIN_SIZE
  };
  const inset = Math.max(0, Math.min(room[side] ?? 0, amount));
  if (side === "left") {
    next.left += inset;
    next.width -= inset;
  } else if (side === "right") {
    next.width -= inset;
  } else if (side === "top") {
    next.top += inset;
    next.height -= inset;
  } else if (side === "bottom") {
    next.height -= inset;
  }
  return normalizePdfCrop(next);
}

function cropInsetPercent(crop, side) {
  const c = normalizePdfCrop(crop);
  if (side === "left") return c.left * 100;
  if (side === "right") return (1 - c.left - c.width) * 100;
  if (side === "top") return c.top * 100;
  if (side === "bottom") return (1 - c.top - c.height) * 100;
  return 0;
}

export function pdfCropInsets(crop) {
  return {
    left: cropInsetPercent(crop, "left"),
    right: cropInsetPercent(crop, "right"),
    top: cropInsetPercent(crop, "top"),
    bottom: cropInsetPercent(crop, "bottom")
  };
}

function intersectWithMedia(rect, media) {
  const x1 = Math.max(rect.x, media.x);
  const y1 = Math.max(rect.y, media.y);
  const x2 = Math.min(rect.x + rect.width, media.x + media.width);
  const y2 = Math.min(rect.y + rect.height, media.y + media.height);
  return { x: x1, y: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) };
}

function mediaContainsBox(media, box) {
  const eps = 0.01;
  return media.x <= box.x + eps
    && media.y <= box.y + eps
    && media.x + media.width >= box.x + box.width - eps
    && media.y + media.height >= box.y + box.height - eps;
}

export async function cropPdfPages({ bytes, crop, pageRange = "all", signal, onProgress }) {
  if (!bytes || bytes.length === 0) throw new Error("This file is empty (0 bytes).");
  const normalized = normalizePdfCrop(crop);
  signal?.throwIfAborted?.();

  const { PDFDocument } = await loadPdfLib();
  let source;
  try {
    source = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (signal?.aborted) signal.throwIfAborted();
    throw new Error(pdfFailureMessage(error));
  }

  const pageCount = source.getPageCount();
  if (pageCount < 1) throw new Error("The PDF contains no pages.");
  const targets = resolveTargetPages(pageRange, pageCount);

  let done = 0;
  onProgress?.({ done, total: targets.length });
  for (const pageNumber of targets) {
    signal?.throwIfAborted?.();
    const page = source.getPage(pageNumber - 1);
    const { box, rot } = getPageViewerBox(page);
    const rect = intersectWithMedia(pdfCropRectForViewerCrop(box, rot, normalized), page.getMediaBox());
    if (rect.width < 0.01 || rect.height < 0.01) {
      throw new Error("The crop area is too small. Keep at least 5% of the page width and height.");
    }
    if (mediaContainsBox(page.getMediaBox(), box)) {
      page.setMediaBox(rect.x, rect.y, rect.width, rect.height);
    }
    page.setCropBox(rect.x, rect.y, rect.width, rect.height);
    done += 1;
    onProgress?.({ done, total: targets.length });
  }

  signal?.throwIfAborted?.();
  const outBytes = await source.save();
  return {
    bytes: outBytes,
    pageCount,
    croppedCount: targets.length,
    crop: normalized
  };
}
