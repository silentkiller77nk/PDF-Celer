import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, PDFHexString, PDFName, degrees } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { COMMENT_COLORS, addPdfComments } from "../ui-shared/pdf/comments.js";
import { createPdfFromText } from "../ui-shared/pdf/text-to-pdf.js";

function closeTo(actual, expected, tolerance = 0.01) {
  return Math.abs(actual - expected) < tolerance;
}

async function makePdf(pageCount, { width = 612, height = 792, rotations = [] } = {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([width, height]);
    if (rotations[i]) page.setRotation(degrees(rotations[i]));
  }
  return new Uint8Array(await doc.save());
}

async function annotationDicts(pdfBytes, pageIndex = 0) {
  const doc = await PDFDocument.load(pdfBytes);
  const annots = doc.getPage(pageIndex).node.Annots();
  if (!annots) return [];
  return Array.from({ length: annots.size() }, (_, index) => doc.context.lookup(annots.get(index)));
}

function dictText(dict, key) {
  const value = dict.lookup(PDFName.of(key));
  assert.ok(value, `expected ${key} to exist`);
  return value.decodeText();
}

function dictRect(dict) {
  return dict.lookup(PDFName.of("Rect")).asRectangle();
}

async function readPage(pdfBytes, pageNumber = 1) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(pageNumber);
    const annotations = await page.getAnnotations();
    const content = await page.getTextContent();
    const viewport = page.getViewport({ scale: 1 });
    page.cleanup();
    return {
      numPages: doc.numPages,
      viewport,
      text: content.items.map((item) => item.str).join(""),
      annotations
    };
  } finally {
    await task.destroy().catch(() => {});
  }
}

test("comment colors are the fixed sticky-note palette", () => {
  assert.deepEqual({ ...COMMENT_COLORS }, {
    yellow: "#FACC15",
    blue: "#60A5FA",
    green: "#4ADE80",
    red: "#F87171"
  });
});

test("addPdfComments writes spec-compliant Text annotations into the page Annots array", async () => {
  const bytes = await makePdf(2);
  const result = await addPdfComments({
    bytes,
    comments: [
      {
        page: 1,
        x: 0.25,
        y: 0.75,
        text: "First note",
        author: "Ada",
        color: COMMENT_COLORS.blue
      },
      {
        page: 2,
        x: 0.5,
        y: 0.5,
        text: "Second note",
        author: "Grace",
        color: COMMENT_COLORS.red
      }
    ]
  });

  assert.equal(result.pageCount, 2);
  assert.equal(result.commentCount, 2);

  const pageOne = await annotationDicts(result.bytes, 0);
  assert.equal(pageOne.length, 1);
  const dict = pageOne[0];
  assert.equal(dict.get(PDFName.of("Type")).toString(), "/Annot");
  assert.equal(dict.get(PDFName.of("Subtype")).toString(), "/Text");
  assert.equal(dict.get(PDFName.of("Name")).toString(), "/Comment");
  assert.equal(dict.get(PDFName.of("F")).toString(), "4");
  assert.equal(dict.get(PDFName.of("Open")).toString(), "false");
  assert.equal(dictText(dict, "Contents"), "First note");
  assert.equal(dictText(dict, "T"), "Ada");

  const colorArray = dict.lookup(PDFName.of("C")).asArray();
  assert.equal(colorArray.length, 3);
  const color = colorArray.map((value) => Math.round(value.asNumber() * 255));
  assert.deepEqual(color, [96, 165, 250]);

  const rect = dictRect(dict);
  assert.ok(closeTo(rect.width, 20));
  assert.ok(closeTo(rect.height, 20));
  assert.ok(closeTo(rect.x, 0.25 * 612 - 10));
  assert.ok(closeTo(rect.y, 0.75 * 792 - 10));

  const pageTwo = await annotationDicts(result.bytes, 1);
  assert.equal(pageTwo.length, 1);
  assert.equal(dictText(pageTwo[0], "Contents"), "Second note");
});

test("PDF.js reads the added notes back with contents, author, icon, flags, and color", async () => {
  const bytes = await makePdf(1);
  const result = await addPdfComments({
    bytes,
    comments: [
      { page: 1, x: 0.2, y: 0.8, text: "Read me", author: "Tamil அமைப்பு", color: COMMENT_COLORS.green },
      { page: 1, x: 0.8, y: 0.2, text: "Me too", author: "Second", color: COMMENT_COLORS.yellow }
    ]
  });

  const page = await readPage(result.bytes);
  const notes = page.annotations.filter((annotation) => annotation.subtype === "Text");
  assert.equal(notes.length, 2);

  const first = notes.find((annotation) => annotation.contentsObj.str === "Read me");
  assert.ok(first, "expected the first note to be readable");
  assert.equal(first.titleObj.str, "Tamil அமைப்பு");
  assert.equal(first.name, "Comment");
  assert.equal(first.annotationFlags, 4);
  assert.deepEqual(Array.from(first.color), [74, 222, 128]);

  const second = notes.find((annotation) => annotation.contentsObj.str === "Me too");
  assert.ok(second, "expected the second note to be readable");
  assert.equal(second.titleObj.str, "Second");
  assert.deepEqual(Array.from(second.color), [250, 204, 21]);
});

test("comments keep page text and existing annotations intact", async () => {
  const source = await createPdfFromText({
    text: "Original body text survives comments",
    pageSize: "letter",
    fontSize: 20,
    margin: "normal",
    title: "Comments"
  });
  const doc = await PDFDocument.load(source.bytes);
  const page = doc.getPage(0);
  const existing = doc.context.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: [80, 80, 100, 100],
    Contents: PDFHexString.fromText("Existing note"),
    T: PDFHexString.fromText("Original Author"),
    C: [1, 0, 0],
    Name: "Comment",
    F: 4,
    Open: false,
    P: page.ref
  });
  page.node.addAnnot(doc.context.register(existing));
  const bytes = new Uint8Array(await doc.save());

  const result = await addPdfComments({
    bytes,
    comments: [{ page: 1, x: 0.5, y: 0.5, text: "New note", author: "New Author", color: COMMENT_COLORS.yellow }]
  });

  const dicts = await annotationDicts(result.bytes, 0);
  assert.equal(dicts.length, 2);
  assert.deepEqual(dicts.map((dict) => dictText(dict, "Contents")).sort(), ["Existing note", "New note"]);

  const pageRead = await readPage(result.bytes);
  assert.match(pageRead.text, /Original body text survives comments/);
  const contents = pageRead.annotations.map((annotation) => annotation.contentsObj.str).sort();
  assert.deepEqual(contents, ["Existing note", "New note"]);
});

test("normalized fractions and viewer points both map to sticky-note rectangles", async () => {
  const bytes = await makePdf(1);
  const result = await addPdfComments({
    bytes,
    comments: [
      { page: 1, x: 0, y: 0, text: "Normalized bottom left", author: "A", color: COMMENT_COLORS.yellow },
      { page: 1, x: 606, y: 786, text: "Points top right", author: "B", color: COMMENT_COLORS.red }
    ]
  });

  const [first, second] = await annotationDicts(result.bytes, 0);
  const firstRect = dictRect(first);
  assert.ok(closeTo(firstRect.x, 0));
  assert.ok(closeTo(firstRect.y, 0));
  assert.ok(closeTo(firstRect.width, 20));
  assert.ok(closeTo(firstRect.height, 20));

  const secondRect = dictRect(second);
  // 606/786 would leave the icon outside the page, so the centre is clamped
  // to (602, 782) and the rectangle ends exactly on the top-right corner.
  assert.ok(closeTo(secondRect.x, 592));
  assert.ok(closeTo(secondRect.y, 772));
  assert.ok(closeTo(secondRect.width, 20));
  assert.ok(closeTo(secondRect.height, 20));
});

test("rotated pages keep comment annotations inside the page box", async () => {
  const bytes = await makePdf(1, { rotations: [90] });
  const result = await addPdfComments({
    bytes,
    comments: [{ page: 1, x: 0.05, y: 0.95, text: "Rotated corner", author: "A", color: COMMENT_COLORS.green }]
  });

  const [dict] = await annotationDicts(result.bytes, 0);
  const rect = dictRect(dict);
  assert.ok(rect.x >= 0 && rect.y >= 0);
  assert.ok(rect.x + rect.width <= 612);
  assert.ok(rect.y + rect.height <= 792);

  const out = await PDFDocument.load(result.bytes);
  assert.equal(((out.getPage(0).getRotation().angle % 360) + 360) % 360, 90);
});

test("comments validate pages, text, positions, and non-empty input", async () => {
  const bytes = await makePdf(2);
  await assert.rejects(addPdfComments({ bytes, comments: [] }), {
    message: "Add at least one comment before saving."
  });
  await assert.rejects(
    addPdfComments({ bytes, comments: [{ page: 1, x: 0.5, y: 0.5, text: "   " }] }),
    { message: "Add text to every comment." }
  );
  await assert.rejects(
    addPdfComments({ bytes, comments: [{ page: 3, x: 0.5, y: 0.5, text: "Wrong page" }] }),
    /page that does not exist/i
  );
  await assert.rejects(
    addPdfComments({ bytes, comments: [{ page: 1, x: "left", y: 0.5, text: "Bad point" }] }),
    { message: "Comment position is invalid." }
  );
});

test("comments report progress and honor an aborted signal", async () => {
  const bytes = await makePdf(2);
  const progress = [];
  await addPdfComments({
    bytes,
    comments: [
      { page: 1, x: 0.5, y: 0.5, text: "One", author: "A", color: COMMENT_COLORS.yellow },
      { page: 2, x: 0.5, y: 0.5, text: "Two", author: "B", color: COMMENT_COLORS.blue }
    ],
    onProgress: (event) => progress.push(event)
  });
  assert.deepEqual(progress, [{ done: 1, total: 2 }, { done: 2, total: 2 }]);

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    addPdfComments({
      bytes,
      comments: [{ page: 1, x: 0.5, y: 0.5, text: "Aborted" }],
      signal: preAborted.signal
    }),
    (error) => error.name === "AbortError"
  );

  const midway = new AbortController();
  await assert.rejects(
    addPdfComments({
      bytes,
      comments: [
        { page: 1, x: 0.5, y: 0.5, text: "One" },
        { page: 2, x: 0.5, y: 0.5, text: "Two" }
      ],
      signal: midway.signal,
      onProgress: ({ done }) => {
        if (done >= 1) midway.abort();
      }
    }),
    (error) => error.name === "AbortError"
  );
});

test("comments give clean errors for empty, corrupt, and encrypted files", async () => {
  const comments = [{ page: 1, x: 0.5, y: 0.5, text: "Hello" }];
  await assert.rejects(addPdfComments({ bytes: new Uint8Array(0), comments }), {
    message: "This file is empty (0 bytes)."
  });
  await assert.rejects(addPdfComments({ bytes: new TextEncoder().encode("not a pdf"), comments }), {
    message: "This file is corrupt or not a PDF."
  });
  const encrypted = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  await assert.rejects(addPdfComments({ bytes: encrypted, comments }), {
    message: "Encrypted PDFs are not supported yet."
  });
});
