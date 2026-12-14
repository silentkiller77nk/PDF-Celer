import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { parsePageRanges } from "./split.js";

const fontBytesCache = new Map();
let fontkitPromise = null;

async function loadFontkit() {
  fontkitPromise ??= (async () => {
    if (!globalThis.regeneratorRuntime) {
      const reg = await import("regenerator-runtime");
      globalThis.regeneratorRuntime = reg.default ?? reg;
    }
    const mod = await import("@pdf-lib/fontkit");
    return mod.default ?? mod;
  })();
  return fontkitPromise;
}

const FONT_URLS = {
  "NotoSans-Regular.ttf": () => new URL("../../assets/fonts/NotoSans-Regular.ttf", import.meta.url).href,
  "NotoSansTamil-Regular.ttf": () => new URL("../../assets/fonts/NotoSansTamil-Regular.ttf", import.meta.url).href
};

async function fetchFontBytes(filename) {
  if (fontBytesCache.has(filename)) return fontBytesCache.get(filename);
  const url = FONT_URLS[filename]();
  let bytes;
  if (typeof fetch === "function" && !String(url).startsWith("file:")) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        bytes = new Uint8Array(await response.arrayBuffer());
      }
    } catch {
      // Fall through to Node fs fallback when running in node --test.
    }
  }
  if (!bytes) {
    // Node-only fallback for tests; a variable specifier keeps this out of the
    // browser bundle and avoids Vite's externalized-module warning.
    const nodeFsSpecifier = "node:fs/promises";
    const fs = await import(/* @vite-ignore */ nodeFsSpecifier);
    const fileUrl = new URL(`../../assets/fonts/${filename}`, import.meta.url);
    bytes = new Uint8Array(await fs.readFile(fileUrl));
  }
  fontBytesCache.set(filename, bytes);
  return bytes;
}

export function parseHexColor(hex, rgbFn) {
  const clean = String(hex ?? "#1e293b").replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return rgbFn(0.12, 0.16, 0.23);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgbFn(r, g, b);
}

export function resolveTargetPages(pageRange, pageCount, skipFirstPage = false) {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new Error("The PDF contains no pages.");
  }
  const text = String(pageRange ?? "").trim();
  let pages;
  if (!text || text.toLowerCase() === "all") {
    pages = Array.from({ length: pageCount }, (_, i) => i + 1);
  } else {
    const parsed = parsePageRanges(text, pageCount);
    if (parsed.error) throw new Error(parsed.error);
    const seen = new Set();
    pages = [];
    for (const range of parsed.ranges) {
      for (const index of range.indices) {
        const p = index + 1;
        if (!seen.has(p)) {
          seen.add(p);
          pages.push(p);
        }
      }
    }
  }
  if (skipFirstPage) {
    pages = pages.filter((p) => p !== 1);
  }
  if (!pages.length) {
    throw new Error("No pages remain after applying the page range and skip-first-page option.");
  }
  return pages;
}

function isTamilCodePoint(cp) {
  return cp >= 0x0B80 && cp <= 0x0BFF;
}

const FORMAT_CHARACTER = /\p{Cf}/u;

function canWinAnsiEncode(helvetica, text) {
  try {
    helvetica.encodeText(text);
    return true;
  } catch {
    return false;
  }
}

function hasGlyph(font, cp) {
  const inner = font?.embedder?.font;
  if (!inner || typeof inner.hasGlyphForCodePoint !== "function") return false;
  return inner.hasGlyphForCodePoint(cp);
}

export async function prepareFontPlan(pdfDoc, strings, { standardFont } = {}) {
  const { StandardFonts } = await loadPdfLib();
  const helvetica = await pdfDoc.embedFont(standardFont ?? StandardFonts.Helvetica);
  const nonEmpty = strings.filter((s) => typeof s === "string" && s.length > 0);
  const splitHelveticaRuns = (text) => {
    const clean = String(text ?? "").replace(/\p{Cf}/gu, "");
    return clean ? [{ text: clean, font: helvetica }] : [];
  };

  let needsTamil = false;
  let needsUnicodeFont = false;
  let allWinAnsi = true;

  for (const s of nonEmpty) {
    for (const ch of s) {
      if (/\s/u.test(ch) || FORMAT_CHARACTER.test(ch)) continue;
      const cp = ch.codePointAt(0);
      if (isTamilCodePoint(cp)) {
        needsTamil = true;
        allWinAnsi = false;
        continue;
      }
      if (canWinAnsiEncode(helvetica, ch)) continue;
      needsUnicodeFont = true;
      allWinAnsi = false;
    }
  }

  if (allWinAnsi) {
    return {
      isWinAnsi: true,
      splitRuns: splitHelveticaRuns
    };
  }

  const fontkit = await loadFontkit();
  pdfDoc.registerFontkit(fontkit);

  // pdf-lib 1.17.1 + @pdf-lib/fontkit 1.1.1 corrupts the glyf/loca tables when
  // subsetting the large NotoSans-Regular font. Affected glyphs keep their
  // advance width but lose their outline, so PDF.js renders blank gaps while
  // text extraction still succeeds. Embedding the complete font avoids the
  // corruption. The much smaller NotoSansTamil font subsets cleanly, so Tamil
  // keeps the smaller subset embed.
  const unicodeFont = needsUnicodeFont
    ? await pdfDoc.embedFont(await fetchFontBytes("NotoSans-Regular.ttf"), { subset: false })
    : null;
  const tamilFont = needsTamil
    ? await pdfDoc.embedFont(await fetchFontBytes("NotoSansTamil-Regular.ttf"), { subset: true })
    : null;

  const unsupported = new Set();
  const fontCache = new Map();

  const pickFontForChar = (ch) => {
    const cp = ch.codePointAt(0);
    if (fontCache.has(cp)) return fontCache.get(cp);

    let font = null;
    if (/\s/u.test(ch)) {
      font = helvetica;
    } else if (isTamilCodePoint(cp)) {
      if (tamilFont && hasGlyph(tamilFont, cp)) font = tamilFont;
      else if (unicodeFont && hasGlyph(unicodeFont, cp)) font = unicodeFont;
    } else if (canWinAnsiEncode(helvetica, ch)) {
      font = helvetica;
    } else if (unicodeFont && hasGlyph(unicodeFont, cp)) {
      font = unicodeFont;
    } else if (tamilFont && hasGlyph(tamilFont, cp)) {
      font = tamilFont;
    }

    if (!font) unsupported.add(ch);
    fontCache.set(cp, font);
    return font;
  };

  for (const s of nonEmpty) {
    for (const ch of s) {
      if (FORMAT_CHARACTER.test(ch)) continue;
      pickFontForChar(ch);
    }
  }

  if (unsupported.size > 0) {
    const list = Array.from(unsupported).slice(0, 6).map((c) => `"${c}"`).join(", ");
    const error = new Error(`Unsupported character(s): ${list}. Only Latin and Tamil text are supported.`);
    error.unsupportedCharacters = Array.from(unsupported);
    throw error;
  }

  const splitRuns = (text) => {
    if (!text) return [];
    const chars = Array.from(text);
    const runs = [];
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];
      if (FORMAT_CHARACTER.test(ch)) {
        const last = runs[runs.length - 1];
        if (last && last.font !== helvetica) {
          last.text += ch;
          continue;
        }
        // A leading joiner belongs to the next visible run so complex-script
        // shaping keeps the joiner next to its cluster.
        let nextFont = null;
        for (let j = i + 1; j < chars.length; j += 1) {
          if (FORMAT_CHARACTER.test(chars[j])) continue;
          nextFont = pickFontForChar(chars[j]);
          break;
        }
        if (nextFont && nextFont !== helvetica) runs.push({ text: ch, font: nextFont });
        continue;
      }
      const font = pickFontForChar(ch);
      const last = runs[runs.length - 1];
      if (last && last.font === font) last.text += ch;
      else runs.push({ text: ch, font });
    }
    return runs;
  };

  return { isWinAnsi: false, splitRuns };
}

export function measureRuns(runs, size) {
  let width = 0;
  for (const run of runs) {
    width += run.font.widthOfTextAtSize(run.text, size);
  }
  return width;
}

export function getPageViewerBox(page) {
  const box = page.getCropBox?.() ?? page.getMediaBox();
  const rot = ((page.getRotation()?.angle ?? 0) % 360 + 360) % 360;
  const viewerWidth = rot === 90 || rot === 270 ? box.height : box.width;
  const viewerHeight = rot === 90 || rot === 270 ? box.width : box.height;
  return { box, rot, viewerWidth, viewerHeight };
}

export function viewerToPdfPoint(box, rot, vx, vy, viewerAngle = 0) {
  switch (rot) {
    case 90:
      return { x: box.x + vy, y: box.y + box.height - vx, angle: viewerAngle - 90 };
    case 180:
      return { x: box.x + box.width - vx, y: box.y + box.height - vy, angle: viewerAngle + 180 };
    case 270:
      return { x: box.x + box.width - vy, y: box.y + vx, angle: viewerAngle + 90 };
    default:
      return { x: box.x + vx, y: box.y + vy, angle: viewerAngle };
  }
}

function drawViewerRuns(page, runs, { vx, vy, size, color, opacity = 1, viewerAngle = 0 }, degreesFn) {
  const { box, rot } = getPageViewerBox(page);
  const rad = (viewerAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let curVx = vx;
  let curVy = vy;

  for (const run of runs) {
    const pt = viewerToPdfPoint(box, rot, curVx, curVy, viewerAngle);
    page.drawText(run.text, {
      x: pt.x,
      y: pt.y,
      size,
      font: run.font,
      color,
      opacity,
      rotate: degreesFn(pt.angle)
    });
    const w = run.font.widthOfTextAtSize(run.text, size);
    curVx += w * cos;
    curVy += w * sin;
  }
}

function drawCenteredRotatedRuns(page, runs, { vcx, vcy, size, color, opacity = 1, viewerAngle = 0 }, degreesFn) {
  const tw = measureRuns(runs, size);
  const th = size * 0.72;
  const rad = (viewerAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const vx = vcx - (tw / 2) * cos + (th / 2) * sin;
  const vy = vcy - (tw / 2) * sin - (th / 2) * cos;
  drawViewerRuns(page, runs, { vx, vy, size, color, opacity, viewerAngle }, degreesFn);
}

async function loadStampDoc(bytes) {
  const { PDFDocument, rgb, degrees } = await loadPdfLib();
  let pdfDoc;
  try {
    pdfDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    throw new Error(isEncryptedPdfError(error)
      ? "Encrypted PDFs are not supported yet."
      : "This file is corrupt or not a PDF.");
  }
  return { pdfDoc, rgb, degrees };
}

export async function addPageNumbers({
  bytes,
  position = "bottom-center",
  format = "num",
  startNumber = 1,
  fontSize = 11,
  margin = 28,
  pageRange = "all",
  skipFirstPage = false,
  onProgress
}) {
  const { pdfDoc, rgb, degrees } = await loadStampDoc(bytes);
  const totalPages = pdfDoc.getPageCount();
  const targets = resolveTargetPages(pageRange, totalPages, skipFirstPage);
  const start = Math.max(1, Math.floor(Number(startNumber) || 1));
  const size = Math.min(48, Math.max(6, Number(fontSize) || 11));
  const pad = Math.max(4, Number(margin) || 28);

  const labels = targets.map((pageNum) => {
    const displayNum = start + (pageNum - 1);
    if (format === "page-of") return `Page ${displayNum} of ${totalPages}`;
    if (format === "slash") return `${displayNum} / ${totalPages}`;
    return `${displayNum}`;
  });

  const plan = await prepareFontPlan(pdfDoc, labels);
  const color = rgb(0.15, 0.18, 0.24);
  const [vPos, hPos] = String(position).split("-");
  const textHeight = size * 0.72;

  for (let i = 0; i < targets.length; i += 1) {
    const page = pdfDoc.getPage(targets[i] - 1);
    const { viewerWidth, viewerHeight } = getPageViewerBox(page);
    const runs = plan.splitRuns(labels[i]);
    const tw = measureRuns(runs, size);

    const vx = hPos === "left" ? pad
      : hPos === "right" ? Math.max(pad, viewerWidth - pad - tw)
        : (viewerWidth - tw) / 2;
    const vy = vPos === "top" ? Math.max(pad, viewerHeight - pad - textHeight) : pad;

    drawViewerRuns(page, runs, { vx, vy, size, color, opacity: 1, viewerAngle: 0 }, degrees);
    if (i % 15 === 0 || i === targets.length - 1) {
      onProgress?.({ done: i + 1, total: targets.length });
    }
  }

  const outBytes = await pdfDoc.save();
  return { bytes: outBytes, pageCount: totalPages, stampedCount: targets.length };
}

export async function addWatermark({
  bytes,
  text = "CONFIDENTIAL",
  fontSize = 48,
  color = "#ff6b3d",
  opacity = 30,
  rotation = 45,
  position = "center",
  pageRange = "all",
  onProgress
}) {
  const cleanText = String(text ?? "").trim();
  if (!cleanText) throw new Error("Enter watermark text.");

  const { pdfDoc, rgb, degrees } = await loadStampDoc(bytes);
  const totalPages = pdfDoc.getPageCount();
  const targets = resolveTargetPages(pageRange, totalPages, false);
  const size = Math.min(144, Math.max(10, Number(fontSize) || 48));
  const alpha = Math.min(1, Math.max(0.1, (Number(opacity) || 30) / 100));
  const angle = Number(rotation) || 0;
  const fill = parseHexColor(color, rgb);

  const plan = await prepareFontPlan(pdfDoc, [cleanText]);
  const runs = plan.splitRuns(cleanText);

  for (let i = 0; i < targets.length; i += 1) {
    const page = pdfDoc.getPage(targets[i] - 1);
    const { viewerWidth, viewerHeight } = getPageViewerBox(page);

    if (position === "tiled") {
      const cols = 3;
      const rows = 3;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const vcx = ((c + 0.5) / cols) * viewerWidth;
          const vcy = ((r + 0.5) / rows) * viewerHeight;
          drawCenteredRotatedRuns(page, runs, { vcx, vcy, size, color: fill, opacity: alpha, viewerAngle: angle }, degrees);
        }
      }
    } else {
      drawCenteredRotatedRuns(
        page,
        runs,
        { vcx: viewerWidth / 2, vcy: viewerHeight / 2, size, color: fill, opacity: alpha, viewerAngle: angle },
        degrees
      );
    }

    if (i % 15 === 0 || i === targets.length - 1) {
      onProgress?.({ done: i + 1, total: targets.length });
    }
  }

  const outBytes = await pdfDoc.save();
  return { bytes: outBytes, pageCount: totalPages, stampedCount: targets.length };
}

export async function addHeaderFooter({
  bytes,
  headerLeft = "",
  headerCenter = "",
  headerRight = "",
  footerLeft = "",
  footerCenter = "",
  footerRight = "",
  fontSize = 10,
  margin = 28,
  pageRange = "all",
  skipFirstPage = false,
  dateText,
  onProgress
}) {
  const templates = [headerLeft, headerCenter, headerRight, footerLeft, footerCenter, footerRight]
    .map((v) => String(v ?? ""));
  if (templates.every((t) => !t.trim())) {
    throw new Error("Enter at least one header or footer field.");
  }

  const { pdfDoc, rgb, degrees } = await loadStampDoc(bytes);
  const totalPages = pdfDoc.getPageCount();
  const targets = resolveTargetPages(pageRange, totalPages, skipFirstPage);
  const size = Math.min(36, Math.max(6, Number(fontSize) || 10));
  const pad = Math.max(4, Number(margin) || 28);
  const dateStr = dateText ?? new Date().toISOString().slice(0, 10);

  const expand = (tpl, pageNum) => tpl
    .replace(/\{page\}/gi, String(pageNum))
    .replace(/\{pages\}/gi, String(totalPages))
    .replace(/\{date\}/gi, dateStr);

  const allExpanded = [];
  for (const pageNum of targets) {
    for (const tpl of templates) {
      if (tpl.trim()) allExpanded.push(expand(tpl, pageNum));
    }
  }

  const plan = await prepareFontPlan(pdfDoc, allExpanded);
  const color = rgb(0.15, 0.18, 0.24);
  const textHeight = size * 0.72;

  for (let i = 0; i < targets.length; i += 1) {
    const pageNum = targets[i];
    const page = pdfDoc.getPage(pageNum - 1);
    const { viewerWidth, viewerHeight } = getPageViewerBox(page);

    const slots = [
      { text: expand(headerLeft, pageNum), v: "top", h: "left" },
      { text: expand(headerCenter, pageNum), v: "top", h: "center" },
      { text: expand(headerRight, pageNum), v: "top", h: "right" },
      { text: expand(footerLeft, pageNum), v: "bottom", h: "left" },
      { text: expand(footerCenter, pageNum), v: "bottom", h: "center" },
      { text: expand(footerRight, pageNum), v: "bottom", h: "right" }
    ];

    for (const slot of slots) {
      if (!slot.text.trim()) continue;
      const runs = plan.splitRuns(slot.text);
      const tw = measureRuns(runs, size);
      const vx = slot.h === "left" ? pad
        : slot.h === "right" ? Math.max(pad, viewerWidth - pad - tw)
          : (viewerWidth - tw) / 2;
      const vy = slot.v === "top" ? Math.max(pad, viewerHeight - pad - textHeight) : pad;
      drawViewerRuns(page, runs, { vx, vy, size, color, opacity: 1, viewerAngle: 0 }, degrees);
    }

    if (i % 15 === 0 || i === targets.length - 1) {
      onProgress?.({ done: i + 1, total: targets.length });
    }
  }

  const outBytes = await pdfDoc.save();
  return { bytes: outBytes, pageCount: totalPages, stampedCount: targets.length };
}
