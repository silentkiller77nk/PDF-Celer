import { loadPdfLib } from "./pdf-lib.js";

export const MAX_IMAGE_SIDE = 4000;
export const THUMB_MAX_SIDE = 96;
export const JPEG_QUALITY = 0.92;

const PAGE_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792]
};

const MARGINS = {
  none: 0,
  small: 24,
  big: 54
};

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1"]);

function ascii(bytes, start, end) {
  let out = "";
  for (let i = start; i < end && i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

export function isHeicBytes(bytes) {
  if (!bytes || bytes.length < 12) return false;
  if (ascii(bytes, 4, 8) !== "ftyp") return false;
  return HEIC_BRANDS.has(ascii(bytes, 8, 12).toLowerCase());
}

export function isHeicFile(file, headerBytes) {
  const name = file?.name ?? "";
  const type = file?.type ?? "";
  return /\.(heic|heif)$/i.test(name)
    || /^image\/(heic|heif)/i.test(type)
    || isHeicBytes(headerBytes);
}

export function detectImageFormat(file, bytes) {
  if (isHeicFile(file, bytes)) return "heic";
  if (bytes && bytes.length >= 4) {
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return "jpeg";
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return "png";
    if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  }
  const type = (file?.type ?? "").toLowerCase();
  const name = (file?.name ?? "").toLowerCase();
  if (type === "image/jpeg" || /\.(jpe?g)$/i.test(name)) return "jpeg";
  if (type === "image/png" || /\.png$/i.test(name)) return "png";
  if (type === "image/webp" || /\.webp$/i.test(name)) return "webp";
  return "unknown";
}

function readUint16(bytes, offset, littleEndian) {
  if (offset + 2 > bytes.length) return 0;
  return littleEndian
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32(bytes, offset, littleEndian) {
  if (offset + 4 > bytes.length) return 0;
  return littleEndian
    ? (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
    : ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function parseExifOrientation(bytes, tiffStart) {
  if (tiffStart + 8 > bytes.length) return 1;
  const endian = ascii(bytes, tiffStart, tiffStart + 2);
  const little = endian === "II" ? true : endian === "MM" ? false : null;
  if (little === null) return 1;

  const ifdOffset = readUint32(bytes, tiffStart + 4, little);
  const ifdStart = tiffStart + ifdOffset;
  if (ifdStart + 2 > bytes.length) return 1;

  const entries = readUint16(bytes, ifdStart, little);
  for (let i = 0; i < entries; i += 1) {
    const entryOffset = ifdStart + 2 + i * 12;
    if (entryOffset + 12 > bytes.length) break;
    const tag = readUint16(bytes, entryOffset, little);
    if (tag === 0x0112) {
      const value = readUint16(bytes, entryOffset + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

export function readJpegInfo(bytes) {
  const info = { width: 0, height: 0, orientation: 1 };
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return info;

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xFF) break;
    while (offset < bytes.length && bytes[offset] === 0xFF) offset += 1;
    if (offset >= bytes.length) break;

    const marker = bytes[offset];
    offset += 1;
    if (marker === 0xD9 || marker === 0xDA) break; // EOI or SOS
    if (marker === 0x00 || (marker >= 0xD0 && marker <= 0xD7)) continue;

    if (offset + 2 > bytes.length) break;
    const length = readUint16(bytes, offset, false);
    if (length < 2 || offset + length > bytes.length) break;

    if (marker === 0xE1 && length >= 10 && ascii(bytes, offset + 2, offset + 8) === "Exif\0\0") {
      info.orientation = parseExifOrientation(bytes, offset + 8);
    } else if (marker >= 0xC0 && marker <= 0xC3 && length >= 7) {
      info.height = readUint16(bytes, offset + 3, false);
      info.width = readUint16(bytes, offset + 5, false);
    }
    offset += length;
  }
  return info;
}

export function readPngDimensions(bytes) {
  if (!bytes || bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4E || bytes[3] !== 0x47) return null;
  const width = readUint32(bytes, 16, false);
  const height = readUint32(bytes, 20, false);
  return width > 0 && height > 0 ? { width, height } : null;
}

export function computePageLayout({
  imageWidth,
  imageHeight,
  pageSize = "fit",
  orientation = "auto",
  margin = "none"
}) {
  const w = Math.max(1, Number(imageWidth) || 1);
  const h = Math.max(1, Number(imageHeight) || 1);
  const marginPt = MARGINS[margin] ?? 0;

  let pageWidth;
  let pageHeight;
  if (pageSize === "fit") {
    let baseW = w;
    let baseH = h;
    if (orientation === "portrait" && baseW > baseH) [baseW, baseH] = [baseH, baseW];
    if (orientation === "landscape" && baseH > baseW) [baseW, baseH] = [baseH, baseW];
    pageWidth = baseW + marginPt * 2;
    pageHeight = baseH + marginPt * 2;
  } else {
    const [shortSide, longSide] = PAGE_SIZES[pageSize] ?? PAGE_SIZES.a4;
    const isLandscape = orientation === "landscape"
      || (orientation === "auto" && w > h);
    pageWidth = isLandscape ? longSide : shortSide;
    pageHeight = isLandscape ? shortSide : longSide;
  }

  const availW = Math.max(1, pageWidth - marginPt * 2);
  const availH = Math.max(1, pageHeight - marginPt * 2);
  const scale = Math.min(availW / w, availH / h);
  const drawW = w * scale;
  const drawH = h * scale;
  const x = (pageWidth - drawW) / 2;
  const y = (pageHeight - drawH) / 2;

  return { pageWidth, pageHeight, x, y, drawW, drawH };
}

async function decodeToJpegBytes(blob, maxSide = MAX_IMAGE_SIDE, quality = JPEG_QUALITY) {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
    throw new Error("This image format requires a browser canvas to decode.");
  }

  let bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  let canvas = null;
  try {
    let targetW = bitmap.width;
    let targetH = bitmap.height;
    if (targetW > maxSide || targetH > maxSide) {
      const scale = Math.min(maxSide / targetW, maxSide / targetH);
      targetW = Math.max(1, Math.round(targetW * scale));
      targetH = Math.max(1, Math.round(targetH * scale));
    }
    canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create a drawing context.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, targetW, targetH);
    context.drawImage(bitmap, 0, 0, targetW, targetH);

    const outBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Could not encode image."))),
        "image/jpeg",
        quality
      );
    });
    return new Uint8Array(await outBlob.arrayBuffer());
  } finally {
    bitmap.close?.();
    bitmap = null;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  }
}

export async function createImageThumbnail(file, maxSide = THUMB_MAX_SIDE) {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
    return "";
  }
  let bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  let canvas = null;
  try {
    const scale = Math.min(1, maxSide / Math.max(1, bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return "";
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.75);
  } finally {
    bitmap.close?.();
    bitmap = null;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  }
}

export async function inspectImageFile(file) {
  try {
    const headerSlice = typeof file.slice === "function" ? file.slice(0, 32) : file;
    const headerBytes = new Uint8Array(await headerSlice.arrayBuffer());
    const format = detectImageFormat(file, headerBytes);

    if (format === "heic") {
      return {
        status: "unsupported",
        format,
        thumbUrl: "",
        error: "HEIC/HEIF is not supported. Convert to JPG or PNG."
      };
    }

    if (format === "unknown") {
      return {
        status: "unsupported",
        format,
        thumbUrl: "",
        error: "Unsupported image format. Use JPG, PNG, or WebP."
      };
    }

    let thumbUrl = "";
    try {
      thumbUrl = await createImageThumbnail(file);
    } catch {
      return {
        status: "corrupt",
        format,
        thumbUrl: "",
        error: "This image could not be decoded."
      };
    }

    return { status: "ready", format, thumbUrl, error: "" };
  } catch {
    return {
      status: "corrupt",
      format: "unknown",
      thumbUrl: "",
      error: "This image could not be read."
    };
  }
}

async function embedOneImage(pdfDoc, file, bytes, transcodeToJpeg) {
  const format = detectImageFormat(file, bytes);
  if (format === "heic") {
    throw new Error("HEIC/HEIF is not supported. Convert to JPG or PNG.");
  }

  if (format === "jpeg") {
    const info = readJpegInfo(bytes);
    const needsTranscode = info.orientation > 1
      || info.width > MAX_IMAGE_SIDE
      || info.height > MAX_IMAGE_SIDE;
    if (!needsTranscode) {
      try {
        return await pdfDoc.embedJpg(bytes);
      } catch {
        // Fall through to canvas transcoding if pdf-lib cannot embed this JPEG.
      }
    }
  } else if (format === "png") {
    const dims = readPngDimensions(bytes);
    const needsTranscode = dims && (dims.width > MAX_IMAGE_SIDE || dims.height > MAX_IMAGE_SIDE);
    if (!needsTranscode) {
      try {
        return await pdfDoc.embedPng(bytes);
      } catch {
        // Fall through to canvas transcoding if pdf-lib cannot embed this PNG.
      }
    }
  }

  const blob = file instanceof Blob ? file : new Blob([bytes]);
  const jpegBytes = await transcodeToJpeg(blob, MAX_IMAGE_SIDE, JPEG_QUALITY);
  return pdfDoc.embedJpg(jpegBytes);
}

export async function imagesToPdf(entries, options = {}) {
  const {
    pageSize = "fit",
    orientation = "auto",
    margin = "none",
    onProgress,
    signal,
    transcodeToJpeg = decodeToJpegBytes
  } = options;

  const { PDFDocument } = await loadPdfLib();
  const pdfDoc = await PDFDocument.create();
  const failures = [];
  let convertedCount = 0;

  for (let index = 0; index < entries.length; index += 1) {
    if (signal?.aborted) {
      const abortError = new Error("Cancelled");
      abortError.name = "AbortError";
      throw abortError;
    }

    const entry = entries[index];
    if (entry.status && entry.status !== "ready") {
      failures.push({ name: entry.name, message: entry.error || "Skipped." });
      onProgress?.({ done: index + 1, total: entries.length });
      continue;
    }

    let rawBytes = null;
    try {
      rawBytes = entry.bytes ?? new Uint8Array(await entry.file.arrayBuffer());
      const embedded = await embedOneImage(pdfDoc, entry.file ?? entry, rawBytes, transcodeToJpeg);
      const layout = computePageLayout({
        imageWidth: embedded.width,
        imageHeight: embedded.height,
        pageSize,
        orientation,
        margin
      });
      const page = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);
      page.drawImage(embedded, {
        x: layout.x,
        y: layout.y,
        width: layout.drawW,
        height: layout.drawH
      });
      convertedCount += 1;
    } catch (error) {
      failures.push({
        name: entry.name,
        message: error?.message || "This image could not be converted."
      });
    } finally {
      rawBytes = null;
    }

    onProgress?.({ done: index + 1, total: entries.length });
  }

  if (convertedCount === 0) {
    throw new Error(failures[0]?.message || "No supported images could be converted.");
  }

  const bytes = await pdfDoc.save();
  return {
    bytes,
    pageCount: pdfDoc.getPageCount(),
    convertedCount,
    failures
  };
}
