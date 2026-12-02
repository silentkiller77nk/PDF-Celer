import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  MAX_IMAGE_SIDE,
  computePageLayout,
  detectImageFormat,
  imagesToPdf,
  inspectImageFile,
  isHeicFile,
  readJpegInfo
} from "../ui-shared/pdf/image-to-pdf.js";
import {
  MAX_CANVAS_PIXELS,
  computeRenderScale,
  parsePdfToImageRange,
  renderPdfPagesToImages
} from "../ui-shared/pdf/pdf-to-image.js";

// Minimal valid 1x1 PNG (red pixel)
const SAMPLE_PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  )
);

// Minimal valid 1x1 JPEG
const SAMPLE_JPEG = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
    "base64"
  )
);

function makeJpegWithExifOrientation(orientation) {
  // Build a minimal JPEG with APP1 Exif header containing Orientation tag (0x0112)
  const app1 = new Uint8Array([
    0xFF, 0xE1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, // Little-endian TIFF header
    0x01, 0x00, // 1 IFD entry
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00, // Tag 0x0112 SHORT
    0x00, 0x00, 0x00, 0x00
  ]);
  const out = new Uint8Array(2 + app1.length + (SAMPLE_JPEG.length - 2));
  out.set([0xFF, 0xD8], 0);
  out.set(app1, 2);
  out.set(SAMPLE_JPEG.slice(2), 2 + app1.length);
  return out;
}

function makeJpegWithDimensions(width, height) {
  // Minimal JPEG header with SOF0 marker declaring width x height
  const sof0 = new Uint8Array([
    0xFF, 0xC0, 0x00, 0x0B, 0x08,
    (height >> 8) & 0xFF, height & 0xFF,
    (width >> 8) & 0xFF, width & 0xFF,
    0x01, 0x01, 0x11, 0x00
  ]);
  const out = new Uint8Array(2 + sof0.length + 2);
  out.set([0xFF, 0xD8], 0);
  out.set(sof0, 2);
  out.set([0xFF, 0xD9], 2 + sof0.length);
  return out;
}

function makeFakePdfBytes(pageCount, width = 300, height = 400) {
  return PDFDocument.create().then(async (doc) => {
    for (let i = 0; i < pageCount; i += 1) {
      doc.addPage([width, height]);
    }
    return new Uint8Array(await doc.save());
  });
}

function installCanvasStub() {
  const previousDocument = globalThis.document;
  const createdCanvases = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const canvas = {
        width: 0,
        height: 0,
        getContext() {
          const base = {
            canvas,
            fillStyle: "",
            strokeStyle: "",
            getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
            measureText: () => ({ width: 10 })
          };
          return new Proxy(base, {
            get(target, prop) {
              if (prop in target) return target[prop];
              return () => {};
            }
          });
        },
        toBlob(callback, mime) {
          const payload = mime === "image/jpeg" ? SAMPLE_JPEG : SAMPLE_PNG;
          callback(new Blob([payload], { type: mime }));
        }
      };
      createdCanvases.push(canvas);
      return canvas;
    }
  };
  return {
    createdCanvases,
    restore() {
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
    }
  };
}

test("detectImageFormat and isHeicFile identify JPG, PNG, WebP, and HEIC/HEIF", () => {
  assert.equal(detectImageFormat({ name: "a.jpg" }, SAMPLE_JPEG), "jpeg");
  assert.equal(detectImageFormat({ name: "b.png" }, SAMPLE_PNG), "png");

  const webpHeader = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert.equal(detectImageFormat({ name: "c.webp" }, webpHeader), "webp");

  const heicHeader = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
  assert.equal(isHeicFile({ name: "photo.bin" }, heicHeader), true);
  assert.equal(detectImageFormat({ name: "photo.heic" }, new Uint8Array(12)), "heic");
});

test("inspectImageFile rejects HEIC/HEIF cleanly with a clear message", async () => {
  const heicFile = new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])], "IMG_1234.HEIC", {
    type: "image/heic"
  });
  const result = await inspectImageFile(heicFile);
  assert.equal(result.status, "unsupported");
  assert.match(result.error, /HEIC\/HEIF/i);
});

test("computePageLayout handles Fit image, A4, Letter, orientation, and margins", () => {
  const fit = computePageLayout({ imageWidth: 800, imageHeight: 600, pageSize: "fit", orientation: "auto", margin: "none" });
  assert.deepEqual(fit, { pageWidth: 800, pageHeight: 600, x: 0, y: 0, drawW: 800, drawH: 600 });

  const a4Auto = computePageLayout({ imageWidth: 1200, imageHeight: 800, pageSize: "a4", orientation: "auto", margin: "small" });
  assert.ok(a4Auto.pageWidth > a4Auto.pageHeight); // landscape A4
  assert.ok(a4Auto.x >= 24 && a4Auto.y >= 24);

  const letterPortrait = computePageLayout({ imageWidth: 1200, imageHeight: 800, pageSize: "letter", orientation: "portrait", margin: "big" });
  assert.equal(letterPortrait.pageWidth, 612);
  assert.equal(letterPortrait.pageHeight, 792);
  assert.ok(letterPortrait.drawW <= 612 - 108 + 0.01);
});

test("imagesToPdf converts 3 JPGs, 1 PNG, 1 WebP, 1 rotated JPG, 20MP photo, and skips 1 HEIC", async () => {
  const rotatedJpeg = makeJpegWithExifOrientation(6);
  assert.equal(readJpegInfo(rotatedJpeg).orientation, 6);

  const large20MpJpeg = makeJpegWithDimensions(5472, 3648);
  assert.equal(readJpegInfo(large20MpJpeg).width, 5472);

  const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  const heicBytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);

  const transcoded = [];
  const entries = [
    { name: "1.jpg", bytes: SAMPLE_JPEG },
    { name: "2.jpg", bytes: SAMPLE_JPEG },
    { name: "3.jpg", bytes: SAMPLE_JPEG },
    { name: "4.png", bytes: SAMPLE_PNG },
    { name: "5.webp", bytes: webpBytes },
    { name: "iphone-rotated.jpg", bytes: rotatedJpeg },
    { name: "20mp.jpg", bytes: large20MpJpeg },
    { name: "bad.heic", bytes: heicBytes }
  ];

  const progressEvents = [];
  const result = await imagesToPdf(entries, {
    pageSize: "a4",
    orientation: "auto",
    margin: "small",
    onProgress: (p) => progressEvents.push(p),
    transcodeToJpeg: async (_blob, maxSide) => {
      transcoded.push(maxSide);
      return SAMPLE_JPEG;
    }
  });

  assert.equal(result.convertedCount, 7);
  assert.equal(result.pageCount, 7);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].name, "bad.heic");
  assert.match(result.failures[0].message, /HEIC\/HEIF/i);
  assert.equal(transcoded.length, 3); // WebP + rotated JPG + 20MP JPG
  assert.ok(transcoded.every((s) => s === MAX_IMAGE_SIDE));
  assert.equal(progressEvents.at(-1).done, 8);

  const loaded = await PDFDocument.load(result.bytes);
  assert.equal(loaded.getPageCount(), 7);
});

test("parsePdfToImageRange and computeRenderScale handle ranges and 16M pixel cap", () => {
  assert.deepEqual(parsePdfToImageRange("all", 3), { pages: [1, 2, 3] });
  assert.deepEqual(parsePdfToImageRange("1-3, 5", 10), { pages: [1, 2, 3, 5] });
  assert.ok(parsePdfToImageRange("12", 5).error);

  const ok = computeRenderScale(1000, 1000, 3);
  assert.equal(ok.clamped, false);
  assert.equal(ok.scale, 3);

  const big = computeRenderScale(4000, 3000, 2); // 8000 * 6000 = 48M > 16M
  assert.equal(big.clamped, true);
  assert.ok((4000 * big.scale) * (3000 * big.scale) <= MAX_CANVAS_PIXELS + 1);
});

test("renderPdfPagesToImages exports 2-page PDF as ZIP and 1-page range as single image, releasing canvases", async () => {
  const stub = installCanvasStub();
  try {
    const pdfBytes = await makeFakePdfBytes(2);
    const task = pdfjsLib.getDocument({ data: pdfBytes });
    const doc = await task.promise;

    const multi = await renderPdfPagesToImages({
      doc,
      name: "two-pages.pdf",
      pages: [1, 2],
      format: "png",
      scale: 2
    });
    assert.equal(multi.multiFile, true);
    assert.equal(multi.name, "two-pages - images.zip");
    assert.equal(multi.pageCount, 2);
    assert.ok(multi.size > 0);
    assert.ok(stub.createdCanvases.every((c) => c.width === 0 && c.height === 0));

    const single = await renderPdfPagesToImages({
      doc,
      name: "two-pages.pdf",
      pages: [1],
      format: "jpeg",
      quality: 80,
      scale: 1
    });
    assert.equal(single.multiFile, false);
    assert.equal(single.name, "two-pages - page 1.jpg");
    assert.equal(single.pageCount, 1);

    await task.destroy();
  } finally {
    stub.restore();
  }
});

test("renderPdfPagesToImages exports range 1-5 on a 200-page PDF and supports cancellation", async () => {
  const stub = installCanvasStub();
  try {
    const pdfBytes = await makeFakePdfBytes(200);
    const task = pdfjsLib.getDocument({ data: pdfBytes });
    const doc = await task.promise;

    const { pages } = parsePdfToImageRange("1-5", doc.numPages);
    const progress = [];
    const result = await renderPdfPagesToImages({
      doc,
      name: "big-200.pdf",
      pages,
      format: "jpeg",
      quality: 85,
      scale: 2,
      onProgress: (p) => progress.push(p)
    });
    assert.equal(result.pageCount, 5);
    assert.equal(result.multiFile, true);
    assert.equal(progress.length, 5);
    assert.deepEqual(progress.at(-1), { done: 5, total: 5 });

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      renderPdfPagesToImages({ doc, name: "big-200.pdf", pages, signal: controller.signal }),
      (err) => err?.name === "AbortError"
    );

    await task.destroy();
  } finally {
    stub.restore();
  }
});

test("renderPdfPagesToImages works on password-protected PDF fixture", async () => {
  const stub = installCanvasStub();
  try {
    const data = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
    const task = pdfjsLib.getDocument({ data });
    task.onPassword = (updatePassword) => updatePassword("secret123");
    const doc = await task.promise;

    const result = await renderPdfPagesToImages({
      doc,
      name: "password-protected.pdf",
      pages: [1, 2],
      format: "png",
      scale: 1
    });
    assert.equal(result.pageCount, 2);
    assert.equal(result.multiFile, true);
    assert.ok(result.size > 0);

    await task.destroy();
  } finally {
    stub.restore();
  }
});
