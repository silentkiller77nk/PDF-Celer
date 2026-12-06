import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { MAX_CANVAS_PIXELS, STRONG_PRESETS, compressPdf, computeRasterSize } from "../ui-shared/pdf/compress.js";

const encryptedFixture = new URL("./fixtures/password-protected.pdf", import.meta.url);
const corruptBytes = new TextEncoder().encode("This is not a PDF file.");

// Minimal valid 1x1 white JPEG used as a stand-in for a rasterized page.
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9U6KKKAP/2Q==",
  "base64"
);

async function makePdf(pageCount = 1, { noiseLines = 0 } = {}) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pageCount; index += 1) {
    const page = document.addPage([595.28, 841.89]);
    page.drawText(`Page ${index + 1} of a normal text PDF`, {
      x: 48,
      y: 800,
      size: 16,
      font,
      color: rgb(0.1, 0.1, 0.1)
    });
    drawNoise(page, font, noiseLines, index);
  }
  return new Uint8Array(await document.save());
}

// Deterministic, poorly-compressible text so a "photo-heavy" source is
// genuinely larger than a handful of JPEG tiles.
function drawNoise(page, font, lines, offset = 0) {
  let seed = (0x9e3779b1 * (offset + 1)) >>> 0;
  for (let line = 0; line < lines; line += 1) {
    let text = "";
    for (let index = 0; index < 90; index += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      text += String.fromCharCode(97 + (seed % 26));
    }
    page.drawText(text, { x: 24, y: 780 - line * 9, size: 7, font, color: rgb(0.2, 0.2, 0.2) });
  }
}

function collectedRequests(responses) {
  const requests = [];
  return {
    requests,
    rasterizer(request) {
      requests.push({ ...request, signal: Boolean(request.signal) });
      return responses.shift() ?? TINY_JPEG;
    }
  };
}

test("computeRasterSize honours DPI presets, keeps aspect ratio, and caps at 16M pixels", () => {
  const a4 = computeRasterSize(595.28, 841.89, STRONG_PRESETS.balanced.dpi);
  assert.equal(a4.clamped, false);
  assert.equal(a4.widthPx, Math.round(595.28 * (144 / 72)));
  assert.equal(a4.heightPx, Math.round(841.89 * (144 / 72)));
  assert.ok(a4.widthPx <= a4.heightPx);

  const huge = computeRasterSize(20000, 20000, 300);
  assert.equal(huge.clamped, true);
  assert.ok(huge.widthPx * huge.heightPx <= MAX_CANVAS_PIXELS);
  assert.ok(huge.widthPx > 0 && huge.heightPx > 0);
});

test("presets match the specified DPI and JPEG quality", () => {
  assert.deepEqual(STRONG_PRESETS.high, { dpi: 180, quality: 0.8 });
  assert.deepEqual(STRONG_PRESETS.balanced, { dpi: 144, quality: 0.68 });
  assert.deepEqual(STRONG_PRESETS.smallest, { dpi: 110, quality: 0.52 });
});

test("lossless mode re-saves a valid PDF and preserves every page", async () => {
  const source = await makePdf(3);
  let progress = null;
  const result = await compressPdf({
    bytes: source,
    name: "Report.pdf",
    mode: "lossless",
    onProgress: (value) => { progress = value; }
  });

  assert.equal(result.mode, "lossless");
  assert.equal(result.pageCount, 3);
  assert.deepEqual(progress, { currentPage: 1, totalPages: 1 });
  assert.equal(result.originalSize, source.byteLength);
  assert.equal(result.outputSize, result.bytes.byteLength);
  assert.ok(result.outputSize > 0);

  const reloaded = await PDFDocument.load(result.bytes);
  assert.equal(reloaded.getPageCount(), 3);
  for (const page of reloaded.getPages()) {
    const { width, height } = page.getSize();
    assert.equal(Math.round(width), 595);
    assert.equal(Math.round(height), 842);
  }
  if (!result.alreadyOptimized) {
    assert.ok(result.savedBytes > 0);
    assert.ok(result.outputSize < result.originalSize);
  }
});

test("lossless mode reports already-optimized honestly and returns the original bytes", async () => {
  const source = await makePdf(1);
  const optimized = new Uint8Array(await (await PDFDocument.load(source)).save({ useObjectStreams: true }));

  const result = await compressPdf({ bytes: optimized, mode: "lossless" });
  assert.equal(result.alreadyOptimized, true);
  assert.equal(result.savedBytes, 0);
  assert.equal(result.savedPercent, 0);
  assert.equal(result.outputSize, optimized.byteLength);
  assert.equal(result.bytes, optimized, "the original bytes must be returned unchanged");
  assert.ok(result.bytes.byteLength <= result.originalSize, "never returns a larger file");
});

test("strong mode rasterizes one page at a time with the preset quality and target pixels", async () => {
  const source = await makePdf(3, { noiseLines: 80 });
  const fake = collectedRequests([TINY_JPEG, TINY_JPEG, TINY_JPEG]);
  const progress = [];

  const result = await compressPdf({
    bytes: source,
    name: "Scanned.pdf",
    mode: "strong",
    preset: "balanced",
    rasterizer: fake.rasterizer,
    onProgress: (value) => progress.push(value)
  });

  // One request per page, in order, at the preset quality.
  assert.equal(fake.requests.length, 3);
  assert.deepEqual(fake.requests.map((request) => request.pageNumber), [1, 2, 3]);
  assert.ok(fake.requests.every((request) => request.totalPages === 3));
  assert.ok(fake.requests.every((request) => request.quality === STRONG_PRESETS.balanced.quality));

  const expected = computeRasterSize(595.28, 841.89, STRONG_PRESETS.balanced.dpi);
  assert.equal(fake.requests[0].widthPx, expected.widthPx);
  assert.equal(fake.requests[0].heightPx, expected.heightPx);

  assert.deepEqual(progress, [
    { currentPage: 1, totalPages: 3 },
    { currentPage: 2, totalPages: 3 },
    { currentPage: 3, totalPages: 3 }
  ]);

  assert.equal(result.mode, "strong");
  assert.equal(result.preset, "balanced");
  assert.equal(result.pageCount, 3);
  assert.equal(result.alreadyOptimized, false);
  assert.ok(result.outputSize < result.originalSize, "photo pages should be smaller than the source");

  const reloaded = await PDFDocument.load(result.bytes);
  assert.equal(reloaded.getPageCount(), 3);
  assert.deepEqual(await pageSizes(reloaded), [[595, 842], [595, 842], [595, 842]]);
});

async function pageSizes(document) {
  return document.getPages().map((page) => {
    const { width, height } = page.getSize();
    return [Math.round(width), Math.round(height)];
  });
}

test("strong mode uses the smallest preset quality and keeps rotated pages upright", async () => {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([400, 300]);
  page.setRotation({ type: "degrees", angle: 90 });
  drawNoise(page, font, 80);
  const source = new Uint8Array(await document.save());

  const fake = collectedRequests([TINY_JPEG]);
  const result = await compressPdf({
    bytes: source,
    mode: "strong",
    preset: "smallest",
    rasterizer: fake.rasterizer
  });

  assert.equal(fake.requests[0].quality, STRONG_PRESETS.smallest.quality);
  // A landscape page rotated 90° becomes portrait when rendered upright.
  assert.equal(Math.round(fake.requests[0].widthPt), 300);
  assert.equal(Math.round(fake.requests[0].heightPt), 400);

  const reloaded = await PDFDocument.load(result.bytes);
  assert.deepEqual(await pageSizes(reloaded), [[300, 400]]);
});

test("strong mode reports already-optimized honestly for a tiny PDF", async () => {
  const document = await PDFDocument.create();
  document.addPage([100, 100]);
  const tiny = new Uint8Array(await document.save({ useObjectStreams: true }));

  const result = await compressPdf({
    bytes: tiny,
    mode: "strong",
    preset: "balanced",
    rasterizer: () => TINY_JPEG
  });

  assert.equal(result.alreadyOptimized, true);
  assert.equal(result.savedBytes, 0);
  assert.equal(result.savedPercent, 0);
  assert.equal(result.outputSize, tiny.byteLength);
  assert.equal(result.bytes, tiny, "the original file is returned instead of a larger one");
  assert.ok(result.bytes.byteLength <= result.originalSize);
});

test("cancellation before and during Strong mode rejects with AbortError and discards late pages", async () => {
  const source = await makePdf(4);

  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    compressPdf({ bytes: source, mode: "strong", rasterizer: () => TINY_JPEG, signal: cancelled.signal }),
    (error) => error.name === "AbortError"
  );

  const controller = new AbortController();
  let rendered = 0;
  await assert.rejects(
    compressPdf({
      bytes: source,
      mode: "strong",
      rasterizer: () => {
        rendered += 1;
        if (rendered === 2) controller.abort();
        return TINY_JPEG;
      },
      signal: controller.signal
    }),
    (error) => error.name === "AbortError"
  );
  assert.equal(rendered, 2, "the second (late) page is discarded after cancel");
});

test("corrupt, encrypted, and empty inputs fail with clean messages", async () => {
  await assert.rejects(
    compressPdf({ bytes: corruptBytes, mode: "lossless" }),
    /corrupt or not a PDF/i
  );

  const encrypted = new Uint8Array(await readFile(encryptedFixture));
  await assert.rejects(
    compressPdf({ bytes: encrypted, mode: "lossless" }),
    /Encrypted PDFs are not supported yet/
  );

  await assert.rejects(compressPdf({ bytes: new Uint8Array(0) }), /empty \(0 bytes\)/i);
});

test("Strong mode without a DOM or injected rasterizer fails clearly in Node", async () => {
  const source = await makePdf(1);
  await assert.rejects(
    compressPdf({ bytes: source, mode: "strong" }),
    /requires a page rasterizer/i
  );
});
