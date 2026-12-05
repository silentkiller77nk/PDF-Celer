import { loadPdfJs } from "./pdfjs.js";
import { parsePdfToImageRange } from "./pdf-to-image.js";

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

export function extractLinesFromTextContent(content) {
  const items = content?.items ?? [];
  if (!items.length) return "";

  const lines = [];
  let currentLine = "";
  let prevY = null;
  let prevEndX = null;

  for (const item of items) {
    if (typeof item.str !== "string") continue;
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;

    if (prevY !== null && Math.abs(y - prevY) > 2) {
      lines.push(currentLine.trimEnd());
      currentLine = "";
      prevEndX = null;
    } else if (
      currentLine
      && prevEndX !== null
      && x - prevEndX > 1.5
      && !currentLine.endsWith(" ")
      && !item.str.startsWith(" ")
    ) {
      currentLine += " ";
    }

    currentLine += item.str;
    prevY = y;
    prevEndX = x + (item.width || 0);

    if (item.hasEOL) {
      lines.push(currentLine.trimEnd());
      currentLine = "";
      prevY = null;
      prevEndX = null;
    }
  }

  if (currentLine.trimEnd()) {
    lines.push(currentLine.trimEnd());
  }

  return lines.join("\n").trim();
}

export async function extractPdfText({
  bytes,
  pageRange = "all",
  includePageHeaders = true,
  onProgress,
  signal,
  pdfjs
}) {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error("This file is empty (0 bytes).");
  }

  const pdfjsLib = pdfjs ?? await loadPdfJs();
  if (signal?.aborted) throw abortError();

  let loadingTask = null;
  let doc = null;

  try {
    loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes) });
    loadingTask.onPassword = () => {
      const err = new Error("Encrypted PDFs are not supported yet.");
      err.name = "PasswordException";
      throw err;
    };
    doc = await loadingTask.promise;
  } catch (error) {
    try {
      await loadingTask?.destroy?.();
    } catch {
      // Ignore cleanup errors.
    }
    if (error?.name === "PasswordException" || /password|encrypted/i.test(error?.message ?? "")) {
      throw new Error("Encrypted PDFs are not supported yet.");
    }
    throw new Error("This file is corrupt or not a PDF.");
  }

  try {
    const totalPages = doc.numPages;
    const cleanRange = String(pageRange ?? "").trim();
    const parsed = parsePdfToImageRange(
      cleanRange || "all",
      totalPages,
      !cleanRange || cleanRange.toLowerCase() === "all" ? "all" : "range"
    );
    if (parsed.error) throw new Error(parsed.error);
    const pages = parsed.pages;

    const chunks = [];
    let hasSelectableText = false;

    for (let i = 0; i < pages.length; i += 1) {
      if (signal?.aborted) throw abortError();
      const pageNum = pages[i];
      const page = await doc.getPage(pageNum);
      try {
        const content = await page.getTextContent();
        if (signal?.aborted) throw abortError();
        const pageText = extractLinesFromTextContent(content);
        if (pageText.trim().length > 0) hasSelectableText = true;
        if (includePageHeaders) {
          chunks.push(`--- Page ${pageNum} ---\n${pageText}`);
        } else if (pageText) {
          chunks.push(pageText);
        }
      } finally {
        try {
          const cleaned = page.cleanup();
          if (cleaned && typeof cleaned.catch === "function") cleaned.catch(() => {});
        } catch {
          // Ignore cleanup errors.
        }
      }

      if (i % 10 === 0 || i === pages.length - 1) {
        onProgress?.({ done: i + 1, total: pages.length });
      }
    }

    if (!hasSelectableText) {
      throw new Error("No selectable text found. This PDF may be scanned.");
    }

    const text = chunks.join("\n\n").trim();
    const outBytes = new TextEncoder().encode(text);
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;

    return {
      text,
      bytes: outBytes,
      size: outBytes.byteLength,
      pageCount: totalPages,
      extractedPages: pages.length,
      wordCount: words,
      charCount: text.length
    };
  } finally {
    try {
      await loadingTask?.destroy?.();
    } catch {
      // Ignore cleanup errors.
    }
    doc = null;
    loadingTask = null;
  }
}
