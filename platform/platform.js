function pickFiles(multiple, accept = "application/pdf,.pdf", capture = "") {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(multiple ? [] : null);
      return;
    }

    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    if (capture) input.setAttribute("capture", capture);
    input.style.position = "fixed";
    input.style.left = "-9999px";
    input.style.top = "0";
    input.style.width = "1px";
    input.style.height = "1px";
    input.style.opacity = "0";
    input.setAttribute("aria-hidden", "true");

    let settled = false;
    let focusTimer = null;

    const cleanup = () => {
      if (focusTimer) window.clearTimeout(focusTimer);
      window.removeEventListener("focus", onWindowFocus);
      input.removeEventListener("change", onChange);
      input.removeEventListener("cancel", onCancel);
      input.remove();
    };
    const finish = (files) => {
      if (settled) return;
      settled = true;
      const selected = Array.from(files ?? []);
      cleanup();
      resolve(multiple ? selected : selected[0] ?? null);
    };
    const onChange = () => finish(input.files);
    const onCancel = () => finish([]);
    const onWindowFocus = () => {
      focusTimer = window.setTimeout(() => {
        if (!input.files || input.files.length === 0) finish([]);
      }, 800);
    };

    input.addEventListener("change", onChange, { once: true });
    input.addEventListener("cancel", onCancel, { once: true });
    window.addEventListener("focus", onWindowFocus, { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

export function openFile(accept) {
  return pickFiles(false, accept);
}

export function pickMultipleFiles(accept) {
  return pickFiles(true, accept);
}

export function pickTextFile() {
  return pickFiles(false, "text/plain,.txt");
}

const isBinary = (value) => value instanceof Blob
  || value instanceof ArrayBuffer
  || ArrayBuffer.isView(value);

function mimeForName(name) {
  if (/\.zip$/i.test(name)) return "application/zip";
  if (/\.png$/i.test(name)) return "image/png";
  if (/\.jpe?g$/i.test(name)) return "image/jpeg";
  if (/\.txt$/i.test(name)) return "text/plain;charset=utf-8";
  return "application/pdf";
}

export async function saveFile(data, filename = "PDF Celer export.pdf") {
  if (!isBinary(data)) {
    // Demo workflows still pass a plain { name } descriptor.
    return { saved: true, name: data?.name ?? filename };
  }

  if (typeof document === "undefined" || typeof URL === "undefined") {
    return { saved: false, name: filename };
  }

  const blob = data instanceof Blob
    ? data
    : new Blob([data], { type: mimeForName(filename) });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    // Give the browser a moment to start the download before releasing the URL.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { saved: true, name: filename, size: blob.size };
}

export async function shareFile(file) {
  return { shared: true, name: file?.name ?? "PDF Celer export.pdf" };
}

export function pickCapturedPhoto() {
  return pickFiles(false, "image/*", "environment");
}

export function cameraErrorMessage(error) {
  if (error?.code === "insecure-context" || error?.name === "SecurityError") {
    return "Camera access needs HTTPS or localhost. You can add photos instead.";
  }
  if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
    return "Camera access was denied. Allow it in your browser settings, or add photos instead.";
  }
  if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
    return "No camera was found on this device. You can add photos instead.";
  }
  if (error?.name === "NotReadableError" || error?.name === "AbortError") {
    return "The camera is busy or unavailable. Close other camera apps, or add photos instead.";
  }
  return "The camera could not be opened. You can add photos instead.";
}

function cameraError(name, message, code = "") {
  const error = new Error(message);
  error.name = name;
  if (code) error.code = code;
  return error;
}

export function stopCamera(camera) {
  const stream = camera?.stream ?? camera;
  for (const track of stream?.getTracks?.() ?? []) {
    try {
      track.stop();
    } catch {
      // A track may already have ended; the rest still need to be stopped.
    }
  }
  if (camera?.video) {
    try {
      camera.video.pause?.();
      camera.video.srcObject = null;
    } catch {
      // Releasing the tracks above is the important cleanup step.
    }
  }
}

async function waitForVideo(video) {
  if (video.readyState >= 2) return;
  await new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(cameraError("NotReadableError", "The camera did not provide a video frame."));
    }, 10000);
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadedmetadata", onReady);
      video.removeEventListener("error", onError);
    };
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(cameraError("NotReadableError", "The camera video could not be opened."));
    };
    video.addEventListener("loadedmetadata", onReady);
    video.addEventListener("error", onError);
  });
}

export async function startCamera() {
  if (typeof document === "undefined") {
    throw cameraError("NotSupportedError", "Camera capture requires a browser.");
  }
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    throw cameraError("SecurityError", "Camera access requires a secure context.", "insecure-context");
  }
  const mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : null;
  if (typeof mediaDevices?.getUserMedia !== "function") {
    throw cameraError("NotSupportedError", "This browser does not provide camera access.");
  }

  let stream;
  try {
    stream = await mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });
  } catch (error) {
    if (["NotAllowedError", "PermissionDeniedError", "SecurityError"].includes(error?.name)) throw error;
    stream = await mediaDevices.getUserMedia({ video: true, audio: false });
  }

  let video;
  try {
    video = document.createElement("video");
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute?.("playsinline", "");
    video.setAttribute?.("muted", "");
    video.srcObject = stream;
    await waitForVideo(video);
    await video.play();
    return { stream, video };
  } catch (error) {
    stopCamera({ stream, video });
    throw error;
  }
}

async function captureCameraFrame(camera) {
  const video = camera?.video;
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    throw cameraError("NotReadableError", "The camera has not produced a frame yet.");
  }

  let canvas;
  try {
    const scale = Math.min(1, 2400 / Math.max(video.videoWidth, video.videoHeight));
    canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw cameraError("NotSupportedError", "A drawing canvas is unavailable.");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => result ? resolve(result) : reject(cameraError("EncodeError", "The camera frame could not be encoded.")),
        "image/jpeg",
        0.92
      );
    });
    const name = `scan-page-${Date.now()}.jpg`;
    return typeof File === "function"
      ? new File([blob], name, { type: "image/jpeg", lastModified: Date.now() })
      : Object.assign(blob, { name });
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  }
}

export async function capturePhoto(camera = null) {
  if (camera?.video) return captureCameraFrame(camera);

  let session = null;
  try {
    session = await startCamera();
    return await captureCameraFrame(session);
  } catch {
    // Permission, hardware, and secure-context failures all have a photo fallback.
    return pickCapturedPhoto();
  } finally {
    if (session) stopCamera(session);
  }
}

export function registerLaunchFileConsumer(onFile) {
  if (typeof window === "undefined" || !("launchQueue" in window) || typeof window.launchQueue?.setConsumer !== "function") {
    return;
  }
  window.launchQueue.setConsumer(async (launchParams) => {
    const handle = launchParams?.files?.[0];
    if (!handle || typeof handle.getFile !== "function") return;
    const file = await handle.getFile();
    if (file) onFile(file);
  });
}

export function isStandaloneMode() {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.matchMedia?.("(display-mode: standalone)").matches
    || window.navigator?.standalone === true
  );
}

export function isIosSafari() {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  const ua = String(navigator.userAgent ?? "");
  const isIos = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && isSafari;
}
