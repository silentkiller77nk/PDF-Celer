import { loadPdfJs } from "../pdf/pdfjs.js";
import { renderPageRangeField, validatePageRange } from "./page-range.js";

const THUMB_MAX_WIDTH = 80;
const THUMB_MAX_SCALE = 0.35;
const THUMB_CACHE_LIMIT = 160;

const pickerSession = {
  file: null,
  doc: null,
  loadingTask: null,
  generation: 0,
  thumbs: new Map(),
  queue: [],
  queued: new Set(),
  running: false,
  pumpId: 0,
  observer: null,
  renderTask: null
};

function cleanupPage(page) {
  if (!page) return;
  try {
    const result = page.cleanup();
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {
    // Ignore cleanup errors on destroyed documents.
  }
}

function paintThumbnail(canvas, source) {
  if (!canvas || !source) return;
  if (canvas.width !== source.width) canvas.width = source.width;
  if (canvas.height !== source.height) canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);
}

function stopThumbnails() {
  pickerSession.pumpId += 1;
  pickerSession.running = false;
  pickerSession.queue = [];
  pickerSession.queued.clear();
  pickerSession.thumbs.clear();
  if (pickerSession.observer) {
    pickerSession.observer.disconnect();
    pickerSession.observer = null;
  }
  if (pickerSession.renderTask) {
    try {
      pickerSession.renderTask.cancel();
    } catch {
      // Ignore already-completed tasks.
    }
    pickerSession.renderTask = null;
  }
}

export function destroyPagePickerSession() {
  pickerSession.generation += 1;
  stopThumbnails();
  const loadingTask = pickerSession.loadingTask;
  pickerSession.loadingTask = null;
  pickerSession.doc = null;
  pickerSession.file = null;
  if (loadingTask) {
    try {
      loadingTask.destroy().catch(() => {});
    } catch {
      // Ignore already-destroyed tasks.
    }
  }
}

async function pumpQueue(pumpId) {
  if (pickerSession.running || pumpId !== pickerSession.pumpId) return;
  if (!pickerSession.doc || typeof document === "undefined") return;
  pickerSession.running = true;

  try {
    while (pickerSession.queue.length && pumpId === pickerSession.pumpId) {
      const pageNumber = pickerSession.queue.shift();
      pickerSession.queued.delete(pageNumber);
      if (pickerSession.thumbs.has(pageNumber)) continue;

      const target = document.querySelector(`[data-picker-thumb="${pageNumber}"]`);
      if (!target) continue;

      let page = null;
      let buffer = null;
      try {
        page = await pickerSession.doc.getPage(pageNumber);
        if (pumpId !== pickerSession.pumpId) break;

        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(THUMB_MAX_SCALE, THUMB_MAX_WIDTH / Math.max(1, base.width));
        const viewport = page.getViewport({ scale });

        buffer = document.createElement("canvas");
        buffer.width = Math.max(1, Math.round(viewport.width));
        buffer.height = Math.max(1, Math.round(viewport.height));
        const ctx = buffer.getContext("2d");
        if (!ctx) continue;

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, buffer.width, buffer.height);

        const task = page.render({ canvasContext: ctx, viewport });
        pickerSession.renderTask = task;
        await task.promise;
        pickerSession.renderTask = null;
        if (pumpId !== pickerSession.pumpId) break;

        if (pickerSession.thumbs.size >= THUMB_CACHE_LIMIT) {
          const oldest = pickerSession.thumbs.keys().next().value;
          pickerSession.thumbs.delete(oldest);
        }
        pickerSession.thumbs.set(pageNumber, buffer);
        const liveTarget = document.querySelector(`[data-picker-thumb="${pageNumber}"]`);
        paintThumbnail(liveTarget, buffer);
        buffer = null;
      } catch {
        pickerSession.renderTask = null;
        if (buffer) {
          buffer.width = 0;
          buffer.height = 0;
        }
      } finally {
        cleanupPage(page);
      }

      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }
  } finally {
    pickerSession.running = false;
  }
}

function enqueueThumb(pageNumber) {
  if (!pickerSession.doc || pickerSession.thumbs.has(pageNumber) || pickerSession.queued.has(pageNumber)) return;
  pickerSession.queued.add(pageNumber);
  pickerSession.queue.push(pageNumber);
  void pumpQueue(pickerSession.pumpId);
}

function attachThumbObserver() {
  if (typeof document === "undefined") return;
  const grid = document.querySelector("[data-picker-grid]");
  if (!grid || !pickerSession.doc) return;

  if (pickerSession.observer) {
    pickerSession.observer.disconnect();
    pickerSession.observer = null;
  }

  const canvases = Array.from(grid.querySelectorAll("[data-picker-thumb]"));
  for (const canvas of canvases) {
    const pageNumber = Number(canvas.dataset.pickerThumb);
    const cached = pickerSession.thumbs.get(pageNumber);
    if (cached) paintThumbnail(canvas, cached);
  }

  if (typeof IntersectionObserver === "undefined") {
    for (const canvas of canvases.slice(0, 12)) {
      enqueueThumb(Number(canvas.dataset.pickerThumb));
    }
    return;
  }

  pickerSession.observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const pageNumber = Number(entry.target.dataset.pickerThumb);
      if (pageNumber) enqueueThumb(pageNumber);
    }
  }, { root: grid, rootMargin: "160px 0px" });

  for (const canvas of canvases) {
    pickerSession.observer.observe(canvas);
  }
}

async function openPickerDocument(file) {
  destroyPagePickerSession();
  const generation = pickerSession.generation;
  pickerSession.file = file;

  try {
    const data = await file.arrayBuffer();
    if (generation !== pickerSession.generation) return;
    const pdfjsLib = await loadPdfJs();
    if (generation !== pickerSession.generation) return;

    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(data) });
    pickerSession.loadingTask = loadingTask;
    const doc = await loadingTask.promise;
    if (generation !== pickerSession.generation) {
      loadingTask.destroy().catch(() => {});
      return;
    }
    pickerSession.doc = doc;
    attachThumbObserver();
  } catch {
    // Corrupt/encrypted files are already caught during Step 1 inspection.
  }
}

export function syncPagePicker(state) {
  const PAGE_TOOLS = new Set([
    "rotate-pages",
    "delete-pages",
    "extract-pages",
    "reorder-pages",
    "insert-blank-page",
    "page-numbers",
    "add-watermark",
    "header-and-footer"
  ]);
  if (state.screen !== "tool" || !PAGE_TOOLS.has(state.activeTool) || state.step !== 2) {
    if (pickerSession.file || pickerSession.doc || pickerSession.loadingTask) {
      destroyPagePickerSession();
    }
    return;
  }

  const file = state.files.find((entry) => !entry.status || entry.status === "ready")?.file ?? null;
  if (!file) {
    destroyPagePickerSession();
    return;
  }

  if (pickerSession.file !== file) {
    void openPickerDocument(file);
    return;
  }

  if (pickerSession.doc) {
    attachThumbObserver();
  }
}

export function renderPagePicker(state, { mode = "multi" } = {}) {
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  const pageCount = entry?.pages ?? 0;
  if (!pageCount) return "";

  const order = mode === "reorder"
    ? (state.reorderOrder?.length === pageCount
      ? state.reorderOrder
      : Array.from({ length: pageCount }, (_, i) => i + 1))
    : Array.from({ length: pageCount }, (_, i) => i + 1);

  const validation = mode === "multi"
    ? validatePageRange(state.activeTool, state.pageRange ?? "", pageCount)
    : null;
  const rangeInvalid = Boolean(validation?.error && String(state.pageRange ?? "").trim());
  const selectedSet = new Set(rangeInvalid ? [] : state.pickerSelected ?? []);
  const activePage = state.pickerActivePage ?? order[0] ?? 1;
  const activePosition = order.indexOf(activePage);

  const controls = mode === "multi"
    ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px">
        <button class="button button-secondary" type="button" data-action="picker-select-all" style="padding:6px 12px;font-size:13px">Select all</button>
        <button class="button button-quiet" type="button" data-action="picker-clear" style="padding:6px 12px;font-size:13px">Clear</button>
      <span class="muted" style="margin-left:auto;font-size:13px">${rangeInvalid ? "0 selected" : `${selectedSet.size} of ${pageCount} selected`}</span>
      </div>
    ${renderPageRangeField({
      id: "picker-range",
      label: "Page range",
      toolId: state.activeTool,
      value: state.pageRange ?? "",
      pageCount
    })}`
    : mode === "reorder"
      ? `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:10px">
        <button class="button button-secondary" type="button" data-action="picker-move-start" ${activePosition <= 0 ? "disabled" : ""} style="padding:6px 10px;font-size:12px">Move to start</button>
        <button class="button button-secondary" type="button" data-action="picker-move-earlier" ${activePosition <= 0 ? "disabled" : ""} style="padding:6px 10px;font-size:12px">Move earlier</button>
        <button class="button button-secondary" type="button" data-action="picker-move-later" ${activePosition >= order.length - 1 ? "disabled" : ""} style="padding:6px 10px;font-size:12px">Move later</button>
        <button class="button button-secondary" type="button" data-action="picker-move-end" ${activePosition >= order.length - 1 ? "disabled" : ""} style="padding:6px 10px;font-size:12px">Move to end</button>
        <span class="muted" style="margin-left:auto;font-size:12px">Position #${activePosition + 1} (was page ${activePage}) selected · ${pageCount} pages</span>
        </div>`
      : `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <span class="muted" style="font-size:13px">Click a page to insert before it</span>
          <span class="muted" style="font-size:13px">${pageCount} pages</span>
        </div>`;

  const cards = order.map((pageNumber, idx) => {
    const isSelected = mode === "multi"
      ? selectedSet.has(pageNumber)
      : pageNumber === activePage;
    const caption = mode === "reorder"
      ? `<span class="reorder-caption"><span class="mono">#${idx + 1}</span>${pageNumber !== idx + 1 ? `<span class="reorder-origin">was ${pageNumber}</span>` : ""}</span>`
      : `<small class="mono" style="font-size:11px">${pageNumber}</small>`;
    return `<button type="button" class="thumb-rail-item${mode === "reorder" ? " reorder-thumb" : ""}" data-picker-page="${pageNumber}" ${mode === "reorder" ? `draggable="true" data-reorder-page="${pageNumber}"` : ""} aria-pressed="${isSelected}" style="height:auto;padding:8px;gap:5px;align-items:center;border-radius:10px;border:2px solid ${isSelected ? "var(--accent)" : "transparent"};background:${isSelected ? "rgba(255,107,61,.08)" : "var(--surface-2)"}">
      <canvas data-picker-thumb="${pageNumber}" width="80" height="104" style="display:block;width:80px;height:auto;background:#fff;border-radius:4px;box-shadow:0 2px 6px rgba(0,0,0,.12)"></canvas>
      ${caption}
    </button>`;
  }).join("");

  return `<div class="field" style="margin-top:12px">
    <span class="field-title">Pages (${pageCount})</span>
    ${controls}
    <div data-picker-grid style="display:grid;grid-template-columns:repeat(auto-fill,minmax(98px,1fr));gap:8px;max-height:360px;overflow-y:auto;padding:4px;border:1px solid var(--border);border-radius:12px;background:var(--surface-1)">
      ${cards}
    </div>
  </div>`;
}
