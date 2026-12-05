import { icon } from "../icons.js";
import { escapeHtml } from "../components.js";
import { loadPdfJs } from "../pdf/pdfjs.js";
import {
  EDITOR_MAX_FONT_SIZE,
  EDITOR_MIN_FONT_SIZE,
  applyEditorAnnotations,
  buildEditorTextMetrics,
  matchEditorFontSize,
  normalizeEditorHexColor
} from "../pdf/editor-engine.js";
import { detectImageFormat } from "../pdf/image-to-pdf.js";
import { openFile, saveFile } from "../../platform/platform.js";

const MAX_CANVAS_PIXELS = 6_000_000;
const MIN_ZOOM = 50;
const MAX_ZOOM = 250;
const MIN_FONT_SIZE = EDITOR_MIN_FONT_SIZE;
const MAX_FONT_SIZE = EDITOR_MAX_FONT_SIZE;
const MIN_STROKE_WIDTH = 1;
const MAX_STROKE_WIDTH = 12;
const ANNOTATION_MARGIN = 10;

const TOOL_OPTIONS = [
  { id: "Select", label: "Select / Move", icon: "drag" },
  { id: "Text", label: "Text", icon: "pen" },
  { id: "Check", label: "Checkmark", icon: "check" },
  { id: "Cross", label: "Cross", icon: "close" },
  { id: "Highlight", label: "Highlight", icon: "file" },
  { id: "Draw", label: "Draw", icon: "pen" }
];

const HIGHLIGHT_COLORS = [
  ["Yellow", "#facc15"],
  ["Green", "#4ade80"],
  ["Pink", "#f472b6"],
  ["Blue", "#60a5fa"]
];

const INK_SWATCHES = [
  ["Ink", "#1e293b"],
  ["Red", "#dc2626"],
  ["Blue", "#2563eb"],
  ["Green", "#16a34a"],
  ["Yellow", "#facc15"],
  ["Purple", "#7c3aed"]
];

export const EDITOR_TOOL_COLORS = {
  Text: "#1e293b",
  Draw: "#1e293b",
  Check: "#16a34a",
  Cross: "#dc2626",
  Highlight: "#facc15"
};

const session = {
  file: null,
  doc: null,
  loadingTask: null,
  loading: false,
  generation: 0,
  actions: null,
  boundRoot: null,
  pdfCanvas: null,
  overlayCanvas: null,
  pageRenderTask: null,
  pageRenderKey: "",
  viewerWidth: 0,
  viewerHeight: 0,
  displayScale: 1,
  overlayDpr: 1,
  drag: null,
  textPoint: null,
  textAnchor: null,
  editingAnnotationId: null,
  textForm: null,
  lastPoint: null,
  lastState: null,
  textMetrics: null,
  saveController: null,
  images: new Map()
};

let annotationSequence = 0;

const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, Number(value) || minimum));

function newAnnotationId() {
  annotationSequence += 1;
  return `editor-annotation-${Date.now().toString(36)}-${annotationSequence}`;
}

function toast(actions, message) {
  actions?.toast?.(message);
}

function revokePreview(annotation) {
  const url = annotation?.previewUrl;
  if (!url) return;
  session.images.delete(url);
  try {
    URL.revokeObjectURL?.(url);
  } catch {
    // The URL may already have been released.
  }
}

export function resetEditorState(state) {
  for (const annotation of state.editorAnnotations ?? []) revokePreview(annotation);
  for (const entry of state.editorHistory ?? []) {
    if (entry?.annotation) revokePreview(entry.annotation);
  }
  state.editorAnnotations = [];
  state.editorHistory = [];
  state.editorSelectedId = null;
  state.editorChanged = false;
}

function pushEditorHistory(state, entry) {
  const stack = state.editorHistory ?? (state.editorHistory = []);
  stack.push(entry);
  while (stack.length > 100) {
    const dropped = stack.shift();
    if (dropped?.annotation && !(state.editorAnnotations ?? []).includes(dropped.annotation)) {
      revokePreview(dropped.annotation);
    }
  }
}

export function hasEditorHistory(state) {
  return (state.editorHistory?.length ?? 0) > 0;
}

/** The colour the active tool paints with. */
export function editorColorForTool(state, tool) {
  const map = state.editorToolColors ?? {};
  return map[tool] ?? EDITOR_TOOL_COLORS[tool] ?? "#1e293b";
}

/**
 * Apply a colour to the active tool and to the selected annotation so the
 * change is visible on the page straight away.
 */
export function applyEditorColor(state, color, options = {}) {
  const value = normalizeEditorHexColor(color);
  if (!value) return null;
  const tool = options.tool ?? state.editorTool ?? "Text";
  const map = state.editorToolColors ?? (state.editorToolColors = {});
  map[tool] = value;
  const selected = (state.editorAnnotations ?? []).find(
    (annotation) => annotation.id === state.editorSelectedId
  );
  if (selected && selected.type !== "image") {
    selected.color = value;
    state.editorChanged = true;
  }
  return value;
}

/**
 * Apply a colour to the active tool and to the selected annotation so the
 * picked colour is used by new marks and shows on the current selection.
 */
export function applyEditorColorToSelection(state, color, tool) {
  const value = normalizeEditorHexColor(color);
  if (!value) return null;
  const activeTool = tool || state.editorTool || "Text";
  applyEditorColor(state, value, { tool: activeTool });
  const selected = (state.editorAnnotations ?? []).find(
    (annotation) => annotation.id === state.editorSelectedId
  );
  const selectedTool = toolForAnnotation(selected);
  if (selectedTool && selectedTool !== activeTool) {
    applyEditorColor(state, value, { tool: selectedTool });
  }
  return value;
}

/** Set the text size (8-36 pt) and remember whether it was auto-matched. */
export function setEditorFontSize(state, size, options = {}) {
  const value = clamp(Math.round(Number(size) * 2) / 2 || MIN_FONT_SIZE, MIN_FONT_SIZE, MAX_FONT_SIZE);
  state.editorFontSize = value;
  state.editorAutoFontSize = options.auto ? { size: value, matched: true } : null;
  return value;
}

/** Move the selected annotation by a small amount (viewer units = PDF points). */
export function nudgeSelectedEditorAnnotation(state, dx, dy) {
  const annotation = (state.editorAnnotations ?? []).find(
    (item) => item.id === state.editorSelectedId
  );
  if (!annotation) return false;
  const stack = state.editorHistory ?? (state.editorHistory = []);
  const last = stack[stack.length - 1];
  if (!(last && last.type === "move" && last.id === annotation.id)) {
    pushEditorHistory(state, {
      type: "move",
      id: annotation.id,
      before: cloneGeometry(annotation)
    });
  }
  translateAnnotation(annotation, cloneGeometry(annotation), dx, dy);
  state.editorChanged = true;
  return true;
}

/** Replace the wording of the selected text annotation. */
export function updateSelectedEditorText(state, text) {
  const annotation = (state.editorAnnotations ?? []).find(
    (item) => item.id === state.editorSelectedId
  );
  if (!annotation || annotation.type !== "text") return false;
  const value = String(text ?? "");
  if (!value.trim()) return false;
  annotation.text = value;
  state.editorChanged = true;
  return true;
}

/** Copy the selected annotation so it can be nudged into place. */
export function duplicateSelectedEditorAnnotation(state) {
  const list = state.editorAnnotations ?? [];
  const index = list.findIndex((annotation) => annotation.id === state.editorSelectedId);
  if (index < 0) return null;
  const source = list[index];
  const copy = { ...source, id: newAnnotationId() };
  if (copy.type === "draw") {
    copy.points = (copy.points ?? []).map((point) => ({ x: point.x + 4, y: point.y + 4 }));
  } else {
    copy.x = (copy.x ?? 0) + 4;
    copy.y = (copy.y ?? 0) + 4;
  }
  state.editorAnnotations = [...list.slice(0, index + 1), copy, ...list.slice(index + 1)];
  state.editorSelectedId = copy.id;
  state.editorChanged = true;
  pushEditorHistory(state, { type: "add", id: copy.id });
  return copy;
}

export function addEditorAnnotation(state, annotation) {
  const next = { ...annotation };
  if (!next.id) next.id = newAnnotationId();
  state.editorAnnotations = [...(state.editorAnnotations ?? []), next];
  state.editorSelectedId = next.id;
  state.editorChanged = true;
  pushEditorHistory(state, { type: "add", id: next.id });
  return next;
}

function applyAnnotationGeometry(annotation, geometry) {
  if (!annotation || !geometry) return;
  if (Array.isArray(geometry.points)) {
    annotation.points = geometry.points.map((point) => ({ x: point.x, y: point.y }));
    return;
  }
  annotation.x = geometry.x;
  annotation.y = geometry.y;
  if (geometry.width !== undefined) annotation.width = geometry.width;
  if (geometry.height !== undefined) annotation.height = geometry.height;
}

export function undoEditorAnnotation(state) {
  const stack = state.editorHistory ?? [];
  while (stack.length) {
    const entry = stack.pop();
    if (!entry) continue;
    if (entry.type === "add") {
      const list = state.editorAnnotations ?? [];
      const index = list.findIndex((annotation) => annotation.id === entry.id);
      if (index < 0) continue;
      const [removed] = list.splice(index, 1);
      revokePreview(removed);
      state.editorAnnotations = [...list];
      if (state.editorSelectedId === entry.id) state.editorSelectedId = null;
    } else if (entry.type === "delete") {
      const list = [...(state.editorAnnotations ?? [])];
      const index = Math.max(0, Math.min(entry.index ?? list.length, list.length));
      if (!entry.annotation) continue;
      list.splice(index, 0, entry.annotation);
      state.editorAnnotations = list;
      state.editorSelectedId = entry.annotation.id;
    } else if (entry.type === "move") {
      const annotation = (state.editorAnnotations ?? []).find((item) => item.id === entry.id);
      if (!annotation) continue;
      applyAnnotationGeometry(annotation, entry.before);
      state.editorSelectedId = entry.id;
    } else {
      continue;
    }
    state.editorChanged = (state.editorAnnotations?.length ?? 0) > 0;
    return entry;
  }
  return null;
}

export function deleteSelectedEditorAnnotation(state) {
  const id = state.editorSelectedId;
  const list = state.editorAnnotations ?? [];
  if (!id) return null;
  const index = list.findIndex((annotation) => annotation.id === id);
  if (index < 0) {
    state.editorSelectedId = null;
    return null;
  }
  const removed = list[index];
  state.editorAnnotations = list.filter((annotation) => annotation.id !== id);
  state.editorSelectedId = null;
  state.editorChanged = state.editorAnnotations.length > 0;
  // Keep the preview URL alive so Undo can restore the annotation intact.
  pushEditorHistory(state, { type: "delete", annotation: removed, index });
  return removed;
}

export function canSaveEditor(state) {
  return Boolean(state.editorFile) && (state.editorAnnotations?.length ?? 0) > 0 && !state.editorSaving;
}

function annotationLines(text) {
  return String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
}

function textBounds(annotation) {
  const size = clamp(annotation.fontSize ?? 16, MIN_FONT_SIZE, MAX_FONT_SIZE);
  const lines = annotationLines(annotation.text);
  const longest = lines.reduce((maximum, line) => Math.max(maximum, Array.from(line).length), 0);
  const width = Math.max(size * 0.6, longest * size * 0.56);
  const lineHeight = size * 1.2;
  const top = (annotation.y ?? 0) + size * 0.85;
  const bottom = (annotation.y ?? 0) - (lines.length - 1) * lineHeight - size * 0.25;
  return { x: annotation.x ?? 0, y: bottom, width, height: Math.max(size, top - bottom) };
}

function normalizeRect(annotation) {
  const width = Number(annotation.width) || 0;
  const height = Number(annotation.height) || 0;
  const x = Number(annotation.x) || 0;
  const y = Number(annotation.y) || 0;
  return {
    x: width < 0 ? x + width : x,
    y: height < 0 ? y + height : y,
    width: Math.abs(width),
    height: Math.abs(height)
  };
}

export function annotationBounds(annotation) {
  if (!annotation) return null;
  if (annotation.type === "text") return textBounds(annotation);
  if (annotation.type === "check" || annotation.type === "cross") {
    const size = clamp(annotation.size ?? 22, 8, 96);
    return {
      x: (annotation.x ?? 0) - size / 2,
      y: (annotation.y ?? 0) - size / 2,
      width: size,
      height: size
    };
  }
  if (annotation.type === "highlight" || annotation.type === "image") return normalizeRect(annotation);
  if (annotation.type === "draw") {
    const points = Array.isArray(annotation.points) ? annotation.points : [];
    if (!points.length) return null;
    const xs = points.map((point) => Number(point.x) || 0);
    const ys = points.map((point) => Number(point.y) || 0);
    const pad = clamp(annotation.strokeWidth ?? 2.5, MIN_STROKE_WIDTH, MAX_STROKE_WIDTH) / 2;
    const minX = Math.min(...xs) - pad;
    const minY = Math.min(...ys) - pad;
    return {
      x: minX,
      y: minY,
      width: Math.max(...xs) - minX + pad,
      height: Math.max(...ys) - minY + pad
    };
  }
  return null;
}

function hitTest(annotations, page, point, tolerance) {
  const list = annotations ?? [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const annotation = list[index];
    if (annotation.page !== page) continue;
    const bounds = annotationBounds(annotation);
    if (!bounds) continue;
    if (
      point.vx >= bounds.x - tolerance
      && point.vx <= bounds.x + bounds.width + tolerance
      && point.vy >= bounds.y - tolerance
      && point.vy <= bounds.y + bounds.height + tolerance
    ) {
      return annotation;
    }
  }
  return null;
}

function cloneGeometry(annotation) {
  if (annotation.type === "draw") {
    return { points: (annotation.points ?? []).map((point) => ({ x: point.x, y: point.y })) };
  }
  return {
    x: annotation.x,
    y: annotation.y,
    width: annotation.width,
    height: annotation.height
  };
}

function translateAnnotation(annotation, origin, dx, dy) {
  if (annotation.type === "draw") {
    annotation.points = (origin.points ?? []).map((point) => ({ x: point.x + dx, y: point.y + dy }));
    return;
  }
  annotation.x = (origin.x ?? 0) + dx;
  annotation.y = (origin.y ?? 0) + dy;
}

function sameGeometry(a, b) {
  if (!a || !b) return false;
  if (Array.isArray(a.points) || Array.isArray(b.points)) {
    const first = a.points ?? [];
    const second = b.points ?? [];
    if (first.length !== second.length) return false;
    return first.every((point, index) => (
      Math.abs(point.x - second[index].x) < 0.001 && Math.abs(point.y - second[index].y) < 0.001
    ));
  }
  return (
    Math.abs((a.x ?? 0) - (b.x ?? 0)) < 0.001
    && Math.abs((a.y ?? 0) - (b.y ?? 0)) < 0.001
    && Math.abs((a.width ?? 0) - (b.width ?? 0)) < 0.001
    && Math.abs((a.height ?? 0) - (b.height ?? 0)) < 0.001
  );
}

function hexToRgba(hex, alpha) {
  const clean = String(hex ?? "").replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return `rgba(250, 204, 21, ${alpha})`;
  return `rgba(${parseInt(clean.slice(0, 2), 16)}, ${parseInt(clean.slice(2, 4), 16)}, ${parseInt(clean.slice(4, 6), 16)}, ${alpha})`;
}

function cleanupPage(page) {
  if (!page) return;
  try {
    const result = page.cleanup();
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {
    // The page may already be released by a destroyed document.
  }
}

function stopPageRender() {
  if (session.pageRenderTask) {
    try {
      session.pageRenderTask.cancel();
    } catch {
      // The task may already have completed.
    }
    session.pageRenderTask = null;
  }
  if (session.pdfCanvas) {
    session.pdfCanvas.width = 0;
    session.pdfCanvas.height = 0;
    session.pdfCanvas = null;
  }
}

function clearOverlayCanvas() {
  const overlay = session.overlayCanvas;
  if (!overlay) return;
  overlay.width = 0;
  overlay.height = 0;
  session.overlayCanvas = null;
}

function destroySession() {
  session.generation += 1;
  session.loading = false;
  session.textMetrics = null;
  session.textAnchor = null;
  session.editingAnnotationId = null;
  session.textForm = null;
  if (session.saveController) {
    session.saveController.abort();
    session.saveController = null;
  }
  session.pageRenderKey = "";
  session.drag = null;
  session.textPoint = null;
  session.lastPoint = null;
  session.boundRoot = null;
  stopPageRender();
  clearOverlayCanvas();
  // Preview object URLs are owned by the annotations. They stay valid so a
  // user can return to the editor without losing unsaved image previews.
  session.images.clear();

  const loadingTask = session.loadingTask;
  session.loadingTask = null;
  session.doc = null;
  session.file = null;
  if (loadingTask) {
    try {
      loadingTask.destroy().catch(() => {});
    } catch {
      // The loading task may already have been destroyed.
    }
  }
}

function pointFromEvent(event, stage) {
  if (!stage || !session.viewerWidth || !session.viewerHeight) return null;
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    vx: ((event.clientX - rect.left) / rect.width) * session.viewerWidth,
    vy: session.viewerHeight - ((event.clientY - rect.top) / rect.height) * session.viewerHeight
  };
}

function getPreviewImage(url, state) {
  if (!url) return null;
  let image = session.images.get(url);
  if (!image) {
    image = new Image();
    image.onload = () => paintOverlay(session.lastState ?? state);
    image.onerror = () => {};
    image.src = url;
    session.images.set(url, image);
  }
  return image.complete && image.naturalWidth > 0 ? image : null;
}

function paintAnnotation(ctx, annotation, scale, viewerHeight, state) {
  const toScreen = (vx, vy) => ({ x: vx * scale, y: (viewerHeight - vy) * scale });

  if (annotation.type === "text") {
    const size = clamp(annotation.fontSize ?? 16, MIN_FONT_SIZE, MAX_FONT_SIZE);
    const lines = annotationLines(annotation.text);
    ctx.fillStyle = annotation.color ?? "#1e293b";
    ctx.textBaseline = "alphabetic";
    ctx.font = `${Math.max(7, size * scale)}px Inter, "Noto Sans Tamil", "Noto Sans", sans-serif`;
    const start = toScreen(annotation.x ?? 0, annotation.y ?? 0);
    const lineHeight = size * 1.2 * scale;
    lines.forEach((line, index) => {
      if (!line) return;
      ctx.fillText(line, start.x, start.y + index * lineHeight);
    });
    return;
  }

  if (annotation.type === "check" || annotation.type === "cross") {
    const size = clamp(annotation.size ?? 22, 8, 96);
    const center = toScreen(annotation.x ?? 0, annotation.y ?? 0);
    const half = (size * scale) / 2;
    ctx.strokeStyle = annotation.color ?? (annotation.type === "check" ? "#16a34a" : "#dc2626");
    ctx.lineWidth = Math.max(1.5, size * scale * 0.1);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (annotation.type === "check") {
      ctx.moveTo(center.x - half * 0.76, center.y - half * 0.05);
      ctx.lineTo(center.x - half * 0.2, center.y + half * 0.58);
      ctx.lineTo(center.x + half * 0.82, center.y - half * 0.7);
    } else {
      const inset = half * 0.66;
      ctx.moveTo(center.x - inset, center.y - inset);
      ctx.lineTo(center.x + inset, center.y + inset);
      ctx.moveTo(center.x - inset, center.y + inset);
      ctx.lineTo(center.x + inset, center.y - inset);
    }
    ctx.stroke();
    return;
  }

  if (annotation.type === "highlight") {
    const rect = normalizeRect(annotation);
    const screen = toScreen(rect.x, rect.y + rect.height);
    ctx.fillStyle = hexToRgba(annotation.color ?? "#facc15", annotation.opacity ?? 0.35);
    ctx.fillRect(screen.x, screen.y, rect.width * scale, rect.height * scale);
    return;
  }

  if (annotation.type === "draw") {
    const points = annotation.points ?? [];
    if (points.length < 2) return;
    ctx.strokeStyle = annotation.color ?? "#1e293b";
    ctx.lineWidth = Math.max(1, (annotation.strokeWidth ?? 2.5) * scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    const first = toScreen(points[0].x, points[0].y);
    ctx.moveTo(first.x, first.y);
    for (let index = 1; index < points.length; index += 1) {
      const point = toScreen(points[index].x, points[index].y);
      ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
    return;
  }

  if (annotation.type === "image") {
    const rect = normalizeRect(annotation);
    const image = getPreviewImage(annotation.previewUrl, state);
    if (!image) return;
    const screen = toScreen(rect.x, rect.y + rect.height);
    ctx.drawImage(image, screen.x, screen.y, rect.width * scale, rect.height * scale);
  }
}

function paintSelection(ctx, annotation, scale, viewerHeight) {
  const bounds = annotationBounds(annotation);
  if (!bounds) return;
  const x = bounds.x * scale;
  const y = (viewerHeight - bounds.y - bounds.height) * scale;
  ctx.save();
  ctx.strokeStyle = "#ff6b3d";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(x, y, bounds.width * scale, bounds.height * scale);
  ctx.restore();
}

export function paintOverlay(state) {
  session.lastState = state;
  const overlay = session.overlayCanvas;
  if (!overlay || !overlay.width) return;
  const context = overlay.getContext("2d");
  if (!context) return;

  const dpr = session.overlayDpr || 1;
  const scale = session.displayScale || 1;
  const viewerHeight = session.viewerHeight || 1;

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, overlay.width, overlay.height);
  context.setTransform(dpr, 0, 0, dpr, 0, 0);

  for (const annotation of state.editorAnnotations ?? []) {
    if (annotation.page !== state.editorPage) continue;
    paintAnnotation(context, annotation, scale, viewerHeight, state);
  }

  const drag = session.drag;
  if (drag?.mode === "highlight") {
    const start = drag.start;
    const current = drag.current;
    const x = Math.min(start.vx, current.vx);
    const y = Math.min(start.vy, current.vy);
    const width = Math.abs(current.vx - start.vx);
    const height = Math.abs(current.vy - start.vy);
    context.fillStyle = hexToRgba(editorColorForTool(state, "Highlight"), 0.35);
    context.fillRect(x * scale, (viewerHeight - y - height) * scale, width * scale, height * scale);
  } else if (drag?.mode === "draw") {
    const points = drag.points;
    if (points.length > 1) {
      context.strokeStyle = editorColorForTool(state, "Draw");
      context.lineWidth = Math.max(1, (state.editorStrokeWidth ?? 2.5) * scale);
      context.lineCap = "round";
      context.lineJoin = "round";
      context.beginPath();
      context.moveTo(points[0].vx * scale, (viewerHeight - points[0].vy) * scale);
      for (let index = 1; index < points.length; index += 1) {
        context.lineTo(points[index].vx * scale, (viewerHeight - points[index].vy) * scale);
      }
      context.stroke();
    }
  }

  const selected = (state.editorAnnotations ?? []).find((annotation) => annotation.id === state.editorSelectedId);
  if (selected && selected.page === state.editorPage) {
    paintSelection(context, selected, scale, viewerHeight);
  }
}

function updateEditorControls(root, state) {
  const deleteButton = root.querySelector('[data-editor-action="delete"]');
  if (deleteButton) deleteButton.disabled = !state.editorSelectedId;
  const undoButton = root.querySelector('[data-editor-action="undo"]');
  if (undoButton) undoButton.disabled = !hasEditorHistory(state);

  const selected = selectedEditorAnnotation(state);
  const bar = root.querySelector("[data-editor-selection-bar]");
  if (bar) {
    bar.hidden = !selected;
    if (selected) {
      const label = bar.querySelector("[data-editor-selection-label]");
      if (label) label.textContent = annotationLabel(selected);
      const sizeBox = bar.querySelector("[data-editor-selection-size]");
      const sizeValue = bar.querySelector("[data-editor-selection-size-value]");
      const sizeStep = annotationSizeStep(selected);
      if (sizeBox) sizeBox.hidden = !sizeStep;
      if (sizeValue) sizeValue.textContent = sizeStep ? `${annotationSize(selected)} pt` : "";
      const editButton = bar.querySelector('[data-editor-action="edit-text"]');
      if (editButton) editButton.hidden = selected.type !== "text";
      const duplicateButton = bar.querySelector('[data-editor-action="duplicate"]');
      if (duplicateButton) duplicateButton.hidden = selected.type === "image";
      const tool = toolForAnnotation(selected);
      const colorInput = bar.querySelector("[data-editor-selection-color]");
      if (colorInput && tool) {
        const color = editorColorForTool(state, tool);
        if (colorInput.value !== color) colorInput.value = color;
      }
    }
  }

  const sizeInput = root.querySelector("[data-editor-font-size]");
  if (sizeInput) {
    const size = String(state.editorFontSize ?? 16);
    if (sizeInput.value !== size) sizeInput.value = size;
  }
  const autoBadge = root.querySelector("[data-editor-auto-badge-props]");
  if (autoBadge) {
    const auto = state.editorAutoFontSize;
    const matched = Boolean(auto?.matched);
    autoBadge.hidden = !matched;
    autoBadge.textContent = matched ? `Auto: ${auto.size} pt` : "";
  }
}

function annotationLabel(annotation) {
  if (!annotation) return "";
  if (annotation.type === "text") return "Text";
  if (annotation.type === "check") return "Checkmark";
  if (annotation.type === "cross") return "Cross";
  if (annotation.type === "highlight") return "Highlight";
  if (annotation.type === "draw") return "Drawing";
  if (annotation.type === "image") return "Image";
  return "Object";
}

function annotationSize(annotation) {
  if (!annotation) return 0;
  if (annotation.type === "text") return Math.round((annotation.fontSize ?? 16) * 2) / 2;
  if (annotation.type === "check" || annotation.type === "cross") return Math.round(annotation.size ?? 22);
  if (annotation.type === "draw") return Math.round((annotation.strokeWidth ?? 2.5) * 2) / 2;
  return 0;
}

function annotationSizeStep(annotation) {
  if (!annotation) return 0;
  if (annotation.type === "text") return 1;
  if (annotation.type === "check" || annotation.type === "cross") return 2;
  if (annotation.type === "draw") return 0.5;
  return 0;
}

function updateEditorFooter(root, state) {
  const footer = root.querySelector(".editor-footer");
  if (!footer) return;
  const count = state.editorAnnotations?.length ?? 0;
  const label = footer.querySelector("p");
  if (label) {
    label.textContent = count
      ? `${count} annotation${count === 1 ? "" : "s"} · changes are saved into a new PDF.`
      : "Pick a tool and tap the page. Nothing leaves this device.";
  }
  const saveButton = footer.querySelector('[data-editor-action="save"]');
  if (saveButton) saveButton.disabled = !canSaveEditor(state);

  const topbarSave = document.querySelector('[data-action="save-editor"]');
  if (topbarSave) topbarSave.disabled = !canSaveEditor(state);

  const title = document.querySelector(".topbar-title");
  if (title) {
    const dot = title.querySelector("[data-editor-dirty]");
    if (state.editorChanged && !dot) {
      const marker = document.createElement("span");
      marker.dataset.editorDirty = "";
      marker.style.color = "var(--accent)";
      marker.textContent = " ●";
      title.append(marker);
    } else if (!state.editorChanged && dot) {
      dot.remove();
    }
  }
}

// Annotation-only changes repaint the overlay instead of rebuilding the
// screen, which keeps the rendered PDF page and its scroll position intact.
function refreshAnnotations(state, root) {
  updateEditorControls(root, state);
  updateEditorFooter(root, state);
  paintOverlay(state);
}

/** Build the draft that drives the floating inline text editor. */
function textFormDraft(state, options = {}) {
  const annotation = options.annotation ?? null;
  const tool = annotation ? "Text" : state.editorTool ?? "Text";
  return {
    open: true,
    editingId: annotation?.id ?? "",
    text: annotation?.text ?? "",
    size: clamp(annotation?.fontSize ?? state.editorFontSize ?? 16, MIN_FONT_SIZE, MAX_FONT_SIZE),
    color: annotation?.color ?? editorColorForTool(state, tool),
    anchor: options.anchor ?? session.textAnchor ?? null,
    auto: state.editorAutoFontSize ?? null
  };
}

/** Write a draft into the inline editor markup. */
function applyTextFormDraft(form, draft, label) {
  if (!form || !draft) return;
  const textInput = form.querySelector('[name="text"]');
  const sizeInput = form.querySelector('input[name="size"]');
  const colorInput = form.querySelector('input[name="color"]');
  const submitButton = form.querySelector('button[type="submit"]');
  const badge = form.querySelector("[data-editor-auto-badge]");
  form.dataset.editingId = draft.editingId ?? "";
  if (sizeInput) sizeInput.value = String(draft.size);
  if (colorInput) colorInput.value = draft.color;
  if (textInput) {
    textInput.value = draft.text ?? "";
    textInput.style.color = draft.color;
  }
  if (submitButton) submitButton.textContent = label;
  if (badge) {
    const matched = Boolean(draft.auto?.matched) && !draft.editingId;
    badge.hidden = !matched;
    badge.textContent = matched ? `Auto: ${draft.auto.size} pt` : "";
  }
}

/** True on the phone layout, where the inline editor docks to the bottom. */
function isCompactEditorLayout() {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(max-width: 699px)").matches;
}

/** Place the inline editor next to the point that was clicked. */
function positionTextForm(form, anchor) {
  if (!form || !anchor) return;
  if (isCompactEditorLayout()) {
    form.style.left = "";
    form.style.top = "";
    return;
  }
  const width = form.offsetWidth || 280;
  const height = form.offsetHeight || 190;
  const left = Math.min(Math.max(8, anchor.x - 16), Math.max(8, window.innerWidth - width - 8));
  const top = Math.min(Math.max(8, anchor.y - 12), Math.max(8, window.innerHeight - height - 8));
  form.style.left = `${Math.round(left)}px`;
  form.style.top = `${Math.round(top)}px`;
}

function showTextForm(root, state, options = {}) {
  const form = root.querySelector("[data-editor-text-form]");
  if (!form) return;
  const annotation = options.annotation ?? null;
  const draft = textFormDraft(state, options);
  session.textForm = draft;
  applyTextFormDraft(form, draft, annotation ? "Update text" : "Add text");
  form.hidden = false;
  positionTextForm(form, draft.anchor);
  const textInput = form.querySelector('[name="text"]');
  if (textInput) {
    window.setTimeout(() => textInput.focus({ preventScroll: true }), 0);
  }
}

function hideTextForm(root) {
  const form = root.querySelector("[data-editor-text-form]");
  if (form) {
    form.hidden = true;
    form.dataset.editingId = "";
  }
  session.textForm = null;
  session.textPoint = null;
  session.textAnchor = null;
  session.editingAnnotationId = null;
}

/** Open the inline editor for an existing text annotation. */
function openTextFormForAnnotation(state, root, annotation) {
  session.editingAnnotationId = annotation.id;
  session.textPoint = { vx: annotation.x ?? 0, vy: annotation.y ?? 0 };
  session.textAnchor = annotationScreenPosition(annotation);
  showTextForm(root, state, { annotation });
}

/** Screen position of an annotation, used to anchor the inline editor. */
function annotationScreenPosition(annotation) {
  const bounds = annotationBounds(annotation);
  const stage = document.querySelector("[data-editor-stage]");
  if (!bounds || !stage) return null;
  const rect = stage.getBoundingClientRect();
  const scale = session.displayScale || 1;
  const viewerHeight = session.viewerHeight || 1;
  return {
    x: rect.left + bounds.x * scale,
    y: rect.top + (viewerHeight - bounds.y - bounds.height) * scale
  };
}

async function addImageAnnotation(state, actions, root) {
  try {
    const file = await openFile("image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.heic,.heif");
    if (!file) {
      toast(actions, "No image selected");
      return;
    }
    const header = new Uint8Array(await file.slice(0, 32).arrayBuffer());
    const format = detectImageFormat(file, header);
    if (format === "heic") {
      toast(actions, "HEIC/HEIF images are not supported. Convert the image to JPG or PNG.");
      return;
    }
    if (format === "unknown") {
      toast(actions, "Unsupported image format. Use PNG, JPG, or WebP.");
      return;
    }

    let dimensions = null;
    if (typeof createImageBitmap === "function") {
      let bitmap = null;
      try {
        bitmap = await createImageBitmap(file);
        dimensions = { width: bitmap.width, height: bitmap.height };
      } catch {
        dimensions = null;
      } finally {
        bitmap?.close?.();
        bitmap = null;
      }
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const viewerWidth = session.viewerWidth || 600;
    const viewerHeight = session.viewerHeight || 800;
    const aspect = dimensions?.width && dimensions?.height
      ? dimensions.width / dimensions.height
      : 4 / 3;
    const maxWidth = Math.max(60, Math.min(260, viewerWidth * 0.5));
    const maxHeight = Math.max(60, Math.min(260, viewerHeight * 0.5));
    let width = maxWidth;
    let height = width / aspect;
    if (height > maxHeight) {
      height = maxHeight;
      width = height * aspect;
    }

    const anchor = session.lastPoint?.page === state.editorPage
      ? session.lastPoint
      : { vx: viewerWidth / 2, vy: viewerHeight / 2 };
    const previewUrl = URL.createObjectURL(new Blob([bytes], { type: file.type || `image/${format}` }));
    const annotation = addEditorAnnotation(state, {
      type: "image",
      page: state.editorPage,
      x: anchor.vx - width / 2,
      y: anchor.vy - height / 2,
      width,
      height,
      bytes,
      mimeType: file.type || `image/${format}`,
      name: file.name,
      previewUrl
    });
    annotation.previewUrl = previewUrl;
    refreshAnnotations(state, root);
  } catch (error) {
    toast(actions, error?.message || "Could not add this image.");
  }
}

export async function saveEditorDocument(state, actions) {
  if (!state.editorFile) {
    toast(actions, "Open a PDF first.");
    return;
  }
  if (!(state.editorAnnotations?.length > 0)) {
    toast(actions, "Add at least one annotation before saving.");
    return;
  }
  if (state.editorSaving) return;

  state.editorSaving = true;
  actions.render();

  const controller = new AbortController();
  session.saveController = controller;
  let bytes = null;
  try {
    bytes = new Uint8Array(await state.editorFile.arrayBuffer());
    const output = await applyEditorAnnotations({
      bytes,
      annotations: state.editorAnnotations,
      signal: controller.signal
    });
    if (session.saveController === controller) session.saveController = null;
    const base = String(state.editorBaseName || state.fileName || state.editorFile.name || "Document")
      .replace(/\.pdf$/i, "");
    const name = `${base} - edited.pdf`;
    const saved = await saveFile(output, name);
    if (!saved.saved) throw new Error("Save is unavailable in this browser.");

    resetEditorState(state);
    state.editorSaving = false;
    state.editorLoading = false;
    state.fileName = name;
    state.editorBaseName = base.replace(/ - edited$/i, "");
    try {
      state.editorFile = new File([output], name, { type: "application/pdf" });
      state.pdfFile = state.editorFile;
    } catch {
      // Keep the original file reference when the browser cannot build a File.
    }
    toast(actions, `Saved ${saved.name}`);
  } catch (error) {
    if (error?.name !== "AbortError") {
      toast(actions, error?.message || "Could not save the edited PDF.");
    }
  } finally {
    if (session.saveController === controller) session.saveController = null;
    bytes = null;
    state.editorSaving = false;
    actions.render();
  }
}

function toolForAnnotation(annotation) {
  if (!annotation) return null;
  if (annotation.type === "text") return "Text";
  if (annotation.type === "check") return "Check";
  if (annotation.type === "cross") return "Cross";
  if (annotation.type === "highlight") return "Highlight";
  if (annotation.type === "draw") return "Draw";
  return null;
}

function selectedEditorAnnotation(state) {
  return (state.editorAnnotations ?? []).find(
    (annotation) => annotation.id === state.editorSelectedId
  ) ?? null;
}

/** Apply a colour to the active tool and the selected annotation, then repaint. */
function applyEditorColorToScreen(state, root, color, tool) {
  const value = applyEditorColorToSelection(state, color, tool);
  if (!value) return null;
  if (session.textForm?.open) {
    session.textForm.color = value;
    const form = root.querySelector("[data-editor-text-form]");
    const formColor = form?.querySelector('input[name="color"]');
    const formText = form?.querySelector('[name="text"]');
    if (formColor && formColor.value !== value) formColor.value = value;
    if (formText) formText.style.color = value;
  }
  syncColorInputs(root, state);
  updateEditorControls(root, state);
  updateEditorFooter(root, state);
  paintOverlay(state);
  return value;
}

/** Keep every colour control in sync without rebuilding the screen. */
function syncColorInputs(root, state) {
  const tool = state.editorTool ?? "Text";
  const active = editorColorForTool(state, tool);
  const propsColor = root.querySelector("[data-editor-color]");
  if (propsColor && propsColor.value !== active) propsColor.value = active;
  const highlightColor = root.querySelector("[data-editor-highlight-color]");
  const highlightActive = editorColorForTool(state, "Highlight");
  if (highlightColor && highlightColor.value !== highlightActive) {
    highlightColor.value = highlightActive;
  }
  const selection = selectedEditorAnnotation(state);
  const selectionTool = toolForAnnotation(selection);
  const selectionColor = selection?.color ?? (selectionTool ? editorColorForTool(state, selectionTool) : active);
  for (const swatch of root.querySelectorAll(".editor-props [data-editor-action^='color:']")) {
    const value = swatch.dataset.editorAction.slice("color:".length);
    swatch.setAttribute("aria-pressed", value.toLowerCase() === active.toLowerCase() ? "true" : "false");
  }
  for (const swatch of root.querySelectorAll("[data-editor-selection-bar] [data-editor-action^='color:']")) {
    const value = swatch.dataset.editorAction.slice("color:".length);
    swatch.setAttribute("aria-pressed", value.toLowerCase() === selectionColor.toLowerCase() ? "true" : "false");
  }
  for (const swatch of root.querySelectorAll("[data-editor-action^='highlight-color:']")) {
    const value = swatch.dataset.editorAction.slice("highlight-color:".length);
    swatch.setAttribute(
      "aria-pressed",
      value.toLowerCase() === highlightActive.toLowerCase() ? "true" : "false"
    );
  }
  const selectionInput = root.querySelector("[data-editor-selection-color]");
  if (selectionInput && selectionInput.value !== selectionColor) selectionInput.value = selectionColor;
  const form = root.querySelector("[data-editor-text-form]");
  const formColor = form?.querySelector('input[name="color"]');
  const formText = form?.querySelector('[name="text"]');
  const textActive = session.textForm?.color ?? editorColorForTool(state, "Text");
  if (formColor && !form.hidden && formColor.value !== textActive) formColor.value = textActive;
  if (formText && !form.hidden) formText.style.color = textActive;
}

function adjustSelectedSize(state, root, delta) {
  const annotation = selectedEditorAnnotation(state);
  if (!annotation) return false;
  if (annotation.type === "text") {
    const size = setEditorFontSize(state, (annotation.fontSize ?? 16) + delta);
    annotation.fontSize = size;
  } else if (annotation.type === "check" || annotation.type === "cross") {
    annotation.size = clamp((annotation.size ?? 22) + delta * 2, 8, 96);
  } else if (annotation.type === "draw") {
    annotation.strokeWidth = clamp((annotation.strokeWidth ?? 2.5) + delta * 0.5, MIN_STROKE_WIDTH, MAX_STROKE_WIDTH);
  } else {
    return false;
  }
  state.editorChanged = true;
  refreshAnnotations(state, root);
  return true;
}

function handleEditorAction(action, state, actions, root) {
  if (!action) return;
  const [name, value] = action.split(":");

  if (name === "tool") {
    state.editorTool = value;
    if (value !== "Select") state.editorSelectedId = null;
    actions.render();
    return;
  }
  if (name === "color") {
    applyEditorColorToScreen(state, root, value, state.editorTool ?? "Text");
    return;
  }
  if (name === "highlight-color") {
    state.editorTool = "Highlight";
    applyEditorColorToScreen(state, root, value, "Highlight");
    return;
  }
  if (name === "size-up") {
    adjustSelectedSize(state, root, 1);
    return;
  }
  if (name === "size-down") {
    adjustSelectedSize(state, root, -1);
    return;
  }
  if (name === "tool-size-up") {
    setEditorFontSize(state, (state.editorFontSize ?? 16) + 1);
    updateEditorControls(root, state);
    refreshAnnotations(state, root);
    return;
  }
  if (name === "tool-size-down") {
    setEditorFontSize(state, (state.editorFontSize ?? 16) - 1);
    updateEditorControls(root, state);
    refreshAnnotations(state, root);
    return;
  }
  if (name === "edit-text") {
    const annotation = selectedEditorAnnotation(state);
    if (!annotation || annotation.type !== "text") return;
    openTextFormForAnnotation(state, root, annotation);
    return;
  }
  if (name === "duplicate") {
    const copy = duplicateSelectedEditorAnnotation(state);
    if (copy) refreshAnnotations(state, root);
    return;
  }
  if (name === "undo") {
    const removed = undoEditorAnnotation(state);
    if (removed) refreshAnnotations(state, root);
    return;
  }
  if (name === "delete") {
    const removed = deleteSelectedEditorAnnotation(state);
    if (removed) refreshAnnotations(state, root);
    return;
  }
  if (name === "page-prev") {
    state.editorPage = Math.max(1, (state.editorPage ?? 1) - 1);
    state.editorSelectedId = null;
    actions.render();
    return;
  }
  if (name === "page-next") {
    state.editorPage = Math.min(state.editorPageCount || 1, (state.editorPage ?? 1) + 1);
    state.editorSelectedId = null;
    actions.render();
    return;
  }
  if (name === "zoom-in") {
    state.editorZoom = clamp((state.editorZoom ?? 100) + 10, MIN_ZOOM, MAX_ZOOM);
    actions.render();
    return;
  }
  if (name === "zoom-out") {
    state.editorZoom = clamp((state.editorZoom ?? 100) - 10, MIN_ZOOM, MAX_ZOOM);
    actions.render();
    return;
  }
  if (name === "image") {
    void addImageAnnotation(state, actions, root);
    return;
  }
  if (name === "cancel-text") {
    hideTextForm(root);
    return;
  }
  if (name === "save") {
    void saveEditorDocument(state, actions);
  }
}

function updateDrag(state, root, point) {
  const drag = session.drag;
  if (!drag || !point) return;
  if (drag.mode === "highlight") {
    drag.current = point;
  } else if (drag.mode === "draw") {
    const last = drag.points[drag.points.length - 1];
    const minimum = 1 / Math.max(1, session.displayScale || 1);
    if (Math.hypot(point.vx - last.vx, point.vy - last.vy) >= minimum && drag.points.length < 5000) {
      drag.points.push(point);
    }
  } else if (drag.mode === "move") {
    const annotation = (state.editorAnnotations ?? []).find((item) => item.id === drag.id);
    if (!annotation) return;
    translateAnnotation(
      annotation,
      drag.origin,
      point.vx - drag.start.vx,
      point.vy - drag.start.vy
    );
    state.editorChanged = true;
  }
  paintOverlay(state);
}

function finishDrag(state, actions, root, cancelled = false) {
  const drag = session.drag;
  if (!drag) return;
  session.drag = null;

  if (cancelled) {
    if (drag.mode === "move") {
      const annotation = (state.editorAnnotations ?? []).find((item) => item.id === drag.id);
      if (annotation) translateAnnotation(annotation, drag.origin, 0, 0);
    }
    paintOverlay(state);
    return;
  }

  if (drag.mode === "highlight") {
    const width = Math.abs(drag.current.vx - drag.start.vx);
    const height = Math.abs(drag.current.vy - drag.start.vy);
    const minimum = 4 / Math.max(1, session.displayScale || 1);
    if (width >= minimum && height >= minimum) {
      addEditorAnnotation(state, {
        type: "highlight",
        page: state.editorPage,
        x: Math.min(drag.start.vx, drag.current.vx),
        y: Math.min(drag.start.vy, drag.current.vy),
        width,
        height,
        color: editorColorForTool(state, "Highlight"),
        opacity: 0.35
      });
      refreshAnnotations(state, root);
      return;
    }
  } else if (drag.mode === "draw") {
    if (drag.points.length >= 2) {
      addEditorAnnotation(state, {
        type: "draw",
        page: state.editorPage,
        points: drag.points.map((point) => ({ x: point.vx, y: point.vy })),
        strokeWidth: clamp(state.editorStrokeWidth ?? 2.5, MIN_STROKE_WIDTH, MAX_STROKE_WIDTH),
        color: editorColorForTool(state, "Draw")
      });
      refreshAnnotations(state, root);
      return;
    }
  } else if (drag.mode === "move") {
    const annotation = (state.editorAnnotations ?? []).find((item) => item.id === drag.id);
    if (annotation) {
      if (!sameGeometry(drag.origin, cloneGeometry(annotation))) {
        pushEditorHistory(state, {
          type: "move",
          id: drag.id,
          before: drag.origin
        });
        state.editorChanged = true;
      }
    }
    updateEditorControls(root, state);
    paintOverlay(state);
    return;
  }

  updateEditorControls(root, state);
  paintOverlay(state);
}

function attachEditorEvents(root, state, actions) {
  if (session.boundRoot === root) return;
  session.boundRoot = root;

  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-editor-action]");
    if (!target || !root.contains(target) || target.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    handleEditorAction(target.dataset.editorAction, state, actions, root);
  });

  root.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-editor-text-form]");
    if (!form) return;
    event.preventDefault();
    event.stopPropagation();
    const data = new FormData(form);
    const text = String(data.get("text") ?? "");
    if (!text.trim()) {
      form.querySelector('[name="text"]')?.focus();
      return;
    }
    const fontSize = setEditorFontSize(state, data.get("size") ?? state.editorFontSize ?? 16);
    const color = normalizeEditorHexColor(data.get("color")) ?? editorColorForTool(state, "Text");
    const editingId = form.dataset.editingId || session.editingAnnotationId || "";

    if (editingId) {
      const annotation = (state.editorAnnotations ?? []).find((item) => item.id === editingId);
      if (annotation && annotation.type === "text") {
        state.editorSelectedId = annotation.id;
        updateSelectedEditorText(state, text);
        annotation.fontSize = fontSize;
        annotation.color = color;
        state.editorChanged = true;
      }
      hideTextForm(root);
      refreshAnnotations(state, root);
      return;
    }

    const point = session.textPoint ?? {
      vx: (session.viewerWidth || 600) / 2,
      vy: (session.viewerHeight || 800) / 2
    };
    applyEditorColor(state, color, { tool: "Text" });
    addEditorAnnotation(state, {
      type: "text",
      page: state.editorPage,
      x: point.vx,
      y: point.vy,
      text,
      fontSize,
      color
    });
    hideTextForm(root);
    refreshAnnotations(state, root);
  });

  root.addEventListener("keydown", (event) => {
    const form = event.target.closest("[data-editor-text-form]");
    if (!form || form.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hideTextForm(root);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      form.requestSubmit?.();
    }
  });

  root.addEventListener("input", (event) => {
    const input = event.target;
    if (input.closest?.("[data-editor-text-form]") && session.textForm) {
      if (input.matches('[name="text"]')) session.textForm.text = input.value;
      else if (input.matches('[name="size"]')) session.textForm.size = Number(input.value);
      else if (input.matches('[name="color"]')) {
        applyEditorColorToScreen(state, root, input.value, "Text");
      }
      return;
    }
    if (input.matches("[data-editor-color]")) {
      applyEditorColorToScreen(state, root, input.value, state.editorTool ?? "Text");
    } else if (input.matches("[data-editor-highlight-color]")) {
      applyEditorColorToScreen(state, root, input.value, "Highlight");
    } else if (input.matches("[data-editor-selection-color]")) {
      applyEditorColorToScreen(state, root, input.value, state.editorTool ?? "Text");
    } else if (input.matches("[data-editor-font-size]")) {
      setEditorFontSize(state, input.value);
      updateEditorControls(root, state);
    }
  });

  root.addEventListener("change", (event) => {
    const input = event.target;
    if (input.matches("[data-editor-font-size]")) {
      setEditorFontSize(state, input.value);
      updateEditorControls(root, state);
    } else if (input.matches("[data-editor-stroke-width]")) {
      state.editorStrokeWidth = clamp(input.value, MIN_STROKE_WIDTH, MAX_STROKE_WIDTH);
    } else if (input.closest?.("[data-editor-text-form]") && input.matches('[name="color"]')) {
      applyEditorColorToScreen(state, root, input.value, "Text");
    } else if (input.matches("[data-editor-color]")) {
      applyEditorColorToScreen(state, root, input.value, state.editorTool ?? "Text");
    } else if (input.matches("[data-editor-highlight-color]")) {
      applyEditorColorToScreen(state, root, input.value, "Highlight");
    } else if (input.matches("[data-editor-selection-color]")) {
      applyEditorColorToScreen(state, root, input.value, state.editorTool ?? "Text");
    }
  });

  root.addEventListener("dblclick", (event) => {
    const stage = event.target.closest("[data-editor-stage]");
    if (!stage) return;
    const point = pointFromEvent(event, stage);
    if (!point) return;
    const tolerance = ANNOTATION_MARGIN / Math.max(1, session.displayScale || 1);
    const hit = hitTest(state.editorAnnotations, state.editorPage, point, tolerance);
    if (!hit || hit.type !== "text") return;
    event.preventDefault();
    state.editorSelectedId = hit.id;
    updateEditorControls(root, state);
    openTextFormForAnnotation(state, root, hit);
  });

  root.addEventListener("pointerdown", (event) => {
    if (!session.doc || !session.overlayCanvas) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const stage = event.target.closest("[data-editor-stage]");
    if (!stage) return;
    if (event.target.closest("form, button, input, label, a")) return;

    const point = pointFromEvent(event, stage);
    if (!point) return;
    session.lastPoint = { ...point, page: state.editorPage };
    const tool = state.editorTool ?? "Select";
    const tolerance = ANNOTATION_MARGIN / Math.max(1, session.displayScale || 1);
    const hit = hitTest(state.editorAnnotations, state.editorPage, point, tolerance);

    // Clicking an existing annotation always selects it, whatever tool is active.
    if (hit) {
      event.preventDefault();
      state.editorSelectedId = hit.id;
      try {
        stage.setPointerCapture?.(event.pointerId);
      } catch {
        // Pointer capture is best-effort.
      }
      session.drag = {
        mode: "move",
        id: hit.id,
        start: point,
        origin: cloneGeometry(hit),
        pointerId: event.pointerId
      };
      updateEditorControls(root, state);
      paintOverlay(state);
      return;
    }

    if (tool === "Text") {
      session.textPoint = point;
      session.textAnchor = { x: event.clientX, y: event.clientY };
      session.editingAnnotationId = null;
      const match = matchEditorFontSize(session.textMetrics, point);
      setEditorFontSize(state, match.size, { auto: match.matched });
      showTextForm(root, state, { anchor: session.textAnchor });
      updateEditorControls(root, state);
      paintOverlay(state);
      return;
    }

    if (tool === "Check" || tool === "Cross") {
      addEditorAnnotation(state, {
        type: tool === "Check" ? "check" : "cross",
        page: state.editorPage,
        x: point.vx,
        y: point.vy,
        size: 24,
        color: editorColorForTool(state, tool)
      });
      refreshAnnotations(state, root);
      return;
    }

    if (tool === "Highlight" || tool === "Draw" || tool === "Select") {
      event.preventDefault();
      try {
        stage.setPointerCapture?.(event.pointerId);
      } catch {
        // Pointer capture is best-effort.
      }

      if (tool === "Highlight") {
        session.drag = { mode: "highlight", start: point, current: point, pointerId: event.pointerId };
        paintOverlay(state);
      } else if (tool === "Draw") {
        session.drag = { mode: "draw", points: [point], pointerId: event.pointerId };
        paintOverlay(state);
      } else {
        state.editorSelectedId = null;
        updateEditorControls(root, state);
        paintOverlay(state);
      }
    }
  });

  root.addEventListener("pointermove", (event) => {
    const drag = session.drag;
    if (!drag) return;
    if (drag.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
    const stage = root.querySelector("[data-editor-stage]");
    const point = pointFromEvent(event, stage);
    if (!point) return;
    event.preventDefault();
    updateDrag(state, root, point);
  });

  root.addEventListener("pointerup", (event) => {
    const drag = session.drag;
    if (!drag) return;
    if (drag.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
    const stage = root.querySelector("[data-editor-stage]");
    try {
      stage?.releasePointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture may already be released.
    }
    finishDrag(state, actions, root);
  });

  root.addEventListener("pointercancel", (event) => {
    const drag = session.drag;
    if (!drag) return;
    if (drag.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
    finishDrag(state, actions, root, true);
  });
}

async function renderCurrentPage(state, root) {
  const doc = session.doc;
  if (!doc) return;
  const canvas = root.querySelector("[data-editor-canvas]");
  const overlay = root.querySelector("[data-editor-overlay]");
  if (!canvas || !overlay) return;

  const pageNumber = clamp(state.editorPage, 1, doc.numPages);
  if (state.editorPage !== pageNumber) state.editorPage = pageNumber;
  const zoom = clamp(state.editorZoom ?? 100, MIN_ZOOM, MAX_ZOOM);
  const generation = session.generation;
  const stage = canvas.closest("[data-editor-stage]");
  const desk = canvas.closest(".editor-desk") ?? stage;
  // Point the painter at the live overlay straight away so a screen refresh
  // never leaves annotations on a detached canvas.
  if (session.overlayCanvas !== overlay) {
    session.overlayCanvas = overlay;
    overlay.width = 0;
    overlay.height = 0;
  }
  let availableWidth = 600;
  if (desk) {
    const styles = window.getComputedStyle(desk);
    availableWidth = desk.clientWidth
      - (Number.parseFloat(styles.paddingLeft) || 0)
      - (Number.parseFloat(styles.paddingRight) || 0);
  }
  availableWidth = Math.max(240, availableWidth || 600);
  const key = `${generation}:${pageNumber}:${zoom}`;

  if (session.pageRenderKey === key && session.pdfCanvas === canvas && canvas.width > 0) {
    session.overlayCanvas = overlay;
    paintOverlay(state);
    return;
  }

  stopPageRender();
  session.pageRenderKey = key;
  session.pdfCanvas = canvas;
  session.textMetrics = null;

  let page;
  try {
    page = await doc.getPage(pageNumber);
  } catch {
    return;
  }
  if (generation !== session.generation || session.pdfCanvas !== canvas) {
    cleanupPage(page);
    return;
  }

  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = (availableWidth / baseViewport.width) * (zoom / 100);
    const viewport = page.getViewport({ scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let renderDpr = dpr;
    let pixelWidth = Math.max(1, Math.floor(viewport.width * dpr));
    let pixelHeight = Math.max(1, Math.floor(viewport.height * dpr));
    if (pixelWidth * pixelHeight > MAX_CANVAS_PIXELS) {
      renderDpr = dpr * Math.sqrt(MAX_CANVAS_PIXELS / (pixelWidth * pixelHeight));
      pixelWidth = Math.max(1, Math.floor(viewport.width * renderDpr));
      pixelHeight = Math.max(1, Math.floor(viewport.height * renderDpr));
    }

    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    overlay.width = pixelWidth;
    overlay.height = pixelHeight;
    overlay.style.width = `${Math.floor(viewport.width)}px`;
    overlay.style.height = `${Math.floor(viewport.height)}px`;
    session.overlayCanvas = overlay;
    session.overlayDpr = renderDpr;
    session.displayScale = viewport.width / baseViewport.width;
    session.viewerWidth = baseViewport.width;
    session.viewerHeight = baseViewport.height;

    const context = canvas.getContext("2d", { alpha: false });
    const textContent = await page.getTextContent().catch(() => null);
    if (generation !== session.generation || session.pdfCanvas !== canvas) {
      cleanupPage(page);
      return;
    }
    session.textMetrics = textContent
      ? buildEditorTextMetrics({ textContent, viewport: baseViewport })
      : null;
    const task = page.render({
      canvasContext: context,
      viewport,
      transform: renderDpr !== 1 ? [renderDpr, 0, 0, renderDpr, 0, 0] : undefined
    });
    session.pageRenderTask = task;
    try {
      await task.promise;
    } finally {
      if (session.pageRenderTask === task) session.pageRenderTask = null;
    }
    if (generation !== session.generation) {
      canvas.width = 0;
      canvas.height = 0;
      overlay.width = 0;
      overlay.height = 0;
      return;
    }
    paintOverlay(state);
  } catch (error) {
    if (error?.name !== "RenderingCancelledException" && generation === session.generation) {
      session.actions?.onError?.("This page could not be rendered.");
    }
  } finally {
    cleanupPage(page);
  }
}

async function loadEditorFile(state, file, actions) {
  destroySession();
  const generation = session.generation;
  session.file = file;
  session.loading = true;
  session.actions = actions;
  state.editorLoading = true;
  state.editorError = "";
  actions.render();

  let data = null;
  try {
    if (!file.size) throw new Error("This file is empty (0 bytes).");
    if (file.size > 50 * 1024 * 1024) {
      actions.toast?.("Large file (>50 MB) — opening may take a moment");
    }
    data = await file.arrayBuffer();
    if (generation !== session.generation) return;

    const pdfjsLib = await loadPdfJs();
    if (generation !== session.generation) return;

    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(data) });
    session.loadingTask = loadingTask;
    const doc = await loadingTask.promise;
    data = null;

    if (generation !== session.generation) {
      try {
        loadingTask.destroy().catch(() => {});
      } catch {
        // The task may already have been destroyed.
      }
      return;
    }

    session.doc = doc;
    session.loading = false;
    state.editorLoading = false;
    state.editorPageCount = doc.numPages;
    state.editorPage = clamp(state.editorPage ?? 1, 1, doc.numPages);
    actions.render();
  } catch (error) {
    if (generation !== session.generation) return;
    session.loading = false;
    const loadingTask = session.loadingTask;
    session.loadingTask = null;
    if (loadingTask) {
      try {
        loadingTask.destroy().catch(() => {});
      } catch {
        // The task may already have been destroyed.
      }
    }
    session.doc = null;
    session.file = null;
    state.editorLoading = false;
    state.editorPageCount = 0;
    state.editorFile = null;
    const message = error?.name === "PasswordException" || /password/i.test(error?.message ?? "")
      ? "Encrypted PDFs are not supported yet."
      : /empty \(0 bytes\)/i.test(error?.message ?? "")
        ? "This file is empty (0 bytes)."
        : "This file is corrupt or not a PDF.";
    actions.onError?.(message);
  } finally {
    data = null;
  }
}

export function syncEditor(state, actions) {
  session.actions = actions;
  if (state.screen !== "editor") {
    destroySession();
    return;
  }
  if (!state.editorFile) {
    if (session.file || session.doc) destroySession();
    return;
  }
  if (session.file !== state.editorFile) {
    void loadEditorFile(state, state.editorFile, actions).catch(() => {});
    return;
  }

  const root = document.querySelector("[data-editor-root]");
  if (!root) return;
  attachEditorEvents(root, state, actions);
  updateEditorControls(root, state);
  syncColorInputs(root, state);
  if (session.textForm?.open) {
    const field = root.querySelector('[data-editor-text-form] [name="text"]');
    field?.focus({ preventScroll: true });
  }
  if (!session.doc) return;
  void renderCurrentPage(state, root).catch(() => {});
}

function editorCanvasMarkup(state) {
  if (!state.editorFile) {
    return `<div class="empty-state" style="width:100%"><span class="empty-illustration">${icon("file")}</span><strong>No PDF open</strong><p>Open a PDF to add text, checkmarks, highlights, drawings, and images.</p>${state.editorError ? `<p class="muted" style="color:var(--danger);margin:0 0 12px">${escapeHtml(state.editorError)}</p>` : ""}<button class="button button-primary" type="button" data-action="open-editor-file">${icon("plus")}Open PDF</button></div>`;
  }
  if (state.editorLoading) {
    return `<div class="empty-state" style="width:100%"><span class="empty-illustration">${icon("file")}</span><strong>Opening PDF</strong><p>Preparing the page for editing on this device.</p></div>`;
  }
  return `<div class="editor-stage" data-editor-stage>
    <canvas data-editor-canvas aria-label="PDF page ${state.editorPage ?? 1}" style="display:block"></canvas>
    <canvas data-editor-overlay aria-hidden="true"></canvas>
  </div>`;
}

function colorSwatches(state, tool, palette = INK_SWATCHES) {
  const active = editorColorForTool(state, tool);
  return `<div class="editor-swatches">
    ${palette.map(([label, color]) => `<button class="editor-swatch" type="button" data-editor-action="color:${color}" aria-label="${label}" aria-pressed="${active.toLowerCase() === color.toLowerCase()}" style="background:${color}"></button>`).join("")}
  </div>`;
}

function sizeStepper(state) {
  const size = state.editorFontSize ?? 16;
  return `<div class="editor-size-stepper">
    <button class="button button-secondary" type="button" data-editor-action="tool-size-down" aria-label="Decrease size" title="Smaller">−</button>
    <input class="editor-size-input" type="number" data-editor-font-size min="${MIN_FONT_SIZE}" max="${MAX_FONT_SIZE}" step="0.5" value="${escapeHtml(size)}" aria-label="Text size in points">
    <button class="button button-secondary" type="button" data-editor-action="tool-size-up" aria-label="Increase size" title="Larger">+</button>
  </div>`;
}

function toolProperties(state) {
  const tool = state.editorTool ?? "Select";
  const auto = state.editorAutoFontSize;
  const autoBadge = `<span class="editor-auto-badge" data-editor-auto-badge-props ${auto?.matched ? "" : "hidden"}>${auto?.matched ? `Auto: ${auto.size} pt` : ""}</span>`;

  if (tool === "Highlight") {
    const active = editorColorForTool(state, "Highlight");
    return `<div class="editor-props" role="group" aria-label="Highlight options">
      <span class="field-title">Highlight colour</span>
      <div class="editor-swatches">
        ${HIGHLIGHT_COLORS.map(([label, color]) => `<button class="editor-swatch" type="button" data-editor-action="highlight-color:${color}" aria-label="${label} highlight" aria-pressed="${active.toLowerCase() === color.toLowerCase()}" style="background:${color}"></button>`).join("")}
      </div>
      <label>Custom <input type="color" data-editor-highlight-color value="${escapeHtml(active)}" aria-label="Custom highlight colour"></label>
    </div>`;
  }
  if (tool === "Draw") {
    return `<div class="editor-props" role="group" aria-label="Drawing options">
      <span class="field-title">Colour</span>
      ${colorSwatches(state, "Draw")}
      <label>Custom <input type="color" data-editor-color value="${escapeHtml(editorColorForTool(state, "Draw"))}" aria-label="Drawing colour"></label>
      <label>Stroke <input type="number" data-editor-stroke-width min="${MIN_STROKE_WIDTH}" max="${MAX_STROKE_WIDTH}" step="0.5" value="${escapeHtml(state.editorStrokeWidth ?? 2.5)}" aria-label="Stroke width"></label>
    </div>`;
  }
  if (tool === "Text") {
    return `<div class="editor-props" role="group" aria-label="Text options">
      <span class="field-title">Size</span>
      ${sizeStepper(state)}
      ${autoBadge}
      <span class="field-title">Colour</span>
      ${colorSwatches(state, "Text")}
      <label>Custom <input type="color" data-editor-color value="${escapeHtml(editorColorForTool(state, "Text"))}" aria-label="Text colour"></label>
    </div>`;
  }
  if (tool === "Check" || tool === "Cross") {
    return `<div class="editor-props" role="group" aria-label="Mark options">
      <span class="field-title">Colour</span>
      ${colorSwatches(state, tool)}
      <label>Custom <input type="color" data-editor-color value="${escapeHtml(editorColorForTool(state, tool))}" aria-label="Mark colour"></label>
    </div>`;
  }
  return `<div class="editor-props"><span class="muted">Tap an object to select it, then drag to move it. Double tap text to edit it.</span></div>`;
}

function editorSelectionBar(state) {
  const selected = selectedEditorAnnotation(state);
  const swatches = INK_SWATCHES.map(([label, color]) => `<button class="editor-swatch" type="button" data-editor-action="color:${color}" aria-label="${label}" aria-pressed="false" style="background:${color}"></button>`).join("");
  const tool = selected ? toolForAnnotation(selected) : null;
  const active = tool ? editorColorForTool(state, tool) : "#1e293b";
  const step = annotationSizeStep(selected);
  return `<div class="editor-selection-bar" data-editor-selection-bar role="toolbar" aria-label="Selected annotation actions"${selected ? "" : " hidden"}>
    <span class="editor-selection-label" data-editor-selection-label>${escapeHtml(annotationLabel(selected))}</span>
    <div class="editor-selection-size" data-editor-selection-size${step ? "" : " hidden"}>
      <button class="button button-secondary" type="button" data-editor-action="size-down" aria-label="Decrease size">−</button>
      <span class="mono" data-editor-selection-size-value>${step ? `${annotationSize(selected)} pt` : ""}</span>
      <button class="button button-secondary" type="button" data-editor-action="size-up" aria-label="Increase size">+</button>
    </div>
    <div class="editor-swatches">${swatches}</div>
    <input class="editor-selection-color" type="color" data-editor-selection-color value="${escapeHtml(active)}" aria-label="Custom colour for the selected annotation">
    <button class="button button-secondary" type="button" data-editor-action="edit-text"${selected?.type === "text" ? "" : " hidden"}>${icon("pen")}<span class="button-label">Edit text</span></button>
    <button class="button button-secondary" type="button" data-editor-action="duplicate"${selected && selected.type !== "image" ? "" : " hidden"}>${icon("plus")}<span class="button-label">Duplicate</span></button>
    <button class="button button-danger" type="button" data-editor-action="delete">${icon("trash")}<span class="button-label">Delete</span></button>
  </div>`;
}

export function editorScreen(state) {
  const annotations = state.editorAnnotations ?? [];
  const page = clamp(state.editorPage ?? 1, 1, Math.max(1, state.editorPageCount || 1));
  const pageCount = state.editorPageCount || 0;
  const tool = state.editorTool ?? "Select";
  const busy = Boolean(state.editorSaving);
  const draft = session.textForm ?? null;

  const toolButtons = TOOL_OPTIONS.map((option) => `<button class="button ${tool === option.id ? "button-primary" : "button-secondary"}" type="button" data-editor-action="tool:${option.id}" aria-pressed="${tool === option.id}" title="${option.label}">${icon(option.icon)}<span class="button-label">${option.label}</span></button>`).join("");

  return `<section class="screen-enter" data-editor-root>
    <div class="editor-toolbar" role="toolbar" aria-label="Editor tools">
      ${toolButtons}
      <button class="button button-secondary" type="button" data-action="open-editor-file" title="Open another PDF">${icon("plus")}<span class="button-label">Open PDF</span></button>
      <button class="button button-secondary" type="button" data-editor-action="image" title="Add image">${icon("image")}<span class="button-label">Add Image</span></button>
      <button class="button button-secondary" type="button" data-editor-action="undo" ${hasEditorHistory(state) ? "" : "disabled"} title="Undo">${icon("back")}<span class="button-label">Undo</span></button>
      <button class="button button-secondary" type="button" data-editor-action="delete" ${state.editorSelectedId ? "" : "disabled"} title="Delete selected">${icon("trash")}<span class="button-label">Delete selected</span></button>
    </div>
    <div class="editor-pager" role="group" aria-label="Page and zoom controls">
      <button class="button button-secondary" type="button" data-editor-action="page-prev" ${page <= 1 ? "disabled" : ""} aria-label="Previous page">${icon("back")}</button>
      <span class="mono">Page ${page}${pageCount ? ` / ${pageCount}` : " / ?"}</span>
      <button class="button button-secondary" type="button" data-editor-action="page-next" ${pageCount && page < pageCount ? "" : "disabled"} aria-label="Next page">${icon("arrow")}</button>
      <span class="editor-pager-gap"></span>
      <button class="button button-secondary" type="button" data-editor-action="zoom-out" aria-label="Zoom out">${icon("search")}</button>
      <span class="mono">${clamp(state.editorZoom ?? 100, MIN_ZOOM, MAX_ZOOM)}%</span>
      <button class="button button-secondary" type="button" data-editor-action="zoom-in" aria-label="Zoom in">${icon("plus")}</button>
    </div>
    ${toolProperties(state)}
    ${editorSelectionBar(state)}
    <article class="desk editor-desk">
      ${editorCanvasMarkup(state)}
    </article>
    <form class="editor-text-entry" data-editor-text-form data-editing-id="${escapeHtml(draft?.editingId ?? "")}"${draft?.open ? "" : " hidden"}${draft?.anchor && !isCompactEditorLayout() ? ` style="left:${Math.round(Math.max(8, draft.anchor.x - 16))}px;top:${Math.round(Math.max(8, draft.anchor.y - 12))}px"` : ""}>
      <label for="editor-text-input">${draft?.editingId ? "Edit text" : "Text to add"}</label>
      <textarea id="editor-text-input" class="text-input" name="text" rows="2" autocomplete="off" placeholder="Type English or Tamil text">${escapeHtml(draft?.text ?? "")}</textarea>
      <div class="editor-text-options">
        <label>Size <input type="number" name="size" min="${MIN_FONT_SIZE}" max="${MAX_FONT_SIZE}" step="0.5" value="${escapeHtml(draft?.size ?? state.editorFontSize ?? 16)}"></label>
        <label>Colour <input type="color" name="color" value="${escapeHtml(draft?.color ?? editorColorForTool(state, "Text"))}"></label>
        <span class="editor-auto-badge" data-editor-auto-badge${draft?.auto?.matched && !draft?.editingId ? "" : " hidden"}>${draft?.auto?.matched ? `Auto: ${draft.auto.size} pt` : ""}</span>
      </div>
      <div class="editor-text-actions">
        <button class="button button-quiet" type="button" data-editor-action="cancel-text">Cancel</button>
        <button class="button button-primary" type="submit" ${state.editorFile ? "" : "disabled"}>${icon("plus")}${draft?.editingId ? "Update text" : "Add text"}</button>
      </div>
      <small class="editor-text-hint">Enter to add · Shift + Enter for a new line · Esc to cancel</small>
    </form>
    <div class="editor-footer">
      <p class="muted" style="margin:0">${annotations.length
        ? `${annotations.length} annotation${annotations.length === 1 ? "" : "s"} · changes are saved into a new PDF.`
        : "Pick a tool and tap the page. Nothing leaves this device."}</p>
      <button class="button button-primary" type="button" data-editor-action="save" ${canSaveEditor(state) ? "" : "disabled"}>${icon("file")}${busy ? "Saving…" : "Save Edited PDF"}</button>
    </div>
  </section>`;
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", destroySession);
}
