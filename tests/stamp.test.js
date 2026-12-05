import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, PDFRawStream, decodePDFRawStream, degrees } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  addHeaderFooter,
  addPageNumbers,
  addWatermark,
  getPageViewerBox,
  viewerToPdfPoint
} from "../ui-shared/pdf/stamp.js";

async function makePdf(pageCount, { rotate = [], cropOrigin = null } = {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([400, 600]);
    if (rotate[i]) page.setRotation(degrees(rotate[i]));
    if (cropOrigin) {
      page.setCropBox(cropOrigin.x, cropOrigin.y, 300, 500);
    }
  }
  return new Uint8Array(await doc.save());
}

async function extractTextItems(pdfBytes, pageNumber) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const vp = page.getViewport({ scale: 1 });
    page.cleanup();
    return {
      numPages: doc.numPages,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      items: content.items.map((item) => ({
        str: item.str,
        x: item.transform[4],
        y: item.transform[5],
        a: item.transform[0],
        b: item.transform[1]
      }))
    };
  } finally {
    await task.destroy().catch(() => {});
  }
}

async function embeddedSfntStreams(pdfBytes) {
  const doc = await PDFDocument.load(new Uint8Array(pdfBytes));
  const streams = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    let decoded;
    try {
      decoded = decodePDFRawStream(object).decode();
    } catch {
      continue;
    }
    if (decoded.length < 4) continue;
    const tag = String.fromCharCode(decoded[0], decoded[1], decoded[2], decoded[3]);
    if (tag === "\u0000\u0001\u0000\u0000" || tag === "true" || tag === "OTTO") streams.push(decoded);
  }
  return streams;
}

test("viewerToPdfPoint maps upright viewer coordinates across 0/90/180/270 rotations and CropBox origin", () => {
  const box = { x: 100, y: 50, width: 300, height: 500 };
  assert.deepEqual(viewerToPdfPoint(box, 0, 20, 30, 0), { x: 120, y: 80, angle: 0 });
  assert.deepEqual(viewerToPdfPoint(box, 90, 20, 30, 0), { x: 130, y: 530, angle: -90 });
  assert.deepEqual(viewerToPdfPoint(box, 180, 20, 30, 0), { x: 380, y: 520, angle: 180 });
  assert.deepEqual(viewerToPdfPoint(box, 270, 20, 30, 0), { x: 370, y: 70, angle: 90 });
});

test("addPageNumbers stamps formats, startNumber, pageRange, and skipFirstPage", async () => {
  const bytes = await makePdf(10);
  const res = await addPageNumbers({
    bytes,
    position: "bottom-right",
    format: "page-of",
    startNumber: 1,
    pageRange: "1-4",
    skipFirstPage: true
  });
  assert.equal(res.pageCount, 10);
  assert.equal(res.stampedCount, 3); // pages 2, 3, 4

  const p1 = await extractTextItems(res.bytes, 1);
  assert.equal(p1.items.length, 0);
  const p2 = await extractTextItems(res.bytes, 2);
  assert.equal(p2.items.map((i) => i.str).join(""), "Page 2 of 10");
  assert.ok(p2.items[0].x > 250 && p2.items[0].y < 60);
});

test("addWatermark stamps center and tiled watermarks on top of pages", async () => {
  const bytes = await makePdf(4);
  const centerRes = await addWatermark({
    bytes,
    text: "CONFIDENTIAL",
    rotation: 45,
    opacity: 40,
    position: "center"
  });
  assert.equal(centerRes.stampedCount, 4);
  const p1 = await extractTextItems(centerRes.bytes, 1);
  assert.ok(p1.items.some((i) => i.str.includes("CONFIDENTIAL")));

  const tiledRes = await addWatermark({
    bytes,
    text: "DRAFT",
    rotation: -45,
    position: "tiled",
    pageRange: "1-2"
  });
  assert.equal(tiledRes.stampedCount, 2);
  const tiledP1 = await extractTextItems(tiledRes.bytes, 1);
  assert.equal(tiledP1.items.filter((i) => i.str.includes("DRAFT")).length, 9);
});

test("addHeaderFooter expands {page}, {pages}, {date} tokens", async () => {
  const bytes = await makePdf(3);
  const res = await addHeaderFooter({
    bytes,
    headerLeft: "Report",
    headerRight: "{date}",
    footerCenter: "Page {page} of {pages}",
    dateText: "2026-12-03",
    skipFirstPage: true
  });
  assert.equal(res.stampedCount, 2);
  const p2 = await extractTextItems(res.bytes, 2);
  const combined = p2.items.map((i) => i.str).join(" ");
  assert.match(combined, /Report/);
  assert.match(combined, /2026-12-03/);
  assert.match(combined, /Page 2 of 3/);
});

test("stamps remain upright on rotated pages (90 and 180) and non-zero CropBox origin", async () => {
  const rotatedBytes = await makePdf(2, { rotate: [90, 180] });
  const res = await addPageNumbers({
    bytes: rotatedBytes,
    position: "top-right",
    format: "num"
  });
  const doc = await PDFDocument.load(res.bytes);
  const vb0 = getPageViewerBox(doc.getPage(0));
  assert.equal(vb0.viewerWidth, 600);
  assert.equal(vb0.viewerHeight, 400);

  const p1 = await extractTextItems(res.bytes, 1);
  assert.equal(p1.items[0].str, "1");
  // On 90-deg rotated page (PDF 400x600), viewer top-right is near PDF (x=400, y=0)
  assert.ok(p1.items[0].x > 300 && p1.items[0].y < 100);

  const cropBytes = await makePdf(1, { cropOrigin: { x: 80, y: 40 } });
  const cropRes = await addPageNumbers({ bytes: cropBytes, position: "bottom-left", format: "num" });
  const cropP1 = await extractTextItems(cropRes.bytes, 1);
  // Placed inside CropBox origin (80, 40) + margin (28) = (108, 68)
  assert.ok(cropP1.items[0].x >= 100 && cropP1.items[0].y >= 60);
});

test("Unicode font strategy supports Tamil, mixed English + Tamil, and rejects unsupported glyphs cleanly", async () => {
  const bytes = await makePdf(2);

  const tamilWatermark = await addWatermark({
    bytes,
    text: "இரகசியம்",
    fontSize: 36,
    rotation: 0
  });
  assert.equal(tamilWatermark.stampedCount, 2);

  const mixedHeader = await addHeaderFooter({
    bytes,
    headerCenter: "Confidential · இரகசியம் {page}/{pages}"
  });
  assert.equal(mixedHeader.stampedCount, 2);

  await assert.rejects(
    addWatermark({ bytes, text: "Hello 🚀" }),
    /Unsupported character.*🚀/i
  );
});

test("addWatermark renders English + Tamil text intact on every page", async () => {
  const bytes = await makePdf(12);
  const res = await addWatermark({
    bytes,
    text: "CONFIDENTIAL தமிழ் இரகசியம்",
    fontSize: 18,
    rotation: 0,
    opacity: 100
  });
  assert.equal(res.stampedCount, 12);

  for (const pageNumber of [1, 6, 12]) {
    const page = await extractTextItems(res.bytes, pageNumber);
    const combined = page.items.map((item) => item.str).join("");
    assert.match(combined, /CONFIDENTIAL/);
    assert.match(combined, /தமிழ்/);
    assert.match(combined, /இரகசியம்/);
  }

  // English + Tamil must not pull in the full 2 MB NotoSans-Regular font.
  const fonts = await embeddedSfntStreams(res.bytes);
  assert.ok(fonts.length >= 1, "expected the Tamil font to be embedded");
  assert.ok(
    fonts.every((font) => font.length < 500_000),
    "English + Tamil watermark should use Helvetica and the Tamil subset"
  );
});

test("addHeaderFooter preserves English, math, and Tamil text across pages", async () => {
  const bytes = await makePdf(6);
  const res = await addHeaderFooter({
    bytes,
    headerCenter: "Logarithms Σ தமிழ்",
    footerLeft: "BUSINESS MATHEMATICS",
    footerRight: "{page}/{pages}"
  });

  const allText = [];
  for (let pageNumber = 1; pageNumber <= 6; pageNumber += 1) {
    const page = await extractTextItems(res.bytes, pageNumber);
    allText.push(page.items.map((item) => item.str).join(""));
  }
  const combined = allText.join("\n");
  assert.match(combined, /BUSINESS MATHEMATICS/);
  assert.match(combined, /Logarithms/);
  assert.match(combined, /தமிழ்/);
  assert.match(combined, /6\/6/);

  // Math glyphs need the full NotoSans embed; subsetting it drops outlines.
  const fonts = await embeddedSfntStreams(res.bytes);
  assert.ok(
    fonts.some((font) => font.length > 500_000),
    "expected the full NotoSans-Regular font to be embedded for math glyphs"
  );
});

test("English-only stamps stay on Helvetica without embedding a custom font", async () => {
  const bytes = await makePdf(4);
  const res = await addWatermark({ bytes, text: "CONFIDENTIAL", fontSize: 36 });
  assert.equal(res.stampedCount, 4);
  const fonts = await embeddedSfntStreams(res.bytes);
  assert.equal(fonts.length, 0);
  assert.ok(res.bytes.length < 50 * 1024, `expected a compact stamp PDF, got ${res.bytes.length} bytes`);

  const page = await extractTextItems(res.bytes, 1);
  assert.match(page.items.map((item) => item.str).join(""), /CONFIDENTIAL/);
});

test("addPageNumbers handles 245-page PDF", async () => {
  const bytes = await makePdf(245);
  const res = await addPageNumbers({ bytes, position: "bottom-center", format: "slash" });
  assert.equal(res.pageCount, 245);
  assert.equal(res.stampedCount, 245);
  const p245 = await extractTextItems(res.bytes, 245);
  assert.equal(p245.items.map((i) => i.str).join(""), "245 / 245");
});

test("stamp tools reject encrypted and corrupt PDFs cleanly", async () => {
  const encrypted = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  const corrupt = new TextEncoder().encode("not a pdf");

  await assert.rejects(
    addPageNumbers({ bytes: encrypted }),
    /Encrypted PDFs are not supported yet/i
  );
  await assert.rejects(
    addWatermark({ bytes: corrupt, text: "TEST" }),
    /corrupt or not a PDF/i
  );
});
