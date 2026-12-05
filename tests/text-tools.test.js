import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractPdfText } from "../ui-shared/pdf/pdf-to-text.js";
import { MAX_TEXT_BYTES, createPdfFromText } from "../ui-shared/pdf/text-to-pdf.js";
import { isWorkflowActionDisabled } from "../ui-shared/screens/tools.js";

async function readPageTexts(pdfBytes) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(content.items.map((item) => item.str).join(""));
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy().catch(() => {});
  }
}

async function embeddedSfntStreams(pdfBytes) {
  const doc = await PDFDocument.load(new Uint8Array(pdfBytes));
  const streams = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    let decoded;
    try {
      decoded = decodePDFRawStream(object).decode();
    } catch {
      continue;
    }
    if (decoded.length < 4) continue;
    const tag = String.fromCharCode(decoded[0], decoded[1], decoded[2], decoded[3]);
    if (tag === "\u0000\u0001\u0000\u0000" || tag === "true" || tag === "OTTO") streams.push(decoded);
  }
  return streams;
}

test("createPdfFromText paginates multi-page English text and extractPdfText reads it back", async () => {
  const longText = Array.from({ length: 80 }, (_, i) =>
    `Paragraph ${i + 1}: PDF Celer processes your documents locally in the browser without uploading files.`
  ).join("\n\n");

  const pdfRes = await createPdfFromText({
    text: longText,
    pageSize: "a4",
    fontSize: 12,
    margin: "normal",
    title: "Test Report"
  });
  assert.ok(pdfRes.pageCount >= 2);
  assert.ok(pdfRes.size > 0);

  const extracted = await extractPdfText({
    bytes: pdfRes.bytes,
    includePageHeaders: true,
    pdfjs: pdfjsLib
  });
  assert.equal(extracted.pageCount, pdfRes.pageCount);
  assert.match(extracted.text, /--- Page 1 ---/);
  assert.match(extracted.text, /Paragraph 1:/);
  assert.match(extracted.text, /Paragraph 80:/);

  const subset = await extractPdfText({
    bytes: pdfRes.bytes,
    pageRange: "2",
    includePageHeaders: false,
    pdfjs: pdfjsLib
  });
  assert.equal(subset.extractedPages, 1);
  assert.doesNotMatch(subset.text, /--- Page/);
});

test("createPdfFromText embeds Tamil font cleanly and rejects unsupported scripts", async () => {
  const tamilText = "கொடுமை கௌரவம் தமிழ் க்ஷ ஸ்ரீ இரகசியம்";
  const res = await createPdfFromText({ text: tamilText, pageSize: "letter", fontSize: 14 });
  assert.equal(res.pageCount, 1);
  assert.ok(res.size > 500);

  await assert.rejects(
    createPdfFromText({ text: "नमस्ते" }),
    /Some characters are not supported yet \(न, म, स, ्, त\.\.\.\)\. Currently English and Tamil are supported\./
  );

  await assert.rejects(
    createPdfFromText({ text: "   " }),
    /Enter or import some text/i
  );

  await assert.rejects(
    createPdfFromText({ text: "a".repeat(MAX_TEXT_BYTES + 10) }),
    /500 KB limit/i
  );
});

test("createPdfFromText keeps study-guide math symbols readable", async () => {
  const text = "• — … − × ÷ ± ≠ ≈ ≤ ≥ ∞ √ ∝ ⇒ ⇔ Σ Π σ μ ρ ¹ ² ³";
  const res = await createPdfFromText({ text });
  const extracted = await extractPdfText({
    bytes: res.bytes,
    includePageHeaders: false,
    pdfjs: pdfjsLib
  });

  assert.equal(extracted.text, "• — … − × ÷ ± != ~ <= >= infinity sqrt ~ => <=> Σ Π σ μ ρ ¹ ² ³");
});

test("createPdfFromText supports English math symbols mixed with Tamil", async () => {
  const text = "Study notes: Σ x² ≥ 2 ⇒ μ = ρ × 3. கொடுமை கௌரவம் தமிழ் க்ஷ ஸ்ரீ இரகசியம்";
  const res = await createPdfFromText({ text });

  assert.equal(res.pageCount, 1);
  assert.ok(res.size > 500);
});

test("createPdfFromText preserves multi-page English, math, and Tamil text without glyph loss", async () => {
  const english = [
    "BUSINESS MATHEMATICS",
    "COMPREHENSIVE EXAMINATION",
    "Chapter 4: Logarithms and Exponents",
    "Logarithms log(MN)=log M+log N and log(M/N)=log M - log N.",
    "The quadratic formula is x = (-b +/- sqrt(b^2 - 4ac)) / 2a."
  ].join("\n");
  const math = "Symbols: sum Σ, product Π, sigma σ, mu μ, rho ρ, pi π, theta θ.\nPowers: x¹ x² x³, a⁴, b⁵, 10⁻³, 2⁶.";
  const tamil = [
    "கொடுமை கௌரவம் தமிழ் க்ஷ ஸ்ரீ இரகசியம்",
    "தமிழ் மொழி உலகின் மிகப் பழமையான மொழிகளில் ஒன்றாகும்.",
    "இந்த ஆவணம் வணிகக் கணிதம் மற்றும் புள்ளியியல் பற்றியது."
  ].join("\n");
  const text = Array.from({ length: 20 }, () => `${english}\n${math}\n${tamil}`).join("\n\n");
  assert.ok(new TextEncoder().encode(text).byteLength >= 10 * 1024);

  const res = await createPdfFromText({ text, pageSize: "a4", fontSize: 12 });
  assert.ok(res.pageCount >= 2);

  const pages = await readPageTexts(res.bytes);
  const allText = pages.join("\n");
  assert.match(allText, /BUSINESS MATHEMATICS/);
  assert.match(allText, /COMPREHENSIVE EXAMINATION/);
  assert.match(allText, /Logarithms/);
  assert.match(allText, /log\(MN\)=log M\+log N/);
  assert.match(allText, /தமிழ்/);
  assert.match(allText, /இரகசியம்/);

  // NotoSans-Regular must be embedded whole. @pdf-lib/fontkit 1.1.1 corrupts
  // the glyf table when subsetting this 2 MB font, which renders blank gaps
  // even though getTextContent() still reports the original characters.
  const fonts = await embeddedSfntStreams(res.bytes);
  assert.ok(
    fonts.some((font) => font.length > 500_000),
    "expected the full NotoSans-Regular font to be embedded for Unicode math text"
  );
});

test("createPdfFromText keeps ASCII on Helvetica so English PDFs stay small", async () => {
  const text = Array.from({ length: 60 }, () =>
    "BUSINESS MATHEMATICS: Logarithms log(MN)=log M+log N."
  ).join("\n\n");
  const res = await createPdfFromText({ text });
  assert.ok(res.pageCount >= 2);
  assert.ok(res.size < 50 * 1024, `expected a compact Helvetica PDF, got ${res.size} bytes`);

  const fonts = await embeddedSfntStreams(res.bytes);
  assert.equal(fonts.length, 0);
  assert.match((await readPageTexts(res.bytes)).join("\n"), /BUSINESS MATHEMATICS/);
});

test("createPdfFromText keeps English + Tamil compact by using Helvetica and the Tamil subset", async () => {
  const text = Array.from({ length: 20 }, () =>
    "BUSINESS MATHEMATICS\nLogarithms log(MN)=log M+log N\nகொடுமை கௌரவம் தமிழ் க்ஷ ஸ்ரீ இரகசியம்"
  ).join("\n\n");
  const res = await createPdfFromText({ text });
  assert.ok(res.pageCount >= 2);
  assert.ok(res.size < 200 * 1024, `expected a compact English+Tamil PDF, got ${res.size} bytes`);

  const fonts = await embeddedSfntStreams(res.bytes);
  assert.ok(fonts.length >= 1, "expected the Tamil font to be embedded");
  assert.ok(
    fonts.every((font) => font.length < 500_000),
    "English + Tamil text should not embed the full 2 MB NotoSans-Regular font"
  );

  const allText = (await readPageTexts(res.bytes)).join("\n");
  assert.match(allText, /BUSINESS MATHEMATICS/);
  assert.match(allText, /தமிழ்/);
});

test("createPdfFromText names unsupported Hindi characters in its error", async () => {
  await assert.rejects(
    createPdfFromText({ text: "यह प्रश्नपत्र" }),
    /Some characters are not supported yet \(य, ह, प, ्, र\.\.\.\)\. Currently English and Tamil are supported\./
  );
});

test("extractPdfText handles scanned PDFs, encrypted PDFs, corrupt files, 0-byte files, and cancellation", async () => {
  const blankDoc = await PDFDocument.create();
  blankDoc.addPage([300, 400]);
  const blankBytes = new Uint8Array(await blankDoc.save());

  await assert.rejects(
    extractPdfText({ bytes: blankBytes, pdfjs: pdfjsLib }),
    /No selectable text found\. This PDF may be scanned\./
  );

  const encrypted = new Uint8Array(await readFile(new URL("./fixtures/password-protected.pdf", import.meta.url)));
  await assert.rejects(
    extractPdfText({ bytes: encrypted, pdfjs: pdfjsLib }),
    /Encrypted PDFs are not supported yet\./
  );

  await assert.rejects(
    extractPdfText({ bytes: new TextEncoder().encode("not a pdf"), pdfjs: pdfjsLib }),
    /corrupt or not a PDF/i
  );

  await assert.rejects(
    extractPdfText({ bytes: new Uint8Array(0), pdfjs: pdfjsLib }),
    /empty \(0 bytes\)/i
  );

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    extractPdfText({ bytes: blankBytes, signal: controller.signal, pdfjs: pdfjsLib }),
    (err) => err?.name === "AbortError"
  );
});

test("text-to-pdf keeps Create PDF disabled when empty or over 500 KB", () => {
  assert.equal(isWorkflowActionDisabled({ activeTool: "text-to-pdf", step: 2, textPdfBody: "" }), true);
  assert.equal(isWorkflowActionDisabled({ activeTool: "text-to-pdf", step: 2, textPdfBody: "   \n " }), true);
  assert.equal(isWorkflowActionDisabled({ activeTool: "text-to-pdf", step: 2, textPdfBody: "a".repeat(MAX_TEXT_BYTES + 1) }), true);
  assert.equal(isWorkflowActionDisabled({ activeTool: "text-to-pdf", step: 2, textPdfBody: "Hello" }), false);
});
