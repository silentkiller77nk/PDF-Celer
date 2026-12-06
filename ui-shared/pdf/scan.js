export const SCAN_MAX_SIDE = 2400;
export const MIN_CROP_SIZE = 0.02;

export const FULL_CROP = Object.freeze({ left: 0, top: 0, width: 1, height: 1 });

export const SCAN_FILTERS = Object.freeze([
  { id: "original", label: "Original" },
  { id: "enhanced", label: "Enhanced", note: "Clean Document" },
  { id: "grayscale", label: "Grayscale" },
  { id: "bw", label: "B&W" }
]);

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, Number(value) || 0));

export function normalizeCrop(crop = FULL_CROP) {
  let left = clamp(crop?.left ?? 0);
  let top = clamp(crop?.top ?? 0);
  let width = clamp(crop?.width ?? 1);
  let height = clamp(crop?.height ?? 1);

  width = Math.min(1, Math.max(MIN_CROP_SIZE, width));
  height = Math.min(1, Math.max(MIN_CROP_SIZE, height));
  if (left + width > 1) left = 1 - width;
  if (top + height > 1) top = 1 - height;
  if (left + width > 1) width = 1 - left;
  if (top + height > 1) height = 1 - top;

  return { left, top, width, height };
}

export function moveCropHandle(crop, handle, x, y) {
  const current = normalizeCrop(crop);
  const right = current.left + current.width;
  const bottom = current.top + current.height;
  const pointX = clamp(x);
  const pointY = clamp(y);

  let left = current.left;
  let top = current.top;
  let newRight = right;
  let newBottom = bottom;
  if (handle.includes("w")) left = Math.min(pointX, right - MIN_CROP_SIZE);
  if (handle.includes("e")) newRight = Math.max(pointX, left + MIN_CROP_SIZE);
  if (handle.includes("n")) top = Math.min(pointY, bottom - MIN_CROP_SIZE);
  if (handle.includes("s")) newBottom = Math.max(pointY, top + MIN_CROP_SIZE);

  return normalizeCrop({
    left,
    top,
    width: newRight - left,
    height: newBottom - top
  });
}

export function setCropInset(crop, side, inset) {
  const current = normalizeCrop(crop);
  const amount = clamp(inset, 0, 1 - MIN_CROP_SIZE);
  if (side === "left") {
    const right = current.left + current.width;
    const left = Math.min(amount, right - MIN_CROP_SIZE);
    return normalizeCrop({ ...current, left, width: right - left });
  }
  if (side === "right") {
    const right = Math.max(1 - amount, current.left + MIN_CROP_SIZE);
    return normalizeCrop({ ...current, width: right - current.left });
  }
  if (side === "top") {
    const bottom = current.top + current.height;
    const top = Math.min(amount, bottom - MIN_CROP_SIZE);
    return normalizeCrop({ ...current, top, height: bottom - top });
  }
  if (side === "bottom") {
    const bottom = Math.max(1 - amount, current.top + MIN_CROP_SIZE);
    return normalizeCrop({ ...current, height: bottom - current.top });
  }
  return current;
}

export function rotateCrop90(crop) {
  const current = normalizeCrop(crop);
  return normalizeCrop({
    left: 1 - current.top - current.height,
    top: current.left,
    width: current.height,
    height: current.width
  });
}

export function rotatedDimensions(width, height, rotation = 0) {
  const normalized = ((Number(rotation) % 360) + 360) % 360;
  return normalized === 90 || normalized === 270
    ? { width: Math.max(1, Number(height) || 1), height: Math.max(1, Number(width) || 1) }
    : { width: Math.max(1, Number(width) || 1), height: Math.max(1, Number(height) || 1) };
}

export function scanOutputDimensions(imageWidth, imageHeight, rotation = 0, crop = FULL_CROP, maxSide = SCAN_MAX_SIDE) {
  const rotated = rotatedDimensions(imageWidth, imageHeight, rotation);
  const selection = normalizeCrop(crop);
  const croppedWidth = Math.max(1, rotated.width * selection.width);
  const croppedHeight = Math.max(1, rotated.height * selection.height);
  const cap = Math.max(1, Number(maxSide) || SCAN_MAX_SIDE);
  const scale = Math.min(1, cap / Math.max(croppedWidth, croppedHeight));
  return {
    width: Math.max(1, Math.round(croppedWidth * scale)),
    height: Math.max(1, Math.round(croppedHeight * scale))
  };
}

function luminance(red, green, blue) {
  return Math.round(red * 0.2126 + green * 0.7152 + blue * 0.0722);
}

function luminanceHistogram(data) {
  const histogram = new Uint32Array(256);
  for (let index = 0; index < data.length; index += 4) {
    histogram[luminance(data[index], data[index + 1], data[index + 2])] += 1;
  }
  return histogram;
}

function histogramLevel(histogram, count, fraction, round) {
  const target = round === "floor" ? Math.floor((count - 1) * fraction) : Math.ceil((count - 1) * fraction);
  let seen = 0;
  for (let level = 0; level < histogram.length; level += 1) {
    seen += histogram[level];
    if (seen > target) return level;
  }
  return 255;
}

function otsuThreshold(histogram, count) {
  let total = 0;
  for (let level = 0; level < 256; level += 1) total += level * histogram[level];

  let backgroundCount = 0;
  let backgroundSum = 0;
  let bestVariance = -1;
  let threshold = 127;
  for (let level = 0; level < 256; level += 1) {
    backgroundCount += histogram[level];
    if (!backgroundCount) continue;
    const foregroundCount = count - backgroundCount;
    if (!foregroundCount) break;
    backgroundSum += level * histogram[level];
    const backgroundMean = backgroundSum / backgroundCount;
    const foregroundMean = (total - backgroundSum) / foregroundCount;
    const variance = backgroundCount * foregroundCount * (backgroundMean - foregroundMean) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      threshold = level;
    }
  }
  return threshold;
}

export function applyScanFilter(imageData, filter = "original") {
  const { width, height } = imageData;
  const source = imageData.data;
  const data = new Uint8ClampedArray(source.length);
  if (filter === "original") {
    data.set(source);
    return { width, height, data };
  }

  const count = Math.max(1, Math.floor(source.length / 4));
  const histogram = luminanceHistogram(source);
  const low = histogramLevel(histogram, count, 0.05, "floor");
  const high = histogramLevel(histogram, count, 0.95, "ceil");
  const threshold = filter === "bw" ? otsuThreshold(histogram, count) : 0;

  for (let index = 0; index < source.length; index += 4) {
    const luma = luminance(source[index], source[index + 1], source[index + 2]);
    let value = luma;
    if (filter === "enhanced") {
      value = high > low ? Math.round(((luma - low) / (high - low)) * 255) : luma;
      value = Math.min(255, Math.max(0, value));
    } else if (filter === "bw") {
      value = luma > threshold ? 255 : 0;
    }
    data[index] = value;
    data[index + 1] = value;
    data[index + 2] = value;
    data[index + 3] = source[index + 3];
  }
  return { width, height, data };
}

export function defaultScanFilename(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `scan - ${year}-${month}-${day}.pdf`;
}

export function ensurePdfFilename(value) {
  const cleaned = String(value ?? "")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!cleaned) return "scanned-document.pdf";
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`;
}
