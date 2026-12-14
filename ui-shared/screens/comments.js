import { escapeHtml } from "../components.js";
import { icon } from "../icons.js";
import { loadPdfJs } from "../pdf/pdfjs.js";

let commentsSession = null;
let nextCommentId = 1;

export const COMMENT_UI_COLORS = Object.freeze({
  yellow: "#FACC15",
  blue: "#60A5FA",
  green: "#4ADE80",
  red: "#F87171"
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function colorHex(key) {
  return COMMENT_UI_COLORS[key] ?? COMMENT_UI_COLORS.yellow;
}

function readyEntry(state) {
  return (state.files ?? []).find((file) => file?.file && (!file.status || file.status === "ready"));
}

function makeCommentId() {
  return `comment-${Date.now().toString(36)}-${nextCommentId++}`;
}

function ensureCommentsState(state) {
  const entry = readyEntry(state);
  const pageCount = Math.max(1, entry?.pages ?? 1);
  state.comments = Array.isArray(state.comments) ? state.comments : [];
  state.commentPage = clamp(Math.round(Number(state.commentPage) || 1), 1, pageCount);
  if (!COMMENT_UI_COLORS[state.commentColor]) state.commentColor = "yellow";
  return state;
}

function selectedComment(state) {
  return (state.comments ?? []).find((comment) => comment.id === state.commentSelectedId) ?? null;
}

function snippet(text) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "No text yet";
  return clean.length > 90 ? `${clean.slice(0, 87)}…` : clean;
}

function colorChoices(selectedColor) {
  return `<div class="comment-color-row">
    ${Object.entries(COMMENT_UI_COLORS).map(([key, hex]) => `<button class="comment-color-choice" type="button" data-comment-color="${key}" aria-pressed="${selectedColor === key}" style="--comment-swatch:${hex}"><span class="comment-swatch" aria-hidden="true"></span>${key[0].toUpperCase()}${key.slice(1)}</button>`).join("")}
  </div>`;
}

function editorMarkup(state) {
  const comment = selectedComment(state);
  if (!comment) {
    return `<p class="muted" style="margin:0">Select a numbered pin or click the page to add a comment.</p>
      <p class="muted" style="margin:6px 0 0;font-size:12px">Comments are PDF sticky notes and stay editable in standard PDF readers.</p>`;
  }
  const index = state.comments.indexOf(comment) + 1;
  return `<div class="comment-editor-heading"><strong>Comment ${index}</strong><span class="muted">Page ${comment.page}</span></div>
    <div class="field"><label for="comment-text">Comment</label>
      <textarea id="comment-text" class="text-input" rows="3" data-comment-field="text" placeholder="Write your comment…" style="width:100%;resize:vertical;font-family:inherit;line-height:1.5">${escapeHtml(comment.text ?? "")}</textarea>
    </div>
    <div class="field"><label for="comment-author">Author</label>
      <input id="comment-author" class="text-input" data-comment-field="author" value="${escapeHtml(comment.author ?? "")}" maxlength="120" placeholder="Your name" autocomplete="name">
    </div>
    <div class="field"><span class="field-title">Color</span>${colorChoices(comment.color)}</div>`;
}

function listMarkup(state) {
  const comments = state.comments ?? [];
  if (!comments.length) {
    return `<p class="muted" style="margin:0">No comments yet. Click the page above to place the first note.</p>`;
  }
  return comments.map((comment, index) => `<div class="comment-row" data-comment-row="${comment.id}">
    <span class="comment-row-number" style="--pin-color:${colorHex(comment.color)}">${index + 1}</span>
    <span class="comment-row-copy"><strong>Page ${comment.page}</strong><small>${escapeHtml(snippet(comment.text))}</small></span>
    <div class="comment-row-actions">
      <button class="button button-secondary" type="button" data-comment-action="jump" data-comment-id="${comment.id}" aria-label="Jump to comment ${index + 1}">${icon("arrow", "", 15)}Jump</button>
      <button class="button button-quiet" type="button" data-comment-action="delete" data-comment-id="${comment.id}" aria-label="Delete comment ${index + 1}">${icon("close", "", 15)}Delete</button>
    </div>
  </div>`).join("");
}

function pinsMarkup(state) {
  const page = state.commentPage ?? 1;
  return (state.comments ?? []).map((comment, index) => {
    if (comment.page !== page) return "";
    return `<button class="comment-pin" type="button" data-comment-pin="${comment.id}" aria-pressed="${state.commentSelectedId === comment.id}" aria-label="Comment ${index + 1}: ${escapeHtml(snippet(comment.text))}" style="left:${(comment.x * 100).toFixed(3)}%;top:${((1 - comment.y) * 100).toFixed(3)}%;--pin-color:${colorHex(comment.color)}">${index + 1}</button>`;
  }).join("");
}

function markup(state, entry) {
  const page = state.commentPage;
  return `<div class="comments-app">
    <div class="comments-toolbar">
      <button class="button button-secondary" type="button" data-comment-action="prev" ${page <= 1 ? "disabled" : ""}>${icon("back", "", 16)} Prev</button>
      <span class="comments-page-label" data-comment-page-label>Page ${page} of ${entry.pages}</span>
      <button class="button button-secondary" type="button" data-comment-action="next" ${page >= entry.pages ? "disabled" : ""}>Next ${icon("arrow", "", 16)}</button>
    </div>
    <div class="comments-stage panel">
      <div class="comments-frame" data-comments-surface>
        <canvas data-comments-canvas width="320" height="420"></canvas>
        <div class="comments-pins" data-comments-pins>${pinsMarkup(state)}</div>
      </div>
      <p class="comments-loading muted" data-comments-loading>Rendering page…</p>
      <p class="comments-hint muted">Click anywhere on the page to drop a numbered sticky note. Preview renders one page at a time with PDF.js.</p>
    </div>
    <div class="comments-editor panel" data-comments-editor>${editorMarkup(state)}</div>
    <div class="comments-list panel" data-comments-list>${listMarkup(state)}</div>
  </div>`;
}

function syncPrimaryAction(state) {
  const ready = (state.comments ?? []).filter((comment) => String(comment?.text ?? "").trim()).length;
  const button = document.querySelector('[data-action="start-processing"]');
  if (button) button.disabled = ready === 0;
  const count = document.querySelector("[data-comments-count]");
  if (count) {
    count.innerHTML = ready
      ? `<strong>${ready}</strong> comment${ready === 1 ? "" : "s"} ready to save.`
      : "Add at least one comment to save the PDF.";
  }
}

function updateList(root, state) {
  const list = root.querySelector("[data-comments-list]");
  if (list) list.innerHTML = listMarkup(state);
}

function updateChrome(root, state) {
  const page = state.commentPage ?? 1;
  const label = root.querySelector("[data-comment-page-label]");
  if (label) label.textContent = `Page ${page} of ${commentsSession?.doc?.numPages ?? page}`;
  const prev = root.querySelector('[data-comment-action="prev"]');
  const next = root.querySelector('[data-comment-action="next"]');
  if (prev) prev.disabled = page <= 1;
  if (next) next.disabled = Boolean(commentsSession?.doc?.numPages) && page >= commentsSession.doc.numPages;
  const pins = root.querySelector("[data-comments-pins]");
  if (pins) pins.innerHTML = pinsMarkup(state);
  const editor = root.querySelector("[data-comments-editor]");
  if (editor) editor.innerHTML = editorMarkup(state);
  updateList(root, state);
}

function isCurrent(session, generation) {
  return commentsSession === session && session.renderGeneration === generation;
}

async function ensureDocument(session, entry) {
  if (session.doc || session.loadingTask) return;
  const pdfjs = await loadPdfJs();
  session.data ??= new Uint8Array(await entry.file.arrayBuffer());
  const task = pdfjs.getDocument({ data: session.data });
  session.loadingTask = task;
  try {
    session.doc = await task.promise;
  } finally {
    session.loadingTask = null;
  }
}

async function renderCurrentPage(root, state, context) {
  const session = commentsSession;
  if (!session?.doc) return;
  const generation = ++session.renderGeneration;
  try {
    session.renderTask?.cancel();
  } catch {
    // Already finished.
  }
  const loading = root.querySelector("[data-comments-loading]");
  if (loading) loading.hidden = false;

  let page = null;
  try {
    page = await session.doc.getPage(state.commentPage);
    if (!isCurrent(session, generation)) return;
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.min(
      dpr,
      1600 / Math.max(1, base.width, base.height),
      Math.sqrt(6_000_000 / Math.max(1, base.width * base.height))
    );
    const viewport = page.getViewport({ scale });
    const canvas = root.querySelector("[data-comments-canvas]");
    if (!canvas) return;
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const renderTask = page.render({ canvasContext: canvas.getContext("2d"), viewport });
    session.renderTask = renderTask;
    await renderTask.promise;
    if (!isCurrent(session, generation)) return;
    updateChrome(root, state);
  } catch (error) {
    if (isCurrent(session, generation) && error?.name !== "RenderingCancelledException") {
      context?.toast?.(error?.message || "This PDF page could not be previewed.");
    }
  } finally {
    page?.cleanup?.();
    if (isCurrent(session, generation)) {
      session.renderTask = null;
      if (loading) loading.hidden = true;
    }
  }
}

function moveToPage(root, state, context, page) {
  const session = commentsSession;
  const total = session?.doc?.numPages ?? readyEntry(state)?.pages ?? 1;
  state.commentPage = clamp(page, 1, Math.max(1, total));
  updateChrome(root, state);
  if (session?.doc) void renderCurrentPage(root, state, context);
}

function bindComments(root, state, context) {
  if (root.dataset.commentsBound === "1") return;
  root.dataset.commentsBound = "1";

  root.addEventListener("click", (event) => {
    const actionButton = event.target.closest("[data-comment-action]");
    if (actionButton) {
      const action = actionButton.dataset.commentAction;
      const id = actionButton.dataset.commentId;
      if (action === "prev") {
        moveToPage(root, state, context, (state.commentPage ?? 1) - 1);
      } else if (action === "next") {
        moveToPage(root, state, context, (state.commentPage ?? 1) + 1);
      } else if (action === "jump") {
        const comment = state.comments.find((item) => item.id === id);
        if (!comment) return;
        state.commentSelectedId = id;
        updateChrome(root, state);
        moveToPage(root, state, context, comment.page);
      } else if (action === "delete") {
        state.comments = state.comments.filter((item) => item.id !== id);
        if (state.commentSelectedId === id) state.commentSelectedId = null;
        updateChrome(root, state);
        syncPrimaryAction(state);
      }
      return;
    }

    const colorButton = event.target.closest("[data-comment-color]");
    if (colorButton) {
      state.commentColor = colorButton.dataset.commentColor;
      const comment = selectedComment(state);
      if (comment) comment.color = state.commentColor;
      updateChrome(root, state);
      syncPrimaryAction(state);
      return;
    }

    const pin = event.target.closest("[data-comment-pin]");
    if (pin) {
      state.commentSelectedId = pin.dataset.commentPin;
      updateChrome(root, state);
      root.querySelector("[data-comment-field='text']")?.focus();
      return;
    }

    const surface = event.target.closest("[data-comments-surface]");
    if (!surface || !commentsSession?.doc) return;
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    state.commentSelectedId = null;
    const comment = {
      id: makeCommentId(),
      page: state.commentPage,
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1),
      text: "",
      author: state.commentAuthor || "",
      color: state.commentColor || "yellow"
    };
    state.comments = [...state.comments, comment];
    state.commentSelectedId = comment.id;
    updateChrome(root, state);
    syncPrimaryAction(state);
    root.querySelector("[data-comment-field='text']")?.focus();
  });

  root.addEventListener("input", (event) => {
    const field = event.target.closest("[data-comment-field]");
    if (!field) return;
    // Keep keystrokes local to the comments workspace instead of replacing the
    // canvas on every character through the app-level input handler.
    event.stopPropagation();
    const comment = selectedComment(state);
    if (!comment) return;
    if (field.dataset.commentField === "text") {
      comment.text = field.value;
    } else if (field.dataset.commentField === "author") {
      comment.author = field.value;
      state.commentAuthor = field.value;
    }
    updateList(root, state);
    syncPrimaryAction(state);
  });
}

export function destroyCommentsSession() {
  if (!commentsSession) return;
  const session = commentsSession;
  commentsSession = null;
  session.renderGeneration += 1;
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
  document.querySelectorAll("[data-comments-canvas]").forEach((canvas) => {
    canvas.width = 0;
    canvas.height = 0;
  });
}

export function syncComments(state, context = {}) {
  ensureCommentsState(state);
  const root = document.querySelector("[data-comments-root]");
  if (!root) {
    destroyCommentsSession();
    return;
  }
  const entry = readyEntry(state);
  if (!entry) {
    destroyCommentsSession();
    root.innerHTML = `<div class="panel" style="padding:18px;margin:14px 0"><strong>Choose a PDF first.</strong><p class="muted" style="margin:6px 0 0">Comments stay on this device.</p></div>`;
    return;
  }
  if (commentsSession && commentsSession.file !== entry.file) destroyCommentsSession();
  if (!commentsSession) {
    commentsSession = {
      file: entry.file,
      data: null,
      doc: null,
      loadingTask: null,
      renderTask: null,
      renderGeneration: 0
    };
  }

  if (root.dataset.commentsBound === "1") {
    syncPrimaryAction(state);
    return;
  }

  const session = commentsSession;
  root.innerHTML = markup(state, entry);
  bindComments(root, state, context);
  updateChrome(root, state);
  syncPrimaryAction(state);
  void ensureDocument(session, entry).then(() => {
    if (commentsSession !== session || !document.querySelector("[data-comments-root]")) return;
    void renderCurrentPage(root, state, context);
  }).catch((error) => {
    if (commentsSession !== session) return;
    const loading = root.querySelector("[data-comments-loading]");
    if (loading) {
      loading.hidden = false;
      loading.textContent = error?.message || "This PDF could not be previewed.";
    }
    context?.toast?.(error?.message || "This PDF could not be previewed.");
  });
}
