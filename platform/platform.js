export function openFile() {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(null);
      return;
    }

    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,.pdf";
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
    const finish = (file) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(file ?? null);
    };
    const onChange = () => finish(input.files?.[0] ?? null);
    const onCancel = () => finish(null);
    const onWindowFocus = () => {
      focusTimer = window.setTimeout(() => {
        if (!input.files || input.files.length === 0) finish(null);
      }, 800);
    };

    input.addEventListener("change", onChange, { once: true });
    input.addEventListener("cancel", onCancel, { once: true });
    window.addEventListener("focus", onWindowFocus, { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

export async function saveFile(file) {
  return { saved: true, name: file?.name ?? "PDF Celer export.pdf" };
}

export async function shareFile(file) {
  return { shared: true, name: file?.name ?? "PDF Celer export.pdf" };
}

export async function capturePhoto() {
  return { captured: true, name: "Scan page 1.jpg" };
}
