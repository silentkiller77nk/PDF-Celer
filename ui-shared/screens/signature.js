import { icon } from "../icons.js";
import { escapeHtml } from "../components.js";
import { loadPdfJs } from "../pdf/pdfjs.js";
import { detectImageFormat, isHeicFile } from "../pdf/image-to-pdf.js";
import { computeAlphaBounds, removePaperBackground, SIGNATURE_DEFAULT_STRENGTH, SIGNATURE_MAX_STRENGTH, SIGNATURE_MIN_STRENGTH } from "../pdf/signature.js";
import { openFile } from "../../platform/platform.js";

const MAX_CANVAS_PIXELS = 6_000_000;
const PAD_WIDTH = 600;
const PAD_HEIGHT = 220;
const PAD_PADDING = 10;
const MIN_SIGNATURE_WIDTH = 24;
const DEFAULT_SIGNATURE_WIDTH = 180;
const HANDLE_HIT_RADIUS = 22;
const MAX_UPLOAD_SIDE = 2000;

export const SIGNATURE_COLORS = [
  ["Ink", "#111827"],
  ["Blue", "#1D4ED8"],
  ["Red", "#DC2626"]
];

export const SIGNATURE_STROKES = [
  { id: "thin", label: "Thin", width: 2.2 },
  { id: "medium", label: "Medium", width: 4.2 },
  { id: "thick", label: "Thick", width: 7.5 }
];

export const SIGNATURE_FONTS = [
  { id: "classic", label: "Classic", family: 'Georgia, "Times New Roman", serif', style: "normal" },
  { id: "script", label: "Script", family: '"Segoe Script", "Brush Script MT", "Lucida Handwriting", cursive', style: "normal" },
  { id: "italic", label: "Italic", family: 'Georgia, "Times New Roman", serif', style: "italic" },
  { id: "casual", label: "Casual", family: '"Segoe Print", "Comic Sans MS", cursive', style: "normal" }
];

const MODES = [
  { id: "draw", label: "Draw", icon: "pen" },
  { id: "type", label: "Type", icon: "file" },
  { id: "upload", label: "Upload", icon: "image" }
];

const session = {
  generation: 0,
  file: null,
  loading: false,
  loadingTask: null,
  doc: null,
  pageRenderTask: null,
  pageCanvas: null,
  overlayCanvas: null,
  overlayDpr: 1,
  displayScale: 1,
  viewerWidth: 0,
  viewerHeight: 0,
  pageRenderKey: "",
  boundRoot: null,
  actions: null,
  drag: null,
  pad: null,
  padStrokes: [],
  uploadFile: null,
  uploadSignatureId: null,
  uploadToken: 0,
  uploadTimer: null,
  images: new Map(),
  lastState: null
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function newId() {
  return `sig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function ensureState(state) {
  state.signatures ??= [];
  state.signaturePlacements ??= [];
  state.signatureMode ??= "draw";
  state.signatureColor ??= SIGNATURE_COLORS[0][1];
  state.signatureStroke ??= "medium";
  state.signatureText ??= "";
  state.signatureFont ??= SIGNATURE_FONTS[0].id;
  state.signatureRemoveWhite ??= true;
  state.signatureCleanupStrength ??= SIGNATURE_DEFAULT_STRENGTH;
  state.signaturePage ??= 1;
  state.signaturePageCount ??= 0;
  state.signatureLoading ??= false;
  state.signatureError ??= "";
  state.signatureSelectedId ??= null;
  state.activeSignatureId ??= null;
}

function strokeWidth(id) {
  return (SIGNATURE_STROKES.find((item) => item.id === id) ?? SIGNATURE_STROKES[1]).width;
}

function fontPreset(id) {
  return SIGNATURE_FONTS.find((item) => item.id === id) ?? SIGNATURE_FONTS[0];
}

function activeSignature(state) {
  const list = state.signatures ?? [];
  return list.find((item) => item.id === state.activeSignatureId) ?? list[list.length - 1] ?? null;
}

function selectedPlacement(state) {
  return (state.signaturePlacements ?? []).find((item) => item.id === state.signatureSelectedId) ?? null;
}

function revokePreview(signature) {
  const url = signature?.previewUrl;
  if (!url) return;
  session.images.delete(url);
  if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore URLs that were already released.
  }
}

export function resetSignatureState(state) {
  destroySignatureSession();
  for (const signature of state.signatures ?? []) revokePreview(signature);
  state.signatures = [];
  state.signaturePlacements = [];
  state.activeSignatureId = null;
  state.signatureMode = "draw";
  state.signatureColor = SIGNATURE_COLORS[0][1];
  state.signatureStroke = "medium";
  state.signatureText = "";
  state.signatureFont = SIGNATURE_FONTS[0].id;
  state.signatureRemoveWhite = true;
  state.signatureCleanupStrength = SIGNATURE_DEFAULT_STRENGTH;
  state.signaturePage = 1;
  state.signaturePageCount = 0;
  state.signatureLoading = false;
  state.signatureError = "";
  state.signatureSelectedId = null;
}

function cleanupPage(page) {
  if (!page) return;
  try {
    const result = page.cleanup();
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {
    // The page may already have been released by a destroyed document.
  }
}

function stopPageRender() {
  if (session.pageRenderTask) {
    try {
      session.pageRenderTask.cancel();
    } catch {
      // The render may already have completed.
    }
    session.pageRenderTask = null;
  }
  if (session.pageCanvas) {
    session.pageCanvas.width = 0;
    session.pageCanvas.height = 0;
    session.pageCanvas = null;
  }
  if (session.overlayCanvas) {
    session.overlayCanvas.width = 0;
    session.overlayCanvas.height = 0;
    session.overlayCanvas = null;
  }
}

function clearPadCanvas() {
  const canvas = document.querySelector("[data-signature-pad]");
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function releaseUploadSource() {
  session.uploadFile = null;
  session.uploadSignatureId = null;
  session.uploadToken += 1;
  if (session.uploadTimer != null) {
    clearTimeout(session.uploadTimer);
    session.uploadTimer = null;
  }
}

export function destroySignatureSession() {
  session.generation += 1;
  session.loading = false;
  session.pageRenderKey = "";
  session.drag = null;
  session.pad = null;
  session.padStrokes = [];
  session.boundRoot = null;
  session.lastState = null;
  stopPageRender();
  clearPadCanvas();
  releaseUploadSource();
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

async function loadSignatureDocument(state, file, actions) {
  destroySignatureSession();
  const generation = session.generation;
  session.file = file;
  session.loading = true;
  session.actions = actions;
  state.signatureLoading = true;
  state.signatureError = "";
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
        // The task may already be destroyed.
      }
      return;
    }

    session.doc = doc;
    session.loading = false;
    state.signatureLoading = false;
    state.signaturePageCount = doc.numPages;
    state.signaturePage = clamp(state.signaturePage ?? 1, 1, doc.numPages);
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
        // The task may already be destroyed.
      }
    }
    session.doc = null;
    state.signatureLoading = false;
    state.signaturePageCount = 0;
    const message = /empty \(0 bytes\)/i.test(error?.message ?? "")
      ? "This file is empty (0 bytes)."
      : error?.name === "PasswordException" || /password/i.test(error?.message ?? "")
        ? "Encrypted PDFs are not supported yet."
        : "This file is corrupt or not a PDF.";
    state.signatureError = message;
    actions.toast?.(message);
    actions.render();
  } finally {
    data = null;
  }
}

function signatureImage(url, state) {
  if (!url) return null;
  let image = session.images.get(url);
  if (!image) {
    image = new Image();
    image.onload = () => paintSignatureOverlay(session.lastState ?? state);
    image.onerror = () => {};
    image.src = url;
    session.images.set(url, image);
  }
  return image.complete && image.naturalWidth > 0 ? image : null;
}

function placementScreenRect(placement) {
  const scale = session.displayScale || 1;
  return {
    x: placement.x * scale,
    y: (session.viewerHeight - placement.y - placement.height) * scale,
    width: placement.width * scale,
    height: placement.height * scale
  };
}

function paintSignatureOverlay(state) {
  session.lastState = state;
  const overlay = session.overlayCanvas;
  if (!overlay || !overlay.width) return;
  const context = overlay.getContext("2d");
  if (!context) return;

  const dpr = session.overlayDpr || 1;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, overlay.width, overlay.height);
  context.setTransform(dpr, 0, 0, dpr, 0, 0);

  const page = state.signaturePage ?? 1;
  for (const placement of state.signaturePlacements ?? []) {
    if (placement.page !== page) continue;
    const rect = placementScreenRect(placement);
    const signature = (state.signatures ?? []).find((item) => item.id === placement.signatureId);
    const image = signatureImage(signature?.previewUrl, state);

    if (image) {
      context.drawImage(image, rect.x, rect.y, rect.width, rect.height);
    } else {
      context.fillStyle = "rgba(255,107,61,.12)";
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
      context.strokeStyle = "#ff6b3d";
      context.lineWidth = 1;
      context.setLineDash([5, 4]);
      context.strokeRect(rect.x + 0.5, rect.y + 0.5, Math.max(0, rect.width - 1), Math.max(0, rect.height - 1));
      context.setLineDash([]);
      context.fillStyle = "#ff6b3d";
      context.font = '600 12px Inter, "Noto Sans", sans-serif';
      context.textBaseline = "middle";
      context.fillText("Signature", rect.x + 8, rect.y + rect.height / 2);
    }

    if (placement.id === state.signatureSelectedId) {
      context.save();
      context.strokeStyle = "#ff6b3d";
      context.lineWidth = 2;
      context.setLineDash([6, 4]);
      context.strokeRect(rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2);
      context.setLineDash([]);
      const handle = 14;
      context.fillStyle = "#ffffff";
      context.strokeStyle = "#ff6b3d";
      context.lineWidth = 2;
      context.fillRect(rect.x + rect.width - handle / 2, rect.y - handle / 2, handle, handle);
      context.strokeRect(rect.x + rect.width - handle / 2, rect.y - handle / 2, handle, handle);
      context.restore();
    }
  }
}

function padDpr() {
  return Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
}

function paintPad(root) {
  const canvas = root.querySelector("[data-signature-pad]");
  if (!canvas) return;
  const dpr = padDpr();
  const pixelWidth = Math.round(PAD_WIDTH * dpr);
  const pixelHeight = Math.round(PAD_HEIGHT * dpr);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, PAD_WIDTH, PAD_HEIGHT);

  if (!session.padStrokes.length && !session.pad) {
    context.fillStyle = "#94a3b8";
    context.font = '600 15px Inter, "Noto Sans", sans-serif';
    context.textBaseline = "middle";
    context.fillText("Sign here", PAD_PADDING + 4, 34);
  }

  const drawStroke = (stroke) => {
    const points = stroke.points ?? [];
    if (points.length < 2) return;
    context.strokeStyle = stroke.color;
    context.lineWidth = stroke.width;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) {
      context.lineTo(points[index].x, points[index].y);
    }
    context.stroke();
  };

  for (const stroke of session.padStrokes) drawStroke(stroke);
  if (session.pad?.stroke) drawStroke(session.pad.stroke);
}

function pointOnPad(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    x: ((event.clientX - rect.left) / rect.width) * PAD_WIDTH,
    y: ((event.clientY - rect.top) / rect.height) * PAD_HEIGHT
  };
}

function pointOnStage(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || !session.viewerWidth || !session.viewerHeight) return null;
  return {
    vx: ((event.clientX - rect.left) / rect.width) * session.viewerWidth,
    vy: session.viewerHeight - ((event.clientY - rect.top) / rect.height) * session.viewerHeight
  };
}

function placementAt(state, vx, vy) {
  const list = state.signaturePlacements ?? [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const placement = list[index];
    if (placement.page !== state.signaturePage) continue;
    if (vx >= placement.x && vx <= placement.x + placement.width
      && vy >= placement.y && vy <= placement.y + placement.height) {
      return placement;
    }
  }
  return null;
}

function nearResizeHandle(state, placement, vx, vy) {
  if (!placement || placement.id !== state.signatureSelectedId) return false;
  const scale = session.displayScale || 1;
  const radius = HANDLE_HIT_RADIUS / Math.max(0.01, scale);
  const handleX = placement.x + placement.width;
  const handleY = placement.y + placement.height;
  return Math.hypot(vx - handleX, vy - handleY) <= radius;
}

function placeSignatureAt(state, vx, vy) {
  const signature = activeSignature(state);
  if (!signature) return false;
  const naturalWidth = Math.max(1, signature.width || 1);
  const naturalHeight = Math.max(1, signature.height || 1);
  const aspect = naturalHeight / naturalWidth;
  let width = clamp(session.viewerWidth * 0.28, 60, DEFAULT_SIGNATURE_WIDTH);
  let height = width * aspect;
  const maxHeight = session.viewerHeight * 0.4;
  if (height > maxHeight) {
    height = maxHeight;
    width = height / aspect;
  }
  width = clamp(width, MIN_SIGNATURE_WIDTH, session.viewerWidth * 0.9);
  height = clamp(height, 12, session.viewerHeight * 0.9);
  const placement = {
    id: newId(),
    page: state.signaturePage,
    signatureId: signature.id,
    x: clamp(vx - width / 2, 0, Math.max(0, session.viewerWidth - width)),
    y: clamp(vy - height / 2, 0, Math.max(0, session.viewerHeight - height)),
    width,
    height
  };
  state.signaturePlacements = [...(state.signaturePlacements ?? []), placement];
  state.signatureSelectedId = placement.id;
  state.signatureError = "";
  return true;
}

function resizePlacement(state, placement, factor) {
  if (!placement) return;
  const signature = (state.signatures ?? []).find((item) => item.id === placement.signatureId);
  const aspect = Math.max(0.01, (signature?.height || 1) / Math.max(1, signature?.width || 1));
  const maxWidth = Math.min(
    session.viewerWidth || placement.x + placement.width,
    ((session.viewerHeight || placement.y + placement.height) * aspect)
  );
  const nextWidth = clamp(placement.width * factor, MIN_SIGNATURE_WIDTH, Math.max(MIN_SIGNATURE_WIDTH, maxWidth));
  const nextHeight = nextWidth * aspect;
  const centerX = placement.x + placement.width / 2;
  const centerY = placement.y + placement.height / 2;
  placement.width = nextWidth;
  placement.height = nextHeight;
  placement.x = clamp(centerX - nextWidth / 2, 0, Math.max(0, (session.viewerWidth || nextWidth) - nextWidth));
  placement.y = clamp(centerY - nextHeight / 2, 0, Math.max(0, (session.viewerHeight || nextHeight) - nextHeight));
}

function updateSignatureControls(root, state) {
  const placement = selectedPlacement(state);
  for (const selector of ['[data-signature-action="resize-down"]', '[data-signature-action="resize-up"]', '[data-signature-action="delete-placement"]']) {
    const button = root.querySelector(selector);
    if (button) button.disabled = !placement;
  }
  const label = root.querySelector("[data-signature-selected-label]");
  if (label) {
    label.textContent = placement
      ? `Selected on page ${placement.page} — drag to move or use the corner handle.`
      : "Select a placement to move, resize, or delete it.";
  }
}

async function renderSignaturePage(state, root) {
  const doc = session.doc;
  if (!doc) return;
  const canvas = root.querySelector("[data-signature-page]");
  const overlay = root.querySelector("[data-signature-overlay]");
  if (!canvas || !overlay) return;

  const pageNumber = clamp(state.signaturePage ?? 1, 1, doc.numPages);
  if (state.signaturePage !== pageNumber) state.signaturePage = pageNumber;

  const wrap = root.querySelector("[data-signature-stage-wrap]");
  const availableWidth = Math.max(240, Math.min(920, (wrap?.clientWidth ?? 640) - 2));
  const generation = session.generation;
  const key = `${generation}:${pageNumber}:${Math.round(availableWidth)}`;

  if (session.pageRenderKey === key && session.pageCanvas === canvas && canvas.width > 0) {
    session.overlayCanvas = overlay;
    paintSignatureOverlay(state);
    return;
  }

  stopPageRender();
  session.pageRenderKey = key;
  session.pageCanvas = canvas;
  session.overlayCanvas = overlay;
  session.overlayCanvas.width = 0;
  session.overlayCanvas.height = 0;

  let page;
  try {
    page = await doc.getPage(pageNumber);
  } catch {
    return;
  }
  if (generation !== session.generation || session.pageCanvas !== canvas) {
    cleanupPage(page);
    return;
  }

  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = availableWidth / Math.max(1, baseViewport.width);
    const viewport = page.getViewport({ scale });
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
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
    paintSignatureOverlay(state);
  } catch (error) {
    if (error?.name !== "RenderingCancelledException" && generation === session.generation) {
      state.signatureError = "This page could not be rendered.";
      session.actions?.toast?.("This page could not be rendered.");
    }
  } finally {
    cleanupPage(page);
  }
}

function canvasToPngBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Could not encode the signature image."));
        return;
      }
      blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer))).catch(reject);
    }, "image/png");
  });
}

async function trimmedPngFromCanvas(source, { removeWhite = false, strength = SIGNATURE_DEFAULT_STRENGTH } = {}) {
  const work = document.createElement("canvas");
  work.width = source.width;
  work.height = source.height;
  let trimmed = null;
  try {
    const context = work.getContext("2d");
    if (!context) throw new Error("Could not prepare the signature image.");
    context.drawImage(source, 0, 0);

    const imageData = context.getImageData(0, 0, work.width, work.height);
    if (removeWhite) {
      removePaperBackground(work.width, work.height, imageData.data, { strength });
      context.putImageData(imageData, 0, 0);
    }

    const bounds = computeAlphaBounds(work.width, work.height, imageData.data, 8);
    if (!bounds) return null;

    const padding = 8;
    const width = bounds.width + padding * 2;
    const height = bounds.height + padding * 2;
    trimmed = document.createElement("canvas");
    trimmed.width = width;
    trimmed.height = height;
    const trimContext = trimmed.getContext("2d");
    if (!trimContext) throw new Error("Could not prepare the signature image.");
    trimContext.drawImage(
      work,
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      padding,
      padding,
      bounds.width,
      bounds.height
    );

    const bytes = await canvasToPngBytes(trimmed);
    return { bytes, width, height };
  } finally {
    work.width = 0;
    work.height = 0;
    if (trimmed) {
      trimmed.width = 0;
      trimmed.height = 0;
      trimmed = null;
    }
  }
}

async function commitSignature(state, image, actions) {
  if (!image?.bytes?.byteLength) {
    actions.toast?.("Could not create the signature image.");
    return;
  }
  ensureState(state);
  const previewUrl = URL.createObjectURL(new Blob([image.bytes], { type: "image/png" }));
  const signature = {
    id: newId(),
    bytes: image.bytes,
    width: image.width,
    height: image.height,
    previewUrl
  };
  const current = activeSignature(state);
  const currentUsed = current
    ? (state.signaturePlacements ?? []).some((placement) => placement.signatureId === current.id)
    : false;
  if (current && !currentUsed) {
    const index = state.signatures.findIndex((item) => item.id === current.id);
    if (index >= 0) state.signatures.splice(index, 1, signature);
    else state.signatures.push(signature);
    revokePreview(current);
  } else {
    state.signatures.push(signature);
  }
  state.activeSignatureId = signature.id;
  state.signatureError = "";
  actions.render();
  actions.toast?.("Signature ready — click the page to place it");
  return signature.id;
}

function updateSignatureImage(state, signature, image, actions, { quiet = false } = {}) {
  revokePreview(signature);
  signature.bytes = image.bytes;
  signature.width = image.width;
  signature.height = image.height;
  signature.previewUrl = URL.createObjectURL(new Blob([image.bytes], { type: "image/png" }));
  state.activeSignatureId = signature.id;
  state.signatureError = "";

  // Keep already-placed copies in proportion when cleanup changes the trim.
  const aspect = image.height / Math.max(1, image.width);
  for (const placement of state.signaturePlacements ?? []) {
    if (placement.signatureId !== signature.id) continue;
    placement.height = Math.max(1, placement.width * aspect);
    if (session.viewerHeight) {
      placement.y = clamp(placement.y, 0, Math.max(0, session.viewerHeight - placement.height));
    }
  }

  if (quiet) {
    const preview = document.querySelector(".signature-preview img");
    if (preview) {
      preview.src = signature.previewUrl;
      paintSignatureOverlay(state);
      return;
    }
  }
  actions.render();
  actions.toast?.("Signature updated");
}

async function commitDrawnSignature(state, root, actions) {
  if (!session.padStrokes.length) {
    actions.toast?.("Draw your signature first.");
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = PAD_WIDTH;
  canvas.height = PAD_HEIGHT;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the signature image.");
    for (const stroke of session.padStrokes) {
      const points = stroke.points ?? [];
      if (points.length < 2) continue;
      context.strokeStyle = stroke.color;
      context.lineWidth = stroke.width;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.beginPath();
      context.moveTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length; index += 1) {
        context.lineTo(points[index].x, points[index].y);
      }
      context.stroke();
    }
    const image = await trimmedPngFromCanvas(canvas);
    if (!image) {
      actions.toast?.("Draw your signature first.");
      return;
    }
    await commitSignature(state, image, actions);
  } catch (error) {
    actions.toast?.(error?.message || "Could not create the signature.");
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function commitTypedSignature(state, actions) {
  const text = String(state.signatureText ?? "").trim();
  if (!text) {
    actions.toast?.("Type your name first.");
    return;
  }
  const preset = fontPreset(state.signatureFont);
  const fontSize = 64;
  const scale = 2;
  const measure = document.createElement("canvas");
  measure.width = 1;
  measure.height = 1;
  const canvas = document.createElement("canvas");
  let measured;
  try {
    const measureContext = measure.getContext("2d");
    if (!measureContext) throw new Error("Could not prepare the signature image.");
    measureContext.font = `${preset.style} ${fontSize}px ${preset.family}`;
    measured = measureContext.measureText(text);
    const width = Math.max(40, Math.ceil(measured.width) + 48);
    const height = Math.ceil(fontSize * 1.7) + 32;
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the signature image.");
    context.scale(scale, scale);
    context.font = `${preset.style} ${fontSize}px ${preset.family}`;
    context.fillStyle = state.signatureColor;
    context.textBaseline = "middle";
    context.fillText(text, 24, height / 2);
    const image = await trimmedPngFromCanvas(canvas);
    if (!image) {
      actions.toast?.("Type your name first.");
      return;
    }
    await commitSignature(state, image, actions);
  } catch (error) {
    actions.toast?.(error?.message || "Could not create the signature.");
  } finally {
    measure.width = 0;
    measure.height = 0;
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function renderUploadedFile(state, actions, file, { quiet = false } = {}) {
  const token = ++session.uploadToken;
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const source = document.createElement("canvas");
  try {
    const ratio = Math.min(1, MAX_UPLOAD_SIDE / Math.max(1, bitmap.width, bitmap.height));
    source.width = Math.max(1, Math.round(bitmap.width * ratio));
    source.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = source.getContext("2d");
    if (!context) throw new Error("Could not prepare the signature image.");
    context.drawImage(bitmap, 0, 0, source.width, source.height);
    const image = await trimmedPngFromCanvas(source, {
      removeWhite: state.signatureRemoveWhite,
      strength: state.signatureCleanupStrength
    });
    if (token !== session.uploadToken) return;
    if (!image) throw new Error("The selected image is empty.");
    const existing = (state.signatures ?? []).find((signature) => signature.id === session.uploadSignatureId);
    if (existing) {
      updateSignatureImage(state, existing, image, actions, { quiet });
    } else {
      session.uploadSignatureId = await commitSignature(state, image, actions);
    }
  } finally {
    source.width = 0;
    source.height = 0;
    bitmap.close?.();
  }
}

async function chooseUploadSignature(state, actions) {
  const file = await openFile("image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.heic,.heif");
  if (!file) {
    actions.toast?.("No file selected");
    return;
  }
  try {
    const header = new Uint8Array(await file.slice(0, 32).arrayBuffer());
    if (isHeicFile(file, header)) {
      throw new Error("HEIC/HEIF is not supported. Convert to JPG or PNG.");
    }
    const format = detectImageFormat(file, header);
    if (!["png", "jpeg", "webp"].includes(format)) {
      throw new Error("Unsupported image format. Use PNG, JPG, or WebP.");
    }
    if (typeof createImageBitmap !== "function") {
      throw new Error("This browser cannot decode the selected image.");
    }
    releaseUploadSource();
    session.uploadFile = file;
    await renderUploadedFile(state, actions, file);
  } catch (error) {
    actions.toast?.(error?.message || "This image could not be read.");
  }
}

async function reprocessUpload(state, actions, options = {}) {
  if (!session.uploadFile) {
    actions.toast?.("Choose an image first.");
    return;
  }
  try {
    await renderUploadedFile(state, actions, session.uploadFile, options);
  } catch (error) {
    actions.toast?.(error?.message || "This image could not be read.");
  }
}

function scheduleUploadReprocess(state, actions, options = {}) {
  if (session.uploadTimer != null) clearTimeout(session.uploadTimer);
  session.uploadTimer = setTimeout(() => {
    session.uploadTimer = null;
    void reprocessUpload(state, actions, options);
  }, 120);
}

function adjustPlacement(state, factor) {
  const placement = selectedPlacement(state);
  if (!placement) return;
  resizePlacement(state, placement, factor);
}

function removePlacement(state, id) {
  const target = id ?? state.signatureSelectedId;
  if (!target) return;
  state.signaturePlacements = (state.signaturePlacements ?? []).filter((placement) => placement.id !== target);
  if (state.signatureSelectedId === target) state.signatureSelectedId = null;
}

function handleSignatureAction(action, state, actions, root, button) {
  const [name, value] = String(action).split(":");
  switch (name) {
    case "mode":
      if (MODES.some((mode) => mode.id === value)) {
        state.signatureMode = value;
        state.signatureError = "";
        actions.render();
      }
      break;
    case "color":
      state.signatureColor = value;
      actions.render();
      break;
    case "stroke":
      if (SIGNATURE_STROKES.some((stroke) => stroke.id === value)) {
        state.signatureStroke = value;
        actions.render();
      }
      break;
    case "font":
      if (SIGNATURE_FONTS.some((font) => font.id === value)) {
        state.signatureFont = value;
        actions.render();
      }
      break;
    case "clear-pad":
      session.padStrokes = [];
      session.pad = null;
      paintPad(root);
      break;
    case "use-drawn":
      void commitDrawnSignature(state, root, actions);
      break;
    case "use-typed":
      void commitTypedSignature(state, actions);
      break;
    case "upload-image":
      void chooseUploadSignature(state, actions);
      break;
    case "remove-active-signature": {
      const current = activeSignature(state);
      if (!current) break;
      revokePreview(current);
      state.signatures = (state.signatures ?? []).filter((signature) => signature.id !== current.id);
      state.signaturePlacements = (state.signaturePlacements ?? []).filter((placement) => placement.signatureId !== current.id);
      state.activeSignatureId = state.signatures[state.signatures.length - 1]?.id ?? null;
      state.signatureSelectedId = null;
      if (session.uploadSignatureId === current.id) session.uploadSignatureId = null;
      actions.render();
      break;
    }
    case "prev-page":
      state.signaturePage = Math.max(1, (state.signaturePage ?? 1) - 1);
      state.signatureSelectedId = null;
      actions.render();
      break;
    case "next-page":
      state.signaturePage = Math.min(state.signaturePageCount || 1, (state.signaturePage ?? 1) + 1);
      state.signatureSelectedId = null;
      actions.render();
      break;
    case "select-placement":
      state.signatureSelectedId = value;
      actions.render();
      break;
    case "delete-placement":
      removePlacement(state, value || undefined);
      actions.render();
      break;
    case "resize-down":
      adjustPlacement(state, 0.9);
      actions.render();
      break;
    case "resize-up":
      adjustPlacement(state, 1.1);
      actions.render();
      break;
    default:
      break;
  }
}

function onPadPointerDown(event, root, state) {
  const canvas = event.target.closest?.("[data-signature-pad]");
  if (!canvas || event.button > 0) return;
  const point = pointOnPad(event, canvas);
  if (!point) return;
  event.preventDefault();
  session.pad = {
    pointerId: event.pointerId,
    stroke: {
      color: state.signatureColor,
      width: strokeWidth(state.signatureStroke),
      points: [point]
    }
  };
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Pointer capture is best-effort on older browsers.
  }
  paintPad(root);
}

function onPadPointerMove(event, root) {
  if (!session.pad || session.pad.pointerId !== event.pointerId) return;
  const canvas = root.querySelector("[data-signature-pad]");
  if (!canvas) return;
  const point = pointOnPad(event, canvas);
  if (!point) return;
  event.preventDefault();
  const points = session.pad.stroke.points;
  const last = points[points.length - 1];
  if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.4) return;
  points.push(point);
  paintPad(root);
}

function finishPadStroke(event, root) {
  if (!session.pad || session.pad.pointerId !== event.pointerId) return false;
  const stroke = session.pad.stroke;
  session.pad = null;
  if (stroke.points.length > 1) session.padStrokes.push(stroke);
  paintPad(root);
  return true;
}

function onStagePointerDown(event, root, state, actions) {
  const overlay = event.target.closest?.("[data-signature-overlay]");
  if (!overlay || event.button > 0) return;
  const point = pointOnStage(event, overlay);
  if (!point) return;
  event.preventDefault();

  const hit = placementAt(state, point.vx, point.vy);
  if (hit) {
    state.signatureSelectedId = hit.id;
    const resize = nearResizeHandle(state, hit, point.vx, point.vy);
    session.drag = {
      pointerId: event.pointerId,
      mode: resize ? "resize" : "move",
      placementId: hit.id,
      startVx: point.vx,
      startVy: point.vy,
      start: { x: hit.x, y: hit.y, width: hit.width, height: hit.height }
    };
    try {
      overlay.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort on older browsers.
    }
    paintSignatureOverlay(state);
    updateSignatureControls(root, state);
    return;
  }

  if (!activeSignature(state)) {
    actions.toast?.("Create a signature first.");
    return;
  }
  if (placeSignatureAt(state, point.vx, point.vy)) {
    actions.render();
    actions.toast?.("Signature placed — drag to move it");
  }
}

function onStagePointerMove(event, root, state) {
  if (!session.drag || session.drag.pointerId !== event.pointerId) return;
  const overlay = root.querySelector("[data-signature-overlay]");
  if (!overlay) return;
  const point = pointOnStage(event, overlay);
  if (!point) return;
  event.preventDefault();
  const drag = session.drag;
  const placement = (state.signaturePlacements ?? []).find((item) => item.id === drag.placementId);
  if (!placement) return;
  const moved = Math.hypot(point.vx - drag.startVx, point.vy - drag.startVy) > 0.5;
  if (moved) drag.moved = true;

  if (drag.mode === "move") {
    placement.x = clamp(
      drag.start.x + (point.vx - drag.startVx),
      0,
      Math.max(0, session.viewerWidth - placement.width)
    );
    placement.y = clamp(
      drag.start.y + (point.vy - drag.startVy),
      0,
      Math.max(0, session.viewerHeight - placement.height)
    );
  } else {
    const signature = (state.signatures ?? []).find((item) => item.id === placement.signatureId);
    const aspect = Math.max(0.01, (signature?.height || 1) / Math.max(1, signature?.width || 1));
    const maxWidth = Math.min(
      session.viewerWidth - drag.start.x,
      (session.viewerHeight - drag.start.y) * aspect
    );
    const width = clamp(drag.start.width + (point.vx - drag.startVx), MIN_SIGNATURE_WIDTH, Math.max(MIN_SIGNATURE_WIDTH, maxWidth));
    placement.width = width;
    placement.height = width * aspect;
  }
  paintSignatureOverlay(state);
}

function finishStageDrag(event, root, state, actions) {
  if (!session.drag || session.drag.pointerId !== event.pointerId) return false;
  const moved = session.drag.moved;
  session.drag = null;
  updateSignatureControls(root, state);
  paintSignatureOverlay(state);
  if (moved) actions.render();
  return true;
}

function attachSignatureEvents(root, state, actions) {
  if (session.boundRoot === root) return;
  session.boundRoot = root;

  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-signature-action]");
    if (!button || button.disabled) return;
    handleSignatureAction(button.dataset.signatureAction, state, actions, root, button);
  });

  root.addEventListener("pointerdown", (event) => {
    if (event.target.closest?.("[data-signature-pad]")) {
      onPadPointerDown(event, root, state);
      return;
    }
    if (event.target.closest?.("[data-signature-overlay]")) {
      onStagePointerDown(event, root, state, actions);
    }
  });

  root.addEventListener("pointermove", (event) => {
    onPadPointerMove(event, root);
    onStagePointerMove(event, root, state);
  });

  const finish = (event) => {
    const padFinished = finishPadStroke(event, root);
    const stageFinished = finishStageDrag(event, root, state, actions);
    if (padFinished || stageFinished) event.preventDefault();
  };
  root.addEventListener("pointerup", finish);
  root.addEventListener("pointercancel", finish);

  root.addEventListener("input", (event) => {
    const input = event.target.closest?.("[data-signature-input]");
    if (!input) return;
    if (input.dataset.signatureInput === "text") {
      state.signatureText = input.value;
      const preview = root.querySelector("[data-signature-type-preview]");
      if (preview) preview.textContent = input.value || "Signature";
      return;
    }
    if (input.dataset.signatureInput === "strength") {
      state.signatureCleanupStrength = Number(input.value);
      const output = root.querySelector("[data-signature-strength-value]");
      if (output) output.textContent = `${state.signatureCleanupStrength}%`;
      if (session.uploadFile) scheduleUploadReprocess(state, actions, { quiet: true });
    }
  });

  root.addEventListener("change", (event) => {
    const input = event.target.closest?.("[data-signature-input]");
    if (!input) return;
    if (input.dataset.signatureInput === "remove-white") {
      state.signatureRemoveWhite = Boolean(input.checked);
      actions.render();
      if (session.uploadFile) void reprocessUpload(state, actions);
      return;
    }
    if (input.dataset.signatureInput === "strength" && session.uploadFile) {
      if (session.uploadTimer != null) {
        clearTimeout(session.uploadTimer);
        session.uploadTimer = null;
      }
      void reprocessUpload(state, actions);
    }
  });

  root.addEventListener("keydown", (event) => {
    if (event.key !== "Delete" && event.key !== "Backspace") return;
    const target = event.target;
    if (target?.closest?.("input, textarea, select, [contenteditable]")) return;
    if (!state.signatureSelectedId) return;
    event.preventDefault();
    removePlacement(state);
    actions.render();
  });
}

function colorSwatches(state) {
  return `<div class="signature-swatches" role="group" aria-label="Signature color">
    ${SIGNATURE_COLORS.map(([label, color]) => `<button class="signature-swatch" type="button" data-signature-action="color:${color}" aria-label="${label}" aria-pressed="${String(state.signatureColor).toLowerCase() === color.toLowerCase()}" style="background:${color}"></button>`).join("")}
  </div>`;
}

function strokeChoices(state) {
  return `<div class="signature-choice-row" role="group" aria-label="Stroke thickness">
    ${SIGNATURE_STROKES.map((stroke) => `<button class="signature-choice" type="button" data-signature-action="stroke:${stroke.id}" aria-pressed="${state.signatureStroke === stroke.id}">${stroke.label}</button>`).join("")}
  </div>`;
}

function modePanel(state) {
  if (state.signatureMode === "type") {
    const preset = fontPreset(state.signatureFont);
    return `<div class="signature-mode-panel">
      <label class="field"><span class="field-title">Your name</span>
        <input class="text-input" type="text" data-signature-input="text" value="${escapeHtml(state.signatureText)}" placeholder="Type your name" autocomplete="name" maxlength="120">
      </label>
      <div class="signature-type-preview" data-signature-type-preview style="font-family:${preset.family};font-style:${preset.style};color:${escapeHtml(state.signatureColor)}">${escapeHtml(state.signatureText || "Signature")}</div>
      <div class="signature-fonts" role="group" aria-label="Signature font">
        ${SIGNATURE_FONTS.map((font) => `<button class="signature-font" type="button" data-signature-action="font:${font.id}" aria-pressed="${state.signatureFont === font.id}" style="font-family:${font.family};font-style:${font.style}">${font.label}</button>`).join("")}
      </div>
      ${colorSwatches(state)}
      <div class="signature-row">
        <button class="button button-primary" type="button" data-signature-action="use-typed">${icon("check")}Use signature</button>
      </div>
    </div>`;
  }

  if (state.signatureMode === "upload") {
    return `<div class="signature-mode-panel">
      <p class="muted" style="margin:0">Choose a PNG, JPG, or WebP image. HEIC/HEIF is not supported.</p>
      <div class="signature-row">
        <button class="button button-secondary" type="button" data-signature-action="upload-image">${icon("image")}Choose image</button>
      </div>
      <label class="signature-checkbox"><input type="checkbox" data-signature-input="remove-white" ${state.signatureRemoveWhite ? "checked" : ""}> Remove white background</label>
      ${state.signatureRemoveWhite ? `<label class="signature-slider">
        <span class="signature-slider-head"><span class="field-title">Cleanup strength</span><output data-signature-strength-value>${state.signatureCleanupStrength}%</output></span>
        <input type="range" min="${SIGNATURE_MIN_STRENGTH}" max="${SIGNATURE_MAX_STRENGTH}" step="5" value="${state.signatureCleanupStrength}" data-signature-input="strength" aria-label="Cleanup strength">
        <small class="muted">Higher removes darker paper shadows. Lower keeps light pencil strokes.</small>
      </label>` : ""}
    </div>`;
  }

  return `<div class="signature-mode-panel">
    <div class="signature-pad-wrap">
      <canvas class="signature-pad" data-signature-pad aria-label="Draw your signature"></canvas>
    </div>
    <div class="signature-row signature-row-wrap">
      ${colorSwatches(state)}
      ${strokeChoices(state)}
    </div>
    <div class="signature-row">
      <button class="button button-quiet" type="button" data-signature-action="clear-pad">Clear</button>
      <button class="button button-primary" type="button" data-signature-action="use-drawn">${icon("check")}Use signature</button>
    </div>
  </div>`;
}

function previewPanel(state) {
  const signature = activeSignature(state);
  return `<div class="signature-preview-panel">
    <span class="field-title">Current signature</span>
    <div class="signature-preview">
      ${signature
        ? `<img src="${signature.previewUrl}" alt="Signature preview">`
        : `<span class="muted">No signature yet</span>`}
    </div>
    ${signature ? `<button class="button button-quiet" type="button" data-signature-action="remove-active-signature">Remove signature</button>` : ""}
  </div>`;
}

function placementList(state) {
  const placements = state.signaturePlacements ?? [];
  if (!placements.length) return `<p class="muted" style="margin:8px 0 0">No signatures placed yet.</p>`;
  return `<div class="signature-list">
    ${placements.map((placement) => `<div class="signature-list-row ${placement.id === state.signatureSelectedId ? "is-selected" : ""}">
      <button class="signature-list-select" type="button" data-signature-action="select-placement:${placement.id}">
        <span>Page ${placement.page}</span>
        <span class="mono">${Math.round(placement.width)} × ${Math.round(placement.height)} pt</span>
      </button>
      <button class="icon-button" type="button" data-signature-action="delete-placement:${placement.id}" aria-label="Delete placement" title="Delete placement">${icon("close")}</button>
    </div>`).join("")}
  </div>`;
}

function placementPanel(state) {
  const page = state.signaturePage ?? 1;
  const pageCount = state.signaturePageCount ?? 0;
  const selected = selectedPlacement(state);
  return `<div class="signature-placement-panel">
    <div class="signature-page-bar">
      <button class="button button-secondary" type="button" data-signature-action="prev-page" aria-label="Previous page" ${page <= 1 ? "disabled" : ""}>${icon("chevron", "", 17)}</button>
      <strong>Page ${page}${pageCount ? ` of ${pageCount}` : ""}</strong>
      <button class="button button-secondary" type="button" data-signature-action="next-page" aria-label="Next page" ${!pageCount || page >= pageCount ? "disabled" : ""}>${icon("chevron", "", 17)}</button>
    </div>
    <p class="muted" style="margin:6px 0 10px">${activeSignature(state) ? "Click or tap the page to place your signature. Drag a placed signature to move it." : "Create a signature above, then click the page to place it."}</p>
    <div class="signature-stage-wrap" data-signature-stage-wrap>
      <div class="signature-stage" data-signature-stage>
        <canvas data-signature-page aria-label="PDF page ${page}"></canvas>
        <canvas data-signature-overlay aria-hidden="true"></canvas>
      </div>
    </div>
    ${state.signatureError ? `<p class="muted" style="color:var(--danger);margin:10px 0 0">${escapeHtml(state.signatureError)}</p>` : ""}
    <div class="signature-selection">
      <span class="muted" data-signature-selected-label>${selected ? `Selected on page ${selected.page} — drag to move or use the corner handle.` : "Select a placement to move, resize, or delete it."}</span>
      <div class="signature-selection-actions">
        <button class="button button-secondary" type="button" data-signature-action="resize-down" aria-label="Make signature smaller" ${selected ? "" : "disabled"}>−</button>
        <button class="button button-secondary" type="button" data-signature-action="resize-up" aria-label="Make signature larger" ${selected ? "" : "disabled"}>+</button>
        <button class="button button-secondary" type="button" data-signature-action="delete-placement" ${selected ? "" : "disabled"}>${icon("close")}Delete</button>
      </div>
    </div>
    ${placementList(state)}
  </div>`;
}

export function signatureWorkspace(state) {
  ensureState(state);
  return `<div class="signature-workspace" data-signature-root>
    <div class="signature-create panel">
      <div class="signature-tabs" role="tablist" aria-label="Signature method">
        ${MODES.map((mode) => `<button class="signature-tab" type="button" role="tab" aria-selected="${state.signatureMode === mode.id}" data-signature-action="mode:${mode.id}">${icon(mode.icon, "", 17)}${mode.label}</button>`).join("")}
      </div>
      ${modePanel(state)}
      ${previewPanel(state)}
    </div>
    ${state.signatureLoading
      ? `<div class="panel" style="padding:20px;text-align:center"><strong>Opening PDF</strong><p class="muted" style="margin:6px 0 0">Preparing the page for signature placement.</p></div>`
      : placementPanel(state)}
  </div>`;
}

export function syncSignature(state, actions) {
  ensureState(state);
  session.actions = actions;
  if (state.screen !== "tool" || state.activeTool !== "add-signature" || state.step !== 2) {
    if (session.file || session.doc || session.loadingTask || session.loading) destroySignatureSession();
    return;
  }

  const file = state.files?.find((entry) => entry?.file && (!entry.status || entry.status === "ready"))?.file ?? null;
  if (!file) {
    destroySignatureSession();
    return;
  }
  if (session.file !== file) {
    void loadSignatureDocument(state, file, actions);
    return;
  }
  if (!session.doc) return;

  const root = document.querySelector("[data-signature-root]");
  if (!root) return;
  attachSignatureEvents(root, state, actions);
  paintPad(root);
  updateSignatureControls(root, state);
  void renderSignaturePage(state, root).catch(() => {});
}
