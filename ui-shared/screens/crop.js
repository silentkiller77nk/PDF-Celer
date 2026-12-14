import { escapeHtml } from "../components.js";
import { icon } from "../icons.js";
import { loadPdfJs } from "../pdf/pdfjs.js";
import {
  FULL_PDF_CROP,
  movePdfCropHandle,
  normalizePdfCrop,
  pdfCropInsets,
  setPdfCropInset
} from "../pdf/crop.js";

let cropSession = null;

const FULL_CROP = { ...FULL_PDF_CROP };
const HANDLE_DELTA = 0.01;

function readyEntry(state) {
  return (state.files ?? []).find((file) => file?.file && (!file.status || file.status === "ready"));
}

function ensureCropState(state) {
  state.cropScope ??= "all";
  state.cropPage = Math.max(1, Number(state.cropPage) || 1);
  state.cropBox = normalizePdfCrop(state.cropBox ?? FULL_CROP);
  return state;
}

function pct(value) {
  return `${(value * 100).toFixed(2)}%`;
}

function viewerInsets(crop) {
  const insets = pdfCropInsets(crop);
  return {
    left: insets.left / 100,
    right: insets.right / 100,
    top: insets.top / 100,
    bottom: insets.bottom / 100
  };
}

function selectionStyle(crop) {
  return `left:${pct(crop.left)};top:${pct(crop.top)};width:${pct(crop.width)};height:${pct(crop.height)}`;
}

function cropMarkup(state, entry) {
  const crop = state.cropBox ?? FULL_CROP;
  const page = Math.max(1, state.cropPage || 1);
  const total = entry?.pages ?? 0;
  const insets = viewerInsets(crop);
  const insetField = (side, label) => `<label class="crop-inset"><span>${label} <output data-crop-inset-value="${side}">${Math.round(insets[side] * 100)}%</output></span>
    <input type="range" min="0" max="90" step="1" value="${Math.round(insets[side] * 100)}" data-crop-inset="${side}" aria-label="${label} crop inset"></label>`;
  return `<div class="crop-app">
    <div class="crop-toolbar">
      <button class="button button-secondary" type="button" data-crop-action="prev" ${page <= 1 ? "disabled" : ""}>${icon("back", "", 16)} Prev</button>
      <span class="crop-page-label" data-crop-page-label>Page ${page}${total ? ` of ${total}` : ""}</span>
      <button class="button button-secondary" type="button" data-crop-action="next" ${total && page >= total ? "disabled" : ""}>Next ${icon("arrow", "", 16)}</button>
      <button class="button button-quiet" type="button" data-crop-action="reset">${icon("close", "", 16)} Reset crop</button>
    </div>
    <div class="crop-stage panel">
      <div class="crop-frame" data-crop-frame>
        <canvas data-crop-canvas width="320" height="420"></canvas>
        <div class="crop-layer" data-crop-layer>
          <div class="crop-selection" data-crop-selection style="${selectionStyle(crop)}">
            ${["nw", "ne", "sw", "se"].map((handle) => `<button type="button" class="crop-handle crop-handle-${handle}" data-crop-handle="${handle}" aria-label="Crop ${handle} handle"></button>`).join("")}
          </div>
        </div>
      </div>
      <p class="crop-loading muted" data-crop-loading>Rendering page…</p>
    </div>
    <div class="crop-insets panel">
      <strong>Crop insets</strong>
      <div class="crop-inset-grid">
        ${insetField("top", "Top")}
        ${insetField("right", "Right")}
        ${insetField("bottom", "Bottom")}
        ${insetField("left", "Left")}
      </div>
      <p class="muted">Drag a corner handle or use arrow keys. The crop keeps at least 5% of each page dimension.</p>
    </div>
  </div>`;
}

function updateCropUi(root, state, total) {
  const crop = normalizePdfCrop(state.cropBox ?? FULL_CROP);
  const selection = root.querySelector("[data-crop-selection]");
  if (selection) selection.style.cssText = selectionStyle(crop);
  const insets = viewerInsets(crop);
  for (const side of ["top", "right", "bottom", "left"]) {
    const output = root.querySelector(`[data-crop-inset-value="${side}"]`);
    if (output) output.textContent = `${Math.round(insets[side] * 100)}%`;
    const input = root.querySelector(`[data-crop-inset="${side}"]`);
    if (input && document.activeElement !== input) input.value = String(Math.round(insets[side] * 100));
  }
  const page = Math.max(1, Number(state.cropPage) || 1);
  const label = root.querySelector("[data-crop-page-label]");
  if (label) label.textContent = `Page ${page}${total ? ` of ${total}` : ""}`;
  const prev = root.querySelector('[data-crop-action="prev"]');
  const next = root.querySelector('[data-crop-action="next"]');
  if (prev) prev.disabled = page <= 1;
  if (next) next.disabled = Boolean(total) && page >= total;
}

function bindCrop(root, state, context) {
  if (root.dataset.cropBound === "1") return;
  root.dataset.cropBound = "1";
  root.addEventListener("click", (event) => {
    const actionButton = event.target.closest("[data-crop-action]");
    if (!actionButton) return;
    const session = cropSession;
    const total = session?.doc?.numPages ?? readyEntry(state)?.pages ?? 0;
    if (actionButton.dataset.cropAction === "prev") {
      state.cropPage = Math.max(1, (Number(state.cropPage) || 1) - 1);
      void renderCurrentPage(root, state, context);
    } else if (actionButton.dataset.cropAction === "next") {
      state.cropPage = Math.min(total || Number(state.cropPage) + 1, (Number(state.cropPage) || 1) + 1);
      void renderCurrentPage(root, state, context);
    } else if (actionButton.dataset.cropAction === "reset") {
      state.cropBox = { ...FULL_CROP };
      updateCropUi(root, state, total);
      context?.toast?.("Crop reset");
    }
  });
  root.addEventListener("input", (event) => {
    const input = event.target.closest("[data-crop-inset]");
    if (!input) return;
    const side = input.dataset.cropInset;
    state.cropBox = setPdfCropInset(normalizePdfCrop(state.cropBox ?? FULL_CROP), side, Number(input.value) / 100);
    updateCropUi(root, state, cropSession?.doc?.numPages ?? 0);
  });
  root.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest("[data-crop-handle]");
    if (!handle || !cropSession) return;
    const layer = root.querySelector("[data-crop-layer]");
    const rect = layer?.getBoundingClientRect();
    if (!rect?.width || !rect?.height) return;
    event.preventDefault();
    handle.setPointerCapture?.(event.pointerId);
    cropSession.drag = {
      pointerId: event.pointerId,
      handle: handle.dataset.cropHandle,
      startX: (event.clientX - rect.left) / rect.width,
      startY: (event.clientY - rect.top) / rect.height,
      startCrop: { ...normalizePdfCrop(state.cropBox ?? FULL_CROP) }
    };
  });
  root.addEventListener("pointermove", (event) => {
    const drag = cropSession?.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const layer = root.querySelector("[data-crop-layer]");
    const rect = layer?.getBoundingClientRect();
    if (!rect?.width || !rect?.height) return;
    const dx = (event.clientX - rect.left) / rect.width - drag.startX;
    const dy = (event.clientY - rect.top) / rect.height - drag.startY;
    state.cropBox = movePdfCropHandle(drag.startCrop, drag.handle, dx, dy);
    updateCropUi(root, state, cropSession?.doc?.numPages ?? 0);
  });
  const endDrag = (event) => {
    if (cropSession?.drag?.pointerId === event.pointerId) cropSession.drag = null;
  };
  root.addEventListener("pointerup", endDrag);
  root.addEventListener("pointercancel", endDrag);
  root.addEventListener("keydown", (event) => {
    const handle = event.target.closest?.("[data-crop-handle]");
    if (!handle) return;
    const deltas = {
      ArrowLeft: [-HANDLE_DELTA, 0],
      ArrowRight: [HANDLE_DELTA, 0],
      ArrowUp: [0, -HANDLE_DELTA],
      ArrowDown: [0, HANDLE_DELTA]
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    state.cropBox = movePdfCropHandle(normalizePdfCrop(state.cropBox ?? FULL_CROP), handle.dataset.cropHandle, delta[0] * step, delta[1] * step);
    updateCropUi(root, state, cropSession?.doc?.numPages ?? 0);
  });
}

async function ensureDocument(session, entry) {
  if (session.doc || session.loadingTask) return;
  const pdfjs = await loadPdfJs();
  session.data ??= new Uint8Array(await entry.file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: session.data });
  session.loadingTask = loadingTask;
  session.doc = await loadingTask.promise;
  session.loadingTask = null;
}

async function renderCurrentPage(root, state, context) {
  const session = cropSession;
  if (!session?.doc) return;
  const generation = session.generation;
  const total = session.doc.numPages;
  state.cropPage = Math.min(Math.max(1, Number(state.cropPage) || 1), total);
  const loading = root.querySelector("[data-crop-loading]");
  if (loading) loading.hidden = false;
  try {
    const page = await session.doc.getPage(state.cropPage);
    if (!cropSession || cropSession.generation !== generation || cropSession !== session) return;
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.min(
      dpr,
      1600 / Math.max(1, base.width, base.height),
      Math.sqrt(6_000_000 / Math.max(1, base.width * base.height))
    );
    const viewport = page.getViewport({ scale });
    const canvas = root.querySelector("[data-crop-canvas]");
    if (!canvas) return;
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const renderTask = page.render({ canvasContext: canvas.getContext("2d"), viewport });
    session.renderTask = renderTask;
    await renderTask.promise;
    if (!cropSession || cropSession.generation !== generation || cropSession !== session) return;
    updateCropUi(root, state, total);
  } catch (error) {
    if (cropSession === session && session.generation === generation) {
      context?.toast?.(error?.message || "This PDF could not be previewed.");
    }
  } finally {
    if (cropSession === session && session.generation === generation) {
      session.renderTask = null;
      const loading = root.querySelector("[data-crop-loading]");
      if (loading) loading.hidden = true;
    }
  }
}

export function destroyCropSession() {
  if (!cropSession) return;
  const session = cropSession;
  cropSession = null;
  session.generation += 1;
  session.drag = null;
  try {
    session.renderTask?.cancel();
  } catch {
    // Already cancelled.
  }
  try {
    session.loadingTask?.destroy?.().catch(() => {});
  } catch {
    // Already destroyed.
  }
  try {
    session.doc?.destroy?.();
  } catch {
    // Already destroyed.
  }
  if (session.data) {
    try {
      session.data.fill(0);
    } catch {
      // Ignore typed-array cleanup failures.
    }
    session.data = null;
  }
  document.querySelectorAll("[data-crop-canvas]").forEach((canvas) => {
    canvas.width = 0;
    canvas.height = 0;
  });
}

export function syncCrop(state, context = {}) {
  ensureCropState(state);
  const root = document.querySelector("[data-crop-root]");
  if (!root) {
    destroyCropSession();
    return;
  }
  const entry = readyEntry(state);
  if (!entry) {
    destroyCropSession();
    root.innerHTML = `<div class="panel" style="padding:18px;margin:14px 0"><strong>Choose a PDF first.</strong><p class="muted" style="margin:6px 0 0">Cropping stays on this device.</p></div>`;
    return;
  }
  if (cropSession && cropSession.file !== entry.file) destroyCropSession();
  if (!cropSession) {
    cropSession = { file: entry.file, data: null, doc: null, loadingTask: null, renderTask: null, drag: null, generation: 0 };
  }
  if (root.dataset.cropBound === "1") {
    updateCropUi(root, state, entry.pages);
    void ensureDocument(cropSession, entry).then(() => {
      if (cropSession && document.querySelector("[data-crop-root]")) void renderCurrentPage(root, state, context);
    }).catch(() => {});
    return;
  }
  root.innerHTML = cropMarkup(state, entry);
  bindCrop(root, state, context);
  updateCropUi(root, state, entry.pages);
  void ensureDocument(cropSession, entry).then(() => {
    if (!cropSession || !document.querySelector("[data-crop-root]")) return;
    void renderCurrentPage(root, state, context);
  }).catch((error) => {
    context?.toast?.(error?.message || "This PDF could not be previewed.");
  });
}
