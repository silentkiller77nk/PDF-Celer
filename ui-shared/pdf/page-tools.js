import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { parsePageRanges } from "./split.js";

const BLANK_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792]
};

async function loadSourceDocument(PDFDocument, bytes) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    throw new Error(isEncryptedPdfError(error)
      ? "Encrypted PDFs are not supported yet."
      : "This file is corrupt or not a PDF.");
  }
}

export function parsePageSelection(input, pageCount) {
  const parsed = parsePageRanges(input, pageCount);
  if (parsed.error) return { error: parsed.error };
  const set = new Set();
  for (const range of parsed.ranges) {
    for (const index of range.indices) set.add(index + 1);
  }
  const pages = Array.from(set).sort((a, b) => a - b);
  return pages.length ? { pages } : { error: "Select at least one page." };
}

export function formatPageSelection(pages) {
  const sorted = Array.from(new Set(pages))
    .filter((n) => Number.isInteger(n) && n >= 1)
    .sort((a, b) => a - b);
  if (!sorted.length) return "";
  const parts = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      parts.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = cur;
      prev = cur;
    }
  }
  parts.push(start === prev ? `${start}` : `${start}-${prev}`);
  return parts.join(", ");
}

export async function rotatePdfPages({ bytes, pages, angle = 90, onProgress }) {
  const rotationDelta = Number(angle);
  if (![90, 180, 270].includes(rotationDelta)) {
    throw new Error("Choose a rotation angle of 90, 180, or 270 degrees.");
  }
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error("Select at least one page to rotate.");
  }

  const { PDFDocument, degrees } = await loadPdfLib();
  const source = await loadSourceDocument(PDFDocument, bytes);
  const total = source.getPageCount();
  const uniquePages = Array.from(new Set(pages)).filter((p) => p >= 1 && p <= total);
  if (!uniquePages.length) throw new Error("Select at least one valid page to rotate.");

  for (let i = 0; i < uniquePages.length; i += 1) {
    const page = source.getPage(uniquePages[i] - 1);
    const existing = page.getRotation()?.angle ?? 0;
    page.setRotation(degrees((existing + rotationDelta) % 360));
    onProgress?.({ done: i + 1, total: uniquePages.length });
  }

  const outBytes = await source.save();
  return {
    bytes: outBytes,
    pageCount: total,
    rotatedCount: uniquePages.length
  };
}

export async function deletePdfPages({ bytes, pages, onProgress }) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error("Select at least one page to delete.");
  }

  const { PDFDocument } = await loadPdfLib();
  const source = await loadSourceDocument(PDFDocument, bytes);
  const total = source.getPageCount();
  const removeSet = new Set(pages);

  const keepIndices = [];
  for (let i = 0; i < total; i += 1) {
    if (!removeSet.has(i + 1)) keepIndices.push(i);
  }
  if (keepIndices.length === 0) {
    throw new Error("You cannot delete all pages. At least one page must remain.");
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(source, keepIndices);
  for (let i = 0; i < copied.length; i += 1) {
    outDoc.addPage(copied[i]);
    if (i % 20 === 0 || i === copied.length - 1) {
      onProgress?.({ done: i + 1, total: copied.length });
    }
  }

  const outBytes = await outDoc.save();
  return {
    bytes: outBytes,
    pageCount: outDoc.getPageCount(),
    deletedCount: total - outDoc.getPageCount()
  };
}

export async function extractPdfPages({ bytes, pages, onProgress }) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error("Select at least one page to extract.");
  }

  const { PDFDocument } = await loadPdfLib();
  const source = await loadSourceDocument(PDFDocument, bytes);
  const total = source.getPageCount();
  const validPages = pages.filter((p) => p >= 1 && p <= total);
  if (!validPages.length) throw new Error("Select at least one valid page to extract.");

  const indices = validPages.map((p) => p - 1);
  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(source, indices);
  for (let i = 0; i < copied.length; i += 1) {
    outDoc.addPage(copied[i]);
    if (i % 20 === 0 || i === copied.length - 1) {
      onProgress?.({ done: i + 1, total: copied.length });
    }
  }

  const outBytes = await outDoc.save();
  return {
    bytes: outBytes,
    pageCount: outDoc.getPageCount()
  };
}

export async function reorderPdfPages({ bytes, order, onProgress }) {
  const { PDFDocument } = await loadPdfLib();
  const source = await loadSourceDocument(PDFDocument, bytes);
  const total = source.getPageCount();
  if (!Array.isArray(order) || order.length !== total) {
    throw new Error("Page order must include every page of the PDF.");
  }
  const seen = new Set(order);
  if (seen.size !== total || order.some((p) => p < 1 || p > total)) {
    throw new Error("Invalid page order.");
  }

  const indices = order.map((p) => p - 1);
  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(source, indices);
  for (let i = 0; i < copied.length; i += 1) {
    outDoc.addPage(copied[i]);
    if (i % 20 === 0 || i === copied.length - 1) {
      onProgress?.({ done: i + 1, total: copied.length });
    }
  }

  const outBytes = await outDoc.save();
  return {
    bytes: outBytes,
    pageCount: outDoc.getPageCount()
  };
}

export async function insertBlankPdfPages({
  bytes,
  position = "end",
  beforePage = 1,
  count = 1,
  size = "neighbour",
  onProgress
}) {
  const { PDFDocument } = await loadPdfLib();
  const source = await loadSourceDocument(PDFDocument, bytes);
  const total = source.getPageCount();
  if (total < 1) throw new Error("The PDF contains no pages.");

  const insertCount = Math.min(50, Math.max(1, Math.floor(Number(count) || 1)));
  const insertIndex = position === "before"
    ? Math.min(total, Math.max(0, (Math.floor(Number(beforePage) || 1)) - 1))
    : total;

  let dimensions = BLANK_SIZES[size];
  if (!dimensions) {
    const refIndex = position === "before" ? Math.min(insertIndex, total - 1) : total - 1;
    const refSize = source.getPage(refIndex).getSize();
    dimensions = [refSize.width, refSize.height];
  }

  for (let i = 0; i < insertCount; i += 1) {
    source.insertPage(insertIndex + i, dimensions);
    onProgress?.({ done: i + 1, total: insertCount });
  }

  const outBytes = await source.save();
  return {
    bytes: outBytes,
    pageCount: source.getPageCount(),
    insertedCount: insertCount
  };
}
