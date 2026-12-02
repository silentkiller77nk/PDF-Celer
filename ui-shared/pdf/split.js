import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";

export function parsePageRanges(input, pageCount) {
  const text = String(input ?? "").trim();
  if (!text) return { error: "Enter a page range, for example 1-3, 5." };
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    return { error: "The PDF has no pages to split." };
  }

  const ranges = [];
  for (const raw of text.split(",")) {
    const token = raw.trim();
    if (!token) return { error: "The page range contains an empty entry." };
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token);
    if (!match) return { error: `"${token}" is not a valid page range.` };

    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end < 1) return { error: "Page numbers start at 1." };
    if (start > pageCount || end > pageCount) {
      return { error: `This PDF has ${pageCount} page${pageCount === 1 ? "" : "s"}.` };
    }
    if (start > end) return { error: `"${token}" is reversed. Use ${end}-${start}.` };

    const indices = [];
    for (let page = start; page <= end; page += 1) indices.push(page - 1);
    ranges.push({
      label: start === end ? `${start}` : `${start}-${end}`,
      display: start === end ? `page ${start}` : `pages ${start}-${end}`,
      indices
    });
  }

  return ranges.length ? { ranges } : { error: "Enter at least one page or range." };
}

export function everyPageRanges(pageCount) {
  return Array.from({ length: Math.max(0, pageCount) }, (_, index) => ({
    label: `${index + 1}`,
    display: `page ${index + 1}`,
    indices: [index]
  }));
}

function uniqueName(base, display, used) {
  let name = `${base} - ${display}.pdf`;
  let copy = 2;
  while (used.has(name)) {
    name = `${base} - ${display} (${copy}).pdf`;
    copy += 1;
  }
  used.add(name);
  return name;
}

export async function splitPdf({ bytes, name, ranges, onProgress }) {
  const { PDFDocument } = await loadPdfLib();
  let source;
  try {
    source = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    throw new Error(isEncryptedPdfError(error)
      ? "Encrypted PDFs are not supported yet."
      : "This file is corrupt or not a PDF.");
  }

  if (source.getPageCount() < 1) throw new Error("The PDF contains no pages.");
  if (!Array.isArray(ranges) || ranges.length < 1) {
    throw new Error("Choose at least one page or range to split.");
  }

  const base = String(name || "document.pdf").replace(/\.pdf$/i, "");
  const used = new Set();
  const outputs = [];

  for (let index = 0; index < ranges.length; index += 1) {
    const range = ranges[index];
    const document = await PDFDocument.create();
    const copied = await document.copyPages(source, range.indices);
    for (const page of copied) document.addPage(page);
    const outputBytes = await document.save();
    outputs.push({
      name: uniqueName(base, range.display, used),
      label: range.label,
      pageCount: copied.length,
      bytes: outputBytes
    });
    onProgress?.({ done: index + 1, total: ranges.length });
  }

  return { outputs, pageCount: source.getPageCount() };
}
