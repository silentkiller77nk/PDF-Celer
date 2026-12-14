import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

function loadError(error) {
  if (isEncryptedPdfError(error)) {
    return new Error("Encrypted PDFs are not supported yet.");
  }
  return new Error("This file is corrupt or not a PDF.");
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  return new Uint8Array(value);
}

async function loadSource(input) {
  const { PDFDocument } = await loadPdfLib();
  try {
    // updateMetadata: false keeps pdf-lib from stamping its own Producer /
    // ModificationDate, so a stripped file reads back truly empty.
    return await PDFDocument.load(input, { updateMetadata: false });
  } catch (error) {
    throw loadError(error);
  }
}

function dateToIso(value) {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : null;
}

// Read the standard Info-dict fields cleanly via lazy pdf-lib.
// Keywords come back as a comma-separated string for easy editing.
export async function readPdfMetadata(bytes) {
  if (!bytes || !bytes.byteLength) {
    throw new Error("This file is empty (0 bytes).");
  }
  let doc = await loadSource(toBytes(bytes));
  try {
    return {
      title: doc.getTitle() ?? "",
      author: doc.getAuthor() ?? "",
      subject: doc.getSubject() ?? "",
      // pdf-lib joins the keyword array with spaces; normalize to a clean
      // comma-separated string so the edit field round-trips.
      keywords: String(doc.getKeywords() ?? "")
        .split(/[\s,]+/)
        .filter(Boolean)
        .join(", "),
      creator: doc.getCreator() ?? "",
      producer: doc.getProducer() ?? "",
      creationDate: dateToIso(doc.getCreationDate()),
      modificationDate: dateToIso(doc.getModificationDate())
    };
  } finally {
    doc = null;
  }
}

// Comma-separated keyword string -> clean array for pdf-lib's setKeywords.
export function parseKeywordsInput(value) {
  return String(value ?? "")
    .split(",")
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

// action "edit": update Title/Author/Subject/Keywords, keeping every page and
// all selectable text intact.
// action "strip": privacy clean — wipe the editable fields plus Creator and
// Producer and remove the XMP metadata stream from the catalog if present.
export async function updatePdfMetadata({ bytes, action = "edit", metadata = {}, signal } = {}) {
  if (!bytes || !bytes.byteLength) {
    throw new Error("This file is empty (0 bytes).");
  }
  if (signal?.aborted) throw abortError();

  const strip = action === "strip";
  const { PDFName } = await loadPdfLib();
  let doc = await loadSource(toBytes(bytes));

  try {
    if (strip) {
      doc.setTitle("");
      doc.setAuthor("");
      doc.setSubject("");
      doc.setKeywords([]);
      doc.setCreator("");
      doc.setProducer("");
      // Remove the XMP metadata stream from the catalog when present.
      try {
        doc.catalog.delete(PDFName.of("Metadata"));
      } catch {
        // A catalog without a deletable Metadata entry is already clean.
      }
    } else {
      doc.setTitle(String(metadata.title ?? ""));
      doc.setAuthor(String(metadata.author ?? ""));
      doc.setSubject(String(metadata.subject ?? ""));
      doc.setKeywords(parseKeywordsInput(metadata.keywords));
    }

    if (signal?.aborted) throw abortError();
    const outputBytes = toBytes(await doc.save({ useObjectStreams: true }));
    if (signal?.aborted) throw abortError();

    return {
      bytes: outputBytes,
      size: outputBytes.byteLength,
      pageCount: doc.getPageCount(),
      action: strip ? "strip" : "edit"
    };
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    if (/password/i.test(error?.name ?? "") || /password/i.test(error?.message ?? "")) {
      throw new Error("Encrypted PDFs are not supported yet.");
    }
    throw error;
  } finally {
    doc = null;
  }
}
