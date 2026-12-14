import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, degrees } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  MM_TO_PT,
  RESIZE_PRESETS,
  mmToPt,
  resolveResizePreset,
  resizePresetLabel,
  resizePdfPages,
  resizeTargetSize
} from "../ui-shared/pdf/resize.js";
import { createPdfFromText } from "../ui-shared/pdf/text-to-pdf.js";

function closeTo(actual, expected, tolerance = 0.01) {
  return Math.abs(actual - expected) < tolerance;
}

async function makePdf(pageCount, width = 612, height = 792, rotations = []) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([width, height]);
    if (rotations[i]) page.setRotation(degrees(rotations[i]));
  }
  return new Uint8Array(await doc.save());
}

async function readPdf(pdfBytes) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      pages.push({
        width: viewport.width,
        height: viewport.height,
        text: content.items.map((item) => item.str).join("")
      });
      page.cleanup();
    }
    return { numPages: doc.numPages, pages };
  } finally {
    await task.destroy().catch(() => {});
  }
}

test("resize presets resolve to exact PDF point sizes and custom millimetres", () => {
  assert.deepEqual({ ...RESIZE_PRESETS.a4 }, { label: "A4", width: 595.28, height: 841.89 });
  assert.deepEqual({ ...RESIZE_PRESETS.letter }, { label: "Letter", width: 612, height: 792 });
  assert.deepEqual({ ...RESIZE_PRESETS.legal }, { label: "Legal", width: 612, height: 1008 });
  assert.deepEqual({ ...RESIZE_PRESETS.a5 }, { label: "A5", width: 419.53, height: 595.28 });

  assert.ok(closeTo(mmToPt(210), 595.2755905511812));
  assert.ok(closeTo(MM_TO_PT, 72 / 25.4));

  const custom = resolveResizePreset("custom", 100, 200);
  assert.equal(custom.preset, "custom");
  assert.equal(custom.label, "100 × 200 mm");
  assert.ok(closeTo(custom.width, mmToPt(100)));
  assert.ok(closeTo(custom.height, mmToPt(200)));

  assert.equal(resizePresetLabel("a4"), "A4");
  assert.equal(resizePresetLabel("LETTER"), "Letter");
  assert.equal(resizePresetLabel("custom"), "Custom");
});

test("custom millimetre sizes are validated between 50 and 1500 mm", () => {
  assert.throws(() => resolveResizePreset("custom", 49, 200), /width must be between 50 and 1500 mm/i);
  assert.throws(() => resolveResizePreset("custom", 200, 49), /height must be between 50 and 1500 mm/i);
  assert.throws(() => resolveResizePreset("custom", 1501, 200), /width must be between 50 and 1500 mm/i);
  assert.throws(() => resolveResizePreset("custom", 200, 1501), /height must be between 50 and 1500 mm/i);
  assert.throws(() => resolveResizePreset("custom", "wide", 200), /width must be between 50 and 1500 mm/i);
  assert.throws(() => resolveResizePreset("a0"), { message: "Choose a page size." });
});

test("orientation auto follows the upright page and explicit portrait/landscape override it", () => {
  const a4 = RESIZE_PRESETS.a4;
  assert.deepEqual(resizeTargetSize(a4, "auto", 612, 792), { width: 595.28, height: 841.89 });
  assert.deepEqual(resizeTargetSize(a4, "auto", 792, 612), { width: 841.89, height: 595.28 });
  assert.deepEqual(resizeTargetSize(a4, "portrait", 792, 612), { width: 595.28, height: 841.89 });
  assert.deepEqual(resizeTargetSize(a4, "landscape", 612, 792), { width: 841.89, height: 595.28 });
  assert.throws(() => resizeTargetSize(a4, "diagonal", 612, 792), { message: "Choose an orientation." });
});

test("Letter to A4 resize produces exact A4 pages and keeps text selectable", async () => {
  const source = await createPdfFromText({
    text: "Resize keeps this text selectable",
    pageSize: "letter",
    fontSize: 20,
    margin: "normal",
    title: "Resize"
  });
  const progress = [];
  const result = await resizePdfPages({
    bytes: source.bytes,
    preset: "a4",
    orientation: "auto",
    fitMode: "fit",
    pageRange: "all",
    onProgress: (event) => progress.push(event)
  });

  assert.equal(result.pageCount, 1);
  assert.equal(result.resizedCount, 1);
  assert.equal(result.preset, "a4");
  assert.equal(result.presetLabel, "A4");
  assert.ok(closeTo(result.targetWidth, 595.28));
  assert.ok(closeTo(result.targetHeight, 841.89));
  assert.deepEqual(progress, [{ done: 1, total: 1 }]);

  const out = await readPdf(result.bytes);
  assert.equal(out.numPages, 1);
  assert.ok(closeTo(out.pages[0].width, 595.28), `width ${out.pages[0].width}`);
  assert.ok(closeTo(out.pages[0].height, 841.89), `height ${out.pages[0].height}`);
  assert.match(out.pages[0].text, /Resize keeps this text selectable/);
});

test("fit, fill, custom size, and explicit orientation resize every page", async () => {
  const bytes = await makePdf(2);

  const filled = await resizePdfPages({ bytes, preset: "letter", orientation: "landscape", fitMode: "fill" });
  const filledOut = await PDFDocument.load(filled.bytes);
  assert.deepEqual(filledOut.getPage(0).getSize(), { width: 792, height: 612 });
  assert.deepEqual(filledOut.getPage(1).getSize(), { width: 792, height: 612 });

  const custom = await resizePdfPages({
    bytes,
    preset: "custom",
    customWidthMm: 100,
    customHeightMm: 200,
    orientation: "portrait",
    fitMode: "fit"
  });
  const customOut = await PDFDocument.load(custom.bytes);
  assert.ok(closeTo(customOut.getPage(0).getWidth(), mmToPt(100)));
  assert.ok(closeTo(customOut.getPage(0).getHeight(), mmToPt(200)));
  assert.equal(custom.presetLabel, "100 × 200 mm");

  await assert.rejects(resizePdfPages({ bytes, fitMode: "stretch" }), { message: "Choose a fit mode." });
});

test("page ranges resize only the selected pages and copy the rest unchanged", async () => {
  const bytes = await makePdf(3);
  const result = await resizePdfPages({ bytes, preset: "a4", orientation: "auto", pageRange: "2" });
  assert.equal(result.pageCount, 3);
  assert.equal(result.resizedCount, 1);

  const out = await PDFDocument.load(result.bytes);
  assert.ok(closeTo(out.getPage(0).getWidth(), 612));
  assert.ok(closeTo(out.getPage(0).getHeight(), 792));
  assert.ok(closeTo(out.getPage(1).getWidth(), 595.28));
  assert.ok(closeTo(out.getPage(1).getHeight(), 841.89));
  assert.ok(closeTo(out.getPage(2).getWidth(), 612));
  assert.ok(closeTo(out.getPage(2).getHeight(), 792));

  const multiple = await resizePdfPages({ bytes, preset: "a4", orientation: "auto", pageRange: "1,3" });
  assert.equal(multiple.resizedCount, 2);
  const multipleOut = await PDFDocument.load(multiple.bytes);
  assert.ok(closeTo(multipleOut.getPage(0).getWidth(), 595.28));
  assert.ok(closeTo(multipleOut.getPage(1).getWidth(), 612));
  assert.ok(closeTo(multipleOut.getPage(2).getWidth(), 595.28));
});

test("auto orientation uses the upright dimensions of rotated pages", async () => {
  const source = await createPdfFromText({
    text: "Rotated text stays selectable",
    pageSize: "letter",
    fontSize: 20,
    margin: "normal",
    title: "Rotate"
  });
  const doc = await PDFDocument.load(source.bytes);
  doc.getPage(0).setRotation(degrees(90));
  const rotated = new Uint8Array(await doc.save());

  const result = await resizePdfPages({ bytes: rotated, preset: "a4", orientation: "auto", pageRange: "all" });
  assert.equal(result.resizedCount, 1);

  const out = await readPdf(result.bytes);
  assert.ok(closeTo(out.pages[0].width, 841.89), `width ${out.pages[0].width}`);
  assert.ok(closeTo(out.pages[0].height, 595.28), `height ${out.pages[0].height}`);
  assert.match(out.pages[0].text, /Rotated text stays selectable/);
});

test("resize reports progress and honors an aborted signal", async () => {
  const bytes = await makePdf(4);
  const progress = [];
  await resizePdfPages({
    bytes,
    preset: "a4",
    pageRange: "all",
    onProgress: (event) => progress.push(event)
  });
  assert.deepEqual(progress[0], { done: 1, total: 4 });
  assert.deepEqual(progress.at(-1), { done: 4, total: 4 });

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    resizePdfPages({ bytes, preset: "a4", signal: preAborted.signal }),
    (error) => error.name === "AbortError"
  );

  const midway = new AbortController();
  await assert.rejects(
    resizePdfPages({
      bytes,
      preset: "a4",
      pageRange: "all",
      signal: midway.signal,
      onProgress: ({ done }) => {
        if (done >= 1) midway.abort();
      }
    }),
    (error) => error.name === "AbortError"
  );
});

test("resize gives clean errors for empty, corrupt, and encrypted files", async () => {
  await assert.rejects(resizePdfPages({ bytes: new Uint8Array(0) }), {
    message: "This file is empty (0 bytes)."
  });
  await assert.rejects(resizePdfPages({ bytes: new TextEncoder().encode("not a pdf") }), {
    message: "This file is corrupt or not a PDF."
  });
  const encrypted = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  await assert.rejects(resizePdfPages({ bytes: encrypted }), {
    message: "Encrypted PDFs are not supported yet."
  });
});
