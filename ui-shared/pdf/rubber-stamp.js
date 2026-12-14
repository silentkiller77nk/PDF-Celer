import { pdfFailureMessage } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import {
  getPageViewerBox,
  measureRuns,
  parseHexColor,
  prepareFontPlan,
  resolveTargetPages,
  viewerToPdfPoint
} from "./stamp.js";

export const STAMP_PRESETS = Object.freeze({
  approved: "APPROVED",
  confidential: "CONFIDENTIAL",
  draft: "DRAFT",
  paid: "PAID",
  final: "FINAL",
  void: "VOID",
  copy: "COPY"
});

export const STAMP_COLORS = Object.freeze({
  red: "#DC2626",
  green: "#16A34A",
  blue: "#2563EB",
  dark: "#111827"
});

export const STAMP_POSITIONS = Object.freeze([
  "top-right",
  "top-left",
  "center",
  "bottom-right",
  "bottom-left"
]);

export const STAMP_ANGLES = Object.freeze([-15, 0, -30]);

export const STAMP_BORDERS = Object.freeze(["double", "rounded"]);

export function resolveStampText(preset, customText = "") {
  const key = String(preset ?? "approved").toLowerCase();
  if (key === "custom") {
    const text = String(customText ?? "").trim();
    if (!text) throw new Error("Enter stamp text.");
    return text;
  }
  const text = STAMP_PRESETS[key];
  if (!text) throw new Error("Choose a stamp.");
  return text;
}

function assertNotAborted(signal) {
  signal?.throwIfAborted?.();
}

function rectPath(width, height, radius = 0) {
  const left = -width / 2;
  const right = width / 2;
  const top = -height / 2;
  const bottom = height / 2;
  if (radius <= 0) {
    return `M ${left} ${top} L ${right} ${top} L ${right} ${bottom} L ${left} ${bottom} Z`;
  }
  const r = Math.min(radius, width / 2, height / 2);
  return [
    `M ${left + r} ${top}`,
    `L ${right - r} ${top}`,
    `Q ${right} ${top} ${right} ${top + r}`,
    `L ${right} ${bottom - r}`,
    `Q ${right} ${bottom} ${right - r} ${bottom}`,
    `L ${left + r} ${bottom}`,
    `Q ${left} ${bottom} ${left} ${bottom - r}`,
    `L ${left} ${top + r}`,
    `Q ${left} ${top} ${left + r} ${top}`,
    "Z"
  ].join(" ");
}

function drawStampBorder(page, {
  center,
  width,
  height,
  style,
  color,
  opacity,
  degrees
}) {
  const lineWidth = Math.max(1.5, height * 0.05);
  const gap = Math.max(3, height * 0.12);
  const innerWidth = Math.max(4, width - gap * 2);
  const innerHeight = Math.max(4, height - gap * 2);
  const radius = style === "rounded" ? Math.min(width, height) * 0.22 : 0;
  const draw = (w, h, lw, r) => {
    page.drawSvgPath(rectPath(w, h, r), {
      x: center.x,
      y: center.y,
      rotate: degrees(center.angle),
      borderColor: color,
      borderWidth: lw,
      opacity
    });
  };
  draw(width, height, lineWidth, radius);
  draw(innerWidth, innerHeight, Math.max(1, lineWidth * 0.45), Math.max(0, radius - gap));
}

function drawCenteredRuns(page, runs, { vcx, vcy, size, color, opacity, viewerAngle }, degrees) {
  const { box, rot } = getPageViewerBox(page);
  const tw = measureRuns(runs, size);
  const th = size * 0.72;
  const rad = (viewerAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let curVx = vcx - (tw / 2) * cos + (th / 2) * sin;
  let curVy = vcy - (tw / 2) * sin - (th / 2) * cos;

  for (const run of runs) {
    const pt = viewerToPdfPoint(box, rot, curVx, curVy, viewerAngle);
    page.drawText(run.text, {
      x: pt.x,
      y: pt.y,
      size,
      font: run.font,
      color,
      opacity,
      rotate: degrees(pt.angle)
    });
    const w = run.font.widthOfTextAtSize(run.text, size);
    curVx += w * cos;
    curVy += w * sin;
  }
}

export async function addPdfRubberStamp({
  bytes,
  preset = "approved",
  text = "",
  color = STAMP_COLORS.red,
  position = "top-right",
  opacity = 0.75,
  angle = -15,
  border = "double",
  pageRange = "all",
  signal,
  onProgress
}) {
  if (!bytes || bytes.length === 0) throw new Error("This file is empty (0 bytes).");
  const stampText = resolveStampText(preset, text);
  if (!STAMP_POSITIONS.includes(position)) throw new Error("Choose a stamp position.");
  const borderStyle = STAMP_BORDERS.includes(border) ? border : "double";
  const alpha = Number.isFinite(Number(opacity)) ? Math.min(1, Math.max(0.1, Number(opacity))) : 0.75;
  const tilt = Number.isFinite(Number(angle)) ? Math.max(-45, Math.min(45, Number(angle))) : -15;
  assertNotAborted(signal);

  const { PDFDocument, StandardFonts, degrees, rgb } = await loadPdfLib();
  assertNotAborted(signal);

  let pdfDoc = null;
  try {
    try {
      pdfDoc = await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (error) {
      if (signal?.aborted) signal.throwIfAborted();
      throw new Error(pdfFailureMessage(error));
    }
    assertNotAborted(signal);

    const pageCount = pdfDoc.getPageCount();
    if (pageCount < 1) throw new Error("The PDF contains no pages.");
    const targets = resolveTargetPages(pageRange, pageCount);
    const [red, green, blue] = parseHexColor(color, (r, g, b) => [r, g, b]);
    const fillColor = rgb(red, green, blue);

    const plan = await prepareFontPlan(pdfDoc, [stampText], {
      standardFont: StandardFonts.HelveticaBold
    });

    for (let i = 0; i < targets.length; i += 1) {
      assertNotAborted(signal);
      const page = pdfDoc.getPage(targets[i] - 1);
      const { box, rot, viewerWidth, viewerHeight } = getPageViewerBox(page);
      const margin = Math.max(20, Math.min(viewerWidth, viewerHeight) * 0.05);

      // Start from a size proportional to the page and shrink until the stamp
      // fits comfortably, so long custom text never runs off small pages.
      let size = Math.min(52, Math.max(18, viewerWidth * 0.07));
      let runs = plan.splitRuns(stampText);
      let textWidth = measureRuns(runs, size);
      let paddingX = size * 0.55;
      const maxWidth = Math.max(24, viewerWidth - margin * 2);
      for (let attempt = 0; attempt < 6 && textWidth + paddingX * 2 > maxWidth; attempt += 1) {
        size = Math.max(7, size * 0.82);
        runs = plan.splitRuns(stampText);
        textWidth = measureRuns(runs, size);
        paddingX = size * 0.55;
      }

      const textHeight = size * 0.72;
      const paddingY = size * 0.38;
      const stampWidth = textWidth + paddingX * 2;
      const stampHeight = textHeight + paddingY * 2;

      const rad = (tilt * Math.PI) / 180;
      const halfW = (Math.abs(stampWidth * Math.cos(rad)) + Math.abs(stampHeight * Math.sin(rad))) / 2;
      const halfH = (Math.abs(stampWidth * Math.sin(rad)) + Math.abs(stampHeight * Math.cos(rad))) / 2;

      let vcx;
      let vcy;
      switch (position) {
        case "top-left":
          vcx = margin + halfW;
          vcy = viewerHeight - margin - halfH;
          break;
        case "center":
          vcx = viewerWidth / 2;
          vcy = viewerHeight / 2;
          break;
        case "bottom-right":
          vcx = viewerWidth - margin - halfW;
          vcy = margin + halfH;
          break;
        case "bottom-left":
          vcx = margin + halfW;
          vcy = margin + halfH;
          break;
        default:
          vcx = viewerWidth - margin - halfW;
          vcy = viewerHeight - margin - halfH;
          break;
      }

      const center = viewerToPdfPoint(box, rot, vcx, vcy, tilt);

      drawStampBorder(page, {
        center,
        width: stampWidth,
        height: stampHeight,
        style: borderStyle,
        color: fillColor,
        opacity: alpha,
        degrees
      });
      drawCenteredRuns(page, runs, {
        vcx,
        vcy,
        size,
        color: fillColor,
        opacity: alpha,
        viewerAngle: tilt
      }, degrees);

      if (i % 10 === 0 || i === targets.length - 1) {
        onProgress?.({ done: i + 1, total: targets.length });
      }
    }

    assertNotAborted(signal);
    const outBytes = await pdfDoc.save();
    return {
      bytes: outBytes,
      pageCount,
      stampedCount: targets.length,
      stampText
    };
  } finally {
    pdfDoc = null;
  }
}
