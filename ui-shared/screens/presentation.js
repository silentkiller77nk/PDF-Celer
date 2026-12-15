import { escapeHtml } from "../components.js";
import { icon } from "../icons.js";
import { pdfFailureMessage } from "../pdf/errors.js";
import { loadPdfJs } from "../pdf/pdfjs.js";

export const PRESENTATION_MAX_PIXELS = 6_000_000;
export const PRESENTATION_MAX_DPR = 2;
export const PRESENTATION_AUTO_OPTIONS = [0, 5, 10, 15];

let presentationSession = null;
let destroyedPresentationDocuments = 0;

function readyEntry(state) {
  return (state.files ?? []).find((file) => file?.file && (!file.status || file.status === "ready"));
}

function clampPage(page, total) {
  const count = Math.max(1, Number(total) || 1);
  return Math.min(count, Math.max(1, Number(page) || 1));
}

export function computePresentationViewport(pageWidth, pageHeight, viewWidth, viewHeight, {
  dpr = 1,
  maxPixels = PRESENTATION_MAX_PIXELS
} = {}) {
  const width = Math.max(1, Number(pageWidth) || 1);
  const height = Math.max(1, Number(pageHeight) || 1);
  const availableWidth = Math.max(1, Number(viewWidth) || 1);
  const availableHeight = Math.max(1, Number(viewHeight) || 1);
  const fitScale = Math.min(availableWidth / width, availableHeight / height);
  const pixelRatio = Math.min(PRESENTATION_MAX_DPR, Math.max(1, Number(dpr) || 1));
  let renderScale = fitScale * pixelRatio;
  let pixelWidth = Math.max(1, Math.floor(width * renderScale));
  let pixelHeight = Math.max(1, Math.floor(height * renderScale));
  let clamped = false;

  if (pixelWidth * pixelHeight > maxPixels) {
    clamped = true;
    renderScale *= Math.sqrt(maxPixels / (pixelWidth * pixelHeight));
    pixelWidth = Math.max(1, Math.floor(width * renderScale));
    pixelHeight = Math.max(1, Math.floor(height * renderScale));
  }

  return {
    fitScale,
    renderScale,
    dpr: pixelRatio,
    cssWidth: Math.max(1, width * fitScale),
    cssHeight: Math.max(1, height * fitScale),
    pixelWidth,
    pixelHeight,
    clamped
  };
}

export function swipeDirection(startX, startY, endX, endY, threshold = 48) {
  const dx = Number(endX) - Number(startX);
  const dy = Number(endY) - Number(startY);
  if (Math.abs(dx) < threshold || Math.abs(dx) <= Math.abs(dy) * 1.2) return "";
  return dx < 0 ? "next" : "prev";
}

export function presentationKeyAction(key) {
  if (key === "ArrowRight" || key === "PageDown" || key === " ") return "next";
  if (key === "ArrowLeft" || key === "PageUp") return "prev";
  if (key === "Home") return "first";
  if (key === "End") return "last";
  if (key === "Escape") return "exit";
  if (String(key).toLowerCase() === "f") return "fullscreen";
  return "";
}

function fileCard(state) {
  const file = state.files?.[0];
  if (!file) {
    return `<div class="empty-state"><strong>No PDF chosen yet</strong><p>Your file is processed locally and never uploaded.</p></div>`;
  }
  const failed = file.status && file.status !== "ready";
  const detail = failed
    ? `${file.size} · ${file.error}`
    : `${file.size} · ${file.pages} page${file.pages === 1 ? "" : "s"}`;
  return `<div class="file-row">${icon("file", "muted")}
    <span class="file-row-copy"><strong>${escapeHtml(file.name)}</strong><small${failed ? ' style="color:var(--danger)"' : ""}>${escapeHtml(detail)}</small></span>
    ${failed ? `<span class="badge" style="background:rgba(255,92,108,.12);color:var(--danger)">Skipped</span>` : ""}
  </div>`;
}

function pickerMarkup(state) {
  const entry = readyEntry(state);
  const error = state.presentationError || state.toolError;
  return `<section class="tool-flow screen-enter">
    <button class="back-link" type="button" data-action="presentation-exit">${icon("back")} All tools</button>
    <h1 class="page-heading">Presentation Mode</h1>
    <div class="flow-layout">
      <div class="panel flow-main">
        <h2 class="flow-title">Choose a PDF</h2>
        <p class="muted">Show one page at a time, fitted to the screen, with keyboard, touch, and fullscreen controls.</p>
        <div class="panel" style="padding:0 12px;margin:17px 0">${fileCard(state)}</div>
        <button class="button button-secondary" type="button" data-action="presentation-pick" ${state.toolBusy ? "disabled" : ""}>${icon("plus")}${state.toolBusy ? "Reading file…" : "Choose PDF"}</button>
        ${error ? `<p class="muted" style="color:var(--danger);margin:12px 0 0">${escapeHtml(error)}</p>` : ""}
        <div class="flow-actions">
          <button class="button button-quiet" type="button" data-action="presentation-exit">Cancel</button>
          <button class="button button-primary" type="button" data-action="presentation-start" ${!entry || state.toolBusy ? "disabled" : ""}>Start presentation${icon("arrow", "", 17)}</button>
        </div>
      </div>
      <aside class="panel flow-side">
        <h2 class="flow-title">Controls</h2>
        <p class="muted">Arrow keys, Space, Page Up/Down, Home/End, F for fullscreen, and Escape to exit. Swipe on touch screens.</p>
        <p class="muted">Rendering uses PDF.js on this device. Nothing is uploaded.</p>
      </aside>
    </div>
  </section>`;
}

function workspaceMarkup(state, entry) {
  const total = Math.max(1, state.presentationPageCount || entry.pages || 1);
  const page = clampPage(state.presentationPage, total);
  const auto = PRESENTATION_AUTO_OPTIONS.includes(Number(state.presentationAutoAdvance))
    ? Number(state.presentationAutoAdvance)
    : 0;
  const fullscreen = Boolean(state.presentationFullscreen);
  const error = state.presentationError;
  return `<section class="presentation-screen screen-enter" data-presentation-root>
    <div class="presentation-bar">
      <button class="button button-secondary" type="button" data-action="presentation-exit">${icon("back")} Exit</button>
      <div class="presentation-nav">
        <button class="button button-secondary" type="button" data-action="presentation-prev" ${page <= 1 ? "disabled" : ""}>Prev</button>
        <label class="presentation-counter"><span class="mono" data-presentation-counter>${page} / ${total}</span>
          <input class="text-input presentation-jump" type="number" min="1" max="${total}" value="${page}" data-change="presentation-jump" aria-label="Go to page">
        </label>
        <button class="button button-secondary" type="button" data-action="presentation-next" ${page >= total ? "disabled" : ""}>Next</button>
      </div>
      <div class="presentation-toolbar">
        <label class="presentation-auto">Auto-advance
          <select class="text-input" data-change="presentation-auto" aria-label="Auto-advance">
            ${PRESENTATION_AUTO_OPTIONS.map((seconds) => `<option value="${seconds}" ${seconds === auto ? "selected" : ""}>${seconds === 0 ? "Off" : `${seconds}s`}</option>`).join("")}
          </select>
        </label>
        <button class="button button-secondary" type="button" data-action="presentation-fullscreen">${fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>
      </div>
    </div>
    <div class="presentation-stage" data-presentation-stage>
      <canvas data-presentation-canvas></canvas>
      <p class="presentation-loading muted" data-presentation-loading>Rendering page…</p>
    </div>
    <p class="presentation-help muted">Right / Space / Page Down next · Left / Page Up previous · Home / End · F fullscreen · Esc exit</p>
    ${error ? `<p class="presentation-error" role="alert">${escapeHtml(error)}</p>` : ""}
  </section>`;
}

export function presentationScreen(state) {
  const entry = readyEntry(state);
  if (state.step === 2 && entry) return workspaceMarkup(state, entry);
  return pickerMarkup(state);
}

export function goToPresentationPage(state, page, { render } = {}) {
  const total = state.presentationPageCount || readyEntry(state)?.pages || 1;
  state.presentationPage = clampPage(page, total);
  render?.();
}

export function stepPresentationPage(state, delta, context = {}) {
  const total = state.presentationPageCount || readyEntry(state)?.pages || 1;
  goToPresentationPage(state, (Number(state.presentationPage) || 1) + Number(delta || 0), context);
}

export function setPresentationAutoAdvance(state, seconds, { render } = {}) {
  state.presentationAutoAdvance = PRESENTATION_AUTO_OPTIONS.includes(Number(seconds)) ? Number(seconds) : 0;
  render?.();
}

async function exitNativeFullscreen() {
  if (typeof document === "undefined" || !document.fullscreenElement) return;
  try {
    await document.exitFullscreen();
  } catch {
    // The browser may already have exited fullscreen.
  }
}

export async function togglePresentationFullscreen(state, context = {}) {
  if (typeof document === "undefined") return;
  const pseudo = document.documentElement.classList.contains("presentation-pseudo-fullscreen");
  if (document.fullscreenElement || state.presentationFullscreen || pseudo) {
    await exitNativeFullscreen();
    document.documentElement.classList.remove("presentation-pseudo-fullscreen");
    state.presentationFullscreen = false;
    context.render?.();
    return;
  }
  try {
    if (!document.documentElement.requestFullscreen) throw new Error("Fullscreen is unavailable.");
    await document.documentElement.requestFullscreen();
    state.presentationFullscreen = true;
  } catch {
    document.documentElement.classList.add("presentation-pseudo-fullscreen");
    state.presentationFullscreen = true;
    context.toast?.("Fullscreen is unavailable; using an in-app view");
  }
  context.render?.();
}

function syncAutoAdvance(session, state, context) {
  const seconds = PRESENTATION_AUTO_OPTIONS.includes(Number(state.presentationAutoAdvance))
    ? Number(state.presentationAutoAdvance)
    : 0;
  if (session.autoSeconds === seconds && (seconds === 0 ? !session.autoTimer : session.autoTimer)) return;
  window.clearInterval(session.autoTimer);
  session.autoTimer = null;
  session.autoSeconds = seconds;
  if (seconds <= 0) return;

  session.autoTimer = window.setInterval(() => {
    if (presentationSession !== session || session.state.screen !== "presentation" || session.state.step !== 2) return;
    if (!session.doc) return;
    const total = session.doc.numPages;
    if ((Number(session.state.presentationPage) || 1) >= total) {
      window.clearInterval(session.autoTimer);
      session.autoTimer = null;
      session.autoSeconds = 0;
      session.state.presentationAutoAdvance = 0;
      session.context?.render?.();
      return;
    }
    session.state.presentationPage = clampPage((Number(session.state.presentationPage) || 1) + 1, total);
    session.context?.render?.();
  }, seconds * 1000);
}

function bindSession(session) {
  session.keyHandler = (event) => {
    if (presentationSession !== session || session.state.screen !== "presentation" || session.state.step !== 2) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const action = presentationKeyAction(event.key);
    if (!action) return;
    const target = event.target;
    if (action !== "exit" && target?.closest?.("input, textarea, select, [contenteditable]")) return;
    if (action !== "exit" && action !== "fullscreen") event.preventDefault();

    if (action === "next") stepPresentationPage(session.state, 1, session.context);
    else if (action === "prev") stepPresentationPage(session.state, -1, session.context);
    else if (action === "first") goToPresentationPage(session.state, 1, session.context);
    else if (action === "last") goToPresentationPage(session.state, session.doc?.numPages ?? session.state.presentationPageCount, session.context);
    else if (action === "fullscreen") void togglePresentationFullscreen(session.state, session.context);
    else if (action === "exit") {
      if (document.fullscreenElement) {
        event.preventDefault();
        void exitNativeFullscreen();
        return;
      }
      if (document.documentElement.classList.contains("presentation-pseudo-fullscreen") || session.state.presentationFullscreen) {
        event.preventDefault();
        document.documentElement.classList.remove("presentation-pseudo-fullscreen");
        session.state.presentationFullscreen = false;
        session.context?.render?.();
        return;
      }
      event.preventDefault();
      document.querySelector('[data-action="presentation-exit"]')?.click();
    }
  };
  document.addEventListener("keydown", session.keyHandler);

  session.resizeHandler = () => {
    if (presentationSession !== session || !session.doc) return;
    window.cancelAnimationFrame(session.resizeFrame);
    session.resizeFrame = window.requestAnimationFrame(() => {
      const root = document.querySelector("[data-presentation-root]");
      if (presentationSession === session && root) void renderCurrentPage(root, session.state, session.context, { force: true });
    });
  };
  window.addEventListener("resize", session.resizeHandler);

  session.fullscreenHandler = () => {
    if (presentationSession !== session) return;
    const active = Boolean(document.fullscreenElement)
      || document.documentElement.classList.contains("presentation-pseudo-fullscreen");
    session.state.presentationFullscreen = active;
    session.context?.render?.();
  };
  document.addEventListener("fullscreenchange", session.fullscreenHandler);
}

function bindRoot(session, root) {
  if (session.boundRoot === root) return;
  session.boundRoot = root;
  root.addEventListener("touchstart", (event) => {
    const touch = event.touches?.[0];
    if (!touch || event.touches.length !== 1) return;
    session.touchStart = { x: touch.clientX, y: touch.clientY };
  }, { passive: true });
  root.addEventListener("touchend", (event) => {
    const start = session.touchStart;
    session.touchStart = null;
    const touch = event.changedTouches?.[0];
    if (!start || !touch) return;
    const direction = swipeDirection(start.x, start.y, touch.clientX, touch.clientY);
    if (direction === "next") stepPresentationPage(session.state, 1, session.context);
    else if (direction === "prev") stepPresentationPage(session.state, -1, session.context);
  }, { passive: true });
}

async function ensureDocument(session, entry, context) {
  if (session.doc || session.loading || session.failed) return;
  session.loading = true;
  try {
    const pdfjs = await loadPdfJs();
    if (presentationSession !== session) return;
    session.data ??= new Uint8Array(await entry.file.arrayBuffer());
    const loadingTask = pdfjs.getDocument({ data: session.data });
    session.loadingTask = loadingTask;
    const doc = await loadingTask.promise;
    if (presentationSession !== session) {
      try {
        await doc.destroy();
      } catch {
        // The session moved on.
      }
      return;
    }
    session.doc = doc;
    session.loadingTask = null;
    session.state.presentationPageCount = doc.numPages;
    session.state.presentationPage = clampPage(session.state.presentationPage, doc.numPages);
    session.context?.render?.();
  } catch (error) {
    if (presentationSession !== session) return;
    session.failed = true;
    session.loadingTask = null;
    session.state.presentationError = error?.name === "AbortError" ? "" : pdfFailureMessage(error);
    session.context?.render?.();
  } finally {
    if (presentationSession === session) session.loading = false;
  }
}

async function renderCurrentPage(root, state, context, { force = false } = {}) {
  const session = presentationSession;
  if (!session?.doc) return;
  const total = session.doc.numPages;
  const pageNumber = clampPage(state.presentationPage, total);
  state.presentationPageCount = total;
  state.presentationPage = pageNumber;

  if (!force && session.renderTask && session.renderingPage === pageNumber && session.renderingRoot === root) return;
  if (!force && !session.renderTask && session.renderedPage === pageNumber && session.renderedRoot === root) return;

  const generation = session.generation;
  try {
    session.renderTask?.cancel?.();
  } catch {
    // Already finished.
  }
  session.renderTask = null;
  session.renderingPage = pageNumber;
  session.renderingRoot = root;

  const loading = root.querySelector("[data-presentation-loading]");
  if (loading) loading.hidden = false;
  let page = null;
  let task = null;
  try {
    page = await session.doc.getPage(pageNumber);
    if (presentationSession !== session || session.generation !== generation) return;
    const base = page.getViewport({ scale: 1 });
    const stage = root.querySelector("[data-presentation-stage]");
    const rect = stage?.getBoundingClientRect();
    const viewWidth = Math.max(1, (rect?.width || window.innerWidth) - 24);
    const viewHeight = Math.max(1, (rect?.height || window.innerHeight) - 24);
    const fit = computePresentationViewport(base.width, base.height, viewWidth, viewHeight, {
      dpr: window.devicePixelRatio || 1,
      maxPixels: PRESENTATION_MAX_PIXELS
    });
    const viewport = page.getViewport({ scale: fit.renderScale });
    const canvas = root.querySelector("[data-presentation-canvas]");
    if (!canvas) return;
    canvas.width = fit.pixelWidth;
    canvas.height = fit.pixelHeight;
    canvas.style.width = `${fit.cssWidth}px`;
    canvas.style.height = `${fit.cssHeight}px`;
    const drawing = canvas.getContext("2d", { alpha: false });
    if (!drawing) throw new Error("Could not create a drawing context.");
    drawing.fillStyle = "#ffffff";
    drawing.fillRect(0, 0, canvas.width, canvas.height);

    task = page.render({ canvasContext: drawing, viewport });
    session.renderTask = task;
    await task.promise;
    if (presentationSession !== session || session.generation !== generation) return;
    session.renderedPage = pageNumber;
    session.renderedRoot = root;
  } catch (error) {
    if (presentationSession === session && error?.name !== "RenderingCancelledException" && error?.name !== "AbortError") {
      context?.toast?.(error?.message || "This page could not be previewed.");
    }
  } finally {
    if (presentationSession === session && session.renderTask === task) {
      session.renderTask = null;
      session.renderingPage = 0;
      session.renderingRoot = null;
      const currentLoading = root.querySelector("[data-presentation-loading]");
      if (currentLoading) currentLoading.hidden = true;
    }
    try {
      const cleaned = page?.cleanup?.();
      if (cleaned && typeof cleaned.catch === "function") cleaned.catch(() => {});
    } catch {
      // Ignore cleanup errors.
    }
  }
}

export function syncPresentation(state, context = {}) {
  const root = typeof document !== "undefined" ? document.querySelector("[data-presentation-root]") : null;
  const entry = readyEntry(state);
  if (!root || state.screen !== "presentation" || state.step !== 2 || !entry) {
    destroyPresentationSession();
    return;
  }
  document.documentElement.classList.toggle(
    "presentation-pseudo-fullscreen",
    Boolean(state.presentationFullscreen) && !document.fullscreenElement
  );

  if (presentationSession && presentationSession.file !== entry.file) destroyPresentationSession();
  if (!presentationSession) {
    presentationSession = {
      file: entry.file,
      state,
      context,
      generation: 0,
      doc: null,
      loadingTask: null,
      data: null,
      loading: false,
      failed: false,
      renderTask: null,
      renderingPage: 0,
      renderingRoot: null,
      renderedPage: 0,
      renderedRoot: null,
      boundRoot: null,
      autoSeconds: null,
      autoTimer: null,
      resizeFrame: 0,
      keyHandler: null,
      resizeHandler: null,
      fullscreenHandler: null,
      touchStart: null
    };
    bindSession(presentationSession);
  }

  const session = presentationSession;
  session.state = state;
  session.context = context;
  state.presentationPageCount = session.doc?.numPages ?? entry.pages ?? 0;
  state.presentationPage = clampPage(state.presentationPage, state.presentationPageCount);
  bindRoot(session, root);
  syncAutoAdvance(session, state, context);

  if (session.doc) {
    void renderCurrentPage(root, state, context);
  } else {
    void ensureDocument(session, entry, context);
  }
}

export function presentationSessionState() {
  return {
    active: Boolean(presentationSession),
    hasDoc: Boolean(presentationSession?.doc),
    renderingPage: presentationSession?.renderingPage ?? 0,
    autoTimerActive: Boolean(presentationSession?.autoTimer),
    fullscreen: Boolean(presentationSession?.state?.presentationFullscreen),
    destroyedDocuments: destroyedPresentationDocuments
  };
}

export function destroyPresentationSession() {
  if (!presentationSession) return;
  const session = presentationSession;
  presentationSession = null;
  if (typeof document === "undefined" || typeof window === "undefined") return;
  session.generation += 1;
  window.clearInterval(session.autoTimer);
  window.cancelAnimationFrame(session.resizeFrame);
  if (session.keyHandler) document.removeEventListener("keydown", session.keyHandler);
  if (session.resizeHandler) window.removeEventListener("resize", session.resizeHandler);
  if (session.fullscreenHandler) document.removeEventListener("fullscreenchange", session.fullscreenHandler);
  document.documentElement.classList.remove("presentation-pseudo-fullscreen");
  session.state.presentationFullscreen = false;
  void exitNativeFullscreen();
  try {
    session.renderTask?.cancel?.();
  } catch {
    // Already cancelled.
  }
  try {
    session.loadingTask?.destroy?.().catch?.(() => {});
  } catch {
    // Already destroyed.
  }
  try {
    if (session.doc) {
      destroyedPresentationDocuments += 1;
      session.doc.destroy?.().catch?.(() => {});
    }
  } catch {
    // Already destroyed.
  }
  if (session.data) {
    try {
      session.data.fill(0);
    } catch {
      // Ignore typed-array cleanup failures.
    }
  }
  session.data = null;
  document.querySelectorAll("[data-presentation-canvas]").forEach((canvas) => {
    canvas.width = 0;
    canvas.height = 0;
  });
}
