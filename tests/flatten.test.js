import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  FLATTEN_DEFAULT_DPI,
  FLATTEN_HIGH_DPI,
  FLATTEN_JPEG_QUALITY,
  flattenPdf,
  inspectFlattenTarget
} from "../ui-shared/pdf/flatten.js";
import { computeRasterSize } from "../ui-shared/pdf/compress.js";

const ACROFORM_FIXTURE = new URL("./fixtures/synthetic-acroform.pdf", import.meta.url);
const PASSWORD_FIXTURE = new URL("./fixtures/password-protected.pdf", import.meta.url);
const corruptBytes = new TextEncoder().encode("This is not a PDF file.");

// Minimal valid 1x1 white JPEG used as a stand-in for a rasterized page.
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9U6KKKAP/2Q==",
  "base64"
);

async function makeTextPdf(pageCount = 1) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pageCount; index += 1) {
    const page = document.addPage([595.28, 841.89]);
    page.drawText(`Flatten test page ${index + 1} with selectable text`, {
      x: 48,
      y: 800,
      size: 16,
      font,
      color: rgb(0.1, 0.1, 0.1)
    });
  }
  return new Uint8Array(await document.save());
}

function collectedRasterizePage() {
  const requests = [];
  return {
    requests,
    rasterizePage(request) {
      requests.push({ ...request, signal: Boolean(request.signal) });
      return TINY_JPEG;
    }
  };
}

async function pageText(bytes, pageNumber = 1) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(bytes) });
  const pdf = await task.promise;
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const text = content.items.map((item) => item.str).join(" ");
  page.cleanup();
  await task.destroy();
  return text;
}

test("inspectFlattenTarget reports page and AcroForm field counts", async () => {
  const acroform = new Uint8Array(await readFile(ACROFORM_FIXTURE));
  const target = await inspectFlattenTarget(acroform);
  assert.equal(target.pageCount, 1);
  assert.equal(target.formFieldCount, 6);

  const plain = await makeTextPdf(2);
  const plainTarget = await inspectFlattenTarget(plain);
  assert.equal(plainTarget.pageCount, 2);
  assert.equal(plainTarget.formFieldCount, 0);
});

test("forms mode flattens the AcroForm fixture so 0 editable fields remain and text stays intact", async () => {
  const bytes = new Uint8Array(await readFile(ACROFORM_FIXTURE));
  const result = await flattenPdf({ bytes, mode: "forms" });

  assert.equal(result.mode, "forms");
  assert.equal(result.pageCount, 1);
  assert.equal(result.formFieldCount, 6);
  assert.equal(result.size, result.bytes.byteLength);

  const reloaded = await PDFDocument.load(result.bytes);
  assert.equal(reloaded.getForm().getFields().length, 0);

  const text = await pageText(result.bytes);
  assert.ok(text.trim().length > 0, "selectable text must survive form flattening");
});

test("forms mode honestly refuses a PDF with no fillable fields", async () => {
  const bytes = await makeTextPdf(1);
  await assert.rejects(
    flattenPdf({ bytes, mode: "forms" }),
    /No interactive form fields found in this PDF\. Choose Full visual flatten/i
  );
});

test("full mode rasterizes one page at a time at the requested DPI and preserves exact page size", async () => {
  const source = await makeTextPdf(3);
  const fake = collectedRasterizePage();
  const progress = [];

  const result = await flattenPdf({
    bytes: source,
    mode: "full",
    dpi: FLATTEN_HIGH_DPI,
    rasterizePage: fake.rasterizePage,
    onProgress: (value) => progress.push(value)
  });

  assert.equal(result.mode, "full");
  assert.equal(result.dpi, FLATTEN_HIGH_DPI);
  assert.equal(result.pageCount, 3);
  assert.equal(result.flattenedPages, 3);

  assert.equal(fake.requests.length, 3, "exactly one raster request per page");
  assert.deepEqual(fake.requests.map((request) => request.pageNumber), [1, 2, 3]);
  assert.ok(fake.requests.every((request) => request.quality === FLATTEN_JPEG_QUALITY));
  const expected = computeRasterSize(595.28, 841.89, FLATTEN_HIGH_DPI);
  assert.equal(fake.requests[0].widthPx, expected.widthPx);
  assert.equal(fake.requests[0].heightPx, expected.heightPx);
  assert.deepEqual(progress, [
    { currentPage: 1, totalPages: 3 },
    { currentPage: 2, totalPages: 3 },
    { currentPage: 3, totalPages: 3 }
  ]);

  const reloaded = await PDFDocument.load(result.bytes);
  assert.equal(reloaded.getPageCount(), 3);
  for (const page of reloaded.getPages()) {
    const { width, height } = page.getSize();
    assert.equal(Math.round(width), 595);
    assert.equal(Math.round(height), 842);
  }
  assert.equal(reloaded.getForm().getFields().length, 0);
});

test("full mode defaults to 150 DPI and keeps rotated pages upright", async () => {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([400, 300]);
  page.setRotation({ type: "degrees", angle: 90 });
  page.drawText("rotated", { x: 20, y: 20, size: 12, font });
  const source = new Uint8Array(await document.save());

  const fake = collectedRasterizePage();
  const result = await flattenPdf({ bytes: source, mode: "full", rasterizePage: fake.rasterizePage });

  assert.equal(result.dpi, FLATTEN_DEFAULT_DPI);
  assert.equal(Math.round(fake.requests[0].widthPt), 300);
  assert.equal(Math.round(fake.requests[0].heightPt), 400);

  const reloaded = await PDFDocument.load(result.bytes);
  const [size] = reloaded.getPages().map((p) => {
    const { width, height } = p.getSize();
    return [Math.round(width), Math.round(height)];
  });
  assert.deepEqual(size, [300, 400]);
});

test("cancellation before and during flatten rejects with AbortError and discards late pages", async () => {
  const acroform = new Uint8Array(await readFile(ACROFORM_FIXTURE));
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    flattenPdf({ bytes: acroform, mode: "forms", signal: cancelled.signal }),
    (error) => error.name === "AbortError"
  );

  const source = await makeTextPdf(4);
  const controller = new AbortController();
  let rendered = 0;
  await assert.rejects(
    flattenPdf({
      bytes: source,
      mode: "full",
      rasterizePage: () => {
        rendered += 1;
        if (rendered === 2) controller.abort();
        return TINY_JPEG;
      },
      signal: controller.signal
    }),
    (error) => error.name === "AbortError"
  );
  assert.equal(rendered, 2, "the late page result is discarded after cancel");
});

test("corrupt, encrypted, and empty inputs fail with clean messages", async () => {
  await assert.rejects(inspectFlattenTarget(corruptBytes), /corrupt or not a PDF/i);
  await assert.rejects(inspectFlattenTarget(new Uint8Array(0)), /empty \(0 bytes\)/i);

  const encrypted = new Uint8Array(await readFile(PASSWORD_FIXTURE));
  await assert.rejects(inspectFlattenTarget(encrypted), /Encrypted PDFs are not supported yet/i);
  await assert.rejects(flattenPdf({ bytes: encrypted, mode: "forms" }), /Encrypted PDFs are not supported yet/i);
  await assert.rejects(flattenPdf({ bytes: encrypted, mode: "full", rasterizePage: () => TINY_JPEG }), /Encrypted PDFs are not supported yet/i);

  await assert.rejects(flattenPdf({ bytes: corruptBytes, mode: "forms" }), /corrupt or not a PDF/i);
  await assert.rejects(flattenPdf({ bytes: new Uint8Array(0), mode: "full" }), /empty \(0 bytes\)/i);
});

test("full mode without a DOM or injected rasterizePage fails clearly in Node", async () => {
  const source = await makeTextPdf(1);
  await assert.rejects(
    flattenPdf({ bytes: source, mode: "full" }),
    /requires a page rasterizer/i
  );
});
