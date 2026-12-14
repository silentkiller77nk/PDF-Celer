import { pdfFailureMessage } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { getPageViewerBox, resolveTargetPages } from "./stamp.js";

const MM_PER_INCH = 25.4;
const PT_PER_INCH = 72;

export const MM_TO_PT = PT_PER_INCH / MM_PER_INCH;

export const RESIZE_PRESETS = Object.freeze({
  a4: Object.freeze({ label: "A4", width: 595.28, height: 841.89 }),
  letter: Object.freeze({ label: "Letter", width: 612, height: 792 }),
  legal: Object.freeze({ label: "Legal", width: 612, height: 1008 }),
  a5: Object.freeze({ label: "A5", width: 419.53, height: 595.28 })
});

export const RESIZE_CUSTOM_MM_MIN = 50;
export const RESIZE_CUSTOM_MM_MAX = 1500;

export function mmToPt(mm) {
  return Number(mm) * MM_TO_PT;
}

export function resizePresetLabel(preset) {
  const key = String(preset ?? "a4").toLowerCase();
  if (key === "custom") return "Custom";
  return RESIZE_PRESETS[key]?.label ?? "A4";
}

export function resolveResizePreset(preset, customWidthMm, customHeightMm) {
  const key = String(preset ?? "a4").toLowerCase();
  if (key === "custom") {
    const widthMm = Number(customWidthMm);
    const heightMm = Number(customHeightMm);
    if (!Number.isFinite(widthMm) || widthMm < RESIZE_CUSTOM_MM_MIN || widthMm > RESIZE_CUSTOM_MM_MAX) {
      throw new Error(`Custom width must be between ${RESIZE_CUSTOM_MM_MIN} and ${RESIZE_CUSTOM_MM_MAX} mm.`);
    }
    if (!Number.isFinite(heightMm) || heightMm < RESIZE_CUSTOM_MM_MIN || heightMm > RESIZE_CUSTOM_MM_MAX) {
      throw new Error(`Custom height must be between ${RESIZE_CUSTOM_MM_MIN} and ${RESIZE_CUSTOM_MM_MAX} mm.`);
    }
    return {
      preset: "custom",
      label: `${Math.round(widthMm)} × ${Math.round(heightMm)} mm`,
      width: mmToPt(widthMm),
      height: mmToPt(heightMm)
    };
  }
  const entry = RESIZE_PRESETS[key];
  if (!entry) throw new Error("Choose a page size.");
  return { preset: key, label: entry.label, width: entry.width, height: entry.height };
}

function orientedSize(base, orientation) {
  const shortSide = Math.min(base.width, base.height);
  const longSide = Math.max(base.width, base.height);
  if (orientation === "portrait") return { width: shortSide, height: longSide };
  if (orientation === "landscape") return { width: longSide, height: shortSide };
  throw new Error("Choose an orientation.");
}

export function resizeTargetSize(base, orientation, viewerWidth, viewerHeight) {
  if (orientation === "auto") {
    const pageOrientation = viewerWidth > viewerHeight ? "landscape" : "portrait";
    return orientedSize(base, pageOrientation);
  }
  if (orientation !== "portrait" && orientation !== "landscape") {
    throw new Error("Choose an orientation.");
  }
  return orientedSize(base, orientation);
}

function assertNotAborted(signal) {
  signal?.throwIfAborted?.();
}

export async function resizePdfPages({
  bytes,
  preset = "a4",
  customWidthMm,
  customHeightMm,
  orientation = "auto",
  fitMode = "fit",
  pageRange = "all",
  signal,
  onProgress
}) {
  if (!bytes || bytes.length === 0) throw new Error("This file is empty (0 bytes).");
  if (fitMode !== "fit" && fitMode !== "fill") throw new Error("Choose a fit mode.");
  assertNotAborted(signal);

  // Validate the target size before touching the PDF so bad custom input is
  // reported immediately.
  const base = resolveResizePreset(preset, customWidthMm, customHeightMm);

  const { PDFDocument, degrees } = await loadPdfLib();
  assertNotAborted(signal);

  let source = null;
  let outDoc = null;
  try {
    try {
      source = await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (error) {
      if (signal?.aborted) signal.throwIfAborted();
      throw new Error(pdfFailureMessage(error));
    }
    assertNotAborted(signal);

    const pageCount = source.getPageCount();
    if (pageCount < 1) throw new Error("The PDF contains no pages.");
    const targets = new Set(resolveTargetPages(pageRange, pageCount));

    outDoc = await PDFDocument.create();
    let resizedCount = 0;
    let firstSize = null;

    for (let index = 0; index < pageCount; index += 1) {
      assertNotAborted(signal);
      const pageNumber = index + 1;
      const sourcePage = source.getPage(index);

      if (!targets.has(pageNumber)) {
        // Untouched pages are copied as-is, keeping their original page
        // boxes, rotation, annotations, and content streams.
        const [copied] = await outDoc.copyPages(source, [index]);
        outDoc.addPage(copied);
      } else {
        const { box: rawBox, rot } = getPageViewerBox(sourcePage);
        // Some PDFs store rectangle coordinates in reverse order. Normalize so
        // embedPage clips and translates the correct area.
        const box = {
          x: Math.min(rawBox.x, rawBox.x + rawBox.width),
          y: Math.min(rawBox.y, rawBox.y + rawBox.height),
          width: Math.abs(rawBox.width),
          height: Math.abs(rawBox.height)
        };
        const viewerWidth = rot === 90 || rot === 270 ? box.height : box.width;
        const viewerHeight = rot === 90 || rot === 270 ? box.width : box.height;
        const target = resizeTargetSize(base, orientation, viewerWidth, viewerHeight);
        const scale = fitMode === "fill"
          ? Math.max(target.width / viewerWidth, target.height / viewerHeight)
          : Math.min(target.width / viewerWidth, target.height / viewerHeight);

        const targetPage = outDoc.addPage([target.width, target.height]);
        // pdf-lib defers page embedding until save and throws for pages with no
        // Contents entry. An untouched blank target page is already correct.
        if (sourcePage.node.Contents()) {
          const embedded = await outDoc.embedPage(sourcePage, {
            left: box.x,
            bottom: box.y,
            right: box.x + box.width,
            top: box.y + box.height
          });

          const drawWidth = box.width * scale;
          const drawHeight = box.height * scale;
          let x;
          let y;
          if (rot === 90) {
            x = (target.width - drawHeight) / 2;
            y = (target.height + drawWidth) / 2;
          } else if (rot === 180) {
            x = (target.width + drawWidth) / 2;
            y = (target.height + drawHeight) / 2;
          } else if (rot === 270) {
            x = (target.width + drawHeight) / 2;
            y = (target.height - drawWidth) / 2;
          } else {
            x = (target.width - drawWidth) / 2;
            y = (target.height - drawHeight) / 2;
          }
          targetPage.drawPage(embedded, {
            x,
            y,
            xScale: scale,
            yScale: scale,
            rotate: degrees(-rot)
          });
        }

        resizedCount += 1;
        if (!firstSize) firstSize = { width: target.width, height: target.height };
      }

      if (index % 10 === 0 || index === pageCount - 1) {
        onProgress?.({ done: index + 1, total: pageCount });
      }
    }

    assertNotAborted(signal);
    const outBytes = await outDoc.save();
    return {
      bytes: outBytes,
      pageCount,
      resizedCount,
      targetWidth: firstSize?.width ?? base.width,
      targetHeight: firstSize?.height ?? base.height,
      preset: base.preset,
      presetLabel: base.label
    };
  } finally {
    // Drop references so the source and output pdf-lib documents can be
    // collected as soon as the caller releases the returned bytes.
    source = null;
    outDoc = null;
  }
}
