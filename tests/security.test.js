import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, PDFName, StandardFonts, rgb } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { MAX_CANVAS_PIXELS, computeRasterSize } from "../ui-shared/pdf/compress.js";
import {
  PROTECT_KEY_BITS,
  UNLOCK_DEFAULT_DPI,
  UNLOCK_HIGH_DPI,
  UNLOCK_JPEG_QUALITY,
  buildPdfPermissions,
  protectPdf,
  unlockPdf
} from "../ui-shared/pdf/security.js";

const encryptedFixture = new URL("./fixtures/password-protected.pdf", import.meta.url);
const corruptBytes = new TextEncoder().encode("This is not a PDF file.");
const PASSWORD = "secret123";

// Minimal valid 1x1 white JPEG used as a stand-in for a rasterized page.
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9U6KKKAP/2Q==",
  "base64"
);

async function makeTextPdf(pageCount = 2, { size = [595.28, 841.89], rotation = 0 } = {}) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pageCount; index += 1) {
    const page = document.addPage(size);
    page.drawText(`Secret page ${index + 1} with selectable text`, {
      x: 36,
      y: 120,
      size: 16,
      font,
      color: rgb(0.1, 0.1, 0.1)
    });
    if (rotation) page.setRotation({ type: "degrees", angle: rotation });
  }
  return new Uint8Array(await document.save());
}

function nativeOpenPdf() {
  const sessions = [];
  return {
    sessions,
    async openPdf({ bytes, password }) {
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes), password });
      const doc = await loadingTask.promise;
      const session = {
        doc,
        destroyed: false,
        async destroy() {
          session.destroyed = true;
          await loadingTask.destroy().catch(() => {});
        }
      };
      sessions.push(session);
      return session;
    }
  };
}

async function loadWithPassword(bytes, password) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(bytes), password });
  const doc = await task.promise;
  return { task, doc };
}

async function pageText(doc, pageNumber = 1) {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  const text = content.items.map((item) => item.str).join(" ");
  page.cleanup();
  return text;
}

async function inspectEncryptionDictionary(bytes) {
  const document = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const dict = document.context.lookup(document.context.trailerInfo.Encrypt);
  const get = (name) => dict.get(PDFName.of(name));
  const id = document.context.trailerInfo.ID?.get(0);
  return {
    document,
    dict,
    filter: get("Filter")?.asString?.() ?? get("Filter")?.toString?.(),
    version: get("V")?.asNumber?.(),
    revision: get("R")?.asNumber?.(),
    length: get("Length")?.asNumber?.(),
    permissions: get("P")?.asNumber?.(),
    owner: get("O")?.asBytes?.(),
    user: get("U")?.asBytes?.(),
    fileId: id?.asBytes?.()
  };
}

test("buildPdfPermissions always restricts editing and follows print/copy toggles", () => {
  const allowed = buildPdfPermissions({ allowPrinting: true, allowCopying: true });
  assert.equal(allowed & 0x8, 0, "modify bit must always be clear");
  assert.equal(allowed & 0x4, 0x4, "printing bit should be set");
  assert.equal(allowed & 0x10, 0x10, "copying bit should be set");
  assert.ok(allowed < 0, "PDF permissions are a signed 32-bit value");

  const none = buildPdfPermissions({ allowPrinting: false, allowCopying: false });
  assert.equal(none & 0x8, 0);
  assert.equal(none & 0x4, 0);
  assert.equal(none & 0x10, 0);
  assert.equal((none >>> 0 & 0xfffff000) >>> 0, 0xfffff000, "reserved high permission bits stay set");
});

test("protectPdf validates the password and input file cleanly", async () => {
  const source = await makeTextPdf(1);

  await assert.rejects(protectPdf({ bytes: new Uint8Array(0), password: PASSWORD }), /empty \(0 bytes\)/i);
  await assert.rejects(protectPdf({ bytes: corruptBytes, password: PASSWORD }), /corrupt or not a PDF/i);
  await assert.rejects(protectPdf({ bytes: source, password: "" }), /Enter a password/i);
  await assert.rejects(protectPdf({ bytes: source, password: "   " }), /Enter a password/i);

  const encrypted = new Uint8Array(await readFile(encryptedFixture));
  await assert.rejects(
    protectPdf({ bytes: encrypted, password: PASSWORD }),
    (error) => error.message === "This PDF is already password-protected."
  );
});

test("protectPdf writes a V=2/R=3 RC4 128-bit Standard security dictionary", async () => {
  const source = await makeTextPdf(2);
  const result = await protectPdf({
    bytes: source,
    password: PASSWORD,
    allowPrinting: true,
    allowCopying: false
  });

  assert.equal(result.kind, "protect-with-password");
  assert.equal(result.pageCount, 2);
  assert.equal(result.encryption, `RC4 ${PROTECT_KEY_BITS}-bit`);
  assert.equal(result.allowPrinting, true);
  assert.equal(result.allowCopying, false);
  assert.equal(result.size, result.bytes.byteLength);
  assert.notEqual(result.bytes, source);
  assert.ok(result.bytes.byteLength > 0);

  const encrypted = await inspectEncryptionDictionary(result.bytes);
  assert.equal(encrypted.filter, "/Standard");
  assert.equal(encrypted.version, 2);
  assert.equal(encrypted.revision, 3);
  assert.equal(encrypted.length, PROTECT_KEY_BITS);
  assert.equal(encrypted.owner.byteLength, 32);
  assert.equal(encrypted.user.byteLength, 32);
  assert.equal(encrypted.fileId.byteLength, 16);
  assert.equal(encrypted.permissions & 0x4, 0x4);
  assert.equal(encrypted.permissions & 0x10, 0);
  assert.equal(encrypted.permissions & 0x8, 0);
});

test("protected PDFs require the right password and keep text selectable", async () => {
  const source = await makeTextPdf(2);
  const result = await protectPdf({ bytes: source, password: PASSWORD });

  await assert.rejects(
    loadWithPassword(result.bytes, undefined),
    (error) => error?.name === "PasswordException" && error.code === pdfjsLib.PasswordResponses.NEED_PASSWORD
  );
  await assert.rejects(
    loadWithPassword(result.bytes, "wrong-password"),
    (error) => error?.name === "PasswordException" && error.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
  );

  const { task, doc } = await loadWithPassword(result.bytes, PASSWORD);
  try {
    assert.equal(doc.numPages, 2);
    assert.match(await pageText(doc, 1), /Secret page 1 with selectable text/);
    assert.match(await pageText(doc, 2), /Secret page 2 with selectable text/);
    for (let pageNumber = 1; pageNumber <= 2; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      assert.equal(Math.round(viewport.width), 595);
      assert.equal(Math.round(viewport.height), 842);
      page.cleanup();
    }
  } finally {
    await task.destroy().catch(() => {});
  }

  await assert.rejects(
    PDFDocument.load(result.bytes, { updateMetadata: false }),
    /encrypted/i
  );
});

test("protectPdf honours cancellation before and during encryption", async () => {
  const source = await makeTextPdf(1);

  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    protectPdf({ bytes: source, password: PASSWORD, signal: cancelled.signal }),
    (error) => error.name === "AbortError"
  );

  const controller = new AbortController();
  await assert.rejects(
    protectPdf({
      bytes: source,
      password: PASSWORD,
      signal: controller.signal,
      onProgress: () => controller.abort()
    }),
    (error) => error.name === "AbortError"
  );
});

test("unlockPdf rejects unencrypted, corrupt, and empty inputs with honest messages", async () => {
  const plain = await makeTextPdf(1);

  await assert.rejects(
    unlockPdf({ bytes: plain, password: PASSWORD }),
    (error) => error.message === "This PDF is not password-protected."
  );
  await assert.rejects(unlockPdf({ bytes: corruptBytes, password: PASSWORD }), /corrupt or not a PDF/i);
  await assert.rejects(unlockPdf({ bytes: new Uint8Array(0), password: PASSWORD }), /empty \(0 bytes\)/i);
  await assert.rejects(
    unlockPdf({ bytes: new Uint8Array(await readFile(encryptedFixture)), password: "" }),
    /Enter the PDF password/i
  );
});

test("unlockPdf rejects a wrong password and rebuilds every page at 150 DPI", async () => {
  const bytes = new Uint8Array(await readFile(encryptedFixture));
  const native = nativeOpenPdf();
  const requests = [];
  const progress = [];

  await assert.rejects(
    unlockPdf({
      bytes,
      password: "wrong-password",
      openPdf: native.openPdf,
      rasterizePage: () => TINY_JPEG
    }),
    (error) => error.message === "Incorrect password. Please try again."
  );

  const result = await unlockPdf({
    bytes,
    password: PASSWORD,
    openPdf: native.openPdf,
    rasterizePage(request) {
      requests.push({ ...request, signal: Boolean(request.signal) });
      return TINY_JPEG;
    },
    onProgress: (value) => progress.push(value)
  });

  assert.equal(result.kind, "unlock-pdf");
  assert.equal(result.pageCount, 2);
  assert.equal(result.dpi, UNLOCK_DEFAULT_DPI);
  assert.equal(result.size, result.bytes.byteLength);
  assert.deepEqual(result.clampedPages, []);

  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map((request) => request.pageNumber), [1, 2]);
  assert.ok(requests.every((request) => request.totalPages === 2));
  assert.ok(requests.every((request) => request.quality === UNLOCK_JPEG_QUALITY));
  assert.ok(requests.every((request) => request.signal));
  const expected = computeRasterSize(420, 560, UNLOCK_DEFAULT_DPI);
  assert.equal(requests[0].widthPt, 420);
  assert.equal(requests[0].heightPt, 560);
  assert.equal(requests[0].widthPx, expected.widthPx);
  assert.equal(requests[0].heightPx, expected.heightPx);
  assert.deepEqual(progress, [
    { currentPage: 1, totalPages: 2 },
    { currentPage: 2, totalPages: 2 }
  ]);

  assert.equal(native.sessions.length, 1);
  assert.equal(native.sessions[0].destroyed, true, "the PDF.js session must be destroyed");

  const { task, doc } = await loadWithPassword(result.bytes, undefined);
  try {
    assert.equal(doc.numPages, 2);
    for (let pageNumber = 1; pageNumber <= 2; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      assert.equal(Math.round(viewport.width), 420);
      assert.equal(Math.round(viewport.height), 560);
      assert.equal((await page.getTextContent()).items.length, 0, "unlocked pages are images");
      page.cleanup();
    }
  } finally {
    await task.destroy().catch(() => {});
  }
});

test("unlockPdf supports 200 DPI, rotated pages, and the 16M pixel safety cap", async () => {
  const huge = await makeTextPdf(1, { size: [20000, 20000], rotation: 90 });
  const protectedBytes = await protectPdf({ bytes: huge, password: PASSWORD });
  const native = nativeOpenPdf();
  const requests = [];

  const result = await unlockPdf({
    bytes: protectedBytes.bytes,
    password: PASSWORD,
    dpi: UNLOCK_HIGH_DPI,
    openPdf: native.openPdf,
    rasterizePage(request) {
      requests.push(request);
      return TINY_JPEG;
    }
  });

  assert.equal(result.dpi, UNLOCK_HIGH_DPI);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].widthPx * requests[0].heightPx <= MAX_CANVAS_PIXELS);
  assert.deepEqual(result.clampedPages, [1]);

  const out = await PDFDocument.load(result.bytes);
  const { width, height } = out.getPage(0).getSize();
  assert.equal(Math.round(width), 20000);
  assert.equal(Math.round(height), 20000);
});

test("unlockPdf aborts cleanly and destroys its PDF.js session", async () => {
  const bytes = new Uint8Array(await readFile(encryptedFixture));
  const native = nativeOpenPdf();

  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    unlockPdf({ bytes, password: PASSWORD, openPdf: native.openPdf, rasterizePage: () => TINY_JPEG, signal: cancelled.signal }),
    (error) => error.name === "AbortError"
  );
  assert.equal(native.sessions.length, 0, "an already-cancelled run should not open the PDF");

  const controller = new AbortController();
  let rendered = 0;
  await assert.rejects(
    unlockPdf({
      bytes,
      password: PASSWORD,
      openPdf: native.openPdf,
      rasterizePage: () => {
        rendered += 1;
        if (rendered === 2) controller.abort();
        return TINY_JPEG;
      },
      signal: controller.signal
    }),
    (error) => error.name === "AbortError"
  );
  assert.equal(rendered, 2);
  assert.equal(native.sessions[0].destroyed, true);
});
