import { advanceWorkflow, createInitialState, isDeveloperMode, layoutForWidth, openTool } from "./app-state.js";
import { getTool } from "./components.js";
import { capturePhoto, openFile, saveFile, shareFile } from "../platform/platform.js";
import { cancelViewerPassword, submitViewerPassword, syncViewer } from "./screens/viewer.js";
import { storage } from "./storage.js";
import { render as renderView } from "./router/render.js";

const app = document.querySelector("#app");
const state = Object.assign(createInitialState(), {
  layout: layoutForWidth(window.innerWidth),
  developerMode: isDeveloperMode(window.location.search),
  theme: storage.get("theme", "dark"),
  recent: true,
  dialog: null,
  toast: "",
  modalStep: 0,
  selectedPages: [],
  page: 1,
  zoom: 100,
  editorTool: "Select",
  fileName: "Quarterly report.pdf",
  outputName: "Quarterly report - compressed.pdf",
  searchPanel: false,
  bookmarkPanel: false,
  plusMenu: false,
  processing: false,
  pdfFile: null,
  pdfLoading: false,
  pdfPageCount: 0,
  pdfPasswordRequired: false,
  pdfPasswordError: ""
});

const render = () => {
  renderView(state);
  syncViewer(state, {
    render,
    onError: (message) => {
      state.errorMessage = message;
      setScreen("error");
    }
  });
};

function showToast(message) {
  state.toast = message;
  render();
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => {
    state.toast = "";
    render();
  }, 3000);
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function pdfFileRecord(file) {
  return { name: file.name, size: formatFileSize(file.size), pages: 1, file };
}

function openPdfFile(file) {
  state.files = [pdfFileRecord(file)];
  state.fileName = file.name;
  state.recent = true;
  state.pdfFile = file;
  state.page = 1;
  state.zoom = 100;
  state.pdfLoading = true;
  state.pdfPageCount = 0;
  state.pdfPasswordRequired = false;
  state.pdfPasswordError = "";
  setScreen("viewer");
}

function setScreen(screen) {
  state.screen = screen;
  state.dialog = null;
  state.plusMenu = false;
  render();
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  window.scrollTo({ top: 0, behavior });
}

async function runPlatform(operation, message) {
  try {
    const result = await operation();
    showToast(message(result));
  } catch (error) {
    console.error(error);
    state.errorMessage = "The demo action could not be completed. Please try again.";
    setScreen("error");
  }
}

function startProcessing() {
  state.screen = "processing";
  state.step = 3;
  state.progress = 0;
  render();
  window.clearInterval(startProcessing.timer);
  startProcessing.timer = window.setInterval(() => {
    state.progress = Math.min(100, state.progress + 20);
    if (state.progress >= 100) {
      window.clearInterval(startProcessing.timer);
      state.screen = "result";
      render();
      return;
    }
    render();
  }, 150);
}

function backWorkflow() {
  state.screen = "tools";
  state.step = 1;
}

app.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.matches("[data-screen]")) {
    const screen = button.dataset.screen;
    if (state.screen === "editor" && state.editorChanged && screen !== "editor") {
      state.pendingScreen = screen;
      state.dialog = "unsaved";
      render();
      return;
    }
    if (screen === "editor") state.editorChanged = false;
    setScreen(screen);
    return;
  }
  if (button.dataset.tool) {
    const next = openTool(state, button.dataset.tool);
    if (next !== state) {
      Object.assign(state, next);
      state.fileName = state.fileName || "Sample document.pdf";
      state.outputName = `${state.fileName.replace(/\.pdf$/i, "")} - ${getTool(button.dataset.tool).name.toLowerCase()}.pdf`;
      render();
    }
    return;
  }
  if (button.dataset.filter) {
    state.filter = button.dataset.filter;
    render();
    return;
  }
  if (button.dataset.choice) {
    state.compression = button.dataset.choice;
    render();
    return;
  }
  if (button.dataset.setting) {
    const [setting, value] = button.dataset.setting.split(":");
    if (setting === "theme") {
      state.theme = value;
      storage.set("theme", value);
    } else state[setting] = value;
    render();
    return;
  }
  if (button.dataset.editorTool) {
    state.editorTool = button.dataset.editorTool;
    state.editorChanged = true;
    render();
    return;
  }
  if (button.dataset.selectPage) {
    const page = Number(button.dataset.selectPage);
    state.selectedPages = state.selectedPages.includes(page)
      ? state.selectedPages.filter((selected) => selected !== page)
      : [...state.selectedPages, page];
    render();
    return;
  }
  if (button.dataset.pageAction) {
    const action = button.dataset.pageAction;
    const pageOrder = state.pageOrder ?? Array.from({ length: state.pageCount ?? 12 }, (_, index) => index + 1);
    if (action === "Delete") {
      state.pageOrder = pageOrder.filter((page) => !state.selectedPages.includes(page));
      state.pageCount = Math.max(1, state.pageOrder.length);
    }
    if (action === "Insert blank") {
      state.pageOrder = [...pageOrder, Math.max(0, ...pageOrder) + 1];
      state.pageCount = state.pageOrder.length;
    }
    state.selectedPages = [];
    showToast(`${action} preview updated`);
    return;
  }
  if (button.dataset.scanFilter) {
    state.scanFilter = button.dataset.scanFilter;
    render();
    return;
  }
  if (button.dataset.page) {
    state.page = Number(button.dataset.page);
    render();
    return;
  }
  const action = button.dataset.action;
  if (!action) return;
  if (action.startsWith("remove-file:")) {
    state.files.splice(Number(action.split(":")[1]), 1);
    render();
    return;
  }
  switch (action) {
    case "open-file":
    case "add-file":
      await runPlatform(openFile, (file) => {
        if (!file) return "No file selected";
        if (action === "add-file") {
          state.files = [...state.files, pdfFileRecord(file)];
          state.fileName = file.name;
          state.recent = true;
          render();
          return "File added";
        }
        openPdfFile(file);
        return "Opening PDF";
      });
      break;
    case "create-new":
      Object.assign(state, openTool(state, "text-to-pdf"));
      state.files = [{ name: "New document.txt", size: "0 KB", pages: 1 }];
      state.outputName = "New document.pdf";
      state.screen = "tool";
      render();
      break;
    case "start-scan":
      state.scanStep = "camera";
      setScreen("scan");
      break;
    case "capture":
      await runPlatform(capturePhoto, () => {
        state.scanStep = "crop";
        state.scanPages = (state.scanPages ?? 0) + 1;
        render();
        return "Sample page captured";
      });
      break;
    case "scan-gallery":
      state.scanStep = "crop";
      state.scanPages = (state.scanPages ?? 0) + 1;
      render();
      showToast("Sample image added");
      break;
    case "scan-next":
      state.scanStep = "filters";
      render();
      break;
    case "scan-back":
      state.scanStep = "crop";
      render();
      break;
    case "scan-export":
      state.activeTool = "scan-document-to-pdf";
      state.outputName = "Scanned document.pdf";
      state.screen = "result";
      render();
      break;
    case "next-step":
      if (!state.files.length) {
        showToast("Add at least one sample file to continue");
        break;
      }
      Object.assign(state, advanceWorkflow(state));
      render();
      break;
    case "previous-step":
      state.step = Math.max(1, state.step - 1);
      render();
      break;
    case "start-processing":
      startProcessing();
      break;
    case "cancel-processing":
      window.clearInterval(startProcessing.timer);
      state.screen = "tool";
      state.step = 2;
      render();
      break;
    case "back-workflow":
      backWorkflow();
      render();
      break;
    case "save-result":
    case "save-editor":
      await runPlatform(() => saveFile({ name: state.outputName }), (result) => `Saved ${result.name}`);
      if (action === "save-editor") state.editorChanged = false;
      render();
      break;
    case "share-result":
      await runPlatform(() => shareFile({ name: state.outputName }), () => "Share preview ready");
      break;
    case "share-recent":
      await runPlatform(() => shareFile({ name: state.fileName }), () => "Share preview ready");
      break;
    case "open-editor":
      state.editorChanged = false;
      setScreen("editor");
      break;
    case "cancel-password":
      cancelViewerPassword(state, { render });
      break;
    case "do-another":
      Object.assign(state, openTool(state, state.activeTool));
      render();
      break;
    case "clear-recent":
      state.dialog = "confirm-delete";
      render();
      break;
    case "confirm-remove":
      state.recent = false;
      state.dialog = null;
      showToast("Removed from recent files");
      break;
    case "remove-recent":
      state.dialog = "confirm-delete";
      render();
      break;
    case "recent-menu":
      state.dialog = "recent-menu";
      render();
      break;
    case "rename":
      state.dialog = "rename";
      render();
      break;
    case "confirm-rename": {
      const name = document.querySelector("#rename-input")?.value.trim();
      if (name) state.fileName = /\.pdf$/i.test(name) ? name : `${name}.pdf`;
      state.dialog = null;
      showToast("File renamed");
      break;
    }
    case "close-dialog":
      if (event.target === button || button.closest(".dialog")) {
        state.dialog = null;
        render();
      }
      break;
    case "dismiss-recovery":
      state.dialog = null;
      render();
      break;
    case "recover-draft":
      state.dialog = null;
      state.recent = true;
      setScreen("viewer");
      break;
    case "recover":
      state.dialog = "recover";
      render();
      break;
    case "error-preview":
      state.errorMessage = "The sample preview could not be loaded. Your original file is unchanged.";
      setScreen("error");
      break;
    case "large-file":
      state.dialog = "large-file";
      render();
      break;
    case "continue-large-file":
      state.dialog = null;
      state.screen = "viewer";
      render();
      break;
    case "keep-editing":
      state.dialog = null;
      render();
      break;
    case "discard-unsaved": {
      const screen = state.pendingScreen ?? "home";
      state.editorChanged = false;
      state.pendingScreen = null;
      setScreen(screen);
      break;
    }
    case "skeleton-preview":
      setScreen("skeleton");
      break;
    case "finish-skeleton":
      setScreen("home");
      break;
    case "try-again":
      setScreen("home");
      showToast("Ready to try again");
      break;
    case "show-save-location":
    case "privacy":
    case "rate-app":
    case "print":
    case "scan-flash":
    case "undo":
    case "redo":
      showToast(action === "print" ? "Print preview is a demo action" : "This control is a UI preview");
      break;
    case "viewer-search":
      state.searchPanel = !state.searchPanel;
      render();
      break;
    case "bookmarks":
      state.bookmarkPanel = !state.bookmarkPanel;
      render();
      break;
    case "zoom-in":
      state.zoom = Math.min(200, state.zoom + 10);
      render();
      break;
    case "zoom-out":
      state.zoom = Math.max(50, state.zoom - 10);
      render();
      break;
    case "select-object":
      state.objectSelected = !state.objectSelected;
      state.editorChanged = true;
      render();
      break;
    case "delete-object":
      state.objectSelected = false;
      state.editorChanged = true;
      render();
      break;
    case "toggle-plus":
      state.plusMenu = !state.plusMenu;
      render();
      break;
    case "collapse-sidebar":
      state.sidebarCollapsed = !state.sidebarCollapsed;
      render();
      break;
    case "skip-onboarding":
      setScreen("home");
      break;
    case "next-onboarding":
      if (state.modalStep >= 2) setScreen("home");
      else {
        state.modalStep += 1;
        render();
      }
      break;
    case "clear-search":
      state.search = "";
      state.filter = "all";
      render();
      break;
  }
});

app.addEventListener("input", (event) => {
  const field = event.target;
  if (field.dataset.input === "global-search") {
    state.search = field.value;
    state.screen = "tools";
    const cursor = field.selectionStart;
    render();
    const replacement = app.querySelector(`[data-input="${field.dataset.input}"]`);
    replacement?.focus();
    replacement?.setSelectionRange(cursor, cursor);
  } else if (field.dataset.input === "page-range") {
    state.pageRange = field.value;
  } else if (field.dataset.input === "quality") {
    state.quality = Number(field.value);
    render();
  }
});

app.addEventListener("change", (event) => {
  if (event.target.dataset.change === "format") state.format = event.target.value;
});

app.addEventListener("submit", (event) => {
  const form = event.target.closest("[data-viewer-password-form]");
  if (!form) return;
  event.preventDefault();
  const password = form.querySelector('input[name="password"]')?.value ?? "";
  submitViewerPassword(state, password, { render });
});

app.addEventListener("dragover", (event) => {
  const zone = event.target.closest("[data-drop-zone]");
  if (zone) {
    event.preventDefault();
    zone.classList.add("drag-over");
  }
});
app.addEventListener("dragleave", (event) => event.target.closest("[data-drop-zone]")?.classList.remove("drag-over"));
app.addEventListener("drop", async (event) => {
  const zone = event.target.closest("[data-drop-zone]");
  if (!zone) return;
  event.preventDefault();
  zone.classList.remove("drag-over");
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  openPdfFile(file);
});
app.addEventListener("dragstart", (event) => {
  const card = event.target.closest("[data-page-id]");
  if (card) state.dragPage = Number(card.dataset.pageId);
});
app.addEventListener("dragover", (event) => {
  if (event.target.closest("[data-page-id]")) event.preventDefault();
});
app.addEventListener("drop", (event) => {
  const target = event.target.closest("[data-page-id]");
  if (!target || !state.dragPage) return;
  event.preventDefault();
  const order = state.pageOrder ?? Array.from({ length: state.pageCount ?? 12 }, (_, index) => index + 1);
  const from = order.indexOf(state.dragPage);
  const to = order.indexOf(Number(target.dataset.pageId));
  if (from >= 0 && to >= 0) {
    order.splice(to, 0, order.splice(from, 1)[0]);
    state.pageOrder = order;
  }
  state.dragPage = null;
  render();
});

document.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === "o") {
    event.preventDefault();
    const openButton = app.querySelector('[data-action="open-file"]');
    if (openButton) openButton.click();
    else setScreen("home");
  }
  if (key === "s") {
    event.preventDefault();
    app.querySelector('[data-action="save-editor"], [data-action="save-result"]')?.click();
  }
  if (key === "k") {
    event.preventDefault();
    setScreen("tools");
    window.setTimeout(() => app.querySelector('[data-input="global-search"]')?.focus(), 0);
  }
  if (key === "z" && state.screen === "editor") {
    event.preventDefault();
    showToast("Undo preview");
  }
  if (key === "p") {
    event.preventDefault();
    showToast("Print preview is a demo action");
  }
});

const layoutBreakpoint = window.matchMedia("(min-width: 700px)");
layoutBreakpoint.addEventListener("change", (event) => {
  const layout = event.matches ? "desktop" : "mobile";
  if (state.layout !== layout) {
    state.layout = layout;
    render();
  }
});

render();
