import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

async function makePdf(pageCount) {
  const doc = await PDFDocument.create();
  for (let index = 0; index < pageCount; index += 1) {
    doc.addPage([300, 400]);
  }
  return new Uint8Array(await doc.save());
}

async function loadAndRun(data, operation) {
  const task = pdfjsLib.getDocument({ data });
  try {
    const pdf = await task.promise;
    return await operation(pdf);
  } finally {
    await task.destroy().catch(() => {});
  }
}

test("viewer can load a real multi-page PDF fixture", async () => {
  const data = await makePdf(2);
  const pageCount = await loadAndRun(data, async (pdf) => {
    assert.equal(pdf.numPages, 2);
    const page = await pdf.getPage(2);
    const viewport = page.getViewport({ scale: 1 });
    assert.ok(viewport.width > 0);
    assert.ok(viewport.height > 0);
    page.cleanup();
    return pdf.numPages;
  });
  assert.equal(pageCount, 2);
});

test("viewer can load a 200-page PDF", async () => {
  const data = await makePdf(200);
  await loadAndRun(data, async (pdf) => {
    assert.equal(pdf.numPages, 200);
    const lastPage = await pdf.getPage(200);
    assert.ok(lastPage.getViewport({ scale: 1 }).height > 0);
    lastPage.cleanup();
  });
});

test("viewer rejects corrupt or non-PDF data", async () => {
  const data = new TextEncoder().encode("This is not a PDF file.");
  const task = pdfjsLib.getDocument({ data });
  await assert.rejects(task.promise, (error) => error?.name === "InvalidPDFException");
  await task.destroy().catch(() => {});
});

test("viewer password callback rejects a wrong password and accepts the right one", async () => {
  const data = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  const task = pdfjsLib.getDocument({ data });
  const reasons = [];
  task.onPassword = (updatePassword, reason) => {
    reasons.push(reason);
    updatePassword(reasons.length === 1 ? "wrong-password" : "secret123");
  };

  try {
    const pdf = await task.promise;
    assert.equal(pdf.numPages, 2);
    assert.deepEqual(reasons, [
      pdfjsLib.PasswordResponses.NEED_PASSWORD,
      pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
    ]);
  } finally {
    await task.destroy().catch(() => {});
  }
});
