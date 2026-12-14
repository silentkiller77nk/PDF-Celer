import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  parseKeywordsInput,
  readPdfMetadata,
  updatePdfMetadata
} from "../ui-shared/pdf/metadata.js";

const ACROFORM_FIXTURE = new URL("./fixtures/synthetic-acroform.pdf", import.meta.url);
const PASSWORD_FIXTURE = new URL("./fixtures/password-protected.pdf", import.meta.url);
const corruptBytes = new TextEncoder().encode("This is not a PDF file.");

async function makeMetadataPdf() {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([595.28, 841.89]);
  page.drawText("Metadata test page with selectable text", {
    x: 48,
    y: 800,
    size: 16,
    font,
    color: rgb(0.1, 0.1, 0.1)
  });
  document.setTitle("Original Title");
  document.setAuthor("Original Author");
  document.setSubject("Original Subject");
  document.setKeywords(["alpha", "beta"]);
  document.setCreator("Original Creator");
  document.setProducer("Original Producer");
  return new Uint8Array(await document.save());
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

test("readPdfMetadata returns the six Info-dict fields plus dates", async () => {
  const bytes = await makeMetadataPdf();
  const meta = await readPdfMetadata(bytes);

  assert.equal(meta.title, "Original Title");
  assert.equal(meta.author, "Original Author");
  assert.equal(meta.subject, "Original Subject");
  assert.equal(meta.keywords, "alpha, beta");
  assert.equal(meta.creator, "Original Creator");
  assert.equal(meta.producer, "Original Producer");
  assert.ok(meta.creationDate, "creationDate is an ISO string");
  assert.ok(meta.modificationDate, "modificationDate is an ISO string");
});

test("edit action updates Title/Author/Subject/Keywords and keeps pages and text intact", async () => {
  const bytes = await makeMetadataPdf();
  const result = await updatePdfMetadata({
    bytes,
    action: "edit",
    metadata: {
      title: "Quarterly Report Q4",
      author: "Jane Doe",
      subject: "Finance summary",
      keywords: "finance, q4, confidential"
    }
  });

  assert.equal(result.action, "edit");
  assert.equal(result.pageCount, 1);
  assert.equal(result.size, result.bytes.byteLength);

  const meta = await readPdfMetadata(result.bytes);
  assert.equal(meta.title, "Quarterly Report Q4");
  assert.equal(meta.author, "Jane Doe");
  assert.equal(meta.subject, "Finance summary");
  assert.equal(meta.keywords, "finance, q4, confidential");
  assert.deepEqual(parseKeywordsInput("finance, q4, confidential"), ["finance", "q4", "confidential"]);
  // Creator/Producer are read-only in edit mode and stay untouched.
  assert.equal(meta.creator, "Original Creator");
  assert.equal(meta.producer, "Original Producer");

  const reloaded = await PDFDocument.load(result.bytes);
  assert.equal(reloaded.getPageCount(), 1);
  const text = await pageText(result.bytes);
  assert.match(text, /Metadata test page with selectable text/);
});

test("strip action clears all metadata fields and the XMP stream so read-back is empty", async () => {
  const bytes = await makeMetadataPdf();
  const result = await updatePdfMetadata({ bytes, action: "strip" });

  assert.equal(result.action, "strip");
  assert.equal(result.pageCount, 1);

  const meta = await readPdfMetadata(result.bytes);
  assert.equal(meta.title, "");
  assert.equal(meta.author, "");
  assert.equal(meta.subject, "");
  assert.equal(meta.keywords, "");
  assert.equal(meta.creator, "");
  assert.equal(meta.producer, "");

  const { PDFName } = await import("pdf-lib");
  const reloaded = await PDFDocument.load(result.bytes, { updateMetadata: false });
  assert.equal(reloaded.catalog.get(PDFName.of("Metadata")), undefined, "XMP Metadata entry removed from catalog");

  const text = await pageText(result.bytes);
  assert.match(text, /Metadata test page with selectable text/);
});

test("strip is idempotent and works on the fixture PDF too", async () => {
  const fixture = new Uint8Array(await readFile(ACROFORM_FIXTURE));
  const first = await updatePdfMetadata({ bytes: fixture, action: "strip" });
  const second = await updatePdfMetadata({ bytes: first.bytes, action: "strip" });
  const meta = await readPdfMetadata(second.bytes);
  assert.equal(meta.title, "");
  assert.equal(meta.producer, "");
});

test("cancellation aborts before saving", async () => {
  const bytes = await makeMetadataPdf();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    updatePdfMetadata({ bytes, action: "edit", metadata: { title: "Nope" }, signal: controller.signal }),
    (error) => error.name === "AbortError"
  );
});

test("corrupt, encrypted, and empty inputs fail with clean messages", async () => {
  await assert.rejects(readPdfMetadata(corruptBytes), /corrupt or not a PDF/i);
  await assert.rejects(readPdfMetadata(new Uint8Array(0)), /empty \(0 bytes\)/i);

  const encrypted = new Uint8Array(await readFile(PASSWORD_FIXTURE));
  await assert.rejects(readPdfMetadata(encrypted), /Encrypted PDFs are not supported yet/i);
  await assert.rejects(
    updatePdfMetadata({ bytes: encrypted, action: "strip" }),
    /Encrypted PDFs are not supported yet/i
  );

  await assert.rejects(
    updatePdfMetadata({ bytes: corruptBytes, action: "edit", metadata: {} }),
    /corrupt or not a PDF/i
  );
  await assert.rejects(updatePdfMetadata({ bytes: new Uint8Array(0), action: "edit" }), /empty \(0 bytes\)/i);
});
