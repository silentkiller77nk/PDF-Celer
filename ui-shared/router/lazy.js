// Screen modules are loaded on demand so the initial shell stays small.
// Loaders are cached and de-duplicated; a failed load is retried on the next
// navigation instead of being cached forever.
const screenLoaders = {
  tools: () => import("../screens/tools.js"),
  viewer: () => import("../screens/viewer.js"),
  editor: () => import("../screens/editor.js"),
  scan: () => import("../screens/scan.js"),
  pages: () => import("../screens/pages-manager.js"),
  crop: () => import("../screens/crop.js"),
  comments: () => import("../screens/comments.js"),
  presentation: () => import("../screens/presentation.js"),
  "read-aloud": () => import("../screens/read-aloud.js")
};

const modules = new Map();
const pending = new Map();

export function screenModuleName(screen) {
  if (screen === "tools" || screen === "tool" || screen === "processing" || screen === "result") return "tools";
  if (screen === "viewer" || screen === "editor" || screen === "scan" || screen === "pages"
    || screen === "presentation" || screen === "read-aloud") return screen;
  return null;
}

export function getScreenModule(name) {
  return modules.get(name) ?? null;
}

export function loadScreen(name) {
  const loaded = modules.get(name);
  if (loaded) return Promise.resolve(loaded);
  const loader = screenLoaders[name];
  if (!loader) return Promise.resolve(null);
  if (!pending.has(name)) {
    pending.set(name, loader().then((module) => {
      modules.set(name, module);
      pending.delete(name);
      return module;
    }).catch((error) => {
      pending.delete(name);
      throw error;
    }));
  }
  return pending.get(name);
}
