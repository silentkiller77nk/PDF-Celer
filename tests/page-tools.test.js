import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, degrees } from "pdf-lib";
import {
  deletePdfPages,
  extractPdfPages,
  formatPageSelection,
  insertBlankPdfPages,
  parsePageSelection,
  reorderPdfPages,
  rotatePdfPages
} from "../ui-shared/pdf/page-tools.js";

async function makeNumberedPdf(pageCount, { rotatePage2 = 0 } = {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    // Give each page a slightly different height so we can verify page order/identity
    const page = doc.addPage([300, 400 + i * 10]);
    if (i === 1 && rotatePage2) {
      page.setRotation(degrees(rotatePage2));
    }
  }
  return new Uint8Array(await doc.save());
}

test("parsePageSelection and formatPageSelection round-trip page lists", () => {
  assert.deepEqual(parsePageSelection("1-3, 5", 10), { pages: [1, 2, 3, 5] });
  assert.equal(formatPageSelection([5, 1, 2, 3]), "1-3, 5");
  assert.ok(parsePageSelection("12", 10).error);
});

test("rotatePdfPages adds to existing page rotation instead of overwriting", async () => {
  const bytes = await makeNumberedPdf(5, { rotatePage2: 90 });
  const result = await rotatePdfPages({ bytes, pages: [1, 2], angle: 90 });
  assert.equal(result.pageCount, 5);

  const out = await PDFDocument.load(result.bytes);
  assert.equal(out.getPage(0).getRotation().angle, 90);
  assert.equal(out.getPage(1).getRotation().angle, 180);
  assert.equal(out.getPage(2).getRotation().angle, 0);
});

test("deletePdfPages removes selected pages and blocks deleting all pages", async () => {
  const bytes = await makeNumberedPdf(4);
  const result = await deletePdfPages({ bytes, pages: [2, 4] });
  assert.equal(result.pageCount, 2);

  const out = await PDFDocument.load(result.bytes);
  assert.equal(out.getPageCount(), 2);
  assert.equal(out.getPage(0).getSize().height, 400);
  assert.equal(out.getPage(1).getSize().height, 420);

  await assert.rejects(
    deletePdfPages({ bytes, pages: [1, 2, 3, 4] }),
    /cannot delete all pages/i
  );
});

test("extractPdfPages extracts selected pages into one new PDF", async () => {
  const bytes = await makeNumberedPdf(5);
  const result = await extractPdfPages({ bytes, pages: [2, 5] });
  assert.equal(result.pageCount, 2);

  const out = await PDFDocument.load(result.bytes);
  assert.equal(out.getPage(0).getSize().height, 410);
  assert.equal(out.getPage(1).getSize().height, 440);
});

test("reorderPdfPages outputs pages in the exact new order", async () => {
  const bytes = await makeNumberedPdf(4);
  const result = await reorderPdfPages({ bytes, order: [4, 1, 3, 2] });
  assert.equal(result.pageCount, 4);

  const out = await PDFDocument.load(result.bytes);
  assert.deepEqual(
    out.getPages().map((p) => p.getSize().height),
    [430, 400, 420, 410]
  );
});

test("insertBlankPdfPages inserts blank pages at position with neighbour, A4, or Letter size", async () => {
  const bytes = await makeNumberedPdf(3);
  const resBefore = await insertBlankPdfPages({
    bytes,
    position: "before",
    beforePage: 2,
    count: 2,
    size: "neighbour"
  });
  assert.equal(resBefore.pageCount, 5);
  const outBefore = await PDFDocument.load(resBefore.bytes);
  assert.deepEqual(
    outBefore.getPages().map((p) => p.getSize().height),
    [400, 410, 410, 410, 420]
  );

  const resA4 = await insertBlankPdfPages({
    bytes,
    position: "end",
    count: 1,
    size: "a4"
  });
  assert.equal(resA4.pageCount, 4);
  const outA4 = await PDFDocument.load(resA4.bytes);
  assert.ok(Math.abs(outA4.getPage(3).getSize().width - 595.28) < 0.1);
});

test("page tools reject encrypted and corrupt PDFs with clear messages", async () => {
  const encrypted = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  const corrupt = new TextEncoder().encode("not a pdf");

  await assert.rejects(
    rotatePdfPages({ bytes: encrypted, pages: [1], angle: 90 }),
    /Encrypted PDFs are not supported yet/i
  );
  await assert.rejects(
    deletePdfPages({ bytes: corrupt, pages: [1] }),
    /corrupt or not a PDF/i
  );
});
