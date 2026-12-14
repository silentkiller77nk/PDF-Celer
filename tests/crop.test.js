import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, degrees } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { FULL_PDF_CROP, cropPdfPages, normalizePdfCrop, pdfCropRectForViewerCrop } from "../ui-shared/pdf/crop.js";
import { createPdfFromText } from "../ui-shared/pdf/text-to-pdf.js";

async function makePdf(pageCount = 2) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) doc.addPage([612, 792]);
  return new Uint8Array(await doc.save());
}

async function readPageText(pdfBytes) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    const text = content.items.map((item) => item.str).join("");
    const viewport = page.getViewport({ scale: 1 });
    page.cleanup();
    return { text, viewport };
  } finally {
    await task.destroy().catch(() => {});
  }
}

function closeTo(actual, expected) {
  return Math.abs(actual - expected) < 0.01;
}

test("cropPdfPages applies a normalized upright crop box to every page", async () => {
  const bytes = await makePdf(2);
  const result = await cropPdfPages({
    bytes,
    crop: { left: 0.1, top: 0.2, width: 0.5, height: 0.4 },
    pageRange: "all"
  });

  assert.equal(result.pageCount, 2);
  assert.equal(result.croppedCount, 2);

  const out = await PDFDocument.load(result.bytes);
  for (const page of out.getPages()) {
    const box = page.getCropBox();
    assert.ok(closeTo(box.x, 61.2), `crop x ${box.x}`);
    assert.ok(closeTo(box.y, 316.8), `crop y ${box.y}`);
    assert.ok(closeTo(box.width, 306), `crop width ${box.width}`);
    assert.ok(closeTo(box.height, 316.8), `crop height ${box.height}`);
  }
});

test("normalizePdfCrop enforces a 5% minimum and clamps to page edges", () => {
  assert.deepEqual(normalizePdfCrop({ left: 0.98, top: 0.98, width: 0.01, height: 0.01 }), {
    left: 0.95,
    top: 0.95,
    width: 0.05,
    height: 0.05
  });
});

test("pdfCropRectForViewerCrop maps rotated pages with non-zero box origins", () => {
  const box = { x: 10, y: 20, width: 612, height: 792 };
  const rect = pdfCropRectForViewerCrop(box, 90, { left: 0.25, top: 0.1, width: 0.5, height: 0.6 });
  assert.ok(closeTo(rect.x, 193.6), `x ${rect.x}`);
  assert.ok(closeTo(rect.y, 218), `y ${rect.y}`);
  assert.ok(closeTo(rect.width, 367.2), `width ${rect.width}`);
  assert.ok(closeTo(rect.height, 396), `height ${rect.height}`);
});

test("cropPdfPages applies custom page ranges only to selected pages", async () => {
  const bytes = await makePdf(3);
  const crop = { left: 0.1, top: 0.2, width: 0.5, height: 0.4 };
  await cropPdfPages({ bytes, crop, pageRange: "2" });

  const single = await PDFDocument.load(await cropPdfPages({ bytes, crop, pageRange: "2" }).then((r) => r.bytes));
  const pages = single.getPages();
  assert.ok(closeTo(pages[0].getCropBox().width, 612));
  assert.ok(closeTo(pages[1].getCropBox().width, 306));
  assert.ok(closeTo(pages[2].getCropBox().width, 612));

  const ranged = await PDFDocument.load(await cropPdfPages({ bytes, crop, pageRange: "1,3" }).then((r) => r.bytes));
  assert.ok(closeTo(ranged.getPage(0).getCropBox().width, 306));
  assert.ok(closeTo(ranged.getPage(1).getCropBox().width, 612));
  assert.ok(closeTo(ranged.getPage(2).getCropBox().width, 306));
});

test("cropPdfPages shrinks the rendered viewport and keeps text content", async () => {
  const textPdf = await createPdfFromText({ text: "Hello crop", pageSize: "letter", fontSize: 24, margin: "normal", title: "Crop" });
  const result = await cropPdfPages({
    bytes: textPdf.bytes,
    crop: { left: 0, top: 0, width: 0.9, height: 0.9 },
    pageRange: "all"
  });

  const out = await PDFDocument.load(result.bytes);
  const box = out.getPage(0).getCropBox();
  assert.ok(closeTo(box.x, 0), `x ${box.x}`);
  assert.ok(closeTo(box.y, 79.2), `y ${box.y}`);
  assert.ok(closeTo(box.width, 550.8), `width ${box.width}`);
  assert.ok(closeTo(box.height, 712.8), `height ${box.height}`);

  const rendered = await readPageText(result.bytes);
  assert.match(rendered.text, /Hello crop/);
  assert.ok(rendered.viewport.width < 612, `viewport width ${rendered.viewport.width}`);
  assert.ok(rendered.viewport.height < 792, `viewport height ${rendered.viewport.height}`);
});

test("cropPdfPages preserves page rotation on cropped output", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.setRotation(degrees(90));
  const bytes = new Uint8Array(await doc.save());

  const result = await cropPdfPages({
    bytes,
    crop: { left: 0.1, top: 0.1, width: 0.8, height: 0.8 },
    pageRange: "all"
  });

  const out = await PDFDocument.load(result.bytes);
  assert.equal(((out.getPage(0).getRotation().angle % 360) + 360) % 360, 90);
});

test("cropPdfPages reports progress and honors an aborted signal", async () => {
  const bytes = await makePdf(3);
  const progress = [];
  await cropPdfPages({
    bytes,
    crop: { left: 0.1, top: 0.1, width: 0.8, height: 0.8 },
    pageRange: "all",
    onProgress: (event) => progress.push(event)
  });
  assert.deepEqual(progress[0], { done: 0, total: 3 });
  assert.deepEqual(progress.at(-1), { done: 3, total: 3 });

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    cropPdfPages({ bytes, crop: FULL_PDF_CROP, pageRange: "all", signal: controller.signal }),
    (error) => error.name === "AbortError"
  );
});

test("cropPdfPages gives clean errors for empty, corrupt, and encrypted files", async () => {
  const crop = { left: 0, top: 0, width: 1, height: 1 };
  await assert.rejects(cropPdfPages({ bytes: new Uint8Array(0), crop }), { message: "This file is empty (0 bytes)." });
  await assert.rejects(cropPdfPages({ bytes: new TextEncoder().encode("not a pdf"), crop }), { message: "This file is corrupt or not a PDF." });
  const encrypted = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  await assert.rejects(cropPdfPages({ bytes: encrypted, crop }), { message: "Encrypted PDFs are not supported yet." });
});
