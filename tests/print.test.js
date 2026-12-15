import assert from "node:assert/strict";
import test from "node:test";
import {
  computePrintLayout,
  computePrintRenderScale,
  PRINT_DPI,
  PRINT_MAX_PIXELS,
  resolvePrintPages
} from "../ui-shared/pdf/print.js";

test("resolvePrintPages returns every page for the all scope", () => {
  assert.deepEqual(resolvePrintPages(4, "all", "").pages, [1, 2, 3, 4]);
  assert.deepEqual(resolvePrintPages(2, undefined, "junk").pages, [1, 2]);
});

test("resolvePrintPages parses custom ranges, dedupes, and keeps the requested order", () => {
  assert.deepEqual(resolvePrintPages(6, "range", "1, 3-5").pages, [1, 3, 4, 5]);
  assert.deepEqual(resolvePrintPages(6, "range", "5, 2, 5, 1-3").pages, [5, 2, 1, 3]);
  assert.deepEqual(resolvePrintPages(2, "range", "2").pages, [2]);
});

test("resolvePrintPages reports actionable errors", () => {
  assert.equal(resolvePrintPages(0, "all", "").error, "The PDF has no pages to print.");
  assert.equal(resolvePrintPages(3, "range", "").error, "Enter a page or range to print.");
  assert.equal(resolvePrintPages(3, "range", "9").error, "This PDF has 3 pages.");
  assert.equal(resolvePrintPages(3, "range", "x").error, `"x" is not a valid page range.`);
});

test("computePrintRenderScale renders at 150 DPI and clamps to the pixel budget", () => {
  const letter = computePrintRenderScale(612, 792);
  assert.equal(letter.dpi, PRINT_DPI);
  assert.ok(Math.abs(letter.scale - PRINT_DPI / 72) < 1e-9);
  assert.equal(letter.pixelWidth, Math.floor(612 * (PRINT_DPI / 72)));
  assert.equal(letter.pixelHeight, Math.floor(792 * (PRINT_DPI / 72)));
  assert.equal(letter.clamped, false);
  assert.ok(letter.pixelWidth * letter.pixelHeight <= PRINT_MAX_PIXELS);

  const capped = computePrintRenderScale(612, 792, { dpi: 150, maxPixels: 1000 });
  assert.equal(capped.clamped, true);
  assert.ok(capped.pixelWidth * capped.pixelHeight <= 1000);
  assert.ok(capped.pixelWidth >= 1 && capped.pixelHeight >= 1);
});

test("computePrintLayout fits the page inside the printable area by default", () => {
  const availableWidth = 595.28 - 36 * 2;
  const availableHeight = 841.89 - 36 * 2;
  const fitScale = Math.min(availableWidth / 612, availableHeight / 792);
  const fit = computePrintLayout(612, 792, "fit");

  assert.equal(fit.layout, "fit");
  assert.ok(Math.abs(fit.scale - fitScale) < 1e-9);
  assert.ok(Math.abs(fit.width - 612 * fitScale) < 1e-9);
  assert.ok(Math.abs(fit.height - 792 * fitScale) < 1e-9);
  assert.equal(fit.cssWidth, `${(612 * fitScale / 72).toFixed(4)}in`);
  assert.equal(fit.cssHeight, `${(792 * fitScale / 72).toFixed(4)}in`);
  assert.ok(fit.width <= availableWidth + 1e-6);
  assert.ok(fit.height <= availableHeight + 1e-6);
});

test("computePrintLayout keeps real-world size for actual-size printing", () => {
  const actual = computePrintLayout(612, 792, "actual");
  assert.equal(actual.layout, "actual");
  assert.equal(actual.scale, 1);
  assert.equal(actual.cssWidth, `${(612 / 72).toFixed(4)}in`);
  assert.equal(actual.cssHeight, `${(792 / 72).toFixed(4)}in`);
});
