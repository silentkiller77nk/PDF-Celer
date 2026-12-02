import { isEncryptedPdfError, pdfFailureMessage } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";

async function readEntryBytes(entry) {
  if (entry.bytes) {
    return entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
  }
  if (entry.file) {
    return new Uint8Array(await entry.file.arrayBuffer());
  }
  throw new Error("The file has no readable data.");
}

function failureFor(entry, reason, message) {
  return { name: entry.name ?? "Untitled.pdf", reason, message };
}

export async function mergePdfs(entries, { onProgress } = {}) {
  const { PDFDocument } = await loadPdfLib();
  const output = await PDFDocument.create();
  const failures = [];
  let mergedFiles = 0;
  let pageCount = 0;

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    let bytes = null;
    let source = null;
    try {
      if (entry.status && entry.status !== "ready") {
        failures.push(failureFor(
          entry,
          entry.status,
          entry.error ?? (entry.status === "encrypted"
            ? "Encrypted PDFs are not supported yet."
            : "This file is corrupt or not a PDF.")
        ));
        continue;
      }

      try {
        bytes = await readEntryBytes(entry);
      } catch {
        failures.push(failureFor(entry, "corrupt", "The file could not be read."));
        continue;
      }

      try {
        source = await PDFDocument.load(bytes, { updateMetadata: false });
      } catch (error) {
        failures.push(failureFor(
          entry,
          isEncryptedPdfError(error) ? "encrypted" : "corrupt",
          pdfFailureMessage(error)
        ));
        continue;
      }

      if (source.getPageCount() < 1) {
        failures.push(failureFor(entry, "corrupt", "The PDF contains no pages."));
        continue;
      }

      try {
        const copied = await output.copyPages(source, source.getPageIndices());
        for (const page of copied) output.addPage(page);
        pageCount += copied.length;
        mergedFiles += 1;
      } catch {
        failures.push(failureFor(entry, "corrupt", "The pages could not be merged."));
      }
    } finally {
      source = null;
      bytes = null;
      onProgress?.({ done: index + 1, total: entries.length });
    }
  }

  if (pageCount < 1) {
    const error = new Error("None of the selected PDFs could be merged.");
    error.failures = failures;
    throw error;
  }

  const merged = await output.save();
  return { bytes: merged, pageCount, mergedFiles, failures };
}
