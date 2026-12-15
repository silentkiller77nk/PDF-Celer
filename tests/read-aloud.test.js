import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReadAloudDocument,
  clampReadAloudPage,
  extractReadAloudPages,
  findReadablePage,
  hasSelectableText,
  isSpeechSynthesisSupported,
  nextReadAloudChunk,
  normalizeReadableText,
  READ_ALOUD_EMPTY_NOTICE,
  SPEECH_STATES,
  speechControls,
  splitReadableChunks
} from "../ui-shared/pdf/read-aloud.js";

test("the scanned-PDF notice is exact", () => {
  assert.equal(READ_ALOUD_EMPTY_NOTICE, "No selectable text found in this PDF. Scanned or image-only PDFs cannot be read aloud yet.");
});

test("normalizeReadableText joins hyphenated line breaks and collapses whitespace", () => {
  assert.equal(normalizeReadableText("  Hello \r\n world  "), "Hello\nworld");
  assert.equal(normalizeReadableText("docu-\nment shipped"), "document shipped");
  assert.equal(normalizeReadableText("a\u00adb"), "ab");
  assert.equal(normalizeReadableText(""), "");
});

test("splitReadableChunks breaks on sentence boundaries and caps chunk length", () => {
  assert.deepEqual(splitReadableChunks("First sentence. Second one! A question?"), [
    "First sentence.",
    "Second one!",
    "A question?"
  ]);

  const long = `Word ${"repeat ".repeat(80)}end.`;
  const chunks = splitReadableChunks(long);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 320, `chunk length ${chunk.length}`);
  }
  assert.equal(chunks.join(" ").replace(/\s+/g, " ").trim(), long.replace(/\s+/g, " ").trim());
});

test("buildReadAloudDocument chunks pages and flags scanned documents", () => {
  const withText = buildReadAloudDocument(["", "Hello. World."]);
  assert.equal(withText.pages.length, 2);
  assert.deepEqual(withText.pages[0].chunks, []);
  assert.deepEqual(withText.pages[1].chunks, ["Hello.", "World."]);
  assert.equal(withText.hasReadableText, true);
  assert.equal(withText.notice, "");

  const scanned = buildReadAloudDocument(["", "   "]);
  assert.equal(scanned.hasReadableText, false);
  assert.equal(scanned.notice, READ_ALOUD_EMPTY_NOTICE);
  assert.equal(hasSelectableText(["", "   "]), false);
  assert.equal(hasSelectableText(["", "words"]), true);
});

test("findReadablePage, nextReadAloudChunk, and clampReadAloudPage navigate correctly", () => {
  const pages = [{ chunks: [] }, { chunks: ["a", "b"] }, { chunks: [] }];
  assert.equal(findReadablePage(pages, 1, 1), 2);
  assert.equal(findReadablePage(pages, 3, -1), 2);
  assert.equal(findReadablePage([{ chunks: [] }], 1, 1), 0);

  assert.deepEqual(nextReadAloudChunk(pages, 2, 0), { page: 2, chunkIndex: 1, done: false });
  assert.deepEqual(nextReadAloudChunk(pages, 2, 1), { page: 2, chunkIndex: 1, done: true });
  const more = [{ chunks: ["a"] }, { chunks: ["b"] }];
  assert.deepEqual(nextReadAloudChunk(more, 1, 0), { page: 2, chunkIndex: 0, done: false });
  assert.deepEqual(nextReadAloudChunk(more, 2, 0), { page: 2, chunkIndex: 0, done: true });

  assert.equal(clampReadAloudPage(0, 3), 1);
  assert.equal(clampReadAloudPage(5, 3), 3);
  assert.equal(clampReadAloudPage(2, 3), 2);
  assert.equal(clampReadAloudPage("bad", 0), 1);
});

test("speechControls derives transport availability from the playback state", () => {
  assert.deepEqual(speechControls(SPEECH_STATES.IDLE), { canPlay: true, canPause: false, canResume: false, canStop: false });
  assert.deepEqual(speechControls(SPEECH_STATES.PLAYING), { canPlay: false, canPause: true, canResume: false, canStop: true });
  assert.deepEqual(speechControls(SPEECH_STATES.PAUSED), { canPlay: false, canPause: false, canResume: true, canStop: true });
  assert.deepEqual(speechControls("bogus"), { canPlay: true, canPause: false, canResume: false, canStop: false });
});

test("isSpeechSynthesisSupported requires both synthesis and the utterance constructor", () => {
  assert.equal(isSpeechSynthesisSupported(null), false);
  assert.equal(isSpeechSynthesisSupported({}), false);
  assert.equal(isSpeechSynthesisSupported({ speechSynthesis: {} }), false);
  assert.equal(
    isSpeechSynthesisSupported({ speechSynthesis: {}, SpeechSynthesisUtterance: function Utterance() {} }),
    true
  );
});

test("extractReadAloudPages validates input and honors cancellation before any work", async () => {
  await assert.rejects(extractReadAloudPages(), { message: "Choose a PDF first." });
  await assert.rejects(extractReadAloudPages({ size: 0 }), { message: "This file is empty (0 bytes)." });

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    extractReadAloudPages({ size: 10, arrayBuffer: async () => new ArrayBuffer(10) }, { signal: controller.signal }),
    (error) => error.name === "AbortError"
  );
});
