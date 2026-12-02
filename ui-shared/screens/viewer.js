import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { icon } from "../icons.js";
import { escapeHtml, renderIconButton } from "../components.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const CORRUPT_MESSAGE = "This file could not be opened. It may be corrupt or not a PDF.";
const RENDER_ERROR_MESSAGE = "This page could not be rendered.";
const THUMB_MAX_WIDTH = 80;
const THUMB_MAX_SCALE = 0.35;
const THUMB_CACHE_LIMIT = 160;
const MAX_CANVAS_PIXELS = 6_000_000;

const session = {
  file: null,
  doc: null,
  loadingTask: null,
  loading: false,
  generation: 0,
  actions: null,
  pageCanvas: null,
  pageRenderTask: null,
  pageRenderKey: "",
  thumbs: new Map(),
  thumbQueue: [],
  thumbQueued: new Set(),
  thumbRunning: false,
  thumbPumpId: 0,
  thumbObserver: null,
  thumbRenderTask: null,
  password: null
};

const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, Number(value) || minimum));

function notifyRender() {
  session.actions?.render?.();
}

function notifyError(message) {
  if (session.actions?.onError) session.actions.onError(message);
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

function paintThumbnail(canvas, source) {
  if (!canvas || !source) return;
  if (canvas.width !== source.width) canvas.width = source.width;
  if (canvas.height !== source.height) canvas.height = source.height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0);
}

function stopThumbnails() {
  session.thumbPumpId += 1;
  session.thumbRunning = false;
  session.thumbQueue = [];
  session.thumbQueued.clear();
  session.thumbs.clear();
  if (session.thumbObserver) {
    session.thumbObserver.disconnect();
    session.thumbObserver = null;
  }
  if (session.thumbRenderTask) {
    try {
      session.thumbRenderTask.cancel();
    } catch {
      // The task may already have completed.
    }
    session.thumbRenderTask = null;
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
  if (session.pageCanvas) {
    session.pageCanvas.width = 0;
    session.pageCanvas.height = 0;
    session.pageCanvas = null;
  }
}

function destroySession() {
  session.generation += 1;
  session.loading = false;
  session.password = null;
  session.pageRenderKey = "";
  stopThumbnails();
  stopPageRender();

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

async function renderThumbnail(pageNumber, generation) {
  const doc = session.doc;
  if (!doc) return;
  let page;
  try {
    page = await doc.getPage(pageNumber);
  } catch {
    return;
  }
  if (generation !== session.generation) {
    cleanupPage(page);
    return;
  }

  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(THUMB_MAX_WIDTH / baseViewport.width, THUMB_MAX_SCALE);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const context = canvas.getContext("2d", { alpha: false });
    const task = page.render({ canvasContext: context, viewport });
    session.thumbRenderTask = task;
    try {
      await task.promise;
    } finally {
      if (session.thumbRenderTask === task) session.thumbRenderTask = null;
    }
    if (generation !== session.generation) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    if (session.thumbs.size >= THUMB_CACHE_LIMIT) {
      const oldest = session.thumbs.keys().next().value;
      session.thumbs.delete(oldest);
    }
    session.thumbs.set(pageNumber, canvas);
    document.querySelectorAll(`[data-thumb-page="${pageNumber}"]`).forEach((placeholder) => {
      paintThumbnail(placeholder, canvas);
    });
  } catch (error) {
    if (error?.name !== "RenderingCancelledException") {
      // A thumbnail failure must not prevent the main page from rendering.
    }
  } finally {
    cleanupPage(page);
  }
}

async function pumpThumbnails() {
  if (session.thumbRunning || !session.doc) return;
  session.thumbRunning = true;
  const pumpId = ++session.thumbPumpId;
  const generation = session.generation;

  while (session.thumbQueue.length) {
    const pageNumber = session.thumbQueue.shift();
    session.thumbQueued.delete(pageNumber);
    if (pumpId !== session.thumbPumpId || generation !== session.generation || !session.doc) break;
    if (session.thumbs.has(pageNumber)) continue;
    try {
      await renderThumbnail(pageNumber, generation);
    } catch {
      // Keep rendering the remaining thumbnails.
    }
  }

  if (pumpId === session.thumbPumpId) session.thumbRunning = false;
}

function enqueueThumbnail(pageNumber) {
  if (!session.doc || session.thumbs.has(pageNumber) || session.thumbQueued.has(pageNumber)) return;
  session.thumbQueued.add(pageNumber);
  session.thumbQueue.push(pageNumber);
}

function syncThumbnails(state) {
  if (state.layout !== "desktop" || !session.doc) {
    if (session.thumbObserver) {
      session.thumbObserver.disconnect();
      session.thumbObserver = null;
    }
    return;
  }

  const rail = document.querySelector("[data-viewer-thumb-rail]");
  if (!rail) return;
  const generation = session.generation;

  rail.querySelectorAll("[data-thumb-page]").forEach((canvas) => {
    const cached = session.thumbs.get(Number(canvas.dataset.thumbPage));
    if (cached) paintThumbnail(canvas, cached);
  });

  if (session.thumbObserver) session.thumbObserver.disconnect();
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver((entries) => {
      if (generation !== session.generation) return;
      entries.forEach((entry) => {
        if (entry.isIntersecting) enqueueThumbnail(Number(entry.target.dataset.thumbPage));
      });
      void pumpThumbnails().catch(() => {});
    }, { rootMargin: "220px" });
    session.thumbObserver = observer;
    rail.querySelectorAll("[data-thumb-page]").forEach((canvas) => observer.observe(canvas));
  }

  enqueueThumbnail(clamp(state.page, 1, session.doc.numPages));
  void pumpThumbnails().catch(() => {});
}

async function renderCurrentPage(state) {
  const doc = session.doc;
  if (!doc) return;
  const canvas = document.querySelector("[data-viewer-canvas]");
  if (!canvas) return;

  const pageNumber = clamp(state.page, 1, doc.numPages);
  const zoom = clamp(state.zoom, 25, 400);
  const generation = session.generation;
  const key = `${generation}:${pageNumber}:${zoom}:${state.layout}`;
  if (session.pageRenderKey === key && session.pageCanvas === canvas && canvas.width > 0) return;

  stopPageRender();
  session.pageRenderKey = key;
  session.pageCanvas = canvas;

  const stage = canvas.closest("[data-viewer-stage]");
  const availableWidth = Math.max(160, stage?.clientWidth || 600);

  let page;
  try {
    page = await doc.getPage(pageNumber);
  } catch {
    if (generation === session.generation) notifyError(RENDER_ERROR_MESSAGE);
    return;
  }
  if (generation !== session.generation) {
    cleanupPage(page);
    return;
  }
  if (session.pageCanvas !== canvas) {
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
    }
  } catch (error) {
    if (error?.name !== "RenderingCancelledException" && generation === session.generation) {
      notifyError(RENDER_ERROR_MESSAGE);
    }
  } finally {
    cleanupPage(page);
  }
}

async function loadFile(state, file, actions) {
  destroySession();
  const generation = session.generation;
  session.file = file;
  session.loading = true;
  session.actions = actions;
  state.pdfLoading = true;
  state.pdfPageCount = 0;
  state.pdfPasswordRequired = false;
  state.pdfPasswordError = "";
  actions.render?.();

  try {
    let data;
    try {
      data = await file.arrayBuffer();
    } catch {
      if (generation !== session.generation) return;
      throw new Error("The selected file could not be read.");
    }
    if (generation !== session.generation) return;

    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(data) });
    session.loadingTask = loadingTask;
    loadingTask.onPassword = (updatePassword, reason) => {
      if (generation !== session.generation) return;
      session.password = { updatePassword };
      session.loading = true;
      state.pdfLoading = true;
      state.pdfPasswordRequired = true;
      state.pdfPasswordError = reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
        ? "Incorrect password. Please try again."
        : "";
      notifyRender();
    };

    const doc = await loadingTask.promise;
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
    session.password = null;
    state.pdfLoading = false;
    state.pdfPageCount = doc.numPages;
    state.page = clamp(state.page, 1, doc.numPages);
    state.pdfPasswordRequired = false;
    state.pdfPasswordError = "";
    notifyRender();
  } catch (error) {
    if (generation !== session.generation) return;
    session.loading = false;
    session.password = null;
    session.doc = null;
    const loadingTask = session.loadingTask;
    session.loadingTask = null;
    session.file = null;
    if (loadingTask) {
      try {
        loadingTask.destroy().catch(() => {});
      } catch {
        // The task may already have been destroyed.
      }
    }
    state.pdfFile = null;
    state.pdfLoading = false;
    state.pdfPageCount = 0;
    state.pdfPasswordRequired = false;
    state.pdfPasswordError = "";
    notifyError(CORRUPT_MESSAGE);
  }
}

export function syncViewer(state, actions) {
  session.actions = actions;
  if (state.screen !== "viewer") {
    destroySession();
    return;
  }
  if (!state.pdfFile) {
    if (session.file || session.doc || session.loadingTask) destroySession();
    return;
  }
  if (session.file !== state.pdfFile) {
    void loadFile(state, state.pdfFile, actions).catch(() => {});
    return;
  }
  if (!session.doc) {
    const input = document.querySelector("[data-viewer-password-form] input");
    input?.focus();
    return;
  }
  void renderCurrentPage(state).catch(() => {});
  syncThumbnails(state);
}

export function submitViewerPassword(state, password, actions) {
  session.actions = actions ?? session.actions;
  if (!session.password) return;
  const pending = session.password;
  session.password = null;
  state.pdfLoading = true;
  state.pdfPasswordError = "";
  notifyRender();
  try {
    pending.updatePassword(password);
  } catch {
    state.pdfPasswordError = "The password could not be submitted. Please try again.";
    notifyRender();
  }
}

export function cancelViewerPassword(state, actions) {
  session.actions = actions ?? session.actions;
  destroySession();
  state.pdfFile = null;
  state.pdfLoading = false;
  state.pdfPageCount = 0;
  state.pdfPasswordRequired = false;
  state.pdfPasswordError = "";
  state.page = 1;
  state.zoom = 100;
  notifyRender();
}

export function viewerScreen(state) {
  const pageCount = state.pdfPageCount || 0;
  const page = clamp(state.page, 1, Math.max(1, pageCount));
  const isDesktop = state.layout === "desktop";
  const loading = Boolean(state.pdfFile && state.pdfLoading);

  const previousButton = `<button class="icon-button" type="button" data-page="${Math.max(1, page - 1)}" aria-label="Previous page" title="Previous page" ${page <= 1 ? "disabled" : ""}>${icon("back")}</button>`;
  const nextButton = `<button class="icon-button" type="button" data-page="${Math.min(pageCount || 1, page + 1)}" aria-label="Next page" title="Next page" ${page >= pageCount ? "disabled" : ""}>${icon("arrow")}</button>`;

  const desktopHeader = isDesktop ? `<div class="section-header" style="margin-top:0"><div><p class="eyebrow">Viewing locally</p><h1 class="page-heading" style="font-size:22px;margin:0">${escapeHtml(state.fileName)}</h1></div>
    <div class="toolbar">${previousButton}<span class="mono">${pageCount ? `${page} / ${pageCount}` : "Loading…"}</span>${nextButton}${renderIconButton("zoom-out", "Zoom out", "search")}<span class="mono">${state.zoom}%</span>${renderIconButton("zoom-in", "Zoom in", "plus")}${renderIconButton("viewer-search", "Search document", "search")}${renderIconButton("bookmarks", "Bookmarks", "file")}<button class="button button-secondary" type="button" data-action="print">${icon("file")}Print</button></div></div>` : "";

  const desktopRail = isDesktop && pageCount ? `<aside class="panel thumb-rail" data-viewer-thumb-rail aria-label="Page thumbnails" style="max-height:calc(100vh - 130px);overflow-y:auto;position:sticky;top:90px">
    ${Array.from({ length: pageCount }, (_, index) => {
      const pageNumber = index + 1;
      return `<button class="thumb-rail-item" type="button" data-page="${pageNumber}" aria-current="${page === pageNumber ? "page" : "false"}" title="Page ${pageNumber}" style="height:auto;padding:8px;gap:5px">
        <canvas class="thumb-canvas" data-thumb-page="${pageNumber}" width="74" height="98" style="display:block;width:74px;height:auto;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.12)"></canvas>
        <small>${pageNumber}</small>
      </button>`;
    }).join("")}
  </aside>` : "";

  const mobileToolbar = !isDesktop ? `<div class="toolbar viewer-toolbar"><button class="button button-quiet" type="button" data-page="${Math.max(1, page - 1)}" ${page <= 1 ? "disabled" : ""}>${icon("back")}Pages</button><span class="mono">Page ${page} of ${pageCount || "?"}</span><button class="button button-quiet" type="button" data-page="${Math.min(pageCount || 1, page + 1)}" ${page >= pageCount ? "disabled" : ""}>Next ${icon("arrow", "", 16)}</button></div>` : "";

  const stage = pageCount ? `<div data-viewer-stage style="width:100%;display:grid;place-items:center;overflow:auto">
      <article class="document-page" style="width:auto;min-height:0;padding:0;background:#fff;overflow:hidden">
        <canvas data-viewer-canvas aria-label="PDF page ${page}" style="display:block;max-width:none"></canvas>
      </article>
    </div>` : loading ? `<div class="empty-state" style="width:100%"><span class="empty-illustration">${icon("file")}</span><strong>Opening PDF</strong><p>Reading the document on this device.</p></div>` : `<div class="empty-state" style="width:100%"><span class="empty-illustration">${icon("file")}</span><strong>No PDF open</strong><p>Choose a PDF from this device to view it here.</p><button class="button button-primary" type="button" data-action="open-file">Open PDF</button></div>`;

  const passwordPrompt = state.pdfPasswordRequired ? `<div class="modal-backdrop"><form class="dialog" data-viewer-password-form role="dialog" aria-modal="true" aria-labelledby="pdf-password-title">
    <h2 id="pdf-password-title">Password required</h2>
    <p>This PDF is protected. Enter its password to open it.</p>
    <label class="field"><span>Password</span><input name="password" type="password" class="text-input" autocomplete="current-password" autofocus></label>
    ${state.pdfPasswordError ? `<p style="color:var(--danger);margin:0 0 12px">${escapeHtml(state.pdfPasswordError)}</p>` : ""}
    <div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" type="button" data-action="cancel-password">Cancel</button><button class="button button-primary" type="submit">Unlock PDF</button></div>
  </form></div>` : "";

  return `<section class="screen-enter">
    ${desktopHeader}
    ${state.searchPanel ? `<div class="panel" style="padding:14px;margin-bottom:12px"><label class="search-box">${icon("search")}<input placeholder="Find in document" aria-label="Find in document"><span class="muted">0 results</span></label></div>` : ""}
    ${state.bookmarkPanel ? `<div class="panel" style="padding:14px;margin-bottom:12px"><strong>Bookmarks</strong><p class="muted">No bookmarks in this sample document.</p></div>` : ""}
    <div class="viewer-layout"${desktopRail ? "" : ' style="grid-template-columns:minmax(0, 1fr)"'}>${desktopRail}
      <div class="desk">${stage}</div>
    </div>${mobileToolbar}
    ${passwordPrompt}
  </section>`;
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", destroySession);
}
