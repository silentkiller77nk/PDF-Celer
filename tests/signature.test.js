import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PDFDocument, degrees } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  applySignatures,
  computeAlphaBounds,
  estimatePaperLuminance,
  normalizeSignaturePlacement,
  removePaperBackground,
  removeWhiteBackground,
  signaturePlacementToPdf,
  SIGNATURE_DEFAULT_STRENGTH
} from "../ui-shared/pdf/signature.js";

const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64"
  )
);

async function makePdf({ pageCount = 1, rotate = [], crop = null } = {}) {
  const doc = await PDFDocument.create();
  for (let index = 0; index < pageCount; index += 1) {
    const page = doc.addPage([400, 600]);
    const angle = rotate[index] ?? 0;
    if (angle) page.setRotation(degrees(angle));
    if (crop) page.setCropBox(crop.x, crop.y, crop.width, crop.height);
  }
  return new Uint8Array(await doc.save());
}

async function withPdf(pdfBytes, run) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  const doc = await task.promise;
  try {
    return await run(doc);
  } finally {
    await task.destroy().catch(() => {});
  }
}

async function pageImageCalls(doc, pageNumber) {
  const page = await doc.getPage(pageNumber);
  try {
    const ops = await page.getOperatorList();
    const keys = ["paintImageXObject", "paintInlineImageXObject", "paintJpegXObject"]
      .map((name) => pdfjsLib.OPS[name])
      .filter((value) => typeof value === "number");
    return ops.fnArray
      .map((fn, index) => (keys.includes(fn) ? ops.argsArray[index] : null))
      .filter(Boolean);
  } finally {
    page.cleanup();
  }
}

function rgba(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  return data;
}

/**
 * A realistic phone-photo stand-in: warm off-white paper with a vertical
 * shadow gradient (#CFCBC2 -> #B8B4AA) and black, blue, and red ink strokes.
 */
function paperPhoto({ width = 160, height = 80 } = {}) {
  return rgba(width, height, (x, y) => {
    const t = y / Math.max(1, height - 1);
    const paper = [
      Math.round(207 + (184 - 207) * t),
      Math.round(203 + (180 - 203) * t),
      Math.round(194 + (170 - 194) * t)
    ];

    const inkLine = Math.abs(y - (height / 2 + Math.sin(x / 14) * 6));
    if (inkLine < 2.2 && x > 8 && x < width - 8) return [28, 28, 32, 255];
    if (x > 20 && x < width - 20 && Math.abs(y - (18 + (x - 20) * 0.22)) < 2) {
      return [178, 28, 42, 255];
    }
    if (x > 20 && x < width - 20 && y >= height - 22 && y <= height - 19) {
      return [24, 58, 158, 255];
    }
    return [...paper, 255];
  });
}

test("estimatePaperLuminance reads the grey/warm paper level from a shadowed photo border", () => {
  const width = 160;
  const height = 80;
  const data = paperPhoto({ width, height });
  const paper = estimatePaperLuminance(width, height, data);
  assert.ok(paper >= 195 && paper <= 210, `expected paper near 207, got ${paper}`);

  const transparent = rgba(40, 40, () => [0, 0, 0, 0]);
  assert.equal(estimatePaperLuminance(40, 40, transparent), null, "cut-out PNGs have no paper to remove");
  assert.equal(estimatePaperLuminance(0, 40, data), null);
});

test("removePaperBackground cleans off-white shadowed paper and keeps dark/blue/red ink solid", () => {
  const width = 160;
  const height = 80;
  const original = paperPhoto({ width, height });
  const cleaned = new Uint8ClampedArray(original);

  // Toggle OFF: every paper and ink pixel stays opaque.
  for (let index = 3; index < original.length; index += 4) {
    assert.equal(original[index], 255);
  }
  assert.deepEqual(computeAlphaBounds(width, height, original, 8), { x: 0, y: 0, width, height });

  const changed = removePaperBackground(width, height, cleaned, { strength: SIGNATURE_DEFAULT_STRENGTH });
  assert.ok(changed > width * height * 0.5, "most of the paper should be cleaned");

  const alphaAt = (x, y) => cleaned[(y * width + x) * 4 + 3];
  assert.equal(alphaAt(0, 0), 0, "top paper corner becomes transparent");
  assert.equal(alphaAt(0, height - 1), 0, "bottom shadow paper becomes transparent");
  assert.equal(alphaAt(width - 1, 0), 0, "right paper corner becomes transparent");
  assert.equal(alphaAt(width - 1, height - 1), 0, "bottom-right shadow becomes transparent");

  const ink = [];
  for (let index = 0; index < original.length; index += 4) {
    const r = original[index];
    const g = original[index + 1];
    const b = original[index + 2];
    const luminance = r * 0.299 + g * 0.587 + b * 0.114;
    if (luminance < 130) ink.push({ alpha: cleaned[index + 3], r, g, b });
  }
  assert.ok(ink.length > 100, "the fixture should contain ink strokes");
  assert.ok(ink.every((pixel) => pixel.alpha > 200), "dark/blue/red ink stays opaque");
  assert.ok(ink.some((pixel) => pixel.b > pixel.r + 60), "blue ink is preserved");
  assert.ok(ink.some((pixel) => pixel.r > pixel.g + 60), "red ink is preserved");

  const bounds = computeAlphaBounds(width, height, cleaned, 8);
  assert.ok(bounds, "cleaned image still has ink");
  assert.ok(bounds.width <= width - 10, "transparent left/right margins are trimmed");
  assert.ok(bounds.height <= height - 10, "transparent top/bottom margins are trimmed");
  assert.ok(bounds.x >= 8 && bounds.y >= 10, "bounds follow the ink, not the paper");
});

test("cleanup strength widens the removal band and uses a smooth alpha ramp", () => {
  const width = 160;
  const height = 80;
  const low = paperPhoto({ width, height });
  const high = paperPhoto({ width, height });

  removePaperBackground(width, height, low, { strength: 15 });
  removePaperBackground(width, height, high, { strength: 85 });

  let lowClear = 0;
  let highClear = 0;
  let partial = 0;
  for (let index = 3; index < low.length; index += 4) {
    if (low[index] === 0) lowClear += 1;
    if (high[index] === 0) highClear += 1;
    if (low[index] > 0 && low[index] < 255) partial += 1;
  }
  assert.ok(highClear > lowClear, "higher strength removes more of the paper/shadow");
  assert.ok(partial > 0, "edge pixels fade with a partial alpha instead of a hard cut");
});

test("removePaperBackground keeps saturated ink even when it is brighter than the paper cutoff", () => {
  const width = 60;
  const height = 60;
  const data = rgba(width, height, (x, y) => {
    if (x === 30 && y === 30) return [140, 170, 225, 255];
    if (x === 31 && y === 30) return [166, 166, 166, 255];
    return [205, 201, 192, 255];
  });

  removePaperBackground(width, height, data, { strength: 100 });
  const blue = data[(30 * width + 30) * 4 + 3];
  const grey = data[(30 * width + 31) * 4 + 3];
  assert.equal(blue, 255, "blue ink is protected by its saturation");
  assert.equal(grey, 0, "neutral grey at the same brightness is treated as paper");
});

test("computeAlphaBounds finds the tight non-transparent area and ignores faint pixels", () => {
  const data = rgba(10, 8, (x, y) => {
    if (x >= 2 && x <= 6 && y >= 3 && y <= 5) return [0, 0, 0, 255];
    if (x === 8 && y === 1) return [0, 0, 0, 2];
    return [0, 0, 0, 0];
  });

  assert.deepEqual(computeAlphaBounds(10, 8, data), { x: 2, y: 3, width: 5, height: 3 });
  assert.equal(computeAlphaBounds(10, 8, new Uint8ClampedArray(10 * 8 * 4)), null);
  assert.equal(computeAlphaBounds(0, 8, data), null);
  assert.equal(computeAlphaBounds(10, 8, new Uint8ClampedArray(4)), null);
});

test("removeWhiteBackground clears near-white pixels but keeps dark ink", () => {
  const data = rgba(4, 1, (x) => {
    if (x === 0) return [255, 255, 255, 255];
    if (x === 1) return [240, 240, 240, 255];
    if (x === 2) return [10, 10, 10, 255];
    return [200, 200, 200, 0];
  });

  const changed = removeWhiteBackground(data, 235);
  assert.equal(changed, 2);
  assert.equal(data[3], 0, "white becomes transparent");
  assert.equal(data[7], 0, "near-white becomes transparent");
  assert.equal(data[11], 255, "dark ink stays opaque");
  assert.equal(data[15], 0, "already transparent pixels stay transparent");
});

test("signaturePlacementToPdf maps viewer coordinates for every rotation and a non-zero CropBox", () => {
  const box = { x: 60, y: 45, width: 280, height: 500 };
  const placement = { x: 20, y: 30, width: 100, height: 50 };

  assert.deepEqual(signaturePlacementToPdf(box, 0, placement), {
    x: 80,
    y: 75,
    width: 100,
    height: 50,
    rotation: 0
  });
  assert.deepEqual(signaturePlacementToPdf(box, 90, placement), {
    x: 90,
    y: 525,
    width: 100,
    height: 50,
    rotation: 270
  });
  assert.deepEqual(signaturePlacementToPdf(box, 180, placement), {
    x: 320,
    y: 515,
    width: 100,
    height: 50,
    rotation: 180
  });
  assert.deepEqual(signaturePlacementToPdf(box, 270, placement), {
    x: 310,
    y: 65,
    width: 100,
    height: 50,
    rotation: 90
  });
  assert.equal(signaturePlacementToPdf(box, -90, placement).rotation, 90);
  assert.equal(signaturePlacementToPdf(box, 450, placement).rotation, 270);
  assert.throws(() => signaturePlacementToPdf(box, 0, { x: 0, y: 0, width: 0, height: 20 }), /positive size/);
  assert.throws(() => signaturePlacementToPdf(null, 0, placement), /page box/i);
});

test("normalizeSignaturePlacement validates page numbers, sizes, and image identity", () => {
  const normalized = normalizeSignaturePlacement(
    { page: 2, x: 10, y: 20, width: 120, height: 40, bytes: PNG_1X1 },
    3
  );
  assert.equal(normalized.page, 2);
  assert.equal(normalized.imageId, "signature");
  assert.equal(normalized.bytes, PNG_1X1);

  const aliased = normalizeSignaturePlacement(
    { page: 1, x: 10, y: 20, width: 120, height: 40, signatureId: "sig-1", pngBytes: PNG_1X1 },
    1
  );
  assert.equal(aliased.imageId, "sig-1");
  assert.equal(aliased.bytes, PNG_1X1);

  assert.throws(() => normalizeSignaturePlacement({ page: 0 }, 1), /page number/);
  assert.throws(() => normalizeSignaturePlacement({ page: 4, x: 0, y: 0, width: 120, height: 40 }, 3), /outside this PDF/);
  assert.throws(
    () => normalizeSignaturePlacement({ page: 1, x: 0, y: 0, width: 2, height: 40, bytes: PNG_1X1 }, 1),
    /positive size/
  );
});

test("applySignatures embeds each signature once and paints every placement on the right pages", async () => {
  const bytes = await makePdf({ pageCount: 3 });
  const placements = [
    { page: 1, x: 20, y: 30, width: 120, height: 40, imageId: "sig-a", bytes: PNG_1X1 },
    { page: 3, x: 60, y: 80, width: 90, height: 30, imageId: "sig-a", bytes: PNG_1X1 },
    { page: 3, x: 200, y: 300, width: 70, height: 25, imageId: "sig-b", bytes: PNG_1X1 }
  ];

  const outcome = await applySignatures({ bytes, placements });

  assert.ok(outcome.bytes instanceof Uint8Array);
  assert.equal(outcome.pageCount, 3);
  assert.equal(outcome.signaturesPlaced, 3);
  assert.equal(outcome.signaturesEmbedded, 2);
  assert.equal(outcome.pagesSigned, 2);
  assert.deepEqual(outcome.pages, [1, 3]);

  const doc = await PDFDocument.load(outcome.bytes);
  assert.equal(doc.getPageCount(), 3);

  await withPdf(outcome.bytes, async (pdf) => {
    assert.equal(pdf.numPages, 3);
    assert.equal((await pageImageCalls(pdf, 1)).length, 1);
    assert.equal((await pageImageCalls(pdf, 2)).length, 0);
    assert.equal((await pageImageCalls(pdf, 3)).length, 2);

    const first = (await pageImageCalls(pdf, 1))[0];
    const thirdPageCalls = await pageImageCalls(pdf, 3);
    assert.equal(thirdPageCalls[0][0], first[0], "the same signature reuses one embedded image");
    assert.notEqual(thirdPageCalls[1][0], first[0], "a different signature embeds separately");
  });
});

test("applySignatures keeps rotation and CropBox metadata while drawing on rotated pages", async () => {
  const rotations = [0, 90, 180, 270];
  const bytes = await makePdf({ pageCount: 4, rotate: rotations });
  const cropBytes = await makePdf({ pageCount: 1, crop: { x: 60, y: 45, width: 280, height: 500 } });
  const placements = rotations.map((angle, index) => ({
    page: index + 1,
    x: 30,
    y: 60,
    width: 80,
    height: 24,
    imageId: `sig-${angle}`,
    bytes: PNG_1X1
  }));

  const output = await applySignatures({ bytes, placements });
  const doc = await PDFDocument.load(output.bytes);
  for (let index = 0; index < rotations.length; index += 1) {
    assert.equal(doc.getPage(index).getRotation().angle, rotations[index]);
  }
  await withPdf(output.bytes, async (pdf) => {
    for (let index = 1; index <= rotations.length; index += 1) {
      assert.equal((await pageImageCalls(pdf, index)).length, 1);
    }
  });

  const cropped = await applySignatures({
    bytes: cropBytes,
    placements: [{ page: 1, x: 20, y: 30, width: 80, height: 24, imageId: "sig-crop", bytes: PNG_1X1 }]
  });
  const croppedDoc = await PDFDocument.load(cropped.bytes);
  assert.deepEqual(croppedDoc.getPage(0).getCropBox(), { x: 60, y: 45, width: 280, height: 500 });
  await withPdf(cropped.bytes, async (pdf) => {
    assert.equal((await pageImageCalls(pdf, 1)).length, 1);
  });
});

test("applySignatures rejects empty input, bad placements, missing images, and encrypted PDFs", async () => {
  const bytes = await makePdf();

  await assert.rejects(() => applySignatures({ bytes: new Uint8Array(0), placements: [] }), /empty/i);
  await assert.rejects(() => applySignatures({ bytes, placements: [] }), /at least one signature/i);
  await assert.rejects(
    () => applySignatures({ bytes, placements: [{ page: 1, x: 0, y: 0, width: 80, height: 20, imageId: "x" }] }),
    /missing its image/i
  );
  await assert.rejects(
    () => applySignatures({ bytes, placements: [{ page: 9, x: 0, y: 0, width: 80, height: 20, imageId: "x", bytes: PNG_1X1 }] }),
    /outside this PDF/
  );
  await assert.rejects(
    () => applySignatures({ bytes: Uint8Array.from([1, 2, 3, 4]), placements: [{ page: 1, x: 0, y: 0, width: 80, height: 20, imageId: "x", bytes: PNG_1X1 }] }),
    /corrupt or not a PDF/
  );

  const encrypted = new Uint8Array(readFileSync(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  await assert.rejects(
    () => applySignatures({
      bytes: encrypted,
      placements: [{ page: 1, x: 0, y: 0, width: 80, height: 20, imageId: "x", bytes: PNG_1X1 }]
    }),
    /Encrypted PDFs are not supported yet/
  );
});

test("applySignatures aborts before work when the signal is already cancelled", async () => {
  const bytes = await makePdf();
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    () => applySignatures({
      bytes,
      signal: controller.signal,
      placements: [{ page: 1, x: 0, y: 0, width: 80, height: 20, imageId: "x", bytes: PNG_1X1 }]
    }),
    (error) => error?.name === "AbortError"
  );
});
