import { pdfFailureMessage } from "./errors.js";
import { extractLinesFromTextContent } from "./pdf-to-text.js";
import { loadPdfJs } from "./pdfjs.js";

export const READ_ALOUD_EMPTY_NOTICE = "No selectable text found in this PDF. Scanned or image-only PDFs cannot be read aloud yet.";
export const READ_ALOUD_UNSUPPORTED_NOTICE = "Read Aloud is not supported in this browser. You can still read the text on screen.";
export const READ_ALOUD_MAX_CHUNK_LENGTH = 320;

export const SPEECH_STATES = Object.freeze({
  IDLE: "idle",
  PLAYING: "playing",
  PAUSED: "paused"
});

export function isSpeechSynthesisSupported(win = typeof window !== "undefined" ? window : null) {
  return Boolean(win && win.speechSynthesis && typeof win.SpeechSynthesisUtterance === "function");
}

export function speechControls(status) {
  const state = status === SPEECH_STATES.PLAYING || status === SPEECH_STATES.PAUSED
    ? status
    : SPEECH_STATES.IDLE;
  return {
    canPlay: state === SPEECH_STATES.IDLE,
    canPause: state === SPEECH_STATES.PLAYING,
    canResume: state === SPEECH_STATES.PAUSED,
    canStop: state === SPEECH_STATES.PLAYING || state === SPEECH_STATES.PAUSED
  };
}

export function normalizeReadableText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00ad/g, "")
    .replace(/([A-Za-z])-\n\s*([a-z])/g, "$1$2")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitLongChunk(text, maxLength) {
  if (text.length <= maxLength) return [text];
  const output = [];
  let rest = text;
  while (rest.length > maxLength) {
    let cut = rest.lastIndexOf(" ", maxLength);
    if (cut < maxLength * 0.5) {
      const punctuation = Math.max(
        rest.lastIndexOf(",", maxLength),
        rest.lastIndexOf(";", maxLength),
        rest.lastIndexOf(":", maxLength)
      );
      cut = punctuation > 0 ? punctuation + 1 : maxLength;
    }
    const piece = rest.slice(0, cut).trim();
    if (piece) output.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) output.push(rest);
  return output;
}

function sentenceChunks(paragraph, maxLength) {
  const text = paragraph.replace(/\s*\n\s*/g, " ").trim();
  if (!text) return [];
  const chunks = [];
  let start = 0;

  for (let index = 0; index < text.length; index += 1) {
    if (!".!?…".includes(text[index])) continue;
    let end = index + 1;
    while (end < text.length && text[end] === text[index]) end += 1;
    while (end < text.length && /["'”’)\]]/.test(text[end])) end += 1;
    if (end < text.length && !/\s/.test(text[end])) continue;

    const sentence = text.slice(start, end).trim();
    if (sentence) chunks.push(...splitLongChunk(sentence, maxLength));
    while (end < text.length && /\s/.test(text[end])) end += 1;
    start = end;
    index = end - 1;
  }

  const tail = text.slice(start).trim();
  if (tail) chunks.push(...splitLongChunk(tail, maxLength));
  return chunks;
}

export function splitReadableChunks(value, maxLength = READ_ALOUD_MAX_CHUNK_LENGTH) {
  const limit = Math.max(80, Number(maxLength) || READ_ALOUD_MAX_CHUNK_LENGTH);
  const normalized = normalizeReadableText(value);
  if (!normalized) return [];

  const chunks = [];
  for (const paragraph of normalized.split(/\n{2,}/)) {
    for (const chunk of sentenceChunks(paragraph, limit)) {
      const clean = chunk.replace(/\s+/g, " ").trim();
      if (clean) chunks.push(clean);
    }
  }
  return chunks;
}

export function hasSelectableText(pageTexts = []) {
  return pageTexts.some((text) => normalizeReadableText(text).length > 0);
}

export function readAloudEmptyNotice(pageTexts = []) {
  return hasSelectableText(pageTexts) ? "" : READ_ALOUD_EMPTY_NOTICE;
}

export function buildReadAloudDocument(pageTexts = []) {
  const pages = pageTexts.map((text, index) => {
    const clean = normalizeReadableText(text);
    return {
      page: index + 1,
      text: clean,
      chunks: splitReadableChunks(clean)
    };
  });
  const hasReadableText = pages.some((page) => page.chunks.length > 0);
  return {
    pages,
    hasReadableText,
    notice: hasReadableText ? "" : READ_ALOUD_EMPTY_NOTICE,
    characterCount: pages.reduce((total, page) => total + page.text.replace(/\s+/g, "").length, 0),
    chunkCount: pages.reduce((total, page) => total + page.chunks.length, 0)
  };
}

export function clampReadAloudPage(page, pageCount) {
  const total = Math.max(1, Number(pageCount) || 1);
  return Math.min(total, Math.max(1, Number(page) || 1));
}

export function findReadablePage(pages = [], startPage = 1, direction = 1) {
  const total = pages.length;
  if (!total) return 0;
  // Do not clamp an out-of-range start: walking past the end must return 0,
  // otherwise "next chunk" would keep re-finding the final page.
  let page = Math.trunc(Number(startPage) || 1);
  while (page >= 1 && page <= total) {
    if ((pages[page - 1]?.chunks?.length ?? 0) > 0) return page;
    page += direction >= 0 ? 1 : -1;
  }
  return 0;
}

export function nextReadAloudChunk(pages = [], page = 1, chunkIndex = 0) {
  const currentPage = pages[page - 1];
  const index = Math.max(0, Number(chunkIndex) || 0);
  if (currentPage && index + 1 < currentPage.chunks.length) {
    return { page, chunkIndex: index + 1, done: false };
  }
  const nextPage = findReadablePage(pages, page + 1, 1);
  if (nextPage) return { page: nextPage, chunkIndex: 0, done: false };
  return { page, chunkIndex: index, done: true };
}

function abortError() {
  const error = new Error("Text extraction cancelled.");
  error.name = "AbortError";
  return error;
}

// Extracts one string per page so Read Aloud can keep image-only pages intact
// and show the scanned-PDF notice without throwing.
export async function extractReadAloudPages(file, { signal, onProgress } = {}) {
  if (!file) throw new Error("Choose a PDF first.");
  if (file.size === 0) throw new Error("This file is empty (0 bytes).");
  if (signal?.aborted) throw abortError();

  const data = new Uint8Array(await file.arrayBuffer());
  if (signal?.aborted) throw abortError();

  const pdfjsLib = await loadPdfJs();
  if (signal?.aborted) throw abortError();

  let loadingTask = null;
  try {
    loadingTask = pdfjsLib.getDocument({ data });
    loadingTask.onPassword = () => {
      const error = new Error("Encrypted PDFs are not supported yet.");
      error.name = "PasswordException";
      throw error;
    };
    const doc = await loadingTask.promise;
    const pages = [];
    for (let index = 0; index < doc.numPages; index += 1) {
      if (signal?.aborted) throw abortError();
      const page = await doc.getPage(index + 1);
      try {
        const content = await page.getTextContent();
        if (signal?.aborted) throw abortError();
        pages.push(extractLinesFromTextContent(content));
      } finally {
        try {
          const cleaned = page.cleanup();
          if (cleaned && typeof cleaned.catch === "function") cleaned.catch(() => {});
        } catch {
          // Ignore cleanup errors on a destroyed document.
        }
      }
      if (index % 3 === 0 || index === doc.numPages - 1) {
        onProgress?.({ done: index + 1, total: doc.numPages, pageNumber: index + 1 });
      }
    }
    return pages;
  } catch (error) {
    if (error?.name === "AbortError" || signal?.aborted) throw abortError();
    throw new Error(pdfFailureMessage(error));
  } finally {
    try {
      await loadingTask?.destroy?.();
    } catch {
      // Ignore cleanup errors.
    }
    try {
      data.fill(0);
    } catch {
      // Ignore typed-array cleanup failures.
    }
  }
}
