import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, degrees } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  STAMP_ANGLES,
  STAMP_BORDERS,
  STAMP_COLORS,
  STAMP_POSITIONS,
  STAMP_PRESETS,
  addPdfRubberStamp,
  resolveStampText
} from "../ui-shared/pdf/rubber-stamp.js";

async function makePdf(pageCount, { width = 400, height = 600, rotations = [] } = {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([width, height]);
    if (rotations[i]) page.setRotation(degrees(rotations[i]));
  }
  return new Uint8Array(await doc.save());
}

async function extractTextItems(pdfBytes, pageNumber) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const viewport = page.getViewport({ scale: 1 });
    page.cleanup();
    return {
      numPages: doc.numPages,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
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

function combinedText(page) {
  return page.items.map((item) => item.str).join("");
}

test("stamp presets, custom text, allowed positions, angles, borders, and colors are fixed", () => {
  assert.deepEqual({ ...STAMP_PRESETS }, {
    approved: "APPROVED",
    confidential: "CONFIDENTIAL",
    draft: "DRAFT",
    paid: "PAID",
    final: "FINAL",
    void: "VOID",
    copy: "COPY"
  });
  assert.deepEqual({ ...STAMP_COLORS }, {
    red: "#DC2626",
    green: "#16A34A",
    blue: "#2563EB",
    dark: "#111827"
  });
  assert.deepEqual(STAMP_POSITIONS, ["top-right", "top-left", "center", "bottom-right", "bottom-left"]);
  assert.deepEqual(STAMP_ANGLES, [-15, 0, -30]);
  assert.deepEqual(STAMP_BORDERS, ["double", "rounded"]);

  assert.equal(resolveStampText("approved"), "APPROVED");
  assert.equal(resolveStampText("CONFIDENTIAL"), "CONFIDENTIAL");
  assert.equal(resolveStampText("custom", "  REVIEWED  "), "REVIEWED");
  assert.throws(() => resolveStampText("custom", "   "), { message: "Enter stamp text." });
  assert.throws(() => resolveStampText("nope"), { message: "Choose a stamp." });
});

test("addPdfRubberStamp applies APPROVED to every page by default", async () => {
  const bytes = await makePdf(3);
  const progress = [];
  const result = await addPdfRubberStamp({
    bytes,
    preset: "approved",
    onProgress: (event) => progress.push(event)
  });

  assert.equal(result.pageCount, 3);
  assert.equal(result.stampedCount, 3);
  assert.equal(result.stampText, "APPROVED");
  assert.deepEqual(progress[0], { done: 1, total: 3 });
  assert.deepEqual(progress.at(-1), { done: 3, total: 3 });

  for (const pageNumber of [1, 2, 3]) {
    const page = await extractTextItems(result.bytes, pageNumber);
    assert.match(combinedText(page), /APPROVED/);
  }
});

test("first-page and custom range scopes stamp only the selected pages", async () => {
  const bytes = await makePdf(4);

  const first = await addPdfRubberStamp({ bytes, pageRange: "1" });
  assert.equal(first.stampedCount, 1);
  assert.match(combinedText(await extractTextItems(first.bytes, 1)), /APPROVED/);
  assert.equal((await extractTextItems(first.bytes, 2)).items.length, 0);

  const ranged = await addPdfRubberStamp({ bytes, pageRange: "2-3" });
  assert.equal(ranged.stampedCount, 2);
  assert.equal((await extractTextItems(ranged.bytes, 1)).items.length, 0);
  assert.match(combinedText(await extractTextItems(ranged.bytes, 2)), /APPROVED/);
  assert.match(combinedText(await extractTextItems(ranged.bytes, 3)), /APPROVED/);
  assert.equal((await extractTextItems(ranged.bytes, 4)).items.length, 0);
});

test("custom text is trimmed and used instead of the preset", async () => {
  const bytes = await makePdf(2);
  const result = await addPdfRubberStamp({
    bytes,
    preset: "custom",
    text: "  REVIEWED  ",
    color: STAMP_COLORS.green,
    position: "center",
    opacity: 0.9,
    angle: 0,
    border: "rounded"
  });
  assert.equal(result.stampText, "REVIEWED");
  assert.equal(result.stampedCount, 2);
  assert.match(combinedText(await extractTextItems(result.bytes, 1)), /REVIEWED/);

  await assert.rejects(addPdfRubberStamp({ bytes, preset: "custom", text: "  " }), {
    message: "Enter stamp text."
  });
});

test("double and rounded borders, every position, color, opacity, and tilt render the stamp", async () => {
  const bytes = await makePdf(5);

  const borders = [
    { border: "double", position: "top-right" },
    { border: "rounded", position: "top-left" }
  ];
  for (const options of borders) {
    const result = await addPdfRubberStamp({ bytes, pageRange: "1", ...options });
    assert.equal(result.stampedCount, 1);
    assert.match(combinedText(await extractTextItems(result.bytes, 1)), /APPROVED/);
  }

  const expectedQuadrants = {
    "top-right": (item) => item.x > 200 && item.y > 400,
    "top-left": (item) => item.x < 200 && item.y > 400,
    center: (item) => item.x > 100 && item.x < 300 && item.y > 200 && item.y < 400,
    "bottom-right": (item) => item.x > 200 && item.y < 200,
    "bottom-left": (item) => item.x < 200 && item.y < 200
  };
  for (const position of STAMP_POSITIONS) {
    const result = await addPdfRubberStamp({
      bytes,
      pageRange: "1",
      position,
      color: STAMP_COLORS.blue,
      opacity: 0.5,
      angle: -15
    });
    const page = await extractTextItems(result.bytes, 1);
    const stampItem = page.items.find((item) => item.str.includes("APPROVED"));
    assert.ok(stampItem, `expected stamped text for ${position}`);
    assert.ok(expectedQuadrants[position](stampItem), `${position} anchor at ${stampItem.x},${stampItem.y}`);
  }
});

test("stamps remain readable on a 90-degree rotated page and preserve its rotation", async () => {
  const bytes = await makePdf(1, { rotations: [90] });
  const result = await addPdfRubberStamp({
    bytes,
    preset: "approved",
    pageRange: "all",
    position: "top-right",
    angle: -15
  });
  assert.equal(result.stampedCount, 1);

  const out = await PDFDocument.load(result.bytes);
  assert.equal(((out.getPage(0).getRotation().angle % 360) + 360) % 360, 90);

  const page = await extractTextItems(result.bytes, 1);
  assert.match(combinedText(page), /APPROVED/);
  // Viewer portrait page (400x600 rotated 90) is landscape 600x400.
  assert.ok(page.viewportWidth > page.viewportHeight);
  const stampItem = page.items.find((item) => item.str.includes("APPROVED"));
  assert.ok(stampItem, "expected stamp text on the rotated page");
});

test("Unicode custom stamps are supported through the shared font plan", async () => {
  const bytes = await makePdf(2);
  const result = await addPdfRubberStamp({
    bytes,
    preset: "custom",
    text: "இரகசியம்",
    color: STAMP_COLORS.red,
    angle: 0
  });
  assert.equal(result.stampText, "இரகசியம்");
  assert.equal(result.stampedCount, 2);
  for (const pageNumber of [1, 2]) {
    const page = await extractTextItems(result.bytes, pageNumber);
    assert.match(combinedText(page), /இரகசியம்/);
  }
});

test("rubber stamps report progress and honor an aborted signal", async () => {
  const bytes = await makePdf(4);

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    addPdfRubberStamp({ bytes, signal: preAborted.signal }),
    (error) => error.name === "AbortError"
  );

  const midway = new AbortController();
  await assert.rejects(
    addPdfRubberStamp({
      bytes,
      signal: midway.signal,
      onProgress: ({ done }) => {
        if (done >= 1) midway.abort();
      }
    }),
    (error) => error.name === "AbortError"
  );
});

test("rubber stamps give clean errors for empty, corrupt, and encrypted files", async () => {
  await assert.rejects(addPdfRubberStamp({ bytes: new Uint8Array(0) }), {
    message: "This file is empty (0 bytes)."
  });
  await assert.rejects(addPdfRubberStamp({ bytes: new TextEncoder().encode("not a pdf") }), {
    message: "This file is corrupt or not a PDF."
  });
  const encrypted = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  await assert.rejects(addPdfRubberStamp({ bytes: encrypted }), {
    message: "Encrypted PDFs are not supported yet."
  });
});
