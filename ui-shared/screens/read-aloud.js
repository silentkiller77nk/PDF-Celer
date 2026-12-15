import { escapeHtml } from "../components.js";
import { icon } from "../icons.js";
import {
  READ_ALOUD_EMPTY_NOTICE,
  READ_ALOUD_UNSUPPORTED_NOTICE,
  SPEECH_STATES,
  buildReadAloudDocument,
  clampReadAloudPage,
  extractReadAloudPages,
  findReadablePage,
  isSpeechSynthesisSupported,
  nextReadAloudChunk,
  speechControls
} from "../pdf/read-aloud.js";

export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25, 1.5, 2];

let readAloudSession = null;

function readyEntry(state) {
  return (state.files ?? []).find((file) => file?.file && (!file.status || file.status === "ready"));
}

function currentPage(state) {
  const total = Math.max(1, state.readAloudPageCount || 0);
  return clampReadAloudPage(state.readAloudPage, total);
}

function currentPageData(state) {
  const page = currentPage(state);
  return state.readAloudPages?.[page - 1] ?? null;
}

function currentChunkIndex(state) {
  const chunks = currentPageData(state)?.chunks ?? [];
  if (!chunks.length) return 0;
  return Math.min(chunks.length - 1, Math.max(0, Number(state.readAloudChunkIndex) || 0));
}

function fileCard(state) {
  const file = state.files?.[0];
  if (!file) {
    return `<div class="empty-state"><strong>No PDF chosen yet</strong><p>Text is extracted on this device and never uploaded.</p></div>`;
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
  const error = state.readAloudError || state.toolError;
  return `<section class="tool-flow screen-enter">
    <button class="back-link" type="button" data-action="read-aloud-exit">${icon("back")} All tools</button>
    <h1 class="page-heading">Read Aloud</h1>
    <div class="flow-layout">
      <div class="panel flow-main">
        <h2 class="flow-title">Choose a PDF</h2>
        <p class="muted">Extract selectable text page by page and hear it read in your browser. Speed, voice, and page controls stay available while you listen.</p>
        <div class="panel" style="padding:0 12px;margin:17px 0">${fileCard(state)}</div>
        <button class="button button-secondary" type="button" data-action="read-aloud-pick" ${state.toolBusy ? "disabled" : ""}>${icon("plus")}${state.toolBusy ? "Reading file…" : "Choose PDF"}</button>
        ${error ? `<p class="muted" style="color:var(--danger);margin:12px 0 0">${escapeHtml(error)}</p>` : ""}
        <div class="flow-actions">
          <button class="button button-quiet" type="button" data-action="read-aloud-exit">Cancel</button>
          <button class="button button-primary" type="button" data-action="read-aloud-start" ${!entry || state.toolBusy ? "disabled" : ""}>Start reading${icon("arrow", "", 17)}</button>
        </div>
      </div>
      <aside class="panel flow-side">
        <h2 class="flow-title">Good to know</h2>
        <p class="muted">Scanned or image-only PDFs have no selectable text and cannot be read aloud yet. The page text is still shown on screen when available.</p>
        <p class="muted">Speech uses your browser's built-in voices. Nothing is uploaded.</p>
      </aside>
    </div>
  </section>`;
}

function voiceOptions(state) {
  const voices = state.readAloudVoices ?? [];
  return `<option value="">Default voice</option>${voices.map((voice) => `<option value="${escapeHtml(voice.uri)}" ${voice.uri === state.readAloudVoice ? "selected" : ""}>${escapeHtml(voice.name)}${voice.lang ? ` (${escapeHtml(voice.lang)})` : ""}</option>`).join("")}`;
}

function statusLabel(state) {
  if (state.readAloudExtracting) return "Reading text…";
  if (state.readAloudStatus === SPEECH_STATES.PLAYING) return "Playing";
  if (state.readAloudStatus === SPEECH_STATES.PAUSED) return "Paused";
  return "Ready";
}

function pageTextMarkup(state) {
  const page = currentPage(state);
  const chunks = currentPageData(state)?.chunks ?? [];
  const active = currentChunkIndex(state);
  if (!chunks.length) {
    return `<div class="read-aloud-page-empty muted">${state.readAloudHasText
      ? "No selectable text on this page."
      : "No selectable text found in this PDF."}</div>`;
  }
  return `<div class="read-aloud-text">${chunks.map((chunk, index) => `<span class="read-aloud-chunk${index === active ? " is-active" : ""}" data-read-aloud-chunk="${index}">${escapeHtml(chunk)} </span>`).join("")}</div>`;
}

function workspaceMarkup(state, entry) {
  const page = currentPage(state);
  const total = Math.max(1, state.readAloudPageCount || entry.pages || 1);
  const supported = isSpeechSynthesisSupported();
  const hasText = state.readAloudHasText === true;
  const chunks = currentPageData(state)?.chunks ?? [];
  const controls = speechControls(state.readAloudStatus);
  const canStart = supported && state.readAloudHasText === true && !state.readAloudExtracting && !state.readAloudError;
  const notice = state.readAloudError
    ? ""
    : state.readAloudNotice
      || (!supported && hasText ? READ_ALOUD_UNSUPPORTED_NOTICE : "")
      || (state.readAloudHasText === false ? READ_ALOUD_EMPTY_NOTICE : "");
  const progress = Math.max(0, Math.min(100, Number(state.readAloudProgress) || 0));
  return `<section class="read-aloud-screen screen-enter" data-read-aloud-root>
    <div class="read-aloud-bar">
      <button class="button button-secondary" type="button" data-action="read-aloud-exit">${icon("back")} Exit</button>
      <div class="read-aloud-page-nav">
        <button class="button button-secondary" type="button" data-action="read-aloud-prev-page" ${page <= 1 ? "disabled" : ""}>Prev page</button>
        <span class="mono">Page ${page} of ${total}</span>
        <button class="button button-secondary" type="button" data-action="read-aloud-next-page" ${page >= total ? "disabled" : ""}>Next page</button>
      </div>
    </div>

    <div class="read-aloud-controls panel">
      <div class="read-aloud-transport" role="group" aria-label="Playback">
        <button class="button button-primary" type="button" data-action="read-aloud-play" ${controls.canPlay && canStart ? "" : "disabled"}>Play</button>
        <button class="button button-secondary" type="button" data-action="read-aloud-pause" ${controls.canPause ? "" : "disabled"}>Pause</button>
        <button class="button button-secondary" type="button" data-action="read-aloud-resume" ${controls.canResume ? "" : "disabled"}>Resume</button>
        <button class="button button-quiet" type="button" data-action="read-aloud-stop" ${controls.canStop ? "" : "disabled"}>Stop</button>
      </div>
      <div class="read-aloud-speeds" role="group" aria-label="Reading speed">
        ${READ_ALOUD_SPEEDS.map((speed) => `<button class="choice" type="button" data-action="read-aloud-speed:${speed}" aria-pressed="${Number(state.readAloudSpeed) === speed}">${speed}x</button>`).join("")}
      </div>
      <label class="read-aloud-voice-label">Voice
        <select class="text-input" data-change="read-aloud-voice" ${supported ? "" : "disabled"}>${voiceOptions(state)}</select>
      </label>
      <span class="read-aloud-status muted">${statusLabel(state)}</span>
    </div>

    ${state.readAloudError ? `<p class="read-aloud-error" role="alert">${escapeHtml(state.readAloudError)}</p>` : ""}
    ${notice ? `<p class="read-aloud-notice" role="status">${escapeHtml(notice)}</p>` : ""}

    ${state.readAloudExtracting
      ? `<div class="panel read-aloud-page"><div class="read-aloud-page-heading"><h2>Extracting text</h2><span class="mono">${progress}%</span></div><progress max="100" value="${progress}" aria-label="Text extraction progress"></progress><p class="muted">This runs locally with PDF.js. Large documents may take a moment.</p></div>`
      : `<div class="panel read-aloud-page">
          <div class="read-aloud-page-heading"><h2>Page ${page}</h2><span class="mono">${chunks.length} section${chunks.length === 1 ? "" : "s"}</span></div>
          ${pageTextMarkup(state)}
        </div>`}
  </section>`;
}

export function readAloudScreen(state) {
  const entry = readyEntry(state);
  if (state.step === 2 && entry) return workspaceMarkup(state, entry);
  return pickerMarkup(state);
}

function getVoices() {
  if (!isSpeechSynthesisSupported()) return [];
  try {
    return Array.from(window.speechSynthesis.getVoices() ?? []);
  } catch {
    return [];
  }
}

function cancelSpeech() {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // The browser may not expose cancel() in unusual environments.
  }
}

function createSession(file, state, context) {
  return {
    file,
    state,
    context,
    controller: null,
    utterance: null,
    speechGeneration: 0,
    voicesSignature: "",
    voicesHandler: null,
    lastActive: ""
  };
}

function ensureVoices(session, state, context) {
  if (!isSpeechSynthesisSupported()) return;
  const voices = getVoices();
  const signature = voices.map((voice) => `${voice.voiceURI || voice.name}|${voice.name}|${voice.lang}`).join("~");
  if (signature !== session.voicesSignature) {
    session.voicesSignature = signature;
    state.readAloudVoices = voices.map((voice) => ({
      uri: voice.voiceURI || voice.name,
      name: voice.name,
      lang: voice.lang || ""
    }));
    if (state.readAloudVoice && !voices.some((voice) => (voice.voiceURI || voice.name) === state.readAloudVoice)) {
      state.readAloudVoice = "";
    }
    context?.render?.();
  }
  if (!session.voicesHandler && typeof window.speechSynthesis.addEventListener === "function") {
    session.voicesHandler = () => {
      if (readAloudSession !== session) return;
      ensureVoices(session, session.state, session.context);
    };
    window.speechSynthesis.addEventListener("voiceschanged", session.voicesHandler);
  }
}

function startExtraction(session) {
  const state = session.state;
  const context = session.context;
  session.controller = new AbortController();
  state.readAloudExtracting = true;
  state.readAloudProgress = 0;
  state.readAloudHasText = null;
  state.readAloudNotice = "";
  state.readAloudError = "";
  state.readAloudPages = [];
  state.readAloudPageCount = 0;
  state.readAloudPage = 1;
  state.readAloudChunkIndex = 0;
  state.readAloudStatus = SPEECH_STATES.IDLE;
  context?.render?.();

  void extractReadAloudPages(session.file, {
    signal: session.controller.signal,
    onProgress: ({ done, total }) => {
      if (readAloudSession !== session) return;
      state.readAloudProgress = total ? Math.round((done / total) * 100) : 0;
      context?.render?.();
    }
  }).then((pageTexts) => {
    if (readAloudSession !== session) return;
    const built = buildReadAloudDocument(pageTexts);
    state.readAloudPages = built.pages;
    state.readAloudPageCount = built.pages.length;
    state.readAloudHasText = built.hasReadableText;
    state.readAloudNotice = built.notice;
    state.readAloudExtracting = false;
    state.readAloudProgress = 100;
    state.readAloudPage = findReadablePage(built.pages, 1, 1) || 1;
    state.readAloudChunkIndex = 0;
    if (!isSpeechSynthesisSupported() && built.hasReadableText) {
      state.readAloudNotice = READ_ALOUD_UNSUPPORTED_NOTICE;
    }
    context?.render?.();
  }).catch((error) => {
    if (readAloudSession !== session || error?.name === "AbortError") return;
    state.readAloudExtracting = false;
    state.readAloudProgress = 0;
    state.readAloudHasText = false;
    state.readAloudNotice = "";
    state.readAloudError = error?.message || "This file is corrupt or not a PDF.";
    context?.render?.();
  });
}

function findVoice(state) {
  if (!state.readAloudVoice) return null;
  return getVoices().find((voice) => (voice.voiceURI || voice.name) === state.readAloudVoice) ?? null;
}

function speakCurrent(state, context) {
  const session = readAloudSession;
  if (!session || !isSpeechSynthesisSupported()) {
    state.readAloudNotice = READ_ALOUD_UNSUPPORTED_NOTICE;
    state.readAloudStatus = SPEECH_STATES.IDLE;
    context?.render?.();
    return;
  }
  let page = currentPage(state);
  let chunks = state.readAloudPages?.[page - 1]?.chunks ?? [];
  if (!chunks.length) {
    // Skip blank/scanned pages instead of leaving Play dead on them.
    const readable = findReadablePage(state.readAloudPages ?? [], page, 1)
      || findReadablePage(state.readAloudPages ?? [], page, -1);
    if (!readable) {
      state.readAloudStatus = SPEECH_STATES.IDLE;
      context?.render?.();
      return;
    }
    page = readable;
    state.readAloudPage = page;
    chunks = state.readAloudPages[page - 1].chunks;
  }
  const index = Math.min(chunks.length - 1, Math.max(0, Number(state.readAloudChunkIndex) || 0));
  const text = chunks[index];
  const synth = window.speechSynthesis;
  const token = ++session.speechGeneration;
  cancelSpeech();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = Number(state.readAloudSpeed) || 1;
  const voice = findVoice(state);
  if (voice) utterance.voice = voice;
  utterance.onend = () => {
    if (readAloudSession !== session || session.speechGeneration !== token) return;
    if (state.readAloudStatus !== SPEECH_STATES.PLAYING) return;
    const next = nextReadAloudChunk(state.readAloudPages ?? [], page, index);
    if (next.done) {
      state.readAloudStatus = SPEECH_STATES.IDLE;
      state.readAloudChunkIndex = 0;
      context?.render?.();
      return;
    }
    state.readAloudPage = next.page;
    state.readAloudChunkIndex = next.chunkIndex;
    context?.render?.();
    speakCurrent(state, context);
  };
  utterance.onerror = (event) => {
    if (readAloudSession !== session || session.speechGeneration !== token) return;
    if (event?.error === "canceled" || event?.error === "interrupted") return;
    state.readAloudStatus = SPEECH_STATES.IDLE;
    context?.toast?.("Read Aloud could not play in this browser.");
    context?.render?.();
  };
  session.utterance = utterance;
  state.readAloudPage = page;
  state.readAloudChunkIndex = index;
  state.readAloudStatus = SPEECH_STATES.PLAYING;
  try {
    synth.speak(utterance);
  } catch {
    session.speechGeneration += 1;
    session.utterance = null;
    state.readAloudStatus = SPEECH_STATES.IDLE;
    state.readAloudNotice = READ_ALOUD_UNSUPPORTED_NOTICE;
    context?.toast?.("Read Aloud could not play in this browser.");
    context?.render?.();
    return;
  }
  context?.render?.();
}

export function playReadAloud(state, context = {}) {
  if (!state.readAloudHasText || state.readAloudExtracting || state.readAloudError) return;
  if (!isSpeechSynthesisSupported()) {
    state.readAloudNotice = READ_ALOUD_UNSUPPORTED_NOTICE;
    state.readAloudStatus = SPEECH_STATES.IDLE;
    context.render?.();
    return;
  }
  speakCurrent(state, context);
}

export function pauseReadAloud(state, context = {}) {
  if (state.readAloudStatus !== SPEECH_STATES.PLAYING || !isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.pause();
  } catch {
    // Ignore unsupported pause implementations.
  }
  state.readAloudStatus = SPEECH_STATES.PAUSED;
  context.render?.();
}

export function resumeReadAloud(state, context = {}) {
  if (state.readAloudStatus !== SPEECH_STATES.PAUSED || !isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.resume();
  } catch {
    // Ignore unsupported resume implementations.
  }
  state.readAloudStatus = SPEECH_STATES.PLAYING;
  context.render?.();
}

export function stopReadAloud(state, context = {}) {
  if (readAloudSession) readAloudSession.speechGeneration += 1;
  cancelSpeech();
  state.readAloudStatus = SPEECH_STATES.IDLE;
  state.readAloudChunkIndex = 0;
  context.render?.();
}

export function goToReadAloudPage(state, page, context = {}) {
  if (readAloudSession) readAloudSession.speechGeneration += 1;
  cancelSpeech();
  state.readAloudStatus = SPEECH_STATES.IDLE;
  state.readAloudChunkIndex = 0;
  state.readAloudPage = clampReadAloudPage(page, state.readAloudPageCount || 1);
  context.render?.();
}

export function setReadAloudSpeed(state, speed, context = {}) {
  const value = Number(speed);
  if (!READ_ALOUD_SPEEDS.includes(value)) return;
  state.readAloudSpeed = value;
  if (state.readAloudStatus === SPEECH_STATES.PLAYING) {
    speakCurrent(state, context);
    return;
  }
  if (state.readAloudStatus === SPEECH_STATES.PAUSED) {
    if (readAloudSession) readAloudSession.speechGeneration += 1;
    cancelSpeech();
    state.readAloudStatus = SPEECH_STATES.IDLE;
  }
  context.render?.();
}

export function setReadAloudVoice(state, voice, context = {}) {
  state.readAloudVoice = String(voice ?? "");
  if (state.readAloudStatus === SPEECH_STATES.PLAYING) {
    speakCurrent(state, context);
    return;
  }
  if (state.readAloudStatus === SPEECH_STATES.PAUSED) {
    if (readAloudSession) readAloudSession.speechGeneration += 1;
    cancelSpeech();
    state.readAloudStatus = SPEECH_STATES.IDLE;
  }
  context.render?.();
}

export function syncReadAloud(state, context = {}) {
  const root = typeof document !== "undefined" ? document.querySelector("[data-read-aloud-root]") : null;
  const entry = readyEntry(state);
  if (!root || state.screen !== "read-aloud" || state.step !== 2 || !entry) {
    destroyReadAloudSession();
    return;
  }
  if (readAloudSession && readAloudSession.file !== entry.file) destroyReadAloudSession();
  if (!readAloudSession) readAloudSession = createSession(entry.file, state, context);
  const session = readAloudSession;
  session.state = state;
  session.context = context;
  ensureVoices(session, state, context);

  if (!isSpeechSynthesisSupported() && state.readAloudHasText === true && !state.readAloudNotice) {
    state.readAloudNotice = READ_ALOUD_UNSUPPORTED_NOTICE;
    context.render?.();
    return;
  }
  if (state.readAloudHasText === null && !state.readAloudExtracting && !state.readAloudError) {
    startExtraction(session);
    return;
  }

  const key = `${currentPage(state)}:${currentChunkIndex(state)}`;
  if (key !== session.lastActive) {
    session.lastActive = key;
    const active = root.querySelector(".read-aloud-chunk.is-active");
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ block: "nearest" });
    }
  }
}

export function cancelReadAloudSpeech() {
  cancelSpeech();
}

export function readAloudSessionState() {
  return {
    active: Boolean(readAloudSession),
    extracting: Boolean(readAloudSession?.state?.readAloudExtracting),
    hasVoiceListener: Boolean(readAloudSession?.voicesHandler),
    speechGeneration: readAloudSession?.speechGeneration ?? 0
  };
}

export function destroyReadAloudSession() {
  const session = readAloudSession;
  readAloudSession = null;
  if (!session) return;
  session.speechGeneration += 1;
  try {
    session.controller?.abort();
  } catch {
    // The extraction may already have finished.
  }
  if (session.voicesHandler && typeof window !== "undefined") {
    try {
      window.speechSynthesis?.removeEventListener?.("voiceschanged", session.voicesHandler);
    } catch {
      // Ignore listener cleanup failures.
    }
  }
  session.state.readAloudStatus = SPEECH_STATES.IDLE;
  session.state.readAloudExtracting = false;
  session.state.readAloudProgress = 0;
  cancelSpeech();
}
