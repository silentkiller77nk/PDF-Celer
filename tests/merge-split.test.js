import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { inspectPdfBytes } from "../ui-shared/pdf/inspect.js";
import { mergePdfs } from "../ui-shared/pdf/merge.js";
import { everyPageRanges, parsePageRanges, splitPdf } from "../ui-shared/pdf/split.js";
import { crc32, createZip } from "../ui-shared/pdf/zip.js";

const encryptedFixture = new URL("./fixtures/password-protected.pdf", import.meta.url);
const corruptBytes = new TextEncoder().encode("This is not a PDF file.");

async function makePdf(pages) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  pages.forEach(({ width, height }, index) => {
    const page = document.addPage([width, height]);
    page.drawText(`Page ${index + 1}`, { x: 24, y: height - 48, size: 16, font, color: rgb(0.1, 0.1, 0.1) });
  });
  return new Uint8Array(await document.save());
}

async function pageSizes(bytes) {
  const document = await PDFDocument.load(bytes);
  return document.getPages().map((page) => {
    const { width, height } = page.getSize();
    return [Math.round(width), Math.round(height)];
  });
}

async function encryptedBytes() {
  return new Uint8Array(await readFile(encryptedFixture));
}

test("inspection classifies ready, corrupt, and encrypted PDFs", async () => {
  const ready = await inspectPdfBytes(await makePdf([{ width: 300, height: 400 }]));
  assert.equal(ready.status, "ready");
  assert.equal(ready.pages, 1);

  const corrupt = await inspectPdfBytes(corruptBytes);
  assert.equal(corrupt.status, "corrupt");

  const encrypted = await inspectPdfBytes(await encryptedBytes());
  assert.equal(encrypted.status, "encrypted");
  assert.match(encrypted.error, /not supported/i);
});

test("merge copies every page from every PDF in file order", async () => {
  const first = await makePdf([{ width: 300, height: 400 }, { width: 300, height: 400 }]);
  const second = await makePdf([{ width: 500, height: 600 }, { width: 500, height: 600 }, { width: 500, height: 600 }]);

  const result = await mergePdfs([
    { name: "first.pdf", bytes: first },
    { name: "second.pdf", bytes: second }
  ]);

  assert.equal(result.pageCount, 5);
  assert.equal(result.mergedFiles, 2);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(await pageSizes(result.bytes), [
    [300, 400], [300, 400],
    [500, 600], [500, 600], [500, 600]
  ]);
});

test("merge skips corrupt and encrypted files and continues", async () => {
  const valid = await makePdf([{ width: 320, height: 440 }, { width: 320, height: 440 }]);
  const result = await mergePdfs([
    { name: "valid.pdf", bytes: valid },
    { name: "broken.pdf", bytes: corruptBytes },
    { name: "locked.pdf", bytes: await encryptedBytes() }
  ]);

  assert.equal(result.pageCount, 2);
  assert.equal(result.mergedFiles, 1);
  assert.deepEqual(result.failures.map((failure) => failure.name), ["broken.pdf", "locked.pdf"]);
  assert.deepEqual(result.failures.map((failure) => failure.reason), ["corrupt", "encrypted"]);
  assert.match(result.failures[1].message, /not supported/i);
  assert.deepEqual(await pageSizes(result.bytes), [[320, 440], [320, 440]]);
});

test("merge throws when no input is usable", async () => {
  await assert.rejects(
    mergePdfs([{ name: "locked.pdf", bytes: await encryptedBytes() }]),
    (error) => {
      assert.match(error.message, /None of the selected PDFs/);
      assert.equal(error.failures.length, 1);
      return true;
    }
  );
});

test("page range parser accepts lists and rejects invalid input", () => {
  const parsed = parsePageRanges("1-3, 5, 7-9", 10);
  assert.deepEqual(parsed.ranges.map((range) => range.label), ["1-3", "5", "7-9"]);
  assert.deepEqual(parsed.ranges[0].indices, [0, 1, 2]);
  assert.deepEqual(parsed.ranges[1].indices, [4]);

  assert.match(parsePageRanges("", 10).error, /Enter a page range/);
  assert.match(parsePageRanges("abc", 10).error, /not a valid page range/);
  assert.match(parsePageRanges("0", 10).error, /start at 1/);
  assert.match(parsePageRanges("5-3", 10).error, /reversed/);
  assert.match(parsePageRanges("11", 10).error, /10 pages/);
  assert.match(parsePageRanges("1-3,", 10).error, /empty entry/);

  assert.equal(everyPageRanges(10).length, 10);
});

test("split by range creates one output per range", async () => {
  const source = await makePdf(Array.from({ length: 10 }, (_, index) => ({
    width: 400 + index,
    height: 520
  })));
  const { ranges } = parsePageRanges("1-3,5,7-9", 10);
  const { outputs, pageCount } = await splitPdf({ bytes: source, name: "Book.pdf", ranges });

  assert.equal(pageCount, 10);
  assert.equal(outputs.length, 3);
  assert.deepEqual(outputs.map((output) => output.pageCount), [3, 1, 3]);
  assert.deepEqual(outputs.map((output) => output.name), [
    "Book - pages 1-3.pdf",
    "Book - page 5.pdf",
    "Book - pages 7-9.pdf"
  ]);
  assert.deepEqual(await pageSizes(outputs[0].bytes), [[400, 520], [401, 520], [402, 520]]);
  assert.deepEqual(await pageSizes(outputs[1].bytes), [[404, 520]]);
  assert.deepEqual(await pageSizes(outputs[2].bytes), [[406, 520], [407, 520], [408, 520]]);
});

test("split every page creates one single-page PDF per page", async () => {
  const source = await makePdf(Array.from({ length: 10 }, () => ({ width: 300, height: 400 })));
  const { outputs } = await splitPdf({
    bytes: source,
    name: "Ten pages.pdf",
    ranges: everyPageRanges(10)
  });

  assert.equal(outputs.length, 10);
  assert.ok(outputs.every((output) => output.pageCount === 1));
  assert.equal(outputs[0].name, "Ten pages - page 1.pdf");
  assert.equal(outputs[9].name, "Ten pages - page 10.pdf");
  for (const output of outputs) assert.deepEqual(await pageSizes(output.bytes), [[300, 400]]);
});

test("split produces a single output for a single range", async () => {
  const source = await makePdf(Array.from({ length: 10 }, () => ({ width: 360, height: 480 })));
  const { ranges } = parsePageRanges("2-4", 10);
  const { outputs } = await splitPdf({ bytes: source, name: "Single.pdf", ranges });
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].name, "Single - pages 2-4.pdf");
  assert.deepEqual(await pageSizes(outputs[0].bytes), [[360, 480], [360, 480], [360, 480]]);
});

function readStoredZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  assert.equal(view.getUint32(eocd, true), 0x06054B50);
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = [];

  for (let index = 0; index < count; index += 1) {
    assert.equal(view.getUint32(offset, true), 0x02014B50);
    const method = view.getUint16(offset + 10, true);
    const size = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));

    assert.equal(view.getUint32(localOffset, true), 0x04034B50);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    entries.push({ name, method, data: bytes.subarray(dataStart, dataStart + size) });

    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

test("store-only ZIP contains the expected names and bytes", () => {
  const first = new TextEncoder().encode("first payload");
  const second = new Uint8Array([0, 1, 2, 3, 250, 255]);
  const archive = createZip([
    { name: "a.pdf", data: first },
    { name: "b.bin", data: second }
  ]);

  assert.equal(crc32(first), 0x24D085D5);
  const entries = readStoredZip(archive);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map((entry) => entry.name), ["a.pdf", "b.bin"]);
  assert.ok(entries.every((entry) => entry.method === 0));
  assert.deepEqual([...entries[0].data], [...first]);
  assert.deepEqual([...entries[1].data], [...second]);
});

test("split rejects encrypted input", async () => {
  const { ranges } = parsePageRanges("1", 2);
  await assert.rejects(
    splitPdf({ bytes: await encryptedBytes(), name: "locked.pdf", ranges }),
    /Encrypted PDFs are not supported yet/
  );
});
