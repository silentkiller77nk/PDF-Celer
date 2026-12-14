import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { loadPdfJs } from "./pdfjs.js";
import { MAX_CANVAS_PIXELS, computeRasterSize } from "./compress.js";

export const PROTECT_KEY_BITS = 128;
export const UNLOCK_DEFAULT_DPI = 150;
export const UNLOCK_HIGH_DPI = 200;
export const UNLOCK_JPEG_QUALITY = 0.9;

const NOT_PROTECTED_MESSAGE = "This PDF is not password-protected.";
const INCORRECT_PASSWORD_MESSAGE = "Incorrect password. Please try again.";
const EMPTY_FILE_MESSAGE = "This file is empty (0 bytes).";
const ABORT_MESSAGE = "Cancelled";

// The 32-byte password padding string from ISO 32000-1, algorithm 2.
const PASSWORD_PADDING = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a
]);

function abortError() {
  const error = new Error(ABORT_MESSAGE);
  error.name = "AbortError";
  return error;
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  return new Uint8Array(value);
}

function concatBytes(...arrays) {
  let length = 0;
  for (const array of arrays) length += array.length;
  const output = new Uint8Array(length);
  let offset = 0;
  for (const array of arrays) {
    output.set(array, offset);
    offset += array.length;
  }
  return output;
}

function bytesToHex(bytes) {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

function passwordToBytes(password) {
  const text = String(password ?? "");
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    bytes[index] = text.charCodeAt(index) & 0xff;
  }
  return bytes;
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }
  for (let index = 0; index < length; index += 1) {
    bytes[index] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

// One-shot MD5 (RFC 1321). Encryption only hashes short keys and the password
// material, so a compact byte-array implementation is enough.
const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
];
const MD5_CONSTANTS = Array.from(
  { length: 64 },
  (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0
);

function rotateLeft(value, shift) {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

function md5(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const paddedLength = (((bytes.length + 8) >> 6) + 1) * 64;
  const message = new Uint8Array(paddedLength);
  message.set(bytes);
  message[bytes.length] = 0x80;
  const view = new DataView(message.buffer);
  const bitLengthLow = (bytes.length << 3) >>> 0;
  const bitLengthHigh = Math.floor(bytes.length / 0x20000000) >>> 0;
  view.setUint32(paddedLength - 8, bitLengthLow, true);
  view.setUint32(paddedLength - 4, bitLengthHigh, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const words = new Uint32Array(16);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(offset + index * 4, true);
    }

    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let index = 0; index < 64; index += 1) {
      let f;
      let wordIndex;
      if (index < 16) {
        f = (b & c) | (~b & d);
        wordIndex = index;
      } else if (index < 32) {
        f = (d & b) | (~d & c);
        wordIndex = (5 * index + 1) % 16;
      } else if (index < 48) {
        f = b ^ c ^ d;
        wordIndex = (3 * index + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        wordIndex = (7 * index) % 16;
      }
      const sum = (a + f + MD5_CONSTANTS[index] + words[wordIndex]) >>> 0;
      const nextB = (b + rotateLeft(sum, MD5_SHIFTS[index])) >>> 0;
      a = d;
      d = c;
      c = b;
      b = nextB;
    }

    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const digest = new Uint8Array(16);
  const digestView = new DataView(digest.buffer);
  digestView.setUint32(0, a0, true);
  digestView.setUint32(4, b0, true);
  digestView.setUint32(8, c0, true);
  digestView.setUint32(12, d0, true);
  return digest;
}

// RC4, required by the Standard security handler when V=2/R=3.
function rc4(key, input) {
  const state = new Uint8Array(256);
  for (let index = 0; index < 256; index += 1) state[index] = index;

  let j = 0;
  for (let index = 0; index < 256; index += 1) {
    const keyByte = key[index % key.length];
    j = (j + state[index] + keyByte) & 0xff;
    const temporary = state[index];
    state[index] = state[j];
    state[j] = temporary;
  }

  const output = new Uint8Array(input.length);
  let i = 0;
  j = 0;
  for (let index = 0; index < input.length; index += 1) {
    i = (i + 1) & 0xff;
    j = (j + state[i]) & 0xff;
    const temporary = state[i];
    state[i] = state[j];
    state[j] = temporary;
    output[index] = input[index] ^ state[(state[i] + state[j]) & 0xff];
  }
  return output;
}

function padPassword(passwordBytes) {
  const padded = new Uint8Array(32);
  const count = Math.min(32, passwordBytes.length);
  padded.set(passwordBytes.subarray(0, count));
  for (let index = count; index < 32; index += 1) {
    padded[index] = PASSWORD_PADDING[index - count];
  }
  return padded;
}

function littleEndianInt32(value) {
  const unsigned = value >>> 0;
  return new Uint8Array([
    unsigned & 0xff,
    (unsigned >>> 8) & 0xff,
    (unsigned >>> 16) & 0xff,
    (unsigned >>> 24) & 0xff
  ]);
}

function xorKey(key, mask) {
  const result = new Uint8Array(key.length);
  for (let index = 0; index < key.length; index += 1) {
    result[index] = key[index] ^ mask;
  }
  return result;
}

// PDF permission flags are a signed 32-bit integer. Every bit stays set except
// the three we honestly control: printing (bit 3), modifying (bit 4), and
// copying (bit 5). Modifying page content is always restricted.
export function buildPdfPermissions({ allowPrinting = true, allowCopying = true } = {}) {
  let permissions = -1;
  permissions &= ~0x8;
  if (!allowPrinting) permissions &= ~0x4;
  if (!allowCopying) permissions &= ~0x10;
  return permissions | 0;
}

function ownerValue(passwordBytes) {
  let hash = md5(padPassword(passwordBytes));
  for (let round = 0; round < 50; round += 1) hash = md5(hash);

  let value = rc4(hash, padPassword(passwordBytes));
  for (let round = 1; round <= 19; round += 1) {
    value = rc4(xorKey(hash, round), value);
  }
  return value;
}

function fileEncryptionKey(passwordBytes, ownerBytes, permissions, fileId) {
  const keyMaterial = concatBytes(
    padPassword(passwordBytes),
    ownerBytes,
    littleEndianInt32(permissions),
    fileId
  );
  let hash = md5(keyMaterial);
  for (let round = 0; round < 50; round += 1) hash = md5(hash);
  return hash;
}

function userValue(fileKey, fileId) {
  let value = md5(concatBytes(PASSWORD_PADDING, fileId));
  value = rc4(fileKey, value);
  for (let round = 1; round <= 19; round += 1) {
    value = rc4(xorKey(fileKey, round), value);
  }
  const output = new Uint8Array(32);
  output.set(value.subarray(0, 16));
  return output;
}

function objectKey(fileKey, objectNumber, generationNumber) {
  const material = concatBytes(fileKey, new Uint8Array([
    objectNumber & 0xff,
    (objectNumber >>> 8) & 0xff,
    (objectNumber >>> 16) & 0xff,
    generationNumber & 0xff,
    (generationNumber >>> 8) & 0xff
  ]));
  return md5(material).subarray(0, Math.min(fileKey.length + 5, 16));
}

function sameRef(left, right) {
  return Boolean(left && right)
    && left.objectNumber === right.objectNumber
    && left.generationNumber === right.generationNumber;
}

function encryptValue(value, key, classes, seen) {
  const { PDFArray, PDFDict, PDFHexString, PDFRawStream, PDFString } = classes;

  if (value instanceof PDFString || value instanceof PDFHexString) {
    return PDFHexString.of(bytesToHex(rc4(key, value.asBytes())));
  }

  if (value instanceof PDFRawStream) {
    if (seen.has(value)) return value;
    seen.add(value);
    encryptValue(value.dict, key, classes, seen);
    value.contents = rc4(key, value.contents);
    return value;
  }

  if (value instanceof PDFDict) {
    if (seen.has(value)) return value;
    seen.add(value);
    for (const [name, child] of value.entries()) {
      const next = encryptValue(child, key, classes, seen);
      if (next !== child) value.set(name, next);
    }
    return value;
  }

  if (value instanceof PDFArray) {
    if (seen.has(value)) return value;
    seen.add(value);
    for (let index = 0; index < value.size(); index += 1) {
      const child = value.get(index);
      const next = encryptValue(child, key, classes, seen);
      if (next !== child) value.set(index, next);
    }
    return value;
  }

  return value;
}

async function inspectEncryptedInput(input, { protect }) {
  const { PDFDocument } = await loadPdfLib();
  try {
    const document = await PDFDocument.load(input, { updateMetadata: false });
    if (document.isEncrypted) {
      return protect ? "encrypted" : "encrypted";
    }
    return protect ? "plain" : "plain";
  } catch (error) {
    if (isEncryptedPdfError(error)) return "encrypted";
    throw new Error("This file is corrupt or not a PDF.");
  }
}

// Protect with the PDF Standard security handler, V=2 / R=3 (RC4, 128-bit).
// Text and vector content are preserved because the original objects are
// re-saved and encrypted rather than rasterized.
export async function protectPdf({
  bytes,
  password,
  allowPrinting = true,
  allowCopying = true,
  signal,
  onProgress
} = {}) {
  if (!bytes || !bytes.byteLength) throw new Error(EMPTY_FILE_MESSAGE);
  const passwordValue = String(password ?? "");
  if (!passwordValue.trim()) throw new Error("Enter a password to protect this PDF.");
  if (signal?.aborted) throw abortError();

  let input = toBytes(bytes);
  let source = null;
  let passwordBytes = null;
  let fileKey = null;

  try {
    const classes = await loadPdfLib();
    const { PDFDocument, PDFHexString } = classes;
    if (signal?.aborted) throw abortError();

    try {
      source = await PDFDocument.load(input, { updateMetadata: false });
    } catch (error) {
      if (isEncryptedPdfError(error)) throw new Error("This PDF is already password-protected.");
      throw new Error("This file is corrupt or not a PDF.");
    }

    const pageCount = source.getPageCount();
    if (pageCount < 1) throw new Error("The PDF contains no pages.");

    // Flush pending pdf-lib objects before encrypting so no new strings or
    // streams can be created after the encryption pass.
    if (typeof source.flush === "function") await source.flush();
    if (signal?.aborted) throw abortError();

    passwordBytes = passwordToBytes(passwordValue);
    const permissions = buildPdfPermissions({ allowPrinting, allowCopying });
    const ownerBytes = ownerValue(passwordBytes);
    const fileId = randomBytes(16);
    fileKey = fileEncryptionKey(passwordBytes, ownerBytes, permissions, fileId);
    const userBytes = userValue(fileKey, fileId);

    const context = source.context;
    const idHex = bytesToHex(fileId);
    context.trailerInfo.ID = context.obj([
      PDFHexString.of(idHex),
      PDFHexString.of(idHex)
    ]);

    const encryptionDictionary = context.obj({
      Filter: "Standard",
      V: 2,
      R: 3,
      Length: PROTECT_KEY_BITS,
      P: permissions,
      O: PDFHexString.of(bytesToHex(ownerBytes)),
      U: PDFHexString.of(bytesToHex(userBytes))
    });
    const encryptionRef = context.register(encryptionDictionary);

    for (const [ref, object] of context.enumerateIndirectObjects()) {
      if (sameRef(ref, encryptionRef)) continue;
      const key = objectKey(fileKey, ref.objectNumber, ref.generationNumber);
      encryptValue(object, key, classes, new WeakSet());
    }

    context.trailerInfo.Encrypt = encryptionRef;
    onProgress?.({ currentPage: 1, totalPages: 1 });
    if (signal?.aborted) throw abortError();

    const outputBytes = toBytes(await source.save({
      useObjectStreams: false,
      updateFieldAppearances: false
    }));
    if (signal?.aborted) throw abortError();

    return {
      kind: "protect-with-password",
      bytes: outputBytes,
      size: outputBytes.byteLength,
      pageCount,
      encryption: `RC4 ${PROTECT_KEY_BITS}-bit`,
      allowPrinting: Boolean(allowPrinting),
      allowCopying: Boolean(allowCopying),
      permissions
    };
  } finally {
    input = null;
    source = null;
    passwordBytes = null;
    fileKey = null;
  }
}

async function createBrowserSession(input, password, signal) {
  const pdfjsLib = await loadPdfJs();
  if (signal?.aborted) throw abortError();

  const loadingTask = pdfjsLib.getDocument({
    // PDF.js transfers its input buffer to the worker, so pass a copy.
    data: new Uint8Array(input),
    password
  });
  let destroyed = false;
  const destroy = async () => {
    if (destroyed) return;
    destroyed = true;
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup errors on an already-destroyed document.
    }
  };
  const onAbort = () => {
    void destroy();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const doc = await loadingTask.promise;
    if (signal?.aborted) {
      await destroy();
      throw abortError();
    }
    return { doc, destroy };
  } catch (error) {
    await destroy();
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

async function rasterizeBrowserPage(doc, { pageNumber, widthPx, heightPx, scale, quality, signal }) {
  const page = await doc.getPage(pageNumber);
  let canvas = null;
  let renderTask = null;
  const onAbort = () => {
    try {
      renderTask?.cancel();
    } catch {
      // Ignore cancellation errors on already-finished tasks.
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const viewport = page.getViewport({ scale });
    canvas = document.createElement("canvas");
    canvas.width = Math.max(1, widthPx);
    canvas.height = Math.max(1, heightPx);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create a drawing context.");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);

    renderTask = page.render({ canvasContext: context, viewport });
    await renderTask.promise;
    if (signal?.aborted) throw abortError();

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Could not encode page image."))),
        "image/jpeg",
        quality
      );
    });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
    try {
      const cleaned = page.cleanup();
      if (cleaned && typeof cleaned.catch === "function") cleaned.catch(() => {});
    } catch {
      // Ignore cleanup errors if the document was already destroyed.
    }
  }
}

function mapUnlockError(error, signal) {
  if (signal?.aborted || error?.name === "AbortError") return abortError();
  if (error?.name === "PasswordException" || /incorrect password/i.test(error?.message ?? "")) {
    return new Error(INCORRECT_PASSWORD_MESSAGE);
  }
  if (error?.name === "InvalidPDFException") {
    return new Error("This file is corrupt or not a PDF.");
  }
  return error;
}

// Remove a password by rendering every page with PDF.js and rebuilding the PDF
// from JPEGs. This is deliberately honest: the result has no selectable text.
// `openPdf` and `rasterizePage` may be injected for Node tests; the browser
// defaults are created lazily and cleaned up in a finally block.
export async function unlockPdf({
  bytes,
  password,
  dpi = UNLOCK_DEFAULT_DPI,
  rasterizePage,
  openPdf,
  signal,
  onProgress
} = {}) {
  if (!bytes || !bytes.byteLength) throw new Error(EMPTY_FILE_MESSAGE);
  const passwordValue = String(password ?? "");
  if (!passwordValue.trim()) throw new Error("Enter the PDF password.");
  if (signal?.aborted) throw abortError();

  // Always hand a signal to the rasterizer so page rendering can be cancelled
  // even when the caller does not create one.
  if (!signal) signal = new AbortController().signal;

  const targetDpi = Math.min(600, Math.max(36, Number(dpi) || UNLOCK_DEFAULT_DPI));
  const input = toBytes(bytes);

  const encryptionState = await inspectEncryptedInput(input, { protect: false });
  if (encryptionState !== "encrypted") throw new Error(NOT_PROTECTED_MESSAGE);
  if (signal?.aborted) throw abortError();

  let session = null;
  let sourceBytes = input;

  try {
    if (typeof openPdf === "function") {
      session = await openPdf({ bytes: sourceBytes, password: passwordValue, signal });
    } else {
      if (typeof document === "undefined") {
        throw new Error("Unlocking requires a page rasterizer.");
      }
      session = await createBrowserSession(sourceBytes, passwordValue, signal);
    }

    if (!session?.doc) throw new Error("This file is corrupt or not a PDF.");
    const doc = session.doc;
    const pageCount = Number(doc.numPages) || 0;
    if (pageCount < 1) throw new Error("The PDF contains no pages.");
    if (signal?.aborted) throw abortError();

    let renderPage = rasterizePage;
    if (typeof renderPage !== "function") {
      if (typeof document === "undefined") {
        throw new Error("Unlocking requires a page rasterizer.");
      }
      renderPage = (request) => rasterizeBrowserPage(doc, request);
    }

    const { PDFDocument } = await loadPdfLib();
    const output = await PDFDocument.create();
    const clampedPages = [];

    for (let index = 0; index < pageCount; index += 1) {
      if (signal?.aborted) throw abortError();

      // The viewport at scale 1 applies page rotation, so the rebuilt page is
      // always upright and keeps the original point dimensions.
      const sourcePage = await doc.getPage(index + 1);
      let widthPt;
      let heightPt;
      try {
        const viewport = sourcePage.getViewport({ scale: 1 });
        widthPt = Math.max(1, viewport.width);
        heightPt = Math.max(1, viewport.height);
      } finally {
        try {
          const cleaned = sourcePage.cleanup();
          if (cleaned && typeof cleaned.catch === "function") cleaned.catch(() => {});
        } catch {
          // Ignore cleanup errors if the document was already destroyed.
        }
      }

      const raster = computeRasterSize(widthPt, heightPt, targetDpi, MAX_CANVAS_PIXELS);
      if (raster.clamped) clampedPages.push(index + 1);

      let jpeg = await renderPage({
        pageNumber: index + 1,
        totalPages: pageCount,
        widthPt,
        heightPt,
        widthPx: raster.widthPx,
        heightPx: raster.heightPx,
        scale: raster.scale,
        quality: UNLOCK_JPEG_QUALITY,
        signal
      });

      // Discard a late page if the user cancelled while it was rendering.
      if (signal?.aborted) {
        jpeg = null;
        throw abortError();
      }
      if (!jpeg || !jpeg.byteLength) throw new Error("Could not render page images.");

      const jpegBytes = new Uint8Array(jpeg);
      jpeg = null;
      const image = await output.embedJpg(jpegBytes);
      const page = output.addPage([widthPt, heightPt]);
      page.drawImage(image, { x: 0, y: 0, width: widthPt, height: heightPt });

      onProgress?.({ currentPage: index + 1, totalPages: pageCount });
    }

    if (signal?.aborted) throw abortError();
    const outputBytes = toBytes(await output.save({ useObjectStreams: true }));
    if (signal?.aborted) throw abortError();

    return {
      kind: "unlock-pdf",
      bytes: outputBytes,
      size: outputBytes.byteLength,
      pageCount,
      dpi: targetDpi,
      clampedPages
    };
  } catch (error) {
    throw mapUnlockError(error, signal);
  } finally {
    if (session?.destroy) {
      try {
        await session.destroy();
      } catch {
        // Ignore cleanup errors on an already-destroyed document.
      }
    }
    session = null;
    sourceBytes = null;
  }
}
