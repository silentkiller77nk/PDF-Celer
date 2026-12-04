let applyUpdateFn = null;

export async function initPwaUpdates({ onUpdateAvailable } = {}) {
  try {
    const { registerSW } = await import("virtual:pwa-register");
    applyUpdateFn = registerSW({
      immediate: true,
      onNeedRefresh() {
        onUpdateAvailable?.();
      }
    });
  } catch {
    // virtual:pwa-register is only present in Vite builds/dev server.
  }
}

export async function applyPwaUpdate() {
  if (typeof applyUpdateFn === "function") {
    await applyUpdateFn(true);
  } else if (typeof window !== "undefined") {
    window.location.reload();
  }
}
