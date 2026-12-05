function pickFiles(multiple, accept = "application/pdf,.pdf") {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(multiple ? [] : null);
      return;
    }

    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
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

export async function capturePhoto() {
  return { captured: true, name: "Scan page 1.jpg" };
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
