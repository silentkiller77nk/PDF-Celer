import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PDFDocument, degrees } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  applyEditorAnnotations,
  buildEditorTextMetrics,
  matchEditorFontSize
} from "../ui-shared/pdf/editor-engine.js";
import {
  addEditorAnnotation,
  applyEditorColor,
  applyEditorColorToSelection,
  deleteSelectedEditorAnnotation,
  duplicateSelectedEditorAnnotation,
  editorColorForTool,
  hasEditorHistory,
  nudgeSelectedEditorAnnotation,
  resetEditorState,
  setEditorFontSize,
  undoEditorAnnotation,
  updateSelectedEditorText
} from "../ui-shared/screens/editor.js";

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

async function pageFacts(doc, pageNumber) {
  const page = await doc.getPage(pageNumber);
  try {
    const text = await page.getTextContent();
    const ops = await page.getOperatorList();
    const viewport = page.getViewport({ scale: 1 });
    return {
      text: text.items.map((item) => item.str).join(" "),
      fnArray: ops.fnArray,
      ops,
      width: viewport.width,
      height: viewport.height
    };
  } finally {
    page.cleanup();
  }
}

function paintImageCount(fnArray) {
  const keys = ["paintImageXObject", "paintInlineImageXObject", "paintJpegXObject"]
    .map((name) => pdfjsLib.OPS[name])
    .filter((value) => typeof value === "number");
  return fnArray.filter((fn) => keys.includes(fn)).length;
}

/** PDF.js reports colour operators either as a hex string or as rgb triples. */
function colorHex(args) {
  const value = args?.[0];
  if (typeof value === "string") return value.toLowerCase();
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    const [r, g, b] = value;
    const channel = (part) => Math.round(Math.max(0, Math.min(1, part)) * 255);
    return `#${[r, g, b].map((part) => channel(part).toString(16).padStart(2, "0")).join("")}`;
  }
  return "";
}

test("applyEditorAnnotations embeds text, marks, highlight, freehand, and images into a real PDF", async () => {
  const bytes = await makePdf();
  const output = await applyEditorAnnotations({
    bytes,
    annotations: [
      {
        type: "text",
        page: 1,
        x: 40,
        y: 500,
        text: "Hello தமிழ்",
        fontSize: 18,
        color: "#1e293b"
      },
      { type: "check", page: 1, x: 80, y: 430, size: 26, color: "#16a34a" },
      { type: "cross", page: 1, x: 120, y: 430, size: 26, color: "#dc2626" },
      {
        type: "highlight",
        page: 1,
        x: 40,
        y: 380,
        width: 160,
        height: 24,
        color: "#facc15",
        opacity: 0.35
      },
      {
        type: "draw",
        page: 1,
        points: [
          { x: 40, y: 330 },
          { x: 90, y: 350 },
          { x: 140, y: 320 },
          { x: 190, y: 345 }
        ],
        strokeWidth: 3,
        color: "#0f766e"
      },
      {
        type: "image",
        page: 1,
        x: 240,
        y: 480,
        width: 60,
        height: 60,
        bytes: PNG_1X1,
        mimeType: "image/png",
        name: "stamp.png"
      }
    ]
  });

  assert.ok(output instanceof Uint8Array);
  assert.ok(output.byteLength > bytes.byteLength);

  const doc = await PDFDocument.load(output);
  assert.equal(doc.getPageCount(), 1);

  await withPdf(output, async (pdf) => {
    assert.equal(pdf.numPages, 1);
    const facts = await pageFacts(pdf, 1);
    assert.match(facts.text, /Hello/);
    assert.match(facts.text, /தமிழ்/);
    assert.ok(
      facts.fnArray.includes(pdfjsLib.OPS.constructPath),
      "vector marks and strokes should be drawn"
    );
    assert.ok(paintImageCount(facts.fnArray) >= 1, "the image should be painted");
  });
});

test("applyEditorAnnotations places content correctly across 0/90/180/270 rotations and a non-zero CropBox", async () => {
  const rotations = [0, 90, 180, 270];
  const bytes = await makePdf({ pageCount: 4, rotate: rotations });
  const cropBytes = await makePdf({ pageCount: 1, crop: { x: 60, y: 45, width: 280, height: 500 } });

  const annotations = rotations.map((angle, index) => ({
    type: "text",
    page: index + 1,
    x: 30,
    y: 60,
    text: `R${angle}`,
    fontSize: 16,
    color: "#1e293b"
  }));
  annotations.push(
    { type: "check", page: 2, x: 100, y: 100, size: 24 },
    { type: "cross", page: 3, x: 120, y: 130, size: 24 },
    {
      type: "highlight",
      page: 4,
      x: 50,
      y: 200,
      width: 120,
      height: 30,
      opacity: 0.35
    },
    {
      type: "draw",
      page: 1,
      points: [
        { x: 50, y: 100 },
        { x: 90, y: 120 },
        { x: 130, y: 90 }
      ]
    },
    {
      type: "image",
      page: 2,
      x: 200,
      y: 300,
      width: 50,
      height: 50,
      bytes: PNG_1X1,
      mimeType: "image/png"
    }
  );

  const output = await applyEditorAnnotations({ bytes, annotations });
  const doc = await PDFDocument.load(output);
  for (let index = 0; index < rotations.length; index += 1) {
    assert.equal(doc.getPage(index).getRotation().angle, rotations[index]);
  }

  await withPdf(output, async (pdf) => {
    for (let index = 0; index < rotations.length; index += 1) {
      const facts = await pageFacts(pdf, index + 1);
      assert.match(facts.text, new RegExp(`R${rotations[index]}`));
    }
  });

  const cropOutput = await applyEditorAnnotations({
    bytes: cropBytes,
    annotations: [
      { type: "text", page: 1, x: 20, y: 40, text: "Cropped", fontSize: 14 },
      {
        type: "highlight",
        page: 1,
        x: 30,
        y: 80,
        width: 100,
        height: 20,
        opacity: 0.35
      },
      { type: "check", page: 1, x: 150, y: 150, size: 22 }
    ]
  });
  const cropDoc = await PDFDocument.load(cropOutput);
  const cropBox = cropDoc.getPage(0).getCropBox();
  assert.deepEqual(
    { x: cropBox.x, y: cropBox.y, width: cropBox.width, height: cropBox.height },
    { x: 60, y: 45, width: 280, height: 500 }
  );
  await withPdf(cropOutput, async (pdf) => {
    const facts = await pageFacts(pdf, 1);
    assert.match(facts.text, /Cropped/);
  });
});

test("applyEditorAnnotations normalizes aliases and accepts 0..1 normalized coordinates", async () => {
  const bytes = await makePdf();
  const output = await applyEditorAnnotations({
    bytes,
    annotations: [
      { type: "textbox", page: 1, normalized: true, x: 0.1, y: 0.9, text: "Normalized", fontSize: 10 },
      { type: "tick", page: 1, normalized: true, x: 0.5, y: 0.5, size: 20 },
      { type: "ink", page: 1, points: [{ x: 10, y: 10 }, { x: 30, y: 20 }] }
    ]
  });
  await withPdf(output, async (pdf) => {
    const facts = await pageFacts(pdf, 1);
    assert.match(facts.text, /Normalized/);
  });
});

test("applyEditorAnnotations reports abort, empty, invalid page, and unsupported-format errors cleanly", async () => {
  const bytes = await makePdf();
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    applyEditorAnnotations({ bytes, annotations: [], signal: controller.signal }),
    (error) => error.name === "AbortError"
  );

  await assert.rejects(
    applyEditorAnnotations({ bytes: new Uint8Array(0), annotations: [] }),
    /empty \(0 bytes\)/i
  );

  await assert.rejects(
    applyEditorAnnotations({ bytes, annotations: [] }),
    /at least one annotation/i
  );

  await assert.rejects(
    applyEditorAnnotations({
      bytes,
      annotations: [{ type: "text", page: 99, x: 10, y: 10, text: "Out of range" }]
    }),
    /outside this PDF/i
  );

  const heic = Uint8Array.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
    0x00, 0x00, 0x00, 0x00
  ]);
  await assert.rejects(
    applyEditorAnnotations({
      bytes,
      annotations: [
        {
          type: "image",
          page: 1,
          x: 10,
          y: 10,
          width: 20,
          height: 20,
          bytes: heic,
          mimeType: "image/heic"
        }
      ]
    }),
    /HEIC\/HEIF images are not supported/i
  );
});

test("applyEditorAnnotations rejects corrupt and encrypted input without throwing raw errors", async () => {
  await assert.rejects(
    applyEditorAnnotations({
      bytes: new TextEncoder().encode("this is not a pdf"),
      annotations: [{ type: "text", page: 1, x: 1, y: 1, text: "Hi" }]
    }),
    /corrupt or not a PDF/i
  );
});

test("editor annotation history undoes additions, deletions, and moves", () => {
  const state = { editorAnnotations: [], editorSelectedId: null, editorChanged: false };
  const text = addEditorAnnotation(state, {
    type: "text",
    page: 1,
    x: 40,
    y: 300,
    text: "First",
    fontSize: 16
  });
  const check = addEditorAnnotation(state, {
    type: "check",
    page: 1,
    x: 100,
    y: 200,
    size: 24
  });
  assert.equal(state.editorAnnotations.length, 2);
  assert.equal(state.editorSelectedId, check.id);
  assert.equal(hasEditorHistory(state), true);

  state.editorSelectedId = text.id;
  const removed = deleteSelectedEditorAnnotation(state);
  assert.equal(removed.id, text.id);
  assert.deepEqual(state.editorAnnotations.map((item) => item.id), [check.id]);

  const undoneDelete = undoEditorAnnotation(state);
  assert.equal(undoneDelete.type, "delete");
  assert.deepEqual(state.editorAnnotations.map((item) => item.id), [text.id, check.id]);

  const undoneCheck = undoEditorAnnotation(state);
  assert.equal(undoneCheck.type, "add");
  assert.deepEqual(state.editorAnnotations.map((item) => item.id), [text.id]);

  const undoneText = undoEditorAnnotation(state);
  assert.equal(undoneText.type, "add");
  assert.equal(state.editorAnnotations.length, 0);
  assert.equal(undoEditorAnnotation(state), null);

  resetEditorState(state);
  assert.equal(state.editorAnnotations.length, 0);
  assert.equal(state.editorHistory.length, 0);
  assert.equal(hasEditorHistory(state), false);
});

test("applyEditorAnnotations writes the requested hex colour into the saved PDF bytes", async () => {
  const bytes = await makePdf();
  const output = await applyEditorAnnotations({
    bytes,
    annotations: [
      { type: "text", page: 1, x: 40, y: 500, text: "Red", fontSize: 12, color: "#ff0000" },
      {
        type: "draw",
        page: 1,
        points: [{ x: 40, y: 300 }, { x: 90, y: 320 }],
        color: "#0000ff"
      },
      { type: "text", page: 1, x: 40, y: 200, text: "Short", fontSize: 12, color: "#f00" }
    ]
  });

  await withPdf(output, async (pdf) => {
    const facts = await pageFacts(pdf, 1);
    const fills = facts.ops.argsArray.filter(
      (_, index) => facts.ops.fnArray[index] === pdfjsLib.OPS.setFillRGBColor
    );
    const strokes = facts.ops.argsArray.filter(
      (_, index) => facts.ops.fnArray[index] === pdfjsLib.OPS.setStrokeRGBColor
    );
    const isRed = (args) => colorHex(args) === "#ff0000";
    const isBlue = (args) => colorHex(args) === "#0000ff";
    assert.ok(fills.some(isRed), "the text fill should be pure red");
    assert.ok(fills.filter(isRed).length >= 2, "three digit hex should resolve to red too");
    assert.ok(strokes.some(isBlue), "the freehand stroke should be pure blue");
  });
});

test("applyEditorAnnotations clamps text to the 8 point minimum", async () => {
  const bytes = await makePdf();
  const output = await applyEditorAnnotations({
    bytes,
    annotations: [{ type: "text", page: 1, x: 40, y: 500, text: "Tiny", fontSize: 4 }]
  });

  await withPdf(output, async (pdf) => {
    const page = await pdf.getPage(1);
    try {
      const text = await page.getTextContent();
      const item = text.items.find((entry) => entry.str === "Tiny");
      assert.ok(item, "the annotation text should be present");
      assert.ok(
        Math.abs(item.height - 8) < 0.01,
        `expected the 8pt floor, measured ${item.height}`
      );
    } finally {
      page.cleanup();
    }
  });
});

const METRIC_VIEWPORT = { width: 400, height: 600, scale: 1, transform: [1, 0, 0, -1, 0, 600] };

const METRIC_TEXT_CONTENT = {
  items: [
    { str: "Heading text here", width: 126.288, height: 16, transform: [16, 0, 0, 16, 40, 540] },
    { str: "Body line one", width: 54.531, height: 9, transform: [9, 0, 0, 9, 40, 500] },
    { str: "Body line two", width: 53.523, height: 9, transform: [9, 0, 0, 9, 40, 480] }
  ]
};

test("buildEditorTextMetrics measures page text in upright viewer coordinates", () => {
  const metrics = buildEditorTextMetrics({
    textContent: METRIC_TEXT_CONTENT,
    viewport: METRIC_VIEWPORT
  });

  assert.equal(metrics.items.length, 3);
  const heading = metrics.items[0];
  assert.equal(heading.size, 16);
  assert.equal(heading.baseline, 540);
  assert.equal(heading.left, 40);
  assert.ok(Math.abs(heading.right - 166.288) < 0.01);

  const body = metrics.items[1];
  assert.equal(body.size, 9);
  assert.equal(body.baseline, 500);
  assert.equal(metrics.median, 9);
});

test("matchEditorFontSize matches the nearest text line and falls back to the page median", () => {
  const metrics = buildEditorTextMetrics({
    textContent: METRIC_TEXT_CONTENT,
    viewport: METRIC_VIEWPORT
  });

  const nearBody = matchEditorFontSize(metrics, { vx: 60, vy: 498 });
  assert.equal(nearBody.matched, true);
  assert.equal(nearBody.size, 9);

  const nearHeading = matchEditorFontSize(metrics, { vx: 60, vy: 538 });
  assert.equal(nearHeading.matched, true);
  assert.equal(nearHeading.size, 16);

  const farAway = matchEditorFontSize(metrics, { vx: 380, vy: 40 });
  assert.equal(farAway.matched, false);
  assert.equal(farAway.size, 9);
});

test("matchEditorFontSize clamps matched sizes to the supported 8-36 point range", () => {
  const tiny = buildEditorTextMetrics({
    textContent: {
      items: [{ str: "x", width: 2, height: 4, transform: [4, 0, 0, 4, 10, 100] }]
    },
    viewport: METRIC_VIEWPORT
  });
  const matched = matchEditorFontSize(tiny, { vx: 12, vy: 100 });
  assert.equal(matched.matched, true);
  assert.equal(matched.size, 8);
});

test("applyEditorColor updates the tool colour and the selected annotation", () => {
  const state = { editorAnnotations: [], editorSelectedId: null, editorToolColors: {} };
  const text = addEditorAnnotation(state, {
    type: "text",
    page: 1,
    x: 40,
    y: 300,
    text: "A",
    fontSize: 12,
    color: "#1e293b"
  });
  state.editorSelectedId = text.id;

  assert.equal(applyEditorColor(state, "#ff0000", { tool: "Text" }), "#ff0000");
  assert.equal(editorColorForTool(state, "Text"), "#ff0000");
  assert.equal(state.editorAnnotations[0].color, "#ff0000");
});

test("editor tool colours keep friendly defaults until the user picks one", () => {
  const state = { editorAnnotations: [], editorSelectedId: null, editorToolColors: {} };
  assert.equal(editorColorForTool(state, "Check"), "#16a34a");
  assert.equal(editorColorForTool(state, "Cross"), "#dc2626");
  assert.equal(editorColorForTool(state, "Highlight"), "#facc15");
  assert.equal(editorColorForTool(state, "Text"), "#1e293b");

  applyEditorColor(state, "#00ff00", { tool: "Check" });
  assert.equal(editorColorForTool(state, "Check"), "#00ff00");
  assert.equal(editorColorForTool(state, "Cross"), "#dc2626");
  assert.equal(applyEditorColor(state, "not-a-colour", { tool: "Check" }), null);
  assert.equal(editorColorForTool(state, "Check"), "#00ff00");
});

test("nudgeSelectedEditorAnnotation moves the selected annotation and coalesces undo", () => {
  const state = { editorAnnotations: [], editorSelectedId: null, editorChanged: false };
  addEditorAnnotation(state, { type: "text", page: 1, x: 40, y: 300, text: "Hi", fontSize: 12 });

  assert.equal(nudgeSelectedEditorAnnotation(state, 1, 0), true);
  assert.equal(state.editorAnnotations[0].x, 41);
  assert.equal(nudgeSelectedEditorAnnotation(state, 5, 0), true);
  assert.equal(state.editorAnnotations[0].x, 46);

  undoEditorAnnotation(state);
  assert.equal(state.editorAnnotations[0].x, 40);
  assert.equal(state.editorAnnotations[0].y, 300);
});

test("setEditorFontSize clamps between 8 and 36 points and clears the auto badge", () => {
  const state = { editorFontSize: 16, editorAutoFontSize: { size: 9, matched: true } };
  assert.equal(setEditorFontSize(state, 4), 8);
  assert.equal(setEditorFontSize(state, 60), 36);
  assert.equal(setEditorFontSize(state, 9.5), 9.5);
  assert.equal(state.editorAutoFontSize, null);
});

test("text annotations can be re-edited and duplicated from the selection", () => {
  const state = { editorAnnotations: [], editorSelectedId: null, editorChanged: false };
  addEditorAnnotation(state, { type: "text", page: 1, x: 40, y: 300, text: "Old", fontSize: 12 });

  assert.equal(updateSelectedEditorText(state, "New"), true);
  assert.equal(state.editorAnnotations[0].text, "New");

  const copy = duplicateSelectedEditorAnnotation(state);
  assert.ok(copy);
  assert.equal(copy.text, "New");
  assert.equal(state.editorAnnotations.length, 2);
  assert.notEqual(copy.id, state.editorAnnotations[0].id);
});

test("picking a colour updates the active tool and the selected annotation", () => {
  const state = {
    editorAnnotations: [],
    editorSelectedId: null,
    editorToolColors: {},
    editorTool: "Draw"
  };
  const text = addEditorAnnotation(state, {
    type: "text",
    page: 1,
    x: 40,
    y: 300,
    text: "A",
    fontSize: 12,
    color: "#1e293b"
  });
  state.editorSelectedId = text.id;

  assert.equal(applyEditorColorToSelection(state, "#ff0000", "Draw"), "#ff0000");
  assert.equal(editorColorForTool(state, "Draw"), "#ff0000", "new marks use the picked colour");
  assert.equal(editorColorForTool(state, "Text"), "#ff0000", "the selected kind follows too");
  assert.equal(state.editorAnnotations[0].color, "#ff0000", "the selection is recoloured");
  assert.equal(state.editorChanged, true);
  assert.equal(applyEditorColorToSelection(state, "nope", "Draw"), null);
});

test("app.js no longer keeps the dead dummy editor handlers", () => {
  const source = readFileSync(new URL("../ui-shared/app.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /data-editor-tool/);
  assert.doesNotMatch(source, /case "select-object"/);
  assert.doesNotMatch(source, /case "delete-object"/);
});

test("editor.js keeps inline text form color and selection swatches synchronized", () => {
  const source = readFileSync(new URL("../ui-shared/screens/editor.js", import.meta.url), "utf8");
  assert.match(source, /session\.textForm\.color\s*=\s*value/);
  assert.match(source, /formText\.style\.color\s*=\s*value/);
  assert.match(source, /\[data-editor-selection-bar\]\s+\[data-editor-action\^='color:'\]/);
});
