import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { detectImageFormat, isHeicBytes } from "./image-to-pdf.js";
import {
  getPageViewerBox,
  prepareFontPlan,
  viewerToPdfPoint
} from "./stamp.js";

export const EDITOR_MIN_FONT_SIZE = 8;
export const EDITOR_MAX_FONT_SIZE = 36;

const MIN_FONT_SIZE = EDITOR_MIN_FONT_SIZE;
const MAX_FONT_SIZE = EDITOR_MAX_FONT_SIZE;
const MIN_STROKE_WIDTH = 0.25;
const MAX_STROKE_WIDTH = 40;
const DEFAULT_TEXT_COLOR = "#1e293b";
const DEFAULT_CHECK_COLOR = "#16a34a";
const DEFAULT_CROSS_COLOR = "#dc2626";
const DEFAULT_HIGHLIGHT_COLOR = "#facc15";
const DEFAULT_HIGHLIGHT_OPACITY = 0.35;

const ANNOTATION_ALIASES = new Map([
  ["text", "text"],
  ["textbox", "text"],
  ["check", "check"],
  ["checkmark", "check"],
  ["tick", "check"],
  ["cross", "cross"],
  ["crossmark", "cross"],
  ["x", "cross"],
  ["highlight", "highlight"],
  ["draw", "draw"],
  ["ink", "draw"],
  ["freehand", "draw"],
  ["image", "image"],
  ["stamp", "image"]
]);

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

function assertNotAborted(signal) {
  if (signal?.aborted) throw abortError();
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, Number(value) || minimum));
}

function toFiniteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizedType(type) {
  return ANNOTATION_ALIASES.get(String(type ?? "").toLowerCase()) ?? null;
}

/**
 * Normalize a CSS colour into a `#rrggbb` string.
 * Returns null when the value is not a hex colour.
 */
export function normalizeEditorHexColor(value) {
  const raw = String(value ?? "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw
      .split("")
      .map((character) => character + character)
      .join("")
      .toLowerCase()}`;
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toLowerCase()}`;
  return null;
}

function editorRgb(value, rgb, fallback = DEFAULT_TEXT_COLOR) {
  const hex = normalizeEditorHexColor(value) ?? normalizeEditorHexColor(fallback) ?? "#1e293b";
  return rgb(
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255
  );
}

function multiplyTransform(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5]
  ];
}

function transformPoint(matrix, x, y) {
  return [
    matrix[0] * x + matrix[2] * y + matrix[4],
    matrix[1] * x + matrix[3] * y + matrix[5]
  ];
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Build a cache of the text on a rendered page.
 *
 * Every entry keeps the upright viewer-space baseline, the horizontal extent
 * and the font size in PDF points, so the editor can match the text a user
 * clicks next to.
 */
export function buildEditorTextMetrics({ textContent, viewport } = {}) {
  const items = [];
  const scale = Number(viewport?.scale) || 1;
  const viewerHeight = (Number(viewport?.height) || 0) / scale;
  const transform = Array.isArray(viewport?.transform)
    ? viewport.transform
    : [scale, 0, 0, -scale, 0, 0];
  const list = Array.isArray(textContent?.items) ? textContent.items : [];

  for (const item of list) {
    const text = String(item?.str ?? "");
    if (!text.trim() || !Array.isArray(item.transform)) continue;
    const tx = multiplyTransform(transform, item.transform);
    const size = Math.hypot(tx[2], tx[3]) / scale;
    if (!Number.isFinite(size) || size <= 0) continue;
    // `item.width` and `item.height` are already measured in PDF points, while
    // the text matrix works in em units, so they are scaled back down here.
    const textScale = Math.hypot(item.transform[0], item.transform[1]) || size;
    const width = (Number(item.width) || 0) / textScale;
    const height = (Number(item.height) || size) / textScale;
    const corners = [
      transformPoint(tx, 0, 0),
      transformPoint(tx, width, 0),
      transformPoint(tx, 0, height),
      transformPoint(tx, width, height)
    ];
    const xs = corners.map((corner) => corner[0] / scale);
    const ys = corners.map((corner) => viewerHeight - corner[1] / scale);
    items.push({
      text,
      size,
      baseline: viewerHeight - tx[5] / scale,
      left: Math.min(...xs),
      right: Math.max(...xs),
      bottom: Math.min(...ys),
      top: Math.max(...ys)
    });
  }

  return {
    items,
    median: median(items.map((item) => item.size)),
    count: items.length
  };
}

/**
 * Find the font size of the PDF text closest to an upright viewer point.
 * Falls back to the median font size of the page when nothing is nearby.
 */
export function matchEditorFontSize(metrics, point, options = {}) {
  const min = Number(options.min) || EDITOR_MIN_FONT_SIZE;
  const max = Number(options.max) || EDITOR_MAX_FONT_SIZE;
  const items = Array.isArray(metrics?.items) ? metrics.items : [];
  const fallback = clamp(metrics?.median || 16, min, max);
  if (!items.length) return { size: fallback, matched: false, item: null };

  const vx = Number(point?.vx);
  const vy = Number(point?.vy);
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
    return { size: fallback, matched: false, item: null };
  }

  const horizontalDistance = (item) =>
    vx < item.left ? item.left - vx : vx > item.right ? vx - item.right : 0;

  const onLine = items
    .filter((item) => Math.abs(item.baseline - vy) <= Math.max(6, item.size * 1.5))
    .sort((a, b) => horizontalDistance(a) - horizontalDistance(b));

  if (onLine.length) {
    const item = onLine[0];
    return {
      size: clamp(Math.round(item.size * 2) / 2, min, max),
      matched: true,
      item
    };
  }

  let nearest = null;
  let nearestDistance = Infinity;
  for (const item of items) {
    const dx = horizontalDistance(item);
    const dy = vy < item.bottom ? item.bottom - vy : vy > item.top ? vy - item.top : 0;
    const distance = Math.hypot(dx, dy);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = item;
    }
  }

  if (nearest && nearestDistance <= 12) {
    return {
      size: clamp(Math.round(nearest.size * 2) / 2, min, max),
      matched: true,
      item: nearest
    };
  }

  return { size: fallback, matched: false, item: null };
}

function resolveViewerPoint(viewer, annotation) {
  let vx = toFiniteNumber(annotation.x);
  let vy = toFiniteNumber(annotation.y);
  if (annotation.normalized) {
    vx *= viewer.viewerWidth;
    vy *= viewer.viewerHeight;
  }
  return { vx, vy };
}

function resolveViewerSize(viewer, annotation, widthKey = "width", heightKey = "height") {
  let width = toFiniteNumber(annotation[widthKey]);
  let height = toFiniteNumber(annotation[heightKey]);
  if (annotation.normalized) {
    width *= viewer.viewerWidth;
    height *= viewer.viewerHeight;
  }
  return { width, height };
}

async function readAnnotationBytes(value) {
  if (!value) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (typeof value.arrayBuffer === "function") {
    return new Uint8Array(await value.arrayBuffer());
  }
  return null;
}

function drawViewerRuns(page, runs, { vx, vy, size, color, opacity = 1, viewerAngle = 0 }, degrees) {
  const { box, rot } = getPageViewerBox(page);
  const rad = (viewerAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let curVx = vx;
  let curVy = vy;

  for (const run of runs) {
    const point = viewerToPdfPoint(box, rot, curVx, curVy, viewerAngle);
    page.drawText(run.text, {
      x: point.x,
      y: point.y,
      size,
      font: run.font,
      color,
      opacity,
      rotate: degrees(point.angle)
    });
    const width = run.font.widthOfTextAtSize(run.text, size);
    curVx += width * cos;
    curVy += width * sin;
  }
}

function mapViewerPoints(box, rot, points) {
  return points.map((point) => viewerToPdfPoint(box, rot, point.x, point.y, 0));
}

function drawMappedLine(page, box, rot, start, end, { color, thickness, opacity = 1 }) {
  const [from] = mapViewerPoints(box, rot, [start]);
  const [to] = mapViewerPoints(box, rot, [end]);
  page.drawLine({
    start: from,
    end: to,
    thickness,
    color,
    opacity,
    lineCap: 1
  });
}

function smoothStrokePoints(points, iterations = 2) {
  if (!Array.isArray(points) || points.length < 3) return points;
  let source = points.map((point) => ({ x: toFiniteNumber(point.x), y: toFiniteNumber(point.y) }));
  if (source.length > 1500) {
    const step = Math.ceil(source.length / 1500);
    source = source.filter((_, index) => index % step === 0 || index === source.length - 1);
  }
  let current = source;
  const passes = current.length > 700 ? 1 : iterations;
  for (let pass = 0; pass < passes; pass += 1) {
    if (current.length > 3000) break;
    const next = [current[0]];
    for (let index = 0; index < current.length - 1; index += 1) {
      const first = current[index];
      const second = current[index + 1];
      next.push(
        { x: first.x * 0.75 + second.x * 0.25, y: first.y * 0.75 + second.y * 0.25 },
        { x: first.x * 0.25 + second.x * 0.75, y: first.y * 0.25 + second.y * 0.75 }
      );
    }
    next.push(current[current.length - 1]);
    current = next;
  }
  return current;
}

async function decodeWebpToPng(bytes) {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
    throw new Error("WebP images need a browser canvas. Convert the image to JPG or PNG first.");
  }
  let bitmap = null;
  let canvas = null;
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type: "image/webp" }));
    canvas = document.createElement("canvas");
    canvas.width = Math.max(1, bitmap.width);
    canvas.height = Math.max(1, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not decode this WebP image.");
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Could not convert this WebP image."))),
        "image/png"
      );
    });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap?.close?.();
    bitmap = null;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  }
}

async function embedEditorImage(pdfDoc, annotation, signal) {
  const bytes = await readAnnotationBytes(annotation.bytes ?? annotation.data ?? annotation.file);
  if (!bytes || bytes.byteLength === 0) {
    throw new Error("This image could not be read.");
  }
  assertNotAborted(signal);

  const format = detectImageFormat(
    { name: annotation.name ?? "", type: annotation.mimeType ?? "" },
    bytes
  );

  if (format === "heic" || isHeicBytes(bytes)) {
    throw new Error("HEIC/HEIF images are not supported. Convert the image to JPG or PNG.");
  }
  if (format === "png") return pdfDoc.embedPng(bytes);
  if (format === "jpeg") return pdfDoc.embedJpg(bytes);
  if (format === "webp") {
    const pngBytes = await decodeWebpToPng(bytes);
    assertNotAborted(signal);
    return pdfDoc.embedPng(pngBytes);
  }
  throw new Error("Unsupported image format. Use PNG, JPG, or WebP.");
}

function drawCheck(page, box, rot, { vx, vy, size, color, thickness, opacity }) {
  const half = size / 2;
  const vertices = [
    { x: vx - half * 0.76, y: vy + half * 0.05 },
    { x: vx - half * 0.20, y: vy - half * 0.58 },
    { x: vx + half * 0.82, y: vy + half * 0.70 }
  ];
  drawMappedLine(page, box, rot, vertices[0], vertices[1], { color, thickness, opacity });
  drawMappedLine(page, box, rot, vertices[1], vertices[2], { color, thickness, opacity });
}

function drawCross(page, box, rot, { vx, vy, size, color, thickness, opacity }) {
  const half = size / 2;
  const inset = half * 0.66;
  drawMappedLine(page, box, rot,
    { x: vx - inset, y: vy - inset },
    { x: vx + inset, y: vy + inset },
    { color, thickness, opacity });
  drawMappedLine(page, box, rot,
    { x: vx - inset, y: vy + inset },
    { x: vx + inset, y: vy - inset },
    { color, thickness, opacity });
}

function drawHighlight(page, viewer, annotation, rgb) {
  const { box, rot } = viewer;
  const { vx, vy } = resolveViewerPoint(viewer, annotation);
  const { width, height } = resolveViewerSize(viewer, annotation);
  const left = width < 0 ? vx + width : vx;
  const bottom = height < 0 ? vy + height : vy;
  const widthValue = Math.abs(width);
  const heightValue = Math.abs(height);
  if (widthValue <= 0 || heightValue <= 0) return;

  const corners = mapViewerPoints(box, rot, [
    { x: left, y: bottom },
    { x: left + widthValue, y: bottom },
    { x: left, y: bottom + heightValue },
    { x: left + widthValue, y: bottom + heightValue }
  ]);
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  page.drawRectangle({
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
    color: editorRgb(annotation.color, rgb, DEFAULT_HIGHLIGHT_COLOR),
    opacity: clamp(annotation.opacity ?? DEFAULT_HIGHLIGHT_OPACITY, 0.05, 1)
  });
}

function drawStroke(page, box, rot, annotation, rgb) {
  const points = Array.isArray(annotation.points)
    ? annotation.points
      .map((point) => ({ x: toFiniteNumber(point.x), y: toFiniteNumber(point.y) }))
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    : [];
  if (points.length < 2) return;

  const smoothed = smoothStrokePoints(points);
  const mapped = smoothed.map((point) => viewerToPdfPoint(box, rot, point.x, point.y, 0));
  const color = editorRgb(annotation.color, rgb);
  const thickness = clamp(annotation.strokeWidth ?? 2.5, MIN_STROKE_WIDTH, MAX_STROKE_WIDTH);
  const opacity = clamp(annotation.opacity ?? 1, 0.05, 1);

  for (let index = 0; index < mapped.length - 1; index += 1) {
    page.drawLine({
      start: mapped[index],
      end: mapped[index + 1],
      thickness,
      color,
      opacity,
      lineCap: 1
    });
  }
}

function drawTextAnnotation(page, viewer, annotation, plan, degrees, rgb) {
  const { vx, vy } = resolveViewerPoint(viewer, annotation);
  const size = clamp(annotation.fontSize ?? 16, MIN_FONT_SIZE, MAX_FONT_SIZE);
  const color = editorRgb(annotation.color, rgb);
  const opacity = clamp(annotation.opacity ?? 1, 0.05, 1);
  const lines = String(annotation.text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const lineHeight = size * 1.2;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;
    const runs = plan.splitRuns(line);
    if (!runs.length) continue;
    drawViewerRuns(
      page,
      runs,
      { vx, vy: vy - index * lineHeight, size, color, opacity, viewerAngle: 0 },
      degrees
    );
  }
}

async function drawImageAnnotation(page, viewer, annotation, pdfDoc, degrees, signal) {
  const { box, rot } = viewer;
  const { vx, vy } = resolveViewerPoint(viewer, annotation);
  const { width, height } = resolveViewerSize(viewer, annotation);
  if (!(width > 0) || !(height > 0)) {
    throw new Error("Image annotations need a positive width and height.");
  }
  const image = await embedEditorImage(pdfDoc, annotation, signal);
  assertNotAborted(signal);
  const point = viewerToPdfPoint(box, rot, vx, vy, 0);
  page.drawImage(image, {
    x: point.x,
    y: point.y,
    width,
    height,
    rotate: degrees((360 - rot) % 360),
    opacity: clamp(annotation.opacity ?? 1, 0.05, 1)
  });
}

function validateAnnotations(annotations, pageCount) {
  if (!Array.isArray(annotations) || annotations.length === 0) {
    throw new Error("Add at least one annotation before saving.");
  }

  const prepared = [];
  const textStrings = [];

  for (const raw of annotations) {
    const type = normalizedType(raw?.type);
    if (!type) {
      throw new Error(`Unsupported annotation type: ${raw?.type ?? "unknown"}.`);
    }
    const page = Math.floor(Number(raw.page));
    if (!Number.isInteger(page) || page < 1 || page > pageCount) {
      throw new Error(`Annotation page ${raw?.page ?? "?"} is outside this PDF (${pageCount} page${pageCount === 1 ? "" : "s"}).`);
    }

    if (type === "text") {
      const text = String(raw.text ?? "");
      if (!text.trim()) throw new Error("Text annotations need some text.");
      if (text.length > 4000) throw new Error("Text annotations must be 4,000 characters or fewer.");
      textStrings.push(text);
      prepared.push({ type, raw, page });
    } else if (type === "draw") {
      const points = Array.isArray(raw.points) ? raw.points : [];
      if (points.length < 2) {
        throw new Error("Freehand drawings need at least two points.");
      }
      prepared.push({ type, raw, page });
    } else if (type === "image") {
      prepared.push({ type, raw, page });
    } else {
      prepared.push({ type, raw, page });
    }
  }

  return { prepared, textStrings };
}

/**
 * Apply editor annotations to a PDF and return real PDF bytes.
 *
 * Coordinates are upright viewer-space points measured from the bottom-left of
 * the rendered page (the same coordinate space used by stamp.js). Set
 * `normalized: true` to supply 0..1 coordinates instead.
 */
export async function applyEditorAnnotations({ bytes, annotations, signal } = {}) {
  assertNotAborted(signal);

  if (!bytes || bytes.byteLength === 0) {
    throw new Error("This file is empty (0 bytes).");
  }

  const { PDFDocument, rgb, degrees } = await loadPdfLib();
  assertNotAborted(signal);

  let pdfDoc = null;
  try {
    try {
      pdfDoc = await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (error) {
      throw new Error(isEncryptedPdfError(error)
        ? "Encrypted PDFs are not supported yet."
        : "This file is corrupt or not a PDF.");
    }

    const pageCount = pdfDoc.getPageCount();
    const { prepared, textStrings } = validateAnnotations(annotations, pageCount);
    const plan = textStrings.length ? await prepareFontPlan(pdfDoc, textStrings) : null;
    assertNotAborted(signal);

    for (const entry of prepared) {
      assertNotAborted(signal);
      const page = pdfDoc.getPage(entry.page - 1);
      const viewer = getPageViewerBox(page);
      const { box, rot } = viewer;
      const raw = entry.raw;

      if (entry.type === "text") {
        drawTextAnnotation(page, viewer, raw, plan, degrees, rgb);
      } else if (entry.type === "check" || entry.type === "cross") {
        const { vx, vy } = resolveViewerPoint(viewer, raw);
        const size = clamp(raw.size ?? 22, 8, 96);
        const thickness = clamp(raw.thickness ?? Math.max(1.2, size * 0.1), 0.5, 12);
        const color = editorRgb(
          raw.color ?? (entry.type === "check" ? DEFAULT_CHECK_COLOR : DEFAULT_CROSS_COLOR),
          rgb,
          entry.type === "check" ? DEFAULT_CHECK_COLOR : DEFAULT_CROSS_COLOR
        );
        const geometry = { vx, vy, size, color, thickness, opacity: clamp(raw.opacity ?? 1, 0.05, 1) };
        if (entry.type === "check") {
          drawCheck(page, box, rot, geometry);
        } else {
          drawCross(page, box, rot, geometry);
        }
      } else if (entry.type === "highlight") {
        drawHighlight(page, viewer, raw, rgb);
      } else if (entry.type === "draw") {
        drawStroke(page, box, rot, raw, rgb);
      } else if (entry.type === "image") {
        await drawImageAnnotation(page, viewer, raw, pdfDoc, degrees, signal);
      }
    }

    assertNotAborted(signal);
    return await pdfDoc.save();
  } finally {
    // pdf-lib has no explicit destroy(); dropping the reference lets the
    // document (and its embedded images/fonts) be garbage collected.
    pdfDoc = null;
  }
}
