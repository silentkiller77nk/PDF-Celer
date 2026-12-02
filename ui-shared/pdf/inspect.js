import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";

export async function inspectPdfBytes(bytes) {
  try {
    const { PDFDocument } = await loadPdfLib();
    const document = await PDFDocument.load(bytes, { updateMetadata: false });
    const pages = document.getPageCount();
    if (pages < 1) {
      return { status: "corrupt", pages: 0, error: "The PDF contains no pages." };
    }
    return { status: "ready", pages, error: "" };
  } catch (error) {
    if (isEncryptedPdfError(error)) {
      return { status: "encrypted", pages: 0, error: "Encrypted PDFs are not supported yet." };
    }
    return { status: "corrupt", pages: 0, error: "This file is corrupt or not a PDF." };
  }
}

export async function inspectPdfFile(file) {
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { status: "corrupt", pages: 0, error: "The file could not be read." };
  }
  try {
    return await inspectPdfBytes(bytes);
  } finally {
    bytes = null;
  }
}
