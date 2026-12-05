import { loadPdfLib } from "./pdf-lib.js";
import { measureRuns, prepareFontPlan } from "./stamp.js";

export const MAX_TEXT_BYTES = 500 * 1024; // 500 KB

const PAGE_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792]
};

const MARGINS = {
  normal: 54,
  narrow: 30,
  wide: 72
};

const ALLOWED_SCRIPT_CHARACTER = /[\p{Script=Latin}\p{Script=Tamil}\p{Script=Greek}\p{Script=Common}\p{Script=Inherited}]/u;
const SYMBOL_FALLBACKS = {
  "≠": "!=",
  "≈": "~",
  "≤": "<=",
  "≥": ">=",
  "∞": "infinity",
  "√": "sqrt",
  "∝": "~",
  "⇒": "=>",
  "⇔": "<=>"
};

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

function formatUnsupportedCharacters(characters) {
  const shown = characters.slice(0, 5);
  const more = characters.length > shown.length ? "..." : "";
  return new Error(
    `Some characters are not supported yet (${shown.join(", ")}${more}). Currently English and Tamil are supported.`
  );
}

function findUnsupportedScriptCharacters(text) {
  const unsupported = new Set();
  for (const ch of text) {
    if (!/\s/u.test(ch) && !ALLOWED_SCRIPT_CHARACTER.test(ch)) {
      unsupported.add(ch);
    }
  }
  return Array.from(unsupported);
}

function wrapParagraph(paragraph, plan, fontSize, maxWidth) {
  if (!paragraph.trim()) return [""];
  const words = paragraph.split(/(\s+)/);
  const lines = [];
  let current = "";

  const fits = (candidate) => measureRuns(plan.splitRuns(candidate), fontSize) <= maxWidth;

  for (const token of words) {
    if (!token) continue;
    const candidate = current + token;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }

    if (current.trimEnd()) {
      lines.push(current.trimEnd());
      current = token.trimStart();
    } else {
      current = token;
    }

    // Break an overlong single word character by character if needed.
    if (!fits(current)) {
      let piece = "";
      for (const ch of current) {
        if (piece && !fits(piece + ch)) {
          lines.push(piece);
          piece = ch;
        } else {
          piece += ch;
        }
      }
      current = piece;
    }
  }

  if (current.trimEnd()) {
    lines.push(current.trimEnd());
  }
  return lines.length ? lines : [""];
}

export async function createPdfFromText({
  text,
  pageSize = "a4",
  fontSize = 12,
  margin = "normal",
  title = "",
  onProgress,
  signal
}) {
  const rawText = String(text ?? "");
  if (!rawText.trim()) {
    throw new Error("Enter or import some text first.");
  }

  const normalizedText = rawText.replace(/[≠≈≤≥∞√∝⇒⇔]/gu, (symbol) => SYMBOL_FALLBACKS[symbol]);
  const byteLength = new TextEncoder().encode(normalizedText).byteLength;
  if (byteLength > MAX_TEXT_BYTES) {
    throw new Error("Text exceeds the 500 KB limit. Please shorten the input.");
  }
  const unsupportedScripts = findUnsupportedScriptCharacters(normalizedText);
  if (unsupportedScripts.length) {
    throw formatUnsupportedCharacters(unsupportedScripts);
  }
  if (signal?.aborted) throw abortError();

  const { PDFDocument, rgb } = await loadPdfLib();
  const pdfDoc = await PDFDocument.create();
  if (String(title ?? "").trim()) {
    pdfDoc.setTitle(String(title).trim());
  }

  let plan;
  try {
    plan = await prepareFontPlan(pdfDoc, [normalizedText]);
  } catch (error) {
    if (/Unsupported character/i.test(error?.message ?? "")) {
      if (Array.isArray(error?.unsupportedCharacters)) {
        throw formatUnsupportedCharacters(error.unsupportedCharacters);
      }
      throw new Error("Some characters are not supported yet. Currently English and Tamil are supported.");
    }
    throw error;
  }

  if (signal?.aborted) throw abortError();

  const [pageWidth, pageHeight] = PAGE_SIZES[pageSize] ?? PAGE_SIZES.a4;
  const pad = MARGINS[margin] ?? MARGINS.normal;
  const size = [10, 12, 14, 16].includes(Number(fontSize)) ? Number(fontSize) : 12;
  const lineHeight = Math.round(size * 1.45);
  const maxWidth = Math.max(40, pageWidth - pad * 2);
  const color = rgb(0.12, 0.14, 0.18);

  const paragraphs = normalizedText.replace(/\r\n/g, "\n").split("\n");
  const wrappedLines = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    if (signal?.aborted) throw abortError();
    const lines = wrapParagraph(paragraphs[i], plan, size, maxWidth);
    for (const line of lines) wrappedLines.push(line);
  }

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - pad - size;

  for (let i = 0; i < wrappedLines.length; i += 1) {
    if (signal?.aborted) throw abortError();
    if (y < pad) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - pad - size;
    }

    const line = wrappedLines[i];
    if (line) {
      const runs = plan.splitRuns(line);
      let cursorX = pad;
      for (const run of runs) {
        page.drawText(run.text, {
          x: cursorX,
          y,
          size,
          font: run.font,
          color
        });
        cursorX += run.font.widthOfTextAtSize(run.text, size);
      }
    }

    y -= lineHeight;
    if (i % 50 === 0 || i === wrappedLines.length - 1) {
      onProgress?.({ done: i + 1, total: wrappedLines.length });
    }
  }

  const bytes = await pdfDoc.save();
  const words = rawText.trim() ? rawText.trim().split(/\s+/).length : 0;

  return {
    bytes,
    size: bytes.byteLength,
    pageCount: pdfDoc.getPageCount(),
    wordCount: words,
    charCount: rawText.length
  };
}
