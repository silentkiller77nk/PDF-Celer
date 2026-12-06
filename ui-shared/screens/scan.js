import { icon } from "../icons.js";
import { escapeHtml } from "../components.js";
import {
  cameraErrorMessage,
  capturePhoto,
  pickCapturedPhoto,
  pickMultipleFiles,
  startCamera,
  stopCamera
} from "../../platform/platform.js";
import { inspectImageFile } from "../pdf/image-to-pdf.js";
import {
  FULL_CROP,
  SCAN_FILTERS,
  SCAN_MAX_SIDE,
  applyScanFilter,
  defaultScanFilename,
  moveCropHandle,
  normalizeCrop,
  rotateCrop90,
  rotatedDimensions,
  scanOutputDimensions,
  setCropInset
} from "../pdf/scan.js";

const PREVIEW_MAX_SIDE = 1600;
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,.heic,.heif";

const session = {
  camera: null,
  cameraRequest: 0,
  images: new Map(),
  previewToken: 0,
  cropDrag: null,
  nextPageId: 1
};

function ensureState(state) {
  if (!Array.isArray(state.scanPages)) state.scanPages = [];
  if (state.scanActivePage === undefined) state.scanActivePage = null;
  if (!state.scanMode) state.scanMode = state.scanPages.length ? "review" : "capture";
  if (!state.scanCameraStatus) state.scanCameraStatus = "idle";
  if (state.scanCameraError === undefined) state.scanCameraError = "";
  if (state.scanError === undefined) state.scanError = "";
  if (!state.scanFilename) state.scanFilename = defaultScanFilename();
  if (!state.scanPageSize) state.scanPageSize = "fit";
  for (const page of state.scanPages) {
    page.rotation = ((Number(page.rotation) || 0) % 360 + 360) % 360;
    page.crop = normalizeCrop(page.crop ?? FULL_CROP);
    if (!SCAN_FILTERS.some((filter) => filter.id === page.filter)) page.filter = "original";
  }
}

function activePage(state) {
  return state.scanPages.find((page) => page.id === state.scanActivePage) ?? state.scanPages[0] ?? null;
}

function percent(value) {
  return `${Math.round(value * 10000) / 100}%`;
}

function pageCountLabel(count) {
  return `${count} page${count === 1 ? "" : "s"}`;
}

function cameraPanel(state) {
  const status = state.scanCameraStatus;
  if (status === "ready") {
    return `<div class="scan-capture-panel">
      <div class="scan-camera-frame">
        <div class="scan-video-host" data-scan-video-host aria-label="Live camera preview"></div>
        <span class="scan-camera-guide" aria-hidden="true"></span>
      </div>
      <div class="scan-capture-actions">
        <button class="button button-quiet" type="button" data-scan-action="close-camera">Close camera</button>
        <button class="scan-shutter" type="button" data-scan-action="capture-page" aria-label="Capture page" ${state.scanBusy ? "disabled" : ""}><span></span></button>
        <button class="button button-secondary" type="button" data-scan-action="add-photos" ${state.scanBusy ? "disabled" : ""}>${icon("image", "", 17)}Add photos</button>
      </div>
      <p class="muted scan-center-copy">Center the document, then capture. You can crop and enhance it next.</p>
    </div>`;
  }

  if (status === "starting") {
    return `<div class="scan-capture-panel scan-empty-camera">
      <span class="drop-icon">${icon("scan", "", 30)}</span>
      <h2>Opening the camera…</h2>
      <p class="muted">Allow camera access when your browser asks. The rear camera is preferred when available.</p>
      <button class="button button-quiet" type="button" data-scan-action="close-camera">Cancel camera</button>
    </div>`;
  }

  return `<div class="scan-capture-panel scan-empty-camera">
    <span class="drop-icon">${icon("scan", "", 30)}</span>
    <h2>${state.scanPages.length ? "Add another scanned page" : "Capture a document"}</h2>
    <p class="muted">Use your live camera, or choose existing photos. Images stay on this device.</p>
    ${status === "error" ? `<div class="scan-camera-error" role="alert"><strong>Camera unavailable</strong><p>${escapeHtml(state.scanCameraError)}</p></div>` : ""}
    <div class="scan-open-actions">
      <button class="button button-primary" type="button" data-scan-action="open-camera" ${state.scanBusy ? "disabled" : ""}>${icon("scan", "", 18)}${status === "error" ? "Try camera again" : "Open camera"}</button>
      <button class="button button-secondary" type="button" data-scan-action="${status === "error" ? "photo-fallback" : "add-photos"}" ${state.scanBusy ? "disabled" : ""}>${icon("image", "", 18)}${status === "error" ? "Use photo instead" : "Add photos"}</button>
    </div>
    ${status === "error" ? `<button class="button button-quiet" type="button" data-scan-action="add-photos">Choose multiple photos</button>` : `<small class="muted">Camera capture requires HTTPS or localhost and camera permission.</small>`}
  </div>`;
}

function cropInsetControl(side, label, value) {
  return `<label class="scan-inset-control">
    <span><span>${label}</span><output data-scan-inset-value="${side}">${Math.round(value * 100)}%</output></span>
    <input type="range" min="0" max="90" step="1" value="${Math.round(value * 100)}" data-scan-inset="${side}" aria-label="${label} crop inset">
  </label>`;
}

function reviewPanel(state, page) {
  const index = state.scanPages.indexOf(page);
  const crop = normalizeCrop(page.crop);
  return `<div class="scan-review-panel">
    <div class="scan-review-heading">
      <div><strong>Page ${index + 1} of ${state.scanPages.length}</strong><small class="muted">${escapeHtml(page.name)}</small></div>
      <button class="button button-secondary" type="button" data-scan-action="rotate">${icon("rotate", "", 17)}Rotate 90°</button>
    </div>
    <div class="scan-preview-stage">
      <div class="scan-preview-frame" data-scan-preview-frame>
        <canvas data-scan-preview width="600" height="400" aria-label="Filtered preview of page ${index + 1}"></canvas>
        <div class="scan-crop-layer" data-scan-crop-layer>
          <div class="scan-crop-selection" data-scan-crop-selection style="left:${percent(crop.left)};top:${percent(crop.top)};width:${percent(crop.width)};height:${percent(crop.height)}">
            ${["nw", "ne", "sw", "se"].map((handle) => `<button class="scan-crop-handle scan-crop-${handle}" type="button" data-crop-handle="${handle}" aria-label="Move ${handle === "nw" ? "top left" : handle === "ne" ? "top right" : handle === "sw" ? "bottom left" : "bottom right"} crop handle"></button>`).join("")}
          </div>
        </div>
      </div>
    </div>
    <div class="scan-filter-block">
      <span class="field-title">Filter</span>
      <div class="scan-filter-row" role="group" aria-label="Document filter">
        ${SCAN_FILTERS.map((filter) => `<button class="scan-filter-choice" type="button" data-scan-action="set-filter" data-filter-id="${filter.id}" aria-pressed="${page.filter === filter.id}"><span>${filter.label}</span>${filter.note ? `<small>${filter.note}</small>` : ""}</button>`).join("")}
      </div>
    </div>
    <div class="scan-crop-settings">
      <div class="scan-crop-settings-heading"><span class="field-title">Crop insets</span><button class="button button-quiet" type="button" data-scan-action="reset-crop">Reset crop</button></div>
      <div class="scan-inset-grid">
        ${cropInsetControl("left", "Left", crop.left)}
        ${cropInsetControl("top", "Top", crop.top)}
        ${cropInsetControl("right", "Right", 1 - crop.left - crop.width)}
        ${cropInsetControl("bottom", "Bottom", 1 - crop.top - crop.height)}
      </div>
      <small class="muted">Drag any corner on the preview, or use the sliders. Crop values are relative to the rotated page.</small>
    </div>
  </div>`;
}

function pagesPanel(state) {
  const pages = state.scanPages;
  const selected = activePage(state);
  const selectedIndex = selected ? pages.indexOf(selected) : -1;
  return `<div class="scan-pages-block">
    <div class="scan-side-heading"><h2>Scanned pages</h2><span class="scan-page-count">${pages.length}</span></div>
    ${pages.length
      ? `<ol class="scan-page-list">${pages.map((page, index) => `<li>
          <button class="scan-page-select ${page.id === selected?.id ? "is-active" : ""}" type="button" data-scan-action="select-page" data-page-id="${page.id}" aria-pressed="${page.id === selected?.id}">
            <span class="scan-thumb"><img src="${escapeHtml(page.url)}" alt="" loading="lazy"><span>${index + 1}</span></span>
            <span class="scan-page-select-copy"><strong>Page ${index + 1}</strong><small>${escapeHtml(page.name)}</small></span>
          </button>
        </li>`).join("")}</ol>
        <div class="scan-page-actions" role="group" aria-label="Arrange selected page">
          <button class="button button-secondary" type="button" data-scan-action="move-up" ${selectedIndex <= 0 ? "disabled" : ""}>${icon("up", "", 16)}Move up</button>
          <button class="button button-secondary" type="button" data-scan-action="move-down" ${selectedIndex < 0 || selectedIndex >= pages.length - 1 ? "disabled" : ""}>${icon("down", "", 16)}Move down</button>
          <button class="button button-danger" type="button" data-scan-action="delete-page" ${!selected ? "disabled" : ""}>${icon("trash", "", 16)}Delete page</button>
        </div>`
      : `<div class="scan-no-pages"><strong>No pages yet</strong><p>Capture or add at least one photo to create a PDF.</p></div>`}
    <div class="scan-add-row">
      <button class="button button-secondary" type="button" data-scan-action="open-camera" ${state.scanBusy ? "disabled" : ""}>${icon("scan", "", 16)}Camera</button>
      <button class="button button-secondary" type="button" data-scan-action="add-photos" ${state.scanBusy ? "disabled" : ""}>${icon("plus", "", 16)}Photos</button>
    </div>
  </div>`;
}

function exportPanel(state) {
  const count = state.scanPages.length;
  return `<div class="scan-export-options">
    <h2>PDF options</h2>
    <div class="field"><span class="field-title">Page size</span><div class="choice-row">
      ${[["fit", "Fit image"], ["a4", "A4"], ["letter", "Letter"]].map(([value, label]) => `<button class="choice" type="button" data-setting="scanPageSize:${value}" aria-pressed="${state.scanPageSize === value}">${label}</button>`).join("")}
    </div></div>
    <label class="field"><span class="field-title">File name</span><input class="text-input" type="text" data-input="scan-filename" value="${escapeHtml(state.scanFilename)}" autocomplete="off"></label>
    <p class="muted scan-export-note">${count ? `${pageCountLabel(count)} will be exported in the shown order.` : "Create PDF becomes available after you add a page."}</p>
    <button class="button button-primary scan-create-button" type="button" data-action="scan-export" ${!count || state.scanBusy ? "disabled" : ""}>${icon("file", "", 18)}${state.scanBusy ? "Reading photos…" : "Create PDF"}</button>
  </div>`;
}

function unsavedDialog() {
  return `<div class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="scan-discard-title"><h2 id="scan-discard-title">Discard scanned pages?</h2><p>Your scanned pages have not been saved into a PDF yet. Leaving now will discard them.</p><div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" type="button" data-action="keep-scan">Keep scanning</button><button class="button button-danger" type="button" data-action="discard-scan">Discard pages</button></div></section></div>`;
}

export function scanScreen(state) {
  ensureState(state);
  const page = activePage(state);
  const showCamera = state.scanMode === "capture" || !page;
  return `<section class="scan-workspace screen-enter" data-scan-root>
    <button class="back-link" type="button" data-action="scan-cancel">${icon("back")} Cancel scan</button>
    <div class="scan-title-row"><div><p class="eyebrow">Scan and OCR</p><h1 class="page-heading">Scan Document to PDF</h1></div><span class="scan-title-count">${pageCountLabel(state.scanPages.length)}</span></div>
    <p class="muted scan-intro">Capture pages, adjust each document, then create one PDF locally.</p>
    ${state.scanError ? `<div class="scan-error" role="alert">${icon("close", "", 17)}<span>${escapeHtml(state.scanError)}</span></div>` : ""}
    <div class="scan-layout">
      <div class="panel scan-main">${showCamera ? cameraPanel(state) : reviewPanel(state, page)}</div>
      <aside class="panel scan-sidebar">${pagesPanel(state)}${exportPanel(state)}</aside>
    </div>
    <p class="scan-privacy">${icon("lock", "", 13)} Photos and PDF output stay on this device. Camera video is never recorded or uploaded.</p>
    ${state.dialog === "scan-unsaved" ? unsavedDialog() : ""}
  </section>`;
}

function releaseImage(page) {
  const cached = session.images.get(page.id);
  session.images.delete(page.id);
  if (cached) {
    cached.image.onload = null;
    cached.image.onerror = null;
    cached.image.src = "";
  }
}

function releasePage(page) {
  releaseImage(page);
  if (page.url?.startsWith("blob:")) URL.revokeObjectURL(page.url);
  page.url = "";
}

export function stopScanCamera(state) {
  session.cameraRequest += 1;
  const camera = session.camera;
  session.camera = null;
  if (camera) stopCamera(camera);
  if (state) state.scanCameraStatus = "idle";
}

export function clearScanPages(state) {
  session.previewToken += 1;
  for (const page of state.scanPages ?? []) releasePage(page);
  state.scanPages = [];
  state.scanActivePage = null;
}

export function destroyScanSession(state) {
  stopScanCamera(state);
  session.cropDrag = null;
  clearScanPages(state);
  if (typeof document !== "undefined") {
    for (const canvas of document.querySelectorAll("[data-scan-preview]")) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

function loadPageImage(page) {
  const cached = session.images.get(page.id);
  if (cached) return cached.promise;

  const image = new Image();
  image.decoding = "async";
  const entry = { image, promise: null };
  entry.promise = new Promise((resolve, reject) => {
    image.onload = () => {
      page.width = image.naturalWidth;
      page.height = image.naturalHeight;
      resolve(image);
    };
    image.onerror = () => {
      session.images.delete(page.id);
      reject(new Error(`${page.name} could not be decoded.`));
    };
    image.src = page.url;
  });
  session.images.set(page.id, entry);
  return entry.promise;
}

function renderLoadedPage(page, image, canvas, { crop = FULL_CROP, maxSide = SCAN_MAX_SIDE } = {}) {
  const sourceWidth = image.naturalWidth;
  const sourceHeight = image.naturalHeight;
  if (!sourceWidth || !sourceHeight) throw new Error(`${page.name} has no readable pixels.`);

  const dimensions = scanOutputDimensions(sourceWidth, sourceHeight, page.rotation, crop, maxSide);
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  const context = canvas.getContext("2d", { willReadFrequently: page.filter !== "original" });
  if (!context) throw new Error("A drawing canvas is unavailable.");

  context.save();
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, dimensions.width, dimensions.height);
  const rotated = rotatedDimensions(sourceWidth, sourceHeight, page.rotation);
  const selection = normalizeCrop(crop);
  context.scale(
    dimensions.width / (rotated.width * selection.width),
    dimensions.height / (rotated.height * selection.height)
  );
  context.translate(-selection.left * rotated.width, -selection.top * rotated.height);
  if (page.rotation === 90) {
    context.translate(sourceHeight, 0);
    context.rotate(Math.PI / 2);
  } else if (page.rotation === 180) {
    context.translate(sourceWidth, sourceHeight);
    context.rotate(Math.PI);
  } else if (page.rotation === 270) {
    context.translate(0, sourceWidth);
    context.rotate(-Math.PI / 2);
  }
  context.drawImage(image, 0, 0, sourceWidth, sourceHeight);
  context.restore();

  if (page.filter !== "original") {
    const imageData = context.getImageData(0, 0, dimensions.width, dimensions.height);
    const filtered = applyScanFilter(imageData, page.filter);
    imageData.data.set(filtered.data);
    context.putImageData(imageData, 0, 0);
  }
}

async function drawPreview(state, root, page) {
  const canvas = root.querySelector("[data-scan-preview]");
  if (!canvas) return;
  const token = ++session.previewToken;
  const image = await loadPageImage(page);
  if (token !== session.previewToken || state.scanActivePage !== page.id || !canvas.isConnected) return;
  renderLoadedPage(page, image, canvas, { maxSide: PREVIEW_MAX_SIDE });
  updateCropUi(root, page);
}

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

export async function createScanEntries(pages, { signal, onProgress } = {}) {
  if (!pages.length) throw new Error("Add at least one scanned page.");
  if (typeof document === "undefined") throw new Error("Scan export requires a browser canvas.");

  const entries = [];
  let canvas = null;
  try {
    canvas = document.createElement("canvas");
    for (let index = 0; index < pages.length; index += 1) {
      throwIfAborted(signal);
      const page = pages[index];
      const image = await loadPageImage(page);
      throwIfAborted(signal);
      renderLoadedPage(page, image, canvas, { crop: page.crop, maxSide: SCAN_MAX_SIDE });
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (result) => result ? resolve(result) : reject(new Error(`${page.name} could not be encoded.`)),
          "image/jpeg",
          0.92
        );
      });
      throwIfAborted(signal);
      entries.push({
        name: `scan-page-${index + 1}.jpg`,
        type: "image/jpeg",
        status: "ready",
        bytes: new Uint8Array(await blob.arrayBuffer())
      });
      onProgress?.({ done: index + 1, total: pages.length });
    }
    return entries;
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  }
}

async function addScanFiles(files, state, actions) {
  if (!files?.length) {
    actions.toast("No photo selected");
    return 0;
  }

  state.scanBusy = true;
  state.scanError = "";
  actions.render();
  const added = [];
  const problems = [];
  try {
    for (const file of files) {
      if (!file || file.size === 0) {
        problems.push(`${file?.name || "Photo"}: This file is empty (0 bytes).`);
        continue;
      }
      try {
        const inspection = await inspectImageFile(file);
        if (inspection.status !== "ready") {
          problems.push(`${file.name}: ${inspection.error}`);
          continue;
        }
        const page = {
          id: session.nextPageId++,
          name: file.name || `Photo ${state.scanPages.length + added.length + 1}.jpg`,
          file,
          url: URL.createObjectURL(file),
          width: 0,
          height: 0,
          rotation: 0,
          crop: { ...FULL_CROP },
          filter: "original"
        };
        added.push(page);
      } catch {
        problems.push(`${file.name}: This image could not be read.`);
      }
    }
  } finally {
    state.scanBusy = false;
  }

  if (added.length) {
    stopScanCamera(state);
    state.scanPages = [...state.scanPages, ...added];
    state.scanActivePage = added[added.length - 1].id;
    state.scanMode = "review";
  }
  state.scanError = problems.join(" ");
  actions.render();
  if (added.length && !problems.length) actions.toast(`${pageCountLabel(added.length)} added`);
  else if (added.length) actions.toast(`${added.length} added · ${problems.length} rejected`);
  else actions.toast("No supported photos were added");
  return added.length;
}

async function openScanCamera(state, actions) {
  stopScanCamera(state);
  const request = session.cameraRequest;
  state.scanMode = "capture";
  state.scanCameraStatus = "starting";
  state.scanCameraError = "";
  state.scanError = "";
  actions.render();
  try {
    const camera = await startCamera();
    if (request !== session.cameraRequest || state.screen !== "scan" || state.scanMode !== "capture") {
      stopCamera(camera);
      return;
    }
    session.camera = camera;
    state.scanCameraStatus = "ready";
    actions.render();
  } catch (error) {
    if (request !== session.cameraRequest) return;
    state.scanCameraStatus = "error";
    state.scanCameraError = cameraErrorMessage(error);
    actions.render();
  }
}

async function captureCurrentPage(state, actions) {
  if (!session.camera) {
    await openScanCamera(state, actions);
    return;
  }
  state.scanError = "";
  try {
    const file = await capturePhoto(session.camera);
    stopScanCamera(state);
    if (file) await addScanFiles([file], state, actions);
    else actions.render();
  } catch (error) {
    stopScanCamera(state);
    state.scanCameraStatus = "error";
    state.scanCameraError = cameraErrorMessage(error);
    state.scanMode = "capture";
    actions.render();
  }
}

function moveSelectedPage(state, offset) {
  const page = activePage(state);
  const index = state.scanPages.indexOf(page);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= state.scanPages.length) return;
  const pages = [...state.scanPages];
  [pages[index], pages[target]] = [pages[target], pages[index]];
  state.scanPages = pages;
}

function deleteSelectedPage(state) {
  const page = activePage(state);
  const index = state.scanPages.indexOf(page);
  if (index < 0) return;
  releasePage(page);
  state.scanPages = state.scanPages.filter((item) => item.id !== page.id);
  const next = state.scanPages[Math.min(index, state.scanPages.length - 1)] ?? null;
  state.scanActivePage = next?.id ?? null;
  if (!next) state.scanMode = "capture";
  session.previewToken += 1;
}

async function handleScanAction(action, button, state, actions) {
  const page = activePage(state);
  if (action === "open-camera") {
    await openScanCamera(state, actions);
    return;
  }
  if (action === "close-camera") {
    stopScanCamera(state);
    state.scanMode = state.scanPages.length ? "review" : "capture";
    state.scanCameraError = "";
    actions.render();
    return;
  }
  if (action === "capture-page") {
    await captureCurrentPage(state, actions);
    return;
  }
  if (action === "add-photos" || action === "photo-fallback") {
    stopScanCamera(state);
    state.scanCameraError = "";
    const files = action === "photo-fallback"
      ? [await pickCapturedPhoto()].filter(Boolean)
      : await pickMultipleFiles(IMAGE_ACCEPT);
    await addScanFiles(files, state, actions);
    return;
  }
  if (!page) return;

  if (action === "select-page") {
    stopScanCamera(state);
    state.scanActivePage = Number(button.dataset.pageId);
    state.scanMode = "review";
  } else if (action === "set-filter") {
    page.filter = button.dataset.filterId;
  } else if (action === "rotate") {
    page.rotation = (page.rotation + 90) % 360;
    page.crop = rotateCrop90(page.crop);
  } else if (action === "reset-crop") {
    page.crop = { ...FULL_CROP };
  } else if (action === "move-up") {
    moveSelectedPage(state, -1);
  } else if (action === "move-down") {
    moveSelectedPage(state, 1);
  } else if (action === "delete-page") {
    deleteSelectedPage(state);
  }
  actions.render();
}

function updateCropUi(root, page) {
  const crop = normalizeCrop(page.crop);
  const selection = root.querySelector("[data-scan-crop-selection]");
  if (selection) {
    selection.style.left = percent(crop.left);
    selection.style.top = percent(crop.top);
    selection.style.width = percent(crop.width);
    selection.style.height = percent(crop.height);
  }
  const values = {
    left: crop.left,
    top: crop.top,
    right: 1 - crop.left - crop.width,
    bottom: 1 - crop.top - crop.height
  };
  for (const [side, value] of Object.entries(values)) {
    const input = root.querySelector(`[data-scan-inset="${side}"]`);
    const output = root.querySelector(`[data-scan-inset-value="${side}"]`);
    if (input) input.value = String(Math.round(value * 100));
    if (output) output.textContent = `${Math.round(value * 100)}%`;
  }
}

function attachScanEvents(root, state, actions) {
  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-scan-action]");
    if (!button || button.disabled) return;
    void handleScanAction(button.dataset.scanAction, button, state, actions).catch((error) => {
      state.scanBusy = false;
      state.scanError = error?.message || "The photo could not be added.";
      actions.render();
    });
  });

  root.addEventListener("input", (event) => {
    const side = event.target.dataset.scanInset;
    if (!side) return;
    const page = activePage(state);
    if (!page) return;
    page.crop = setCropInset(page.crop, side, Number(event.target.value) / 100);
    updateCropUi(root, page);
  });

  root.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest("[data-crop-handle]");
    const frame = root.querySelector("[data-scan-preview-frame]");
    const page = activePage(state);
    if (!handle || !frame || !page) return;
    event.preventDefault();
    try {
      handle.setPointerCapture?.(event.pointerId);
    } catch {
      // The drag can still be tracked through root pointermove events.
    }
    session.cropDrag = {
      pointerId: event.pointerId,
      handle: handle.dataset.cropHandle,
      frame,
      pageId: page.id
    };
  });

  root.addEventListener("pointermove", (event) => {
    const drag = session.cropDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const page = state.scanPages.find((item) => item.id === drag.pageId);
    if (!page) return;
    const rect = drag.frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    page.crop = moveCropHandle(
      page.crop,
      drag.handle,
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height
    );
    updateCropUi(root, page);
  });

  const finishDrag = (event) => {
    if (session.cropDrag?.pointerId === event.pointerId) session.cropDrag = null;
  };
  root.addEventListener("pointerup", finishDrag);
  root.addEventListener("pointercancel", finishDrag);

  root.addEventListener("keydown", (event) => {
    const handle = event.target.closest("[data-crop-handle]");
    const page = activePage(state);
    if (!handle || !page) return;
    const deltas = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const amount = event.shiftKey ? 5 : 1;
    const crop = normalizeCrop(page.crop);
    const name = handle.dataset.cropHandle;
    const x = name.includes("w") ? crop.left : crop.left + crop.width;
    const y = name.includes("n") ? crop.top : crop.top + crop.height;
    page.crop = moveCropHandle(crop, name, x + delta[0] * amount, y + delta[1] * amount);
    updateCropUi(root, page);
  });
}

export function syncScan(state, actions) {
  ensureState(state);
  if (state.screen !== "scan") {
    stopScanCamera(state);
    session.cropDrag = null;
    return;
  }

  const root = document.querySelector("[data-scan-root]");
  if (!root) return;
  attachScanEvents(root, state, actions);

  if (state.scanMode !== "capture" && session.camera) stopScanCamera(state);
  if (state.scanCameraStatus === "ready" && session.camera) {
    const host = root.querySelector("[data-scan-video-host]");
    if (host && host.firstChild !== session.camera.video) host.replaceChildren(session.camera.video);
    session.camera.video.play().catch(() => {});
  }

  const page = activePage(state);
  if (page && state.scanMode === "review") {
    void drawPreview(state, root, page).catch((error) => {
      if (state.screen !== "scan") return;
      state.scanError = error?.message || "The page preview could not be drawn.";
      actions.render();
    });
  }
}
