import { pdfFailureMessage } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { getPageViewerBox, parseHexColor, viewerToPdfPoint } from "./stamp.js";

export const COMMENT_COLORS = Object.freeze({
  yellow: "#FACC15",
  blue: "#60A5FA",
  green: "#4ADE80",
  red: "#F87171"
});

const ICON_HALF_SIZE = 10;

function assertNotAborted(signal) {
  signal?.throwIfAborted?.();
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// x/y are upright-viewer coordinates. Values in [0, 1] are treated as a
// fraction of the visible page (y measured up from the bottom edge); larger
// values are treated as viewer points.
function resolveViewerPoint(x, y, viewerWidth, viewerHeight) {
  const valueX = Number(x);
  const valueY = Number(y);
  if (!Number.isFinite(valueX) || !Number.isFinite(valueY)) {
    throw new Error("Comment position is invalid.");
  }
  const normalize = valueX >= 0 && valueX <= 1 && valueY >= 0 && valueY <= 1;
  const vx = clamp(normalize ? valueX * viewerWidth : valueX, 0, viewerWidth);
  const vy = clamp(normalize ? valueY * viewerHeight : valueY, 0, viewerHeight);
  const marginX = Math.min(ICON_HALF_SIZE, viewerWidth / 2);
  const marginY = Math.min(ICON_HALF_SIZE, viewerHeight / 2);
  return {
    vx: clamp(vx, marginX, viewerWidth - marginX),
    vy: clamp(vy, marginY, viewerHeight - marginY)
  };
}

export async function addPdfComments({ bytes, comments, signal, onProgress }) {
  if (!bytes || bytes.length === 0) throw new Error("This file is empty (0 bytes).");
  if (!Array.isArray(comments) || comments.length === 0) {
    throw new Error("Add at least one comment before saving.");
  }
  assertNotAborted(signal);

  const { PDFDocument, PDFHexString, rgb } = await loadPdfLib();
  assertNotAborted(signal);

  let pdfDoc = null;
  try {
    try {
      pdfDoc = await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (error) {
      if (signal?.aborted) signal.throwIfAborted();
      throw new Error(pdfFailureMessage(error));
    }
    assertNotAborted(signal);

    const pageCount = pdfDoc.getPageCount();
    if (pageCount < 1) throw new Error("The PDF contains no pages.");

    const prepared = comments.map((comment, index) => {
      const pageNumber = Number(comment?.page);
      if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pageCount) {
        throw new Error(`Comment ${index + 1} points to a page that does not exist.`);
      }
      const text = String(comment?.text ?? "").trim();
      if (!text) throw new Error("Add text to every comment.");
      const author = String(comment?.author ?? "").trim().slice(0, 120) || "You";
      const { viewerWidth, viewerHeight } = getPageViewerBox(pdfDoc.getPage(pageNumber - 1));
      const { vx, vy } = resolveViewerPoint(comment?.x, comment?.y, viewerWidth, viewerHeight);
      return {
        pageNumber,
        text,
        author,
        color: String(comment?.color ?? COMMENT_COLORS.yellow),
        vx,
        vy
      };
    });

    for (let i = 0; i < prepared.length; i += 1) {
      assertNotAborted(signal);
      const item = prepared[i];
      const page = pdfDoc.getPage(item.pageNumber - 1);
      const { box, rot } = getPageViewerBox(page);
      const point = viewerToPdfPoint(box, rot, item.vx, item.vy);
      const [red, green, blue] = parseHexColor(item.color, (r, g, b) => [r, g, b]);
      const color = rgb(red, green, blue);

      const annotation = pdfDoc.context.obj({
        Type: "Annot",
        Subtype: "Text",
        Rect: [
          point.x - ICON_HALF_SIZE,
          point.y - ICON_HALF_SIZE,
          point.x + ICON_HALF_SIZE,
          point.y + ICON_HALF_SIZE
        ],
        Contents: PDFHexString.fromText(item.text),
        T: PDFHexString.fromText(item.author),
        C: [color.red, color.green, color.blue],
        Name: "Comment",
        F: 4,
        Open: false,
        P: page.ref
      });
      const ref = pdfDoc.context.register(annotation);
      // addAnnot normalizes the page leaf and pushes onto the existing Annots
      // array, so annotations that were already in the document are preserved.
      page.node.addAnnot(ref);

      onProgress?.({ done: i + 1, total: prepared.length });
    }

    assertNotAborted(signal);
    const outBytes = await pdfDoc.save();
    return {
      bytes: outBytes,
      pageCount,
      commentCount: prepared.length
    };
  } finally {
    pdfDoc = null;
  }
}
