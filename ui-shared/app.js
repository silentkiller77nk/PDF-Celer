import { advanceWorkflow, createInitialState, isDeveloperMode, layoutForWidth, openTool } from "./app-state.js";
import { getTool } from "./components.js";
import {
  isIosSafari,
  isStandaloneMode,
  openFile,
  pickMultipleFiles,
  pickTextFile,
  registerLaunchFileConsumer,
  saveFile,
  shareFile
} from "../platform/platform.js";
import { applyPwaUpdate, initPwaUpdates } from "./pwa.js";
import { formatFileSize } from "./format.js";
import { ensurePdfFilename } from "./pdf/scan-name.js";
import { storage } from "./storage.js";
import { render as renderView } from "./router/render.js";
import { getScreenModule, loadScreen, screenModuleName } from "./router/lazy.js";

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
  editorFile: null,
  editorBaseName: "",
  editorLoading: false,
  editorSaving: false,
  editorPage: 1,
  editorPageCount: 0,
  editorZoom: 100,
  editorAnnotations: [],
  editorHistory: [],
  editorSelectedId: null,
  editorChanged: false,
  editorError: "",
  editorFontSize: 16,
  editorToolColors: {},
  editorAutoFontSize: null,
  editorStrokeWidth: 2.5,
  pendingScreen: null,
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
  pdfPasswordError: "",
  pageRange: "1-3",
  splitMode: "range",
  compressMode: "lossless",
  compressPreset: "balanced",
  imagePageSize: "fit",
  imageOrientation: "auto",
  imageMargin: "none",
  imageFormat: "png",
  imageScale: 2,
  pdfToImageRangeMode: "all",
  quality: 85,
  rotateAngle: 90,
  blankPosition: "end",
  blankBefore: 1,
  blankCount: 1,
  blankSize: "neighbour",
  pickerSelected: [],
  pickerActivePage: 1,
  reorderOrder: null,
  cropScope: "all",
  cropPage: 1,
  cropBox: { left: 0, top: 0, width: 1, height: 1 },
  resizePreset: "a4",
  resizeCustomWidth: 210,
  resizeCustomHeight: 297,
  resizeOrientation: "auto",
  resizeFit: "fit",
  resizeScope: "all",
  stampPreset: "approved",
  stampCustomText: "",
  stampColor: "red",
  stampPosition: "top-right",
  stampOpacity: 0.75,
  stampAngle: -15,
  stampBorder: "double",
  stampScope: "all",
  commentPage: 1,
  commentColor: "yellow",
  commentAuthor: "",
  commentSelectedId: null,
  comments: [],
  numberPosition: "bottom-center",
  numberFormat: "num",
  numberStart: 1,
  numberFontSize: 11,
  numberMargin: 28,
  skipFirstPage: false,
  watermarkText: "CONFIDENTIAL",
  watermarkFontSize: 48,
  watermarkColor: "#ff6b3d",
  watermarkOpacity: 30,
  watermarkRotation: 45,
  watermarkPosition: "center",
  hfHeaderLeft: "",
  hfHeaderCenter: "",
  hfHeaderRight: "",
  hfFooterLeft: "",
  hfFooterCenter: "",
  hfFooterRight: "",
  hfFontSize: 10,
  hfMargin: 28,
  includePageHeaders: true,
  textPdfBody: "",
  textPdfTitle: "",
  textPdfPageSize: "a4",
  textPdfFontSize: 12,
  textPdfMargin: "normal",
  formFields: [],
  formValues: {},
  formFlatten: false,
  formHasXfa: false,
  flattenMode: "forms",
  flattenQuality: "standard",
  flattenFieldCount: null,
  flattenPageCount: 0,
  metaTitle: "",
  metaAuthor: "",
  metaSubject: "",
  metaKeywords: "",
  metaCreator: "",
  metaProducer: "",
  metaStrip: false,
  protectPassword: "",
  protectConfirm: "",
  protectShowPassword: false,
  protectShowConfirm: false,
  protectAllowPrinting: true,
  protectAllowCopying: true,
  unlockPassword: "",
  unlockShowPassword: false,
  unlockQuality: "standard",
  toolError: "",
  toolBusy: false,
  result: null,
  processingRun: null,
  processingAbort: null,
  isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
  isStandalone: isStandaloneMode(),
  isIosSafari: isIosSafari(),
  canInstall: false,
  updateAvailable: false
});

let deferredInstallPrompt = null;

// Every navigation starts a new token. A lazy screen chunk that resolves after
// the user has moved on is ignored, so it can never mount on the wrong screen.
let navigationToken = 0;

let pdfToImageSession = null;
let printEngine = null;

function destroyPrintSession() {
  state.printAbort?.abort();
  state.printAbort = null;
  state.printBusy = false;
  state.printProgress = 0;
  try {
    printEngine?.destroyPrintSession?.();
  } catch {
    // The print session may already be cleaned up.
  }
  printEngine = null;
}

function destroyPdfToImageSession() {
  if (!pdfToImageSession) return;
  const current = pdfToImageSession;
  pdfToImageSession = null;
  current.passwordCallback = null;
  try {
    current.loadingTask?.destroy?.().catch(() => {});
  } catch {
    // Ignore cleanup errors on already-destroyed tasks.
  }
}

const render = () => {
  renderView(state);
  getScreenModule("viewer")?.syncViewer(state, {
    render,
    onError: (message) => {
      state.errorMessage = message;
      void setScreen("error");
    }
  });
  getScreenModule("editor")?.syncEditor(state, {
    render,
    toast: showToast,
    onError: (message) => {
      state.editorError = message;
      showToast(message);
    }
  });
  const tools = getScreenModule("tools");
  tools?.syncPagePicker(state);
  tools?.syncSignature(state, {
    render,
    toast: showToast
  });
  getScreenModule("scan")?.syncScan(state, {
    render,
    toast: showToast
  });
  getScreenModule("presentation")?.syncPresentation(state, {
    render,
    toast: showToast
  });
  getScreenModule("read-aloud")?.syncReadAloud(state, {
    render,
    toast: showToast
  });
  const needsCrop = state.screen === "tool" && state.activeTool === "crop-pages" && state.step === 2;
  if (needsCrop) {
    const token = navigationToken;
    const cropModule = getScreenModule("crop");
    if (cropModule) {
      cropModule.syncCrop(state, { render, toast: showToast });
    } else {
      loadScreen("crop").then((module) => {
        if (token === navigationToken && state.screen === "tool" && state.activeTool === "crop-pages" && state.step === 2) {
          module?.syncCrop(state, { render, toast: showToast });
        }
      }).catch((error) => {
        console.error(error);
      });
    }
  } else {
    getScreenModule("crop")?.destroyCropSession();
  }
  const needsComments = state.screen === "tool" && state.activeTool === "comments" && state.step === 2;
  if (needsComments) {
    const token = navigationToken;
    const commentsModule = getScreenModule("comments");
    if (commentsModule) {
      commentsModule.syncComments(state, { render, toast: showToast });
    } else {
      loadScreen("comments").then((module) => {
        if (token === navigationToken && state.screen === "tool" && state.activeTool === "comments" && state.step === 2) {
          module?.syncComments(state, { render, toast: showToast });
        }
      }).catch((error) => {
        console.error(error);
      });
    }
  } else {
    getScreenModule("comments")?.destroyCommentsSession();
  }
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

function pdfFileRecord(file) {
  return { name: file.name, size: formatFileSize(file.size), pages: 1, file };
}

function toolFileEntry(file, inspection) {
  return {
    name: file.name,
    size: formatFileSize(file.size),
    pages: inspection.pages,
    file,
    status: inspection.status,
    error: inspection.error
  };
}

function clearProtectPassword() {
  state.protectPassword = "";
  state.protectConfirm = "";
  state.protectShowPassword = false;
  state.protectShowConfirm = false;
}

function clearUnlockPassword() {
  state.unlockPassword = "";
  state.unlockShowPassword = false;
}

function corruptedFileEntry(file, message) {
  return {
    name: file.name,
    size: formatFileSize(file.size),
    pages: 0,
    file,
    status: "corrupt",
    error: message
  };
}

async function addToolFiles(files, { replace = false } = {}) {
  if (!files.length) return "No file selected";
  state.toolBusy = true;
  state.toolError = "";
  render();

  const entries = [];
  let largeFileWarning = false;
  try {
    const { inspectPdfFile } = await import("./pdf/inspect.js");
    for (const file of files) {
      if (file.size === 0) {
        entries.push({
          name: file.name,
          size: formatFileSize(0),
          pages: 0,
          file,
          status: "corrupt",
          error: "This file is empty (0 bytes)."
        });
        continue;
      }
      if (file.size > 50 * 1024 * 1024) {
        largeFileWarning = true;
        showToast("Large file (>50 MB) - processing may take a moment");
      }
      const inspection = await inspectPdfFile(file);
      entries.push(toolFileEntry(file, inspection));
    }
  } finally {
    state.toolBusy = false;
  }

  state.files = replace ? entries : [...state.files, ...entries];
  const problems = entries.filter((entry) => entry.status !== "ready");
  if (problems.length) {
    state.toolError = problems.map((entry) => `${entry.name}: ${entry.error}`).join(" ");
  }
  render();

  const warning = largeFileWarning ? " · Large file (>50 MB) - processing may take a moment" : "";
  if (!problems.length) {
    return `${entries.length === 1 ? "File added" : `${entries.length} files added`}${warning}`;
  }
  return `${entries.some((entry) => entry.status === "ready")
    ? `${problems.length} file${problems.length === 1 ? "" : "s"} skipped`
    : "No readable PDFs were added"}${warning}`;
}

async function addImageFiles(files) {
  if (!files.length) return "No image selected";
  state.toolBusy = true;
  state.toolError = "";
  render();

  const entries = [];
  try {
    const { inspectImageFile } = await import("./pdf/image-to-pdf.js");
    for (const file of files) {
      const inspection = await inspectImageFile(file);
      entries.push({
        name: file.name,
        size: formatFileSize(file.size),
        format: inspection.format,
        thumbUrl: inspection.thumbUrl,
        file,
        status: inspection.status,
        error: inspection.error
      });
    }
  } finally {
    state.toolBusy = false;
  }

  state.files = [...state.files, ...entries];
  const problems = entries.filter((entry) => entry.status !== "ready");
  if (problems.length) {
    state.toolError = problems.map((entry) => `${entry.name}: ${entry.error}`).join(" ");
  }
  render();

  if (!problems.length) {
    return entries.length === 1 ? "Image added" : `${entries.length} images added`;
  }
  return entries.some((entry) => entry.status === "ready")
    ? `${problems.length} file${problems.length === 1 ? "" : "s"} skipped`
    : "No supported images were added";
}

async function addPdfToImageFile(file) {
  if (!file) return "No file selected";
  destroyPdfToImageSession();
  state.toolBusy = true;
  state.toolError = "";
  state.pdfPasswordRequired = false;
  state.pdfPasswordError = "";
  const sessionToken = Symbol("pdf-to-image");
  pdfToImageSession = { token: sessionToken, loadingTask: null, doc: null, passwordCallback: null };
  render();

  try {
    const { openPdfForImages } = await import("./pdf/pdf-to-image.js");
    if (pdfToImageSession?.token !== sessionToken) return "Cancelled";
    const opened = await openPdfForImages(file, {
      onPassword: (updatePassword, reason, PasswordResponses) => {
        if (pdfToImageSession?.token !== sessionToken) return;
        pdfToImageSession.passwordCallback = updatePassword;
        state.pdfPasswordRequired = true;
        state.pdfPasswordError = reason === PasswordResponses.INCORRECT_PASSWORD
          ? "Incorrect password. Please try again."
          : "";
        render();
      }
    });
    if (pdfToImageSession?.token !== sessionToken) {
      opened.loadingTask?.destroy?.().catch(() => {});
      return "Cancelled";
    }
    pdfToImageSession.loadingTask = opened.loadingTask;
    pdfToImageSession.doc = opened.doc;
    pdfToImageSession.passwordCallback = null;
    state.pdfPasswordRequired = false;
    state.pdfPasswordError = "";
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages: opened.doc.numPages,
      file,
      status: "ready",
      error: ""
    }];
    return "PDF loaded";
  } catch (error) {
    if (pdfToImageSession?.token !== sessionToken) return "Cancelled";
    destroyPdfToImageSession();
    state.pdfPasswordRequired = false;
    state.pdfPasswordError = "";
    const message = "This file is corrupt or not a PDF.";
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages: 0,
      file,
      status: "corrupt",
      error: message
    }];
    state.toolError = `${file.name}: ${message}`;
    return "Could not open PDF";
  } finally {
    state.toolBusy = false;
    render();
  }
}

async function openPdfFile(file) {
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
  await setScreen("viewer");
}

function currentPdfFile() {
  return state.pdfFile ?? state.files?.find((file) => file?.file)?.file ?? null;
}

async function openEditorWithFile(file, { tool = "Select" } = {}) {
  if (!file) return false;
  const token = ++navigationToken;
  let editor;
  try {
    editor = await loadScreen("editor");
  } catch (error) {
    if (token !== navigationToken) return false;
    console.error(error);
    state.errorMessage = "The editor could not be loaded. Check your connection and try again.";
    state.screen = "error";
    state.dialog = null;
    render();
    return false;
  }
  if (token !== navigationToken) return false;
  editor.resetEditorState(state);
  state.editorFile = file;
  state.editorBaseName = String(file.name || "Document").replace(/\.pdf$/i, "");
  state.editorPage = 1;
  state.editorPageCount = 0;
  state.editorZoom = 100;
  state.editorTool = tool;
  state.editorError = "";
  state.editorSaving = false;
  state.editorLoading = false;
  state.fileName = file.name;
  state.pdfFile = file;
  commitScreen("editor");
  return true;
}

function commitScreen(screen) {
  destroyPrintSession();
  if (screen !== "result") state.result = null;
  if (screen !== "processing") {
    state.processingAbort?.abort();
    state.processingAbort = null;
    state.processingRun = null;
  }
  if (screen !== "tool" && screen !== "processing" && screen !== "result") {
    destroyPdfToImageSession();
  }
  state.screen = screen;
  state.dialog = null;
  state.plusMenu = false;
  render();
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  window.scrollTo({ top: 0, behavior });
}

async function ensureScreenModule(screen, token) {
  const name = screenModuleName(screen);
  if (!name || getScreenModule(name)) return true;
  try {
    await loadScreen(name);
  } catch (error) {
    if (token !== navigationToken) return false;
    console.error(error);
    state.errorMessage = "This part of the app could not be loaded. Check your connection and try again.";
    state.screen = "error";
    state.dialog = null;
    render();
    return false;
  }
  if (token !== navigationToken) return false;
  if (state.screen === screen) render();
  return true;
}

async function setScreen(screen) {
  const token = ++navigationToken;
  if (state.screen === "tool" && screen !== "processing" && screen !== "result") {
    if (state.activeTool === "protect-with-password") clearProtectPassword();
    if (state.activeTool === "unlock-pdf") clearUnlockPassword();
  }
  const leavingScan = state.screen === "scan" && screen !== "scan";
  if (leavingScan && screen !== "processing" && screen !== "result" && state.scanPages?.length) {
    state.pendingScreen = screen;
    state.dialog = "scan-unsaved";
    render();
    return;
  }
  if (leavingScan && screen !== "processing") getScreenModule("scan")?.destroyScanSession(state);
  commitScreen(screen);
  await ensureScreenModule(screen, token);
}

async function runPlatform(operation, message) {
  try {
    const result = await operation();
    showToast(message(result));
  } catch (error) {
    console.error(error);
    state.errorMessage = "The demo action could not be completed. Please try again.";
    await setScreen("error");
  }
}

async function runMerge(runId) {
  const { mergePdfs } = await import("./pdf/merge.js");
  if (state.processingRun !== runId) return;
  const entries = state.files;
  const outcome = await mergePdfs(entries, {
    onProgress: ({ done, total }) => {
      if (state.processingRun !== runId) return;
      state.progress = total ? Math.round((done / total) * 100) : 0;
      render();
    }
  });
  if (state.processingRun !== runId) return;

  const firstName = entries.find((entry) => !entry.status || entry.status === "ready")?.name ?? "Merged document.pdf";
  const base = firstName.replace(/\.pdf$/i, "");
  state.result = {
    kind: "merge",
    name: `${base} - merged.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    files: outcome.mergedFiles,
    failures: outcome.failures
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.screen = "result";
  state.step = 3;
  // Files are no longer needed once their pages are in the merged document.
  state.files = [];
  render();
  if (outcome.failures.length) {
    showToast(`${outcome.failures.length} file${outcome.failures.length === 1 ? "" : "s"} skipped`);
  }
}

async function runSplit(runId) {
  const [{ everyPageRanges, parsePageRanges, splitPdf }, { createZip }] = await Promise.all([
    import("./pdf/split.js"),
    import("./pdf/zip.js")
  ]);
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF to split.");

  let ranges;
  if ((state.splitMode ?? "range") === "every") {
    ranges = everyPageRanges(entry.pages);
  } else {
    const parsed = parsePageRanges(state.pageRange ?? "1-3", entry.pages);
    if (parsed.error) {
      state.processingRun = null;
      state.progress = 0;
      state.toolError = parsed.error;
      state.screen = "tool";
      state.step = 2;
      render();
      showToast(parsed.error);
      return;
    }
    ranges = parsed.ranges;
  }

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outputs;
  try {
    ({ outputs } = await splitPdf({
      bytes,
      name: entry.name,
      ranges,
      onProgress: ({ done, total }) => {
        if (state.processingRun !== runId) return;
        state.progress = total ? Math.round((done / total) * 100) : 0;
        render();
      }
    }));
  } finally {
    bytes = null;
  }
  if (state.processingRun !== runId) return;

  for (const output of outputs) output.size = output.bytes.byteLength;
  const single = outputs.length === 1;
  const resultBytes = single
    ? outputs[0].bytes
    : createZip(outputs.map((output) => ({ name: output.name, data: output.bytes })));
  for (const output of outputs) output.bytes = null;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "split",
    name: single ? outputs[0].name : `${base} - split.zip`,
    bytes: resultBytes,
    size: resultBytes.byteLength,
    pageCount: outputs.reduce((sum, output) => sum + output.pageCount, 0),
    outputs,
    multiFile: !single,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.screen = "result";
  state.step = 3;
  // The source file bytes are copied into the outputs and the originals are dropped.
  state.files = [];
  render();
}

async function runCompress(runId, signal) {
  const { compressPdf } = await import("./pdf/compress.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const mode = state.compressMode === "strong" ? "strong" : "lossless";
  const onProgress = ({ currentPage, totalPages }) => {
    if (state.processingRun !== runId) return;
    state.progress = totalPages ? Math.round((currentPage / totalPages) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await compressPdf({
      bytes,
      name: entry.name,
      mode,
      preset: state.compressPreset ?? "balanced",
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not compress this PDF.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "compress",
    name: `${base} - compressed.pdf`,
    bytes: outcome.bytes,
    size: outcome.outputSize,
    pageCount: outcome.pageCount,
    originalSize: outcome.originalSize,
    savedBytes: outcome.savedBytes,
    savedPercent: outcome.savedPercent,
    alreadyOptimized: outcome.alreadyOptimized,
    mode: outcome.mode,
    preset: outcome.preset,
    clampedPages: outcome.clampedPages,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runImageToPdf(runId, signal) {
  const { imagesToPdf } = await import("./pdf/image-to-pdf.js");
  if (state.processingRun !== runId) return;
  const entries = state.files;
  const outcome = await imagesToPdf(entries, {
    pageSize: state.imagePageSize ?? "fit",
    orientation: state.imageOrientation ?? "auto",
    margin: state.imageMargin ?? "none",
    signal,
    onProgress: ({ done, total }) => {
      if (state.processingRun !== runId) return;
      state.progress = total ? Math.round((done / total) * 100) : 0;
      render();
    }
  });
  if (state.processingRun !== runId) return;

  const firstName = entries.find((entry) => !entry.status || entry.status === "ready")?.name ?? "Images";
  const base = firstName.replace(/\.[^.]+$/, "");
  state.result = {
    kind: "image-to-pdf",
    name: `${base} - images.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    convertedCount: outcome.convertedCount,
    failures: outcome.failures
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
  if (outcome.failures.length) {
    showToast(`${outcome.failures.length} file${outcome.failures.length === 1 ? "" : "s"} skipped`);
  }
}

async function runPdfToImage(runId, signal) {
  const { parsePdfToImageRange, renderPdfPagesToImages } = await import("./pdf/pdf-to-image.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  const doc = pdfToImageSession?.doc;
  if (!entry || !doc) throw new Error("Choose a PDF to export.");

  const rangeMode = state.pdfToImageRangeMode ?? "all";
  const parsed = parsePdfToImageRange(state.pageRange ?? "all", doc.numPages, rangeMode);
  if (parsed.error) {
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = parsed.error;
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(parsed.error);
    return;
  }

  const outcome = await renderPdfPagesToImages({
    doc,
    name: entry.name,
    pages: parsed.pages,
    format: state.imageFormat ?? "png",
    quality: state.quality ?? 85,
    scale: Number(state.imageScale ?? 2) || 2,
    signal,
    onProgress: ({ done, total }) => {
      if (state.processingRun !== runId) return;
      state.progress = total ? Math.round((done / total) * 100) : 0;
      render();
    }
  });
  if (state.processingRun !== runId) return;

  state.result = {
    kind: "pdf-to-image",
    ...outcome,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  destroyPdfToImageSession();
  render();
}

const PAGE_TOOLS = new Set([
  "rotate-pages",
  "delete-pages",
  "extract-pages",
  "reorder-pages",
  "insert-blank-page"
]);

async function runPrint() {
  const entry = (state.files ?? []).find((file) => file?.file && (!file.status || file.status === "ready"));
  if (!entry?.file) {
    showToast("Choose a PDF first");
    return;
  }
  if (state.printBusy) return;

  const controller = new AbortController();
  state.printAbort = controller;
  state.printBusy = true;
  state.printProgress = 0;
  state.toolError = "";
  render();

  try {
    printEngine ??= await import("./pdf/print.js");
    const resolved = printEngine.resolvePrintPages(entry.pages ?? 0, state.printScope, state.pageRange);
    if (resolved.error) throw new Error(resolved.error);
    await printEngine.printPdf({
      file: entry.file,
      pages: resolved.pages,
      layout: state.printLayout,
      signal: controller.signal,
      onProgress: ({ done, total }) => {
        if (state.printAbort !== controller) return;
        state.printProgress = total ? Math.round((done / total) * 100) : 0;
        render();
      }
    });
    if (state.printAbort === controller) {
      state.printProgress = 100;
      showToast(`Prepared ${resolved.pages.length} page${resolved.pages.length === 1 ? "" : "s"} for printing`);
    }
  } catch (error) {
    if (error?.name !== "AbortError" && state.printAbort === controller) {
      state.toolError = error?.message || "This file is corrupt or not a PDF.";
      showToast(state.toolError);
    }
  } finally {
    if (state.printAbort === controller) {
      state.printAbort = null;
      state.printBusy = false;
      render();
    }
  }
}

async function runPageTool(runId) {
  const {
    deletePdfPages,
    extractPdfPages,
    insertBlankPdfPages,
    parsePageSelection,
    reorderPdfPages,
    rotatePdfPages
  } = await import("./pdf/page-tools.js");
  if (state.processingRun !== runId) return;
  const toolId = state.activeTool;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  const failToStep2 = (message) => {
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = message;
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(message);
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    if (toolId === "rotate-pages" || toolId === "delete-pages" || toolId === "extract-pages") {
      let pages = state.pickerSelected ?? [];
      if (!pages.length && (state.pageRange ?? "").trim()) {
        const parsed = parsePageSelection(state.pageRange, entry.pages);
        if (parsed.error) {
          failToStep2(parsed.error);
          return;
        }
        pages = parsed.pages;
      }
      if (!pages.length) {
        failToStep2("Select at least one page.");
        return;
      }
      if (toolId === "delete-pages" && pages.length >= entry.pages) {
        failToStep2("You cannot delete all pages. At least one page must remain.");
        return;
      }
      if (toolId === "rotate-pages") {
        outcome = await rotatePdfPages({ bytes, pages, angle: Number(state.rotateAngle ?? 90), onProgress });
      } else if (toolId === "delete-pages") {
        outcome = await deletePdfPages({ bytes, pages, onProgress });
      } else {
        outcome = await extractPdfPages({ bytes, pages, onProgress });
      }
    } else if (toolId === "reorder-pages") {
      const order = state.reorderOrder?.length === entry.pages
        ? state.reorderOrder
        : Array.from({ length: entry.pages }, (_, i) => i + 1);
      outcome = await reorderPdfPages({ bytes, order, onProgress });
    } else if (toolId === "insert-blank-page") {
      outcome = await insertBlankPdfPages({
        bytes,
        position: state.blankPosition ?? "end",
        beforePage: state.blankBefore ?? 1,
        count: state.blankCount ?? 1,
        size: state.blankSize ?? "neighbour",
        onProgress
      });
    }
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  const suffix = toolId === "rotate-pages" ? "rotated"
    : toolId === "delete-pages" ? "deleted"
      : toolId === "extract-pages" ? "extracted"
        : toolId === "reorder-pages" ? "reordered"
          : "with blank pages";

  state.result = {
    kind: toolId,
    name: `${base} - ${suffix}.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  getScreenModule("tools")?.destroyPagePickerSession();
  render();
}

async function runCrop(runId, signal) {
  const { cropPdfPages, FULL_PDF_CROP } = await import("./pdf/crop.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const failToStep2 = (message) => {
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = message;
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(message);
  };

  const scope = state.cropScope ?? "all";
  let pageRange = "all";
  if (scope === "current") {
    pageRange = String(Math.max(1, Number(state.cropPage) || 1));
  } else if (scope === "range") {
    const tools = getScreenModule("tools");
    const parsed = tools
      ? tools.validatePageRange("crop-pages", String(state.pageRange ?? ""), entry.pages ?? 0)
      : { error: "Enter a page range.", pages: [] };
    if (parsed.error || !parsed.pages.length) {
      failToStep2(parsed.error || "Choose at least one valid page.");
      return;
    }
    pageRange = String(state.pageRange ?? "");
  }

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await cropPdfPages({
      bytes,
      crop: state.cropBox ?? FULL_PDF_CROP,
      pageRange,
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    failToStep2(error?.message || "Could not crop this PDF.");
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;
  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "crop-pages",
    name: `${base} - cropped.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    croppedCount: outcome.croppedCount,
    originalSize: entry.file.size,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  getScreenModule("crop")?.destroyCropSession();
  render();
}

const STAMP_TOOLS = new Set([
  "page-numbers",
  "add-watermark",
  "header-and-footer"
]);

const RESIZE_TOOLS = new Set(["resize-pages"]);
const RUBBER_STAMP_TOOLS = new Set(["stamps"]);
const COMMENT_TOOLS = new Set(["comments"]);

async function runStampTool(runId) {
  const { addHeaderFooter, addPageNumbers, addWatermark } = await import("./pdf/stamp.js");
  if (state.processingRun !== runId) return;
  const toolId = state.activeTool;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    if (toolId === "page-numbers") {
      outcome = await addPageNumbers({
        bytes,
        position: state.numberPosition ?? "bottom-center",
        format: state.numberFormat ?? "num",
        startNumber: state.numberStart ?? 1,
        fontSize: state.numberFontSize ?? 11,
        margin: state.numberMargin ?? 28,
        pageRange: state.pageRange ?? "all",
        skipFirstPage: Boolean(state.skipFirstPage),
        onProgress
      });
    } else if (toolId === "add-watermark") {
      outcome = await addWatermark({
        bytes,
        text: state.watermarkText ?? "CONFIDENTIAL",
        fontSize: state.watermarkFontSize ?? 48,
        color: state.watermarkColor ?? "#ff6b3d",
        opacity: state.watermarkOpacity ?? 30,
        rotation: state.watermarkRotation ?? 45,
        position: state.watermarkPosition ?? "center",
        pageRange: state.pageRange ?? "all",
        onProgress
      });
    } else {
      outcome = await addHeaderFooter({
        bytes,
        headerLeft: state.hfHeaderLeft ?? "",
        headerCenter: state.hfHeaderCenter ?? "",
        headerRight: state.hfHeaderRight ?? "",
        footerLeft: state.hfFooterLeft ?? "",
        footerCenter: state.hfFooterCenter ?? "",
        footerRight: state.hfFooterRight ?? "",
        fontSize: state.hfFontSize ?? 10,
        margin: state.hfMargin ?? 28,
        pageRange: state.pageRange ?? "all",
        skipFirstPage: Boolean(state.skipFirstPage),
        onProgress
      });
    }
  } catch (error) {
    if (state.processingRun !== runId) return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not stamp this PDF.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  const suffix = toolId === "page-numbers" ? "numbered"
    : toolId === "add-watermark" ? "watermarked"
      : "header-footer";

  state.result = {
    kind: toolId,
    name: `${base} - ${suffix}.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    stampedCount: outcome.stampedCount,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  getScreenModule("tools")?.destroyPagePickerSession();
  render();
}

async function runResize(runId, signal) {
  const { resizePdfPages } = await import("./pdf/resize.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const failToStep2 = (message) => {
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = message;
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(message);
  };

  let pageRange = "all";
  if ((state.resizeScope ?? "all") === "range") {
    const parsed = getScreenModule("tools")
      ? getScreenModule("tools").validatePageRange("resize-pages", String(state.pageRange ?? ""), entry.pages ?? 0)
      : { error: "Enter a page range.", pages: [] };
    if (parsed.error || !parsed.pages.length) {
      failToStep2(parsed.error || "Choose at least one valid page.");
      return;
    }
    pageRange = String(state.pageRange ?? "");
  }

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await resizePdfPages({
      bytes,
      preset: state.resizePreset ?? "a4",
      customWidthMm: state.resizeCustomWidth,
      customHeightMm: state.resizeCustomHeight,
      orientation: state.resizeOrientation ?? "auto",
      fitMode: state.resizeFit ?? "fit",
      pageRange,
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    failToStep2(error?.message || "Could not resize this PDF.");
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;
  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "resize-pages",
    name: `${base} - resized.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    resizedCount: outcome.resizedCount,
    targetWidth: outcome.targetWidth,
    targetHeight: outcome.targetHeight,
    presetLabel: outcome.presetLabel,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runRubberStamp(runId, signal) {
  const { addPdfRubberStamp, STAMP_COLORS } = await import("./pdf/rubber-stamp.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const failToStep2 = (message) => {
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = message;
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(message);
  };

  const scope = state.stampScope ?? "all";
  let pageRange = "all";
  if (scope === "first") {
    pageRange = "1";
  } else if (scope === "range") {
    const parsed = getScreenModule("tools")
      ? getScreenModule("tools").validatePageRange("stamps", String(state.pageRange ?? ""), entry.pages ?? 0)
      : { error: "Enter a page range.", pages: [] };
    if (parsed.error || !parsed.pages.length) {
      failToStep2(parsed.error || "Choose at least one valid page.");
      return;
    }
    pageRange = String(state.pageRange ?? "");
  }

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await addPdfRubberStamp({
      bytes,
      preset: state.stampPreset ?? "approved",
      text: state.stampCustomText ?? "",
      color: STAMP_COLORS[state.stampColor] ?? "#DC2626",
      position: state.stampPosition ?? "top-right",
      opacity: Number(state.stampOpacity ?? 0.75),
      angle: Number(state.stampAngle ?? -15),
      border: state.stampBorder ?? "double",
      pageRange,
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    failToStep2(error?.message || "Could not stamp this PDF.");
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;
  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "stamps",
    name: `${base} - stamped.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    stampedCount: outcome.stampedCount,
    stampText: outcome.stampText,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runComments(runId, signal) {
  const { addPdfComments, COMMENT_COLORS } = await import("./pdf/comments.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const failToStep2 = (message) => {
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = message;
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(message);
  };

  const items = (state.comments ?? []).filter((comment) => String(comment?.text ?? "").trim());
  if (!items.length) {
    failToStep2("Add at least one comment before saving.");
    return;
  }

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await addPdfComments({
      bytes,
      comments: items.map((comment) => ({
        page: comment.page,
        x: comment.x,
        y: comment.y,
        text: comment.text,
        author: comment.author || state.commentAuthor || "You",
        color: COMMENT_COLORS[comment.color] ?? comment.color
      })),
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    failToStep2(error?.message || "Could not add comments to this PDF.");
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;
  getScreenModule("comments")?.destroyCommentsSession();
  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "comments",
    name: `${base} - commented.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    commentCount: outcome.commentCount,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runPdfToText(runId, signal) {
  const { extractPdfText } = await import("./pdf/pdf-to-text.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await extractPdfText({
      bytes,
      pageRange: state.pageRange ?? "all",
      includePageHeaders: state.includePageHeaders !== false,
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not extract text from this PDF.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "pdf-to-text",
    name: `${base} - text.txt`,
    ...outcome,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runTextToPdf(runId, signal) {
  const { createPdfFromText } = await import("./pdf/text-to-pdf.js");
  if (state.processingRun !== runId) return;
  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let outcome;
  try {
    outcome = await createPdfFromText({
      text: state.textPdfBody ?? "",
      pageSize: state.textPdfPageSize ?? "a4",
      fontSize: Number(state.textPdfFontSize ?? 12),
      margin: state.textPdfMargin ?? "normal",
      title: state.textPdfTitle ?? "",
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not create PDF from text.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  }

  if (state.processingRun !== runId) return;

  const rawTitle = String(state.textPdfTitle ?? "").trim().replace(/\.pdf$/i, "");
  const fileName = `${rawTitle || "document"}.pdf`;
  state.result = {
    kind: "text-to-pdf",
    name: fileName,
    bytes: outcome.bytes,
    size: outcome.size,
    pageCount: outcome.pageCount,
    wordCount: outcome.wordCount,
    charCount: outcome.charCount,
    failures: []
  };
  state.outputName = fileName;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  render();
}

async function addFillFormFile(file) {
  if (!file) return "No file selected";
  state.toolBusy = true;
  state.toolError = "";
  state.formFields = [];
  state.formValues = {};
  state.formHasXfa = false;
  render();

  try {
    if (file.size === 0) {
      const msg = "This file is empty (0 bytes).";
      state.files = [{ name: file.name, size: formatFileSize(0), pages: 0, file, status: "corrupt", error: msg }];
      state.toolError = `${file.name}: ${msg}`;
      return "Could not open PDF";
    }
    if (file.size > 50 * 1024 * 1024) {
      showToast("Large file (>50 MB) — processing may take a moment");
    }
    const { inspectPdfForm } = await import("./pdf/fill-form.js");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const info = await inspectPdfForm(bytes);
    const values = {};
    for (const f of info.fields) values[f.name] = f.value;
    state.formFields = info.fields;
    state.formValues = values;
    state.formHasXfa = info.hasXfa;
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages: info.pageCount,
      file,
      status: "ready",
      error: ""
    }];
    if (info.fillableCount === 0) {
      state.toolError = "No fillable form fields found in this PDF.";
      return "No fillable fields found";
    }
    return `${info.fillableCount} fillable field${info.fillableCount === 1 ? "" : "s"} found`;
  } catch (error) {
    const msg = error?.message || "This file is corrupt or not a PDF.";
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages: 0,
      file,
      status: /encrypted/i.test(msg) ? "encrypted" : "corrupt",
      error: msg
    }];
    state.toolError = `${file.name}: ${msg}`;
    return "Could not open PDF";
  } finally {
    state.toolBusy = false;
    render();
  }
}

async function addSignatureFile(file) {
  if (!file) return "No file selected";
  getScreenModule("tools")?.resetSignatureState(state);
  state.toolBusy = true;
  state.toolError = "";
  render();

  try {
    if (file.size === 0) {
      const message = "This file is empty (0 bytes).";
      state.files = [{ name: file.name, size: formatFileSize(0), pages: 0, file, status: "corrupt", error: message }];
      state.toolError = `${file.name}: ${message}`;
      return "Could not open PDF";
    }
    if (file.size > 50 * 1024 * 1024) {
      showToast("Large file (>50 MB) — processing may take a moment");
    }
    const { inspectPdfFile } = await import("./pdf/inspect.js");
    const inspection = await inspectPdfFile(file);
    state.files = [toolFileEntry(file, inspection)];
    if (inspection.status !== "ready") {
      state.toolError = `${file.name}: ${inspection.error}`;
      return "Could not open PDF";
    }
    state.signaturePageCount = inspection.pages;
    state.signaturePage = 1;
    return "PDF loaded";
  } catch (error) {
    const message = error?.message || "This file is corrupt or not a PDF.";
    state.files = [{ name: file.name, size: formatFileSize(file.size), pages: 0, file, status: "corrupt", error: message }];
    state.toolError = `${file.name}: ${message}`;
    return "Could not open PDF";
  } finally {
    state.toolBusy = false;
    render();
  }
}

async function runFillForm(runId, signal) {
  const { fillPdfForm } = await import("./pdf/fill-form.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await fillPdfForm({
      bytes,
      values: state.formValues ?? {},
      flatten: Boolean(state.formFlatten),
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not fill this PDF form.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "fill-form",
    name: `${base} - filled.pdf`,
    bytes: outcome.bytes,
    size: outcome.size,
    pageCount: outcome.pageCount,
    filledCount: outcome.filledCount,
    flattened: outcome.flattened,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  state.formFields = [];
  state.formValues = {};
  render();
}

async function addFlattenToolFile(file) {
  if (!file) return "No file selected";
  state.toolBusy = true;
  state.toolError = "";
  state.flattenFieldCount = null;
  state.flattenPageCount = 0;
  render();

  try {
    if (file.size === 0) {
      const message = "This file is empty (0 bytes).";
      state.files = [{ name: file.name, size: formatFileSize(0), pages: 0, file, status: "corrupt", error: message }];
      state.toolError = `${file.name}: ${message}`;
      return "Could not open PDF";
    }
    if (file.size > 50 * 1024 * 1024) {
      showToast("Large file (>50 MB) — processing may take a moment");
    }
    const [{ inspectPdfFile }, { inspectFlattenTarget }] = await Promise.all([
      import("./pdf/inspect.js"),
      import("./pdf/flatten.js")
    ]);
    const inspection = await inspectPdfFile(file);
    if (inspection.status !== "ready") {
      state.files = [toolFileEntry(file, inspection)];
      state.toolError = `${file.name}: ${inspection.error}`;
      return "Could not open PDF";
    }
    let bytes = new Uint8Array(await file.arrayBuffer());
    let target;
    try {
      target = await inspectFlattenTarget(bytes);
    } finally {
      bytes = null;
    }
    state.flattenFieldCount = target.formFieldCount;
    state.flattenPageCount = target.pageCount;
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages: target.pageCount,
      file,
      status: "ready",
      error: ""
    }];
    return target.formFieldCount > 0
      ? `${target.formFieldCount} form field${target.formFieldCount === 1 ? "" : "s"} found`
      : "No interactive form fields found";
  } catch (error) {
    const message = error?.message || "This file is corrupt or not a PDF.";
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages: 0,
      file,
      status: /encrypted/i.test(message) ? "encrypted" : "corrupt",
      error: message
    }];
    state.toolError = `${file.name}: ${message}`;
    return "Could not open PDF";
  } finally {
    state.toolBusy = false;
    render();
  }
}

async function addMetadataToolFile(file) {
  if (!file) return "No file selected";
  state.toolBusy = true;
  state.toolError = "";
  state.metaStrip = false;
  render();

  try {
    if (file.size === 0) {
      const message = "This file is empty (0 bytes).";
      state.files = [{ name: file.name, size: formatFileSize(0), pages: 0, file, status: "corrupt", error: message }];
      state.toolError = `${file.name}: ${message}`;
      return "Could not open PDF";
    }
    if (file.size > 50 * 1024 * 1024) {
      showToast("Large file (>50 MB) — processing may take a moment");
    }
    const [{ inspectPdfFile }, { readPdfMetadata }] = await Promise.all([
      import("./pdf/inspect.js"),
      import("./pdf/metadata.js")
    ]);
    const inspection = await inspectPdfFile(file);
    if (inspection.status !== "ready") {
      state.files = [toolFileEntry(file, inspection)];
      state.toolError = `${file.name}: ${inspection.error}`;
      return "Could not open PDF";
    }
    let bytes = new Uint8Array(await file.arrayBuffer());
    let meta;
    try {
      meta = await readPdfMetadata(bytes);
    } finally {
      bytes = null;
    }
    state.metaTitle = meta.title;
    state.metaAuthor = meta.author;
    state.metaSubject = meta.subject;
    state.metaKeywords = meta.keywords;
    state.metaCreator = meta.creator;
    state.metaProducer = meta.producer;
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages: inspection.pages,
      file,
      status: "ready",
      error: ""
    }];
    return "Metadata loaded";
  } catch (error) {
    const message = error?.message || "This file is corrupt or not a PDF.";
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages: 0,
      file,
      status: /encrypted/i.test(message) ? "encrypted" : "corrupt",
      error: message
    }];
    state.toolError = `${file.name}: ${message}`;
    return "Could not open PDF";
  } finally {
    state.toolBusy = false;
    render();
  }
}

async function addProtectToolFile(file) {
  if (!file) return "No file selected";
  state.toolBusy = true;
  state.toolError = "";
  clearProtectPassword();
  render();

  try {
    if (file.size === 0) {
      const message = "This file is empty (0 bytes).";
      state.files = [corruptedFileEntry(file, message)];
      state.toolError = `${file.name}: ${message}`;
      return "Could not open PDF";
    }
    if (file.size > 50 * 1024 * 1024) {
      showToast("Large file (>50 MB) — processing may take a moment");
    }
    const { inspectPdfFile } = await import("./pdf/inspect.js");
    const inspection = await inspectPdfFile(file);
    if (inspection.status === "encrypted") {
      const message = "This PDF is already password-protected.";
      state.files = [{
        name: file.name,
        size: formatFileSize(file.size),
        pages: 0,
        file,
        status: "encrypted",
        error: message
      }];
      state.toolError = `${file.name}: ${message}`;
      return "PDF is already protected";
    }
    if (inspection.status !== "ready") {
      state.files = [toolFileEntry(file, inspection)];
      state.toolError = `${file.name}: ${inspection.error}`;
      return "Could not open PDF";
    }
    state.files = [toolFileEntry(file, inspection)];
    return "File added";
  } catch (error) {
    const message = error?.message || "This file is corrupt or not a PDF.";
    state.files = [corruptedFileEntry(file, message)];
    state.toolError = `${file.name}: ${message}`;
    return "Could not open PDF";
  } finally {
    state.toolBusy = false;
    render();
  }
}

async function addUnlockToolFile(file) {
  if (!file) return "No file selected";
  state.toolBusy = true;
  state.toolError = "";
  clearUnlockPassword();
  render();

  let bytes = null;
  try {
    if (file.size === 0) {
      const message = "This file is empty (0 bytes).";
      state.files = [corruptedFileEntry(file, message)];
      state.toolError = `${file.name}: ${message}`;
      return "Could not open PDF";
    }
    if (file.size > 50 * 1024 * 1024) {
      showToast("Large file (>50 MB) — processing may take a moment");
    }
    const [{ loadPdfLib }, { isEncryptedPdfError }] = await Promise.all([
      import("./pdf/pdf-lib.js"),
      import("./pdf/errors.js")
    ]);
    const { PDFDocument } = await loadPdfLib();
    bytes = new Uint8Array(await file.arrayBuffer());
    let pages = 0;
    let encrypted = false;
    try {
      try {
        const document = await PDFDocument.load(bytes, { updateMetadata: false });
        pages = document.getPageCount();
      } catch (error) {
        if (!isEncryptedPdfError(error)) throw error;
        encrypted = true;
        // ignoreEncryption lets us read the page tree without the password.
        const document = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
        pages = document.getPageCount();
      }
    } finally {
      bytes = null;
    }

    if (!encrypted) {
      const message = "This PDF is not password-protected.";
      state.files = [{
        name: file.name,
        size: formatFileSize(file.size),
        pages,
        file,
        status: "not-protected",
        error: message
      }];
      state.toolError = `${file.name}: ${message}`;
      return "PDF is not protected";
    }
    if (pages < 1) {
      const message = "The PDF contains no pages.";
      state.files = [corruptedFileEntry(file, message)];
      state.toolError = `${file.name}: ${message}`;
      return "Could not open PDF";
    }
    state.files = [{
      name: file.name,
      size: formatFileSize(file.size),
      pages,
      file,
      status: "ready",
      error: ""
    }];
    return "Protected PDF added";
  } catch (error) {
    const message = error?.message || "This file is corrupt or not a PDF.";
    state.files = [corruptedFileEntry(file, message)];
    state.toolError = `${file.name}: ${message}`;
    return "Could not open PDF";
  } finally {
    bytes = null;
    state.toolBusy = false;
    render();
  }
}

async function runFlatten(runId, signal) {
  const { flattenPdf } = await import("./pdf/flatten.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const mode = state.flattenMode === "full" ? "full" : "forms";
  const dpi = state.flattenQuality === "high" ? 200 : 150;
  const onProgress = ({ currentPage, totalPages }) => {
    if (state.processingRun !== runId) return;
    state.progress = totalPages ? Math.round((currentPage / totalPages) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await flattenPdf({ bytes, mode, dpi, signal, onProgress });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not flatten this PDF.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "flatten-pdf",
    name: `${base} - flattened.pdf`,
    bytes: outcome.bytes,
    size: outcome.size,
    pageCount: outcome.pageCount,
    mode: outcome.mode,
    dpi: outcome.dpi ?? null,
    flattenedPages: outcome.flattenedPages,
    clampedPages: outcome.clampedPages ?? [],
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runProtect(runId, signal) {
  const { protectPdf } = await import("./pdf/security.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const onProgress = ({ currentPage, totalPages }) => {
    if (state.processingRun !== runId) return;
    state.progress = totalPages ? Math.round((currentPage / totalPages) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await protectPdf({
      bytes,
      password: String(state.protectPassword ?? ""),
      allowPrinting: state.protectAllowPrinting !== false,
      allowCopying: state.protectAllowCopying !== false,
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not protect this PDF.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "protect-with-password",
    name: `${base} - protected.pdf`,
    bytes: outcome.bytes,
    size: outcome.size,
    pageCount: outcome.pageCount,
    encryption: outcome.encryption,
    allowPrinting: outcome.allowPrinting,
    allowCopying: outcome.allowCopying
  };
  clearProtectPassword();
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runUnlock(runId, signal) {
  const { unlockPdf } = await import("./pdf/security.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const dpi = state.unlockQuality === "high" ? 200 : 150;
  const onProgress = ({ currentPage, totalPages }) => {
    if (state.processingRun !== runId) return;
    state.progress = totalPages ? Math.round((currentPage / totalPages) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await unlockPdf({
      bytes,
      password: String(state.unlockPassword ?? ""),
      dpi,
      signal,
      onProgress
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not unlock this PDF.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "unlock-pdf",
    name: `${base} - unlocked.pdf`,
    bytes: outcome.bytes,
    size: outcome.size,
    pageCount: outcome.pageCount,
    dpi: outcome.dpi,
    clampedPages: outcome.clampedPages ?? []
  };
  clearUnlockPassword();
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runEditMetadata(runId, signal) {
  const { updatePdfMetadata } = await import("./pdf/metadata.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");

  const strip = Boolean(state.metaStrip);
  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await updatePdfMetadata({
      bytes,
      action: strip ? "strip" : "edit",
      metadata: {
        title: state.metaTitle ?? "",
        author: state.metaAuthor ?? "",
        subject: state.metaSubject ?? "",
        keywords: state.metaKeywords ?? ""
      },
      signal
    });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not update the metadata.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "edit-metadata",
    action: outcome.action,
    name: strip ? `${base} - cleaned.pdf` : `${base} - metadata.pdf`,
    bytes: outcome.bytes,
    size: outcome.size,
    pageCount: outcome.pageCount,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  render();
}

async function runSignature(runId, signal) {
  const { applySignatures } = await import("./pdf/signature.js");
  if (state.processingRun !== runId) return;
  const entry = state.files.find((file) => !file.status || file.status === "ready");
  if (!entry?.file) throw new Error("Choose a PDF first.");
  const placements = state.signaturePlacements ?? [];
  if (!placements.length) throw new Error("Place at least one signature before saving.");
  const signatures = new Map((state.signatures ?? []).map((signature) => [signature.id, signature]));
  const mapped = placements.map((placement) => {
    const signature = signatures.get(placement.signatureId);
    if (!signature) throw new Error("A placed signature is missing. Remove it and place it again.");
    return {
      page: placement.page,
      x: placement.x,
      y: placement.y,
      width: placement.width,
      height: placement.height,
      imageId: signature.id,
      bytes: signature.bytes
    };
  });

  const onProgress = ({ done, total }) => {
    if (state.processingRun !== runId) return;
    state.progress = total ? Math.round((done / total) * 100) : 0;
    render();
  };

  let bytes = new Uint8Array(await entry.file.arrayBuffer());
  let outcome;
  try {
    outcome = await applySignatures({ bytes, placements: mapped, signal, onProgress });
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.toolError = error?.message || "Could not add the signature to this PDF.";
    state.screen = "tool";
    state.step = 2;
    render();
    showToast(state.toolError);
    return;
  } finally {
    bytes = null;
  }

  if (state.processingRun !== runId) return;

  const base = entry.name.replace(/\.pdf$/i, "");
  state.result = {
    kind: "add-signature",
    name: `${base} - signed.pdf`,
    bytes: outcome.bytes,
    size: outcome.bytes.byteLength,
    pageCount: outcome.pageCount,
    signaturesPlaced: outcome.signaturesPlaced,
    pagesSigned: outcome.pagesSigned,
    failures: []
  };
  state.outputName = state.result.name;
  state.progress = 100;
  state.processingRun = null;
  state.processingAbort = null;
  state.screen = "result";
  state.step = 3;
  state.files = [];
  getScreenModule("tools")?.resetSignatureState(state);
  render();
}

async function runScan(runId, signal) {
  const scan = getScreenModule("scan") ?? await loadScreen("scan");
  const { imagesToPdf } = await import("./pdf/image-to-pdf.js");
  if (state.processingRun !== runId) return;
  const pages = [...(state.scanPages ?? [])];
  if (!pages.length) throw new Error("Add at least one scanned page.");

  try {
    const entries = await scan.createScanEntries(pages, {
      signal,
      onProgress: ({ done, total }) => {
        if (state.processingRun !== runId) return;
        state.progress = total ? Math.round((done / total) * 55) : 0;
        render();
      }
    });
    if (state.processingRun !== runId) return;

    const outcome = await imagesToPdf(entries, {
      pageSize: state.scanPageSize ?? "fit",
      orientation: "auto",
      margin: "none",
      signal,
      onProgress: ({ done, total }) => {
        if (state.processingRun !== runId) return;
        state.progress = total ? 55 + Math.round((done / total) * 45) : 55;
        render();
      }
    });
    if (state.processingRun !== runId) return;

    const name = ensurePdfFilename(state.scanFilename);
    state.result = {
      kind: "scan-document-to-pdf",
      name,
      bytes: outcome.bytes,
      size: outcome.bytes.byteLength,
      pageCount: outcome.pageCount,
      convertedCount: outcome.convertedCount,
      failures: outcome.failures
    };
    state.outputName = name;
    state.scanFilename = name;
    state.progress = 100;
    state.processingRun = null;
    state.processingAbort = null;
    state.screen = "result";
    state.step = 3;
    scan.destroyScanSession(state);
    render();
    if (outcome.failures.length) {
      showToast(`${outcome.failures.length} page${outcome.failures.length === 1 ? "" : "s"} skipped`);
    }
  } catch (error) {
    if (state.processingRun !== runId || error?.name === "AbortError") return;
    state.processingRun = null;
    state.processingAbort = null;
    state.progress = 0;
    state.screen = "scan";
    state.scanMode = state.scanPages.length ? "review" : "capture";
    state.scanError = error?.message || "The scanned PDF could not be created.";
    render();
    showToast("Scan export failed");
  }
}

let startingProcessing = false;

async function startProcessing() {
  if (startingProcessing || state.screen === "processing") return;
  startingProcessing = true;
  try {
    const token = navigationToken;
    await loadScreen("tools");
    if (token !== navigationToken) return;
    if (state.screen !== "tool" && state.screen !== "scan") return;
    beginProcessing();
  } finally {
    startingProcessing = false;
  }
}

function beginProcessing() {
  const toolId = state.activeTool;
  if (
    toolId === "merge"
    || toolId === "split"
    || toolId === "compress"
    || toolId === "image-to-pdf"
    || toolId === "pdf-to-image"
    || toolId === "pdf-to-text"
    || toolId === "text-to-pdf"
    || toolId === "fill-form"
    || toolId === "flatten-pdf"
    || toolId === "edit-metadata"
    || toolId === "protect-with-password"
    || toolId === "unlock-pdf"
    || toolId === "add-signature"
    || toolId === "scan-document-to-pdf"
    || toolId === "crop-pages"
    || RESIZE_TOOLS.has(toolId)
    || RUBBER_STAMP_TOOLS.has(toolId)
    || COMMENT_TOOLS.has(toolId)
    || PAGE_TOOLS.has(toolId)
    || STAMP_TOOLS.has(toolId)
  ) {
    const runId = Symbol("processing");
    const controller = new AbortController();
    state.processingRun = runId;
    state.processingAbort = controller;
    state.screen = "processing";
    state.step = 3;
    state.progress = 0;
    state.toolError = "";
    render();

    const job = toolId === "merge" ? runMerge(runId)
      : toolId === "split" ? runSplit(runId)
        : toolId === "compress" ? runCompress(runId, controller.signal)
        : toolId === "image-to-pdf" ? runImageToPdf(runId, controller.signal)
          : toolId === "pdf-to-image" ? runPdfToImage(runId, controller.signal)
            : toolId === "pdf-to-text" ? runPdfToText(runId, controller.signal)
              : toolId === "text-to-pdf" ? runTextToPdf(runId, controller.signal)
                 : toolId === "fill-form" ? runFillForm(runId, controller.signal)
                   : toolId === "flatten-pdf" ? runFlatten(runId, controller.signal)
                     : toolId === "edit-metadata" ? runEditMetadata(runId, controller.signal)
                   : toolId === "protect-with-password" ? runProtect(runId, controller.signal)
                     : toolId === "unlock-pdf" ? runUnlock(runId, controller.signal)
                   : toolId === "add-signature" ? runSignature(runId, controller.signal)
                    : toolId === "scan-document-to-pdf" ? runScan(runId, controller.signal)
                         : toolId === "crop-pages" ? runCrop(runId, controller.signal)
                         : toolId === "resize-pages" ? runResize(runId, controller.signal)
                           : toolId === "stamps" ? runRubberStamp(runId, controller.signal)
                             : toolId === "comments" ? runComments(runId, controller.signal)
                         : STAMP_TOOLS.has(toolId) ? runStampTool(runId)
                         : runPageTool(runId);
    job.catch((error) => {
      if (state.processingRun !== runId || error?.name === "AbortError") return;
      state.processingRun = null;
      state.processingAbort = null;
      state.progress = 0;
      state.errorMessage = error?.message || "The file could not be processed.";
      void setScreen("error");
    });
    return;
  }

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
  if (
    state.activeTool === "merge"
    || state.activeTool === "split"
    || state.activeTool === "compress"
    || state.activeTool === "image-to-pdf"
    || state.activeTool === "pdf-to-image"
    || state.activeTool === "pdf-to-text"
    || state.activeTool === "text-to-pdf"
    || state.activeTool === "fill-form"
    || state.activeTool === "flatten-pdf"
    || state.activeTool === "edit-metadata"
    || state.activeTool === "protect-with-password"
    || state.activeTool === "unlock-pdf"
    || state.activeTool === "open-in-editor"
    || state.activeTool === "add-signature"
    || state.activeTool === "crop-pages"
    || state.activeTool === "print"
    || RESIZE_TOOLS.has(state.activeTool)
    || RUBBER_STAMP_TOOLS.has(state.activeTool)
    || COMMENT_TOOLS.has(state.activeTool)
    || PAGE_TOOLS.has(state.activeTool)
    || STAMP_TOOLS.has(state.activeTool)
  ) {
    state.files = [];
    state.textPdfBody = "";
    state.textPdfTitle = "";
    state.formFields = [];
    state.formValues = {};
    state.formFlatten = false;
    state.formHasXfa = false;
    state.flattenMode = "forms";
    state.flattenQuality = "standard";
    state.flattenFieldCount = null;
    state.flattenPageCount = 0;
    state.metaTitle = "";
    state.metaAuthor = "";
    state.metaSubject = "";
    state.metaKeywords = "";
    state.metaCreator = "";
    state.metaProducer = "";
    state.metaStrip = false;
    clearProtectPassword();
    clearUnlockPassword();
    state.toolError = "";
    state.result = null;
    state.pdfPasswordRequired = false;
    state.pdfPasswordError = "";
    state.pickerSelected = [];
    state.reorderOrder = null;
    if (state.activeTool === "crop-pages") {
      state.cropScope = "all";
      state.cropPage = 1;
      state.cropBox = { left: 0, top: 0, width: 1, height: 1 };
      state.pageRange = "";
    }
    if (state.activeTool === "resize-pages") {
      state.resizePreset = "a4";
      state.resizeCustomWidth = 210;
      state.resizeCustomHeight = 297;
      state.resizeOrientation = "auto";
      state.resizeFit = "fit";
      state.resizeScope = "all";
      state.pageRange = "all";
    }
    if (state.activeTool === "stamps") {
      state.stampPreset = "approved";
      state.stampCustomText = "";
      state.stampColor = "red";
      state.stampPosition = "top-right";
      state.stampOpacity = 0.75;
      state.stampAngle = -15;
      state.stampBorder = "double";
      state.stampScope = "all";
      state.pageRange = "all";
    }
    if (state.activeTool === "comments") {
      state.commentPage = 1;
      state.commentColor = "yellow";
      state.commentAuthor = "";
      state.comments = [];
      state.pageRange = "";
    }
    if (state.activeTool === "add-signature") getScreenModule("tools")?.resetSignatureState(state);
    if (state.activeTool === "print") {
      state.printScope = "all";
      state.printLayout = "fit";
      state.printBusy = false;
      state.printProgress = 0;
      state.pageRange = "1";
    }
  }
  destroyPrintSession();
  destroyPdfToImageSession();
  getScreenModule("crop")?.destroyCropSession();
  getScreenModule("comments")?.destroyCommentsSession();
  getScreenModule("tools")?.destroyPagePickerSession();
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
    if (screen === "editor" && state.screen !== "editor") {
      const file = currentPdfFile();
      if (file) {
        await openEditorWithFile(file, { tool: state.editorTool === "Text" ? "Text" : "Select" });
        return;
      }
    }
    await setScreen(screen);
    return;
  }
  if (button.dataset.tool) {
    const toolId = button.dataset.tool;
    if (state.screen === "scan" && state.scanPages?.length && toolId !== "scan-document-to-pdf") {
      state.pendingScreen = "tools";
      state.dialog = "scan-unsaved";
      render();
      return;
    }
    const token = ++navigationToken;
    if (toolId === "scan-document-to-pdf") getScreenModule("scan")?.destroyScanSession(state);
    destroyPdfToImageSession();
    state.pdfPasswordRequired = false;
    state.pdfPasswordError = "";
    const tool = getTool(toolId);
    if (tool?.status !== "soon") {
      try {
        await loadScreen("tools");
      } catch (error) {
        if (token !== navigationToken) return;
        console.error(error);
        state.errorMessage = "This tool could not be loaded. Check your connection and try again.";
        state.screen = "error";
        state.dialog = null;
        render();
        return;
      }
      if (token !== navigationToken) return;
      getScreenModule("tools")?.resetSignatureState(state);
    }
    const next = openTool(state, toolId);
    if (next !== state) {
      Object.assign(state, next);
      if (state.activeTool === "merge" || state.activeTool === "split" || state.activeTool === "image-to-pdf" || state.activeTool === "pdf-to-image") {
        state.outputName = "";
        state.pageRange = state.activeTool === "pdf-to-image" ? "all" : (state.pageRange || "1-3");
      } else if (state.activeTool === "scan-document-to-pdf") {
        state.outputName = state.scanFilename;
      } else {
        state.fileName = state.fileName || "Sample document.pdf";
        state.outputName = `${state.fileName.replace(/\.pdf$/i, "")} - ${tool.name.toLowerCase()}.pdf`;
      }
      commitScreen(state.screen);
      await ensureScreenModule(state.screen, token);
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
    } else {
      if (setting === "printScope" && value === "range"
        && (!String(state.pageRange ?? "").trim() || state.pageRange === "all")) {
        state.pageRange = "1";
      }
      if (setting === "printScope" || setting === "printLayout") state.toolError = "";
      state[setting] = value;
    }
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
  if (button.dataset.pickerPage) {
    const page = Number(button.dataset.pickerPage);
    if (state.activeTool === "reorder-pages") {
      state.pickerActivePage = page;
      render();
      return;
    }
    if (state.activeTool === "insert-blank-page") {
      state.pickerActivePage = page;
      state.blankBefore = page;
      render();
      return;
    }
    const selected = new Set(state.pickerSelected ?? []);
    if (selected.has(page)) selected.delete(page);
    else selected.add(page);
    state.pickerSelected = Array.from(selected).sort((a, b) => a - b);
    state.pageRange = getScreenModule("tools")?.formatPageSelection(state.pickerSelected) ?? state.pageRange;
    state.toolError = "";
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
  if (action.startsWith("read-aloud-speed:")) {
    getScreenModule("read-aloud")?.setReadAloudSpeed(state, Number(action.split(":")[1]), {
      render,
      toast: showToast
    });
    return;
  }
  if (action.startsWith("move-file-up:")) {
    const index = Number(action.split(":")[1]);
    if (index > 0 && index < state.files.length) {
      const next = [...state.files];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      state.files = next;
      render();
    }
    return;
  }
  if (action.startsWith("move-file-down:")) {
    const index = Number(action.split(":")[1]);
    if (index >= 0 && index < state.files.length - 1) {
      const next = [...state.files];
      [next[index], next[index + 1]] = [next[index + 1], next[index]];
      state.files = next;
      render();
    }
    return;
  }
  if (action.startsWith("remove-file:")) {
    state.files.splice(Number(action.split(":")[1]), 1);
    if (state.activeTool === "pdf-to-image") destroyPdfToImageSession();
    if (state.activeTool === "print") destroyPrintSession();
    if (state.activeTool === "protect-with-password") clearProtectPassword();
    if (state.activeTool === "unlock-pdf") clearUnlockPassword();
    if (state.activeTool === "comments") {
      getScreenModule("comments")?.destroyCommentsSession();
      state.commentPage = 1;
      state.comments = [];
    }
    render();
    return;
  }
  switch (action) {
    case "toggle-protect-password":
      state.protectShowPassword = !state.protectShowPassword;
      render();
      break;
    case "toggle-protect-confirm":
      state.protectShowConfirm = !state.protectShowConfirm;
      render();
      break;
    case "toggle-unlock-password":
      state.unlockShowPassword = !state.unlockShowPassword;
      render();
      break;
    case "open-file":
      await runPlatform(openFile, (file) => {
        if (!file) return "No file selected";
        openPdfFile(file);
        return "Opening PDF";
      });
      break;
    case "add-file":
      if (state.activeTool === "print") destroyPrintSession();
      if (state.activeTool === "merge") {
        const files = await pickMultipleFiles();
        showToast(await addToolFiles(files));
        break;
      }
      if (state.activeTool === "split" || state.activeTool === "compress" || state.activeTool === "pdf-to-text" || state.activeTool === "open-in-editor" || state.activeTool === "crop-pages" || state.activeTool === "print" || RESIZE_TOOLS.has(state.activeTool) || RUBBER_STAMP_TOOLS.has(state.activeTool) || COMMENT_TOOLS.has(state.activeTool) || PAGE_TOOLS.has(state.activeTool) || STAMP_TOOLS.has(state.activeTool)) {
        const file = await openFile();
        if (!file) {
          showToast("No file selected");
          break;
        }
        state.pickerSelected = [];
        state.pickerActivePage = 1;
        state.reorderOrder = null;
        state.pageRange = STAMP_TOOLS.has(state.activeTool) || RESIZE_TOOLS.has(state.activeTool) || RUBBER_STAMP_TOOLS.has(state.activeTool) || state.activeTool === "pdf-to-text" ? "all" : "";
        if (state.activeTool === "crop-pages") {
          state.cropScope = "all";
          state.cropPage = 1;
          state.cropBox = { left: 0, top: 0, width: 1, height: 1 };
          state.pageRange = "";
        }
        if (state.activeTool === "comments") {
          getScreenModule("comments")?.destroyCommentsSession();
          state.commentPage = 1;
          state.comments = [];
        }
        if (state.activeTool === "print") {
          state.printScope = "all";
          state.printLayout = "fit";
          state.pageRange = "1";
          state.printBusy = false;
          state.printProgress = 0;
        }
        showToast(await addToolFiles([file], { replace: true }));
        break;
      }
      if (state.activeTool === "image-to-pdf") {
        const files = await pickMultipleFiles("image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,.heic,.heif");
        showToast(await addImageFiles(files));
        break;
      }
      if (state.activeTool === "fill-form") {
        const file = await openFile("application/pdf,.pdf");
        if (!file) {
          showToast("No file selected");
          break;
        }
        showToast(await addFillFormFile(file));
        break;
      }
      if (state.activeTool === "flatten-pdf") {
        const file = await openFile("application/pdf,.pdf");
        if (!file) {
          showToast("No file selected");
          break;
        }
        showToast(await addFlattenToolFile(file));
        break;
      }
      if (state.activeTool === "edit-metadata") {
        const file = await openFile("application/pdf,.pdf");
        if (!file) {
          showToast("No file selected");
          break;
        }
        showToast(await addMetadataToolFile(file));
        break;
      }
      if (state.activeTool === "protect-with-password") {
        const file = await openFile("application/pdf,.pdf");
        if (!file) {
          showToast("No file selected");
          break;
        }
        showToast(await addProtectToolFile(file));
        break;
      }
      if (state.activeTool === "unlock-pdf") {
        const file = await openFile("application/pdf,.pdf");
        if (!file) {
          showToast("No file selected");
          break;
        }
        showToast(await addUnlockToolFile(file));
        break;
      }
      if (state.activeTool === "add-signature") {
        const file = await openFile("application/pdf,.pdf");
        if (!file) {
          showToast("No file selected");
          break;
        }
        showToast(await addSignatureFile(file));
        break;
      }
      if (state.activeTool === "pdf-to-image") {
        const file = await openFile("application/pdf,.pdf");
        if (!file) {
          showToast("No file selected");
          break;
        }
        showToast(await addPdfToImageFile(file));
        break;
      }
      await runPlatform(openFile, (file) => {
        if (!file) return "No file selected";
        state.files = [...state.files, pdfFileRecord(file)];
        state.fileName = file.name;
        state.recent = true;
        render();
        return "File added";
      });
      break;
    case "import-text-file": {
      const file = await pickTextFile();
      if (!file) {
        showToast("No file selected");
        break;
      }
      if (file.size > 500 * 1024) {
        state.toolError = "This text file exceeds the 500 KB limit. Please shorten it before creating a PDF.";
        showToast("Text exceeds 500 KB limit");
      } else {
        state.toolError = "";
      }
      state.textPdfBody = await file.text();
      if (!String(state.textPdfTitle ?? "").trim()) {
        state.textPdfTitle = file.name.replace(/\.txt$/i, "");
      }
      render();
      showToast(`Imported ${file.name}`);
      break;
    }
    case "copy-text":
      if (state.result?.text) {
        try {
          await navigator.clipboard.writeText(state.result.text);
          showToast("Copied text to clipboard");
        } catch {
          showToast("Clipboard access unavailable");
        }
      }
      break;
    case "create-new": {
      const token = ++navigationToken;
      Object.assign(state, openTool(state, "text-to-pdf"));
      commitScreen("tool");
      await ensureScreenModule("tool", token);
      break;
    }
    case "start-scan": {
      const token = ++navigationToken;
      getScreenModule("scan")?.destroyScanSession(state);
      Object.assign(state, openTool(state, "scan-document-to-pdf"));
      commitScreen("scan");
      await ensureScreenModule("scan", token);
      break;
    }
    case "scan-export":
      if ((state.scanPages ?? []).length && !state.scanBusy) await startProcessing();
      break;
    case "scan-cancel":
      await setScreen("home");
      break;
    case "keep-scan":
      state.dialog = null;
      state.pendingScreen = null;
      render();
      break;
    case "discard-scan": {
      const targetScreen = state.pendingScreen ?? "home";
      state.pendingScreen = null;
      state.dialog = null;
      getScreenModule("scan")?.destroyScanSession(state);
      await setScreen(targetScreen);
      break;
    }
    case "next-step":
      if (state.activeTool === "open-in-editor") {
        const entry = state.files.find((file) => file?.file && (!file.status || file.status === "ready"));
        if (!entry?.file) {
          showToast("Choose a PDF first");
          break;
        }
        await openEditorWithFile(entry.file, { tool: "Select" });
        break;
      }
      if (state.activeTool === "fill-form" && (state.formFields ?? []).filter((field) => !field.readOnly).length === 0) {
        showToast("No fillable form fields found. Open it in the Editor instead.");
        break;
      }
      if (state.activeTool === "merge") {
        if (!state.files.some((file) => !file.status || file.status === "ready")) {
          showToast("Add at least one readable PDF to merge");
          break;
        }
      } else if (state.activeTool === "text-to-pdf") {
        if (!String(state.textPdfBody ?? "").trim()) {
          showToast("Enter or import some text first");
          break;
        }
        state.toolError = "";
      } else if (state.activeTool === "split" || state.activeTool === "compress" || state.activeTool === "pdf-to-image" || state.activeTool === "pdf-to-text" || state.activeTool === "fill-form" || state.activeTool === "flatten-pdf" || state.activeTool === "edit-metadata" || state.activeTool === "add-signature" || state.activeTool === "crop-pages" || state.activeTool === "print" || RESIZE_TOOLS.has(state.activeTool) || RUBBER_STAMP_TOOLS.has(state.activeTool) || COMMENT_TOOLS.has(state.activeTool) || PAGE_TOOLS.has(state.activeTool) || STAMP_TOOLS.has(state.activeTool)) {
        const file = state.files[0];
        if (!file) {
          showToast(state.activeTool === "pdf-to-image" ? "Choose a PDF to export" : "Choose a PDF first");
          break;
        }
        if (file.status && file.status !== "ready") {
          showToast(file.error || "Choose a readable PDF");
          break;
        }
        if (PAGE_TOOLS.has(state.activeTool)) {
          state.pickerSelected = [];
          state.pickerActivePage = 1;
          state.reorderOrder = Array.from({ length: file.pages }, (_, i) => i + 1);
          state.pageRange = "";
          state.blankBefore = Math.min(file.pages, Math.max(1, state.blankBefore ?? 1));
        }
        if (state.activeTool === "crop-pages") {
          state.cropScope = "all";
          state.cropPage = 1;
          state.cropBox = { left: 0, top: 0, width: 1, height: 1 };
          state.pageRange = "";
        }
      } else if (state.activeTool === "image-to-pdf") {
        if (!state.files.some((file) => !file.status || file.status === "ready")) {
          showToast("Add at least one supported image (JPG, PNG, or WebP)");
          break;
        }
      } else if (!state.files.length) {
        showToast("Add at least one sample file to continue");
        break;
      }
      window.clearTimeout(showToast.timeout);
      state.toast = "";
      Object.assign(state, advanceWorkflow(state));
      render();
      break;
    case "previous-step":
      if (state.activeTool === "print") destroyPrintSession();
      state.step = Math.max(1, state.step - 1);
      render();
      break;
    case "start-processing":
      if (state.activeTool === "print") await runPrint();
      else await startProcessing();
      break;
    case "cancel-print":
      destroyPrintSession();
      render();
      break;
    case "cancel-processing":
      window.clearInterval(startProcessing.timer);
      state.processingAbort?.abort();
      state.processingAbort = null;
      state.processingRun = null;
      state.progress = 0;
      clearProtectPassword();
      clearUnlockPassword();
      if (state.activeTool === "scan-document-to-pdf") {
        state.screen = "scan";
        state.scanMode = (state.scanPages ?? []).length ? "review" : "capture";
        state.scanError = "";
        render();
        break;
      }
      state.screen = "tool";
      state.step = 2;
      render();
      break;
    case "presentation-pick": {
      const file = await openFile("application/pdf,.pdf");
      if (!file) {
        showToast("No file selected");
        break;
      }
      getScreenModule("presentation")?.destroyPresentationSession();
      state.presentationPage = 1;
      state.presentationPageCount = 0;
      state.presentationFullscreen = false;
      state.presentationError = "";
      showToast(await addToolFiles([file], { replace: true }));
      state.presentationPageCount = state.files[0]?.pages ?? 0;
      render();
      break;
    }
    case "presentation-start": {
      const entry = (state.files ?? []).find((file) => file?.file && (!file.status || file.status === "ready"));
      if (!entry) {
        showToast("Choose a PDF first");
        break;
      }
      state.step = 2;
      state.presentationPage = 1;
      state.presentationPageCount = entry.pages;
      state.presentationError = "";
      render();
      break;
    }
    case "presentation-exit":
      getScreenModule("presentation")?.destroyPresentationSession();
      state.presentationFullscreen = false;
      await setScreen("tools");
      break;
    case "presentation-prev":
      getScreenModule("presentation")?.stepPresentationPage(state, -1, { render, toast: showToast });
      break;
    case "presentation-next":
      getScreenModule("presentation")?.stepPresentationPage(state, 1, { render, toast: showToast });
      break;
    case "presentation-fullscreen":
      await getScreenModule("presentation")?.togglePresentationFullscreen(state, { render, toast: showToast });
      break;
    case "read-aloud-pick": {
      const file = await openFile("application/pdf,.pdf");
      if (!file) {
        showToast("No file selected");
        break;
      }
      getScreenModule("read-aloud")?.destroyReadAloudSession();
      state.readAloudPage = 1;
      state.readAloudPageCount = 0;
      state.readAloudPages = [];
      state.readAloudChunkIndex = 0;
      state.readAloudHasText = null;
      state.readAloudNotice = "";
      state.readAloudError = "";
      state.readAloudExtracting = false;
      state.readAloudProgress = 0;
      state.readAloudStatus = "idle";
      showToast(await addToolFiles([file], { replace: true }));
      state.readAloudPageCount = state.files[0]?.pages ?? 0;
      render();
      break;
    }
    case "read-aloud-start": {
      const entry = (state.files ?? []).find((file) => file?.file && (!file.status || file.status === "ready"));
      if (!entry) {
        showToast("Choose a PDF first");
        break;
      }
      state.step = 2;
      state.readAloudPage = 1;
      state.readAloudPageCount = entry.pages;
      state.readAloudPages = [];
      state.readAloudChunkIndex = 0;
      state.readAloudHasText = null;
      state.readAloudNotice = "";
      state.readAloudError = "";
      state.readAloudExtracting = false;
      state.readAloudProgress = 0;
      state.readAloudStatus = "idle";
      render();
      break;
    }
    case "read-aloud-exit":
      getScreenModule("read-aloud")?.destroyReadAloudSession();
      await setScreen("tools");
      break;
    case "read-aloud-prev-page":
      getScreenModule("read-aloud")?.goToReadAloudPage(state, (Number(state.readAloudPage) || 1) - 1, { render, toast: showToast });
      break;
    case "read-aloud-next-page":
      getScreenModule("read-aloud")?.goToReadAloudPage(state, (Number(state.readAloudPage) || 1) + 1, { render, toast: showToast });
      break;
    case "read-aloud-play":
      getScreenModule("read-aloud")?.playReadAloud(state, { render, toast: showToast });
      break;
    case "read-aloud-pause":
      getScreenModule("read-aloud")?.pauseReadAloud(state, { render, toast: showToast });
      break;
    case "read-aloud-resume":
      getScreenModule("read-aloud")?.resumeReadAloud(state, { render, toast: showToast });
      break;
    case "read-aloud-stop":
      getScreenModule("read-aloud")?.stopReadAloud(state, { render, toast: showToast });
      break;
    case "back-workflow":
      backWorkflow();
      render();
      break;
    case "save-result":
      if (state.result?.bytes) {
        try {
          const saved = await saveFile(state.result.bytes, state.result.name);
          if (!saved.saved) throw new Error("Save is unavailable in this browser.");
          showToast(`Saved ${saved.name}`);
        } catch (error) {
          console.error(error);
          state.errorMessage = "The file could not be saved. Please try again.";
          await setScreen("error");
        }
      }
      break;
    case "save-editor":
      await getScreenModule("editor")?.saveEditorDocument(state, { render, toast: showToast });
      break;
    case "share-result":
      await runPlatform(() => shareFile({ name: state.outputName }), () => "Share preview ready");
      break;
    case "share-recent":
      await runPlatform(() => shareFile({ name: state.fileName }), () => "Share preview ready");
      break;
    case "open-editor": {
      const file = currentPdfFile();
      if (file) await openEditorWithFile(file, { tool: "Select" });
      else {
        state.editorFile = null;
        await setScreen("editor");
      }
      break;
    }
    case "open-fill-editor": {
      const entry = state.files.find((file) => file?.file && (!file.status || file.status === "ready"));
      if (!entry?.file) {
        showToast("Choose a PDF first");
        break;
      }
      await openEditorWithFile(entry.file, { tool: "Text" });
      break;
    }
    case "open-editor-file": {
      const file = await openFile("application/pdf,.pdf");
      if (!file) {
        showToast("No file selected");
        break;
      }
      await openEditorWithFile(file, { tool: "Select" });
      break;
    }
    case "cancel-password":
      if (state.screen === "tool" && state.activeTool === "pdf-to-image") {
        destroyPdfToImageSession();
        state.pdfPasswordRequired = false;
        state.pdfPasswordError = "";
        state.toolBusy = false;
        render();
      } else {
        getScreenModule("viewer")?.cancelViewerPassword(state, { render });
      }
      break;
    case "do-another": {
      const token = ++navigationToken;
      destroyPdfToImageSession();
      if (state.activeTool === "scan-document-to-pdf") getScreenModule("scan")?.destroyScanSession(state);
      getScreenModule("tools")?.resetSignatureState(state);
      getScreenModule("crop")?.destroyCropSession();
      getScreenModule("comments")?.destroyCommentsSession();
      state.pdfPasswordRequired = false;
      state.pdfPasswordError = "";
      Object.assign(state, openTool(state, state.activeTool));
      commitScreen(state.screen);
      await ensureScreenModule(state.screen, token);
      break;
    }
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
      await setScreen("viewer");
      break;
    case "recover":
      state.dialog = "recover";
      render();
      break;
    case "error-preview":
      state.errorMessage = "The sample preview could not be loaded. Your original file is unchanged.";
      await setScreen("error");
      break;
    case "large-file":
      state.dialog = "large-file";
      render();
      break;
    case "continue-large-file":
      state.dialog = null;
      await setScreen("viewer");
      break;
    case "keep-editing":
      state.dialog = null;
      render();
      break;
    case "discard-unsaved": {
      const screen = state.pendingScreen ?? "home";
      getScreenModule("editor")?.resetEditorState(state);
      state.pendingScreen = null;
      await setScreen(screen);
      break;
    }
    case "skeleton-preview":
      await setScreen("skeleton");
      break;
    case "finish-skeleton":
      await setScreen("home");
      break;
    case "try-again":
      await setScreen("home");
      showToast("Ready to try again");
      break;
    case "show-save-location":
    case "privacy":
    case "rate-app":
    case "print":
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
    case "toggle-plus":
      state.plusMenu = !state.plusMenu;
      render();
      break;
    case "collapse-sidebar":
      state.sidebarCollapsed = !state.sidebarCollapsed;
      render();
      break;
    case "install-app":
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice.catch(() => {});
        deferredInstallPrompt = null;
        state.canInstall = false;
        render();
      }
      break;
    case "refresh-app":
      await applyPwaUpdate();
      break;
    case "skip-onboarding":
      await setScreen("home");
      break;
    case "next-onboarding":
      if (state.modalStep >= 2) await setScreen("home");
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
    case "picker-select-all": {
      const entry = state.files.find((f) => !f.status || f.status === "ready");
      const count = entry?.pages ?? 0;
      state.pickerSelected = Array.from({ length: count }, (_, i) => i + 1);
      state.pageRange = count ? (count === 1 ? "1" : `1-${count}`) : "";
      state.toolError = "";
      render();
      break;
    }
    case "picker-clear":
      state.pickerSelected = [];
      state.pageRange = "";
      state.toolError = "";
      render();
      break;
    case "picker-move-start":
    case "picker-move-earlier":
    case "picker-move-later":
    case "picker-move-end": {
      const entry = state.files.find((f) => !f.status || f.status === "ready");
      const count = entry?.pages ?? 0;
      if (!count) break;
      const order = [...(state.reorderOrder?.length === count
        ? state.reorderOrder
        : Array.from({ length: count }, (_, i) => i + 1))];
      const active = state.pickerActivePage ?? order[0];
      const index = order.indexOf(active);
      if (index < 0) break;
      if (action === "picker-move-start" && index > 0) {
        order.splice(0, 0, order.splice(index, 1)[0]);
      } else if (action === "picker-move-earlier" && index > 0) {
        [order[index - 1], order[index]] = [order[index], order[index - 1]];
      } else if (action === "picker-move-later" && index < order.length - 1) {
        [order[index + 1], order[index]] = [order[index], order[index + 1]];
      } else if (action === "picker-move-end" && index < order.length - 1) {
        order.push(order.splice(index, 1)[0]);
      }
      state.reorderOrder = order;
      render();
      break;
    }
  }
});

app.addEventListener("input", async (event) => {
  const field = event.target;
  if (field.dataset.formField !== undefined) {
    if (field.type !== "checkbox" && field.type !== "radio" && field.tagName !== "SELECT") {
      state.formValues = { ...(state.formValues ?? {}), [field.dataset.formField]: field.value };
      state.toolError = "";
    }
    return;
  }
  if (field.dataset.input === "global-search") {
    const cursor = field.selectionStart;
    state.search = field.value;
    await setScreen("tools");
    const replacement = app.querySelector(`[data-input="${field.dataset.input}"]`);
    replacement?.focus();
    replacement?.setSelectionRange(cursor, cursor);
  } else if (field.dataset.input === "page-range" || field.dataset.input === "picker-range") {
    const value = field.value;
    const cursor = field.selectionStart;
    state.pageRange = value;
    const entry = state.files.find((f) => !f.status || f.status === "ready");
    const tools = getScreenModule("tools");
    const parsed = tools
      ? tools.validatePageRange(
        state.activeTool,
        value,
        entry?.pages ?? 0,
        state.activeTool === "pdf-to-image" ? state.pdfToImageRangeMode ?? "all" : "range"
      )
      : { error: "", pages: [] };
    if (["rotate-pages", "delete-pages", "extract-pages"].includes(state.activeTool)) {
      state.pickerSelected = parsed.error ? [] : parsed.pages;
    }
    state.toolError = "";
    const inputType = field.dataset.input;
    render();
    const replacement = app.querySelector(`[data-input="${inputType}"]`);
    replacement?.focus();
    replacement?.setSelectionRange(cursor, cursor);
  } else if (field.dataset.input === "blank-before") {
    state.blankBefore = Math.max(1, Number(field.value) || 1);
    state.pickerActivePage = state.blankBefore;
  } else if (field.dataset.input === "blank-count") {
    state.blankCount = Math.min(50, Math.max(1, Number(field.value) || 1));
  } else if (field.dataset.input === "quality") {
    state.quality = Number(field.value);
    render();
  } else if (field.dataset.input) {
    const keyMap = {
      "number-start": ["numberStart", (v) => Math.max(1, Number(v) || 1)],
      "number-font-size": ["numberFontSize", (v) => Math.min(48, Math.max(6, Number(v) || 11))],
      "number-margin": ["numberMargin", (v) => Math.max(4, Number(v) || 28)],
      "watermark-text": ["watermarkText", (v) => v],
      "watermark-font-size": ["watermarkFontSize", (v) => Math.min(144, Math.max(10, Number(v) || 48))],
      "watermark-color": ["watermarkColor", (v) => v],
      "watermark-opacity": ["watermarkOpacity", (v) => Number(v)],
      "resize-custom-width": ["resizeCustomWidth", (v) => v],
      "resize-custom-height": ["resizeCustomHeight", (v) => v],
      "stamp-custom-text": ["stampCustomText", (v) => v],
      "stamp-opacity": ["stampOpacity", (v) => Math.min(1, Math.max(0.1, Number(v) / 100 || 0.75))],
      "hf-header-left": ["hfHeaderLeft", (v) => v],
      "hf-header-center": ["hfHeaderCenter", (v) => v],
      "hf-header-right": ["hfHeaderRight", (v) => v],
      "hf-footer-left": ["hfFooterLeft", (v) => v],
      "hf-footer-center": ["hfFooterCenter", (v) => v],
      "hf-footer-right": ["hfFooterRight", (v) => v],
      "hf-font-size": ["hfFontSize", (v) => Math.min(36, Math.max(6, Number(v) || 10))],
      "hf-margin": ["hfMargin", (v) => Math.max(4, Number(v) || 28)],
      "text-pdf-body": ["textPdfBody", (v) => v],
      "text-pdf-title": ["textPdfTitle", (v) => v],
      "meta-title": ["metaTitle", (v) => v],
      "meta-author": ["metaAuthor", (v) => v],
      "meta-subject": ["metaSubject", (v) => v],
      "meta-keywords": ["metaKeywords", (v) => v],
      "protect-password": ["protectPassword", (v) => v],
      "protect-confirm": ["protectConfirm", (v) => v],
      "unlock-password": ["unlockPassword", (v) => v],
      "scan-filename": ["scanFilename", (v) => v]
    };
    const mapping = keyMap[field.dataset.input];
    if (mapping) {
      const [stateKey, transform] = mapping;
      state[stateKey] = transform(field.value);
      if (field.dataset.input === "text-pdf-body") state.toolError = "";
      if (field.dataset.input === "protect-password"
        || field.dataset.input === "protect-confirm"
        || field.dataset.input === "unlock-password") {
        state.toolError = "";
      }
      const inputType = field.dataset.input;
      const isTextLike = field.type === "text" || field.type === "password" || field.tagName === "TEXTAREA";
      const cursor = isTextLike ? field.selectionStart : null;
      render();
      const replacement = app.querySelector(`[data-input="${inputType}"]`);
      if (replacement && isTextLike) {
        replacement.focus();
        if (cursor !== null) replacement.setSelectionRange(cursor, cursor);
      }
    }
  }
});

app.addEventListener("change", (event) => {
  const field = event.target;
  if (field.dataset.formField !== undefined) {
    const value = field.type === "checkbox" ? field.checked : field.value;
    state.formValues = { ...(state.formValues ?? {}), [field.dataset.formField]: value };
    state.toolError = "";
    return;
  }
  if (field.dataset.change === "format") state.format = field.value;
  if (field.dataset.change === "presentation-jump") {
    getScreenModule("presentation")?.goToPresentationPage(state, Number(field.value), {
      render,
      toast: showToast
    });
    return;
  }
  if (field.dataset.change === "presentation-auto") {
    getScreenModule("presentation")?.setPresentationAutoAdvance(state, Number(field.value), { render });
    return;
  }
  if (field.dataset.change === "read-aloud-voice") {
    getScreenModule("read-aloud")?.setReadAloudVoice(state, field.value, {
      render,
      toast: showToast
    });
    return;
  }
  if (field.dataset.toggle === "skipFirstPage") {
    state.skipFirstPage = field.checked;
    render();
  }
  if (field.dataset.toggle === "includePageHeaders") {
    state.includePageHeaders = field.checked;
    render();
  }
  if (field.dataset.toggle === "formFlatten") {
    state.formFlatten = field.checked;
    render();
  }
  if (field.dataset.toggle === "metaStrip") {
    state.metaStrip = field.checked;
    render();
  }
  if (field.dataset.toggle === "protectAllowPrinting") {
    state.protectAllowPrinting = field.checked;
    render();
  }
  if (field.dataset.toggle === "protectAllowCopying") {
    state.protectAllowCopying = field.checked;
    render();
  }
});

app.addEventListener("submit", (event) => {
  const form = event.target.closest("[data-viewer-password-form]");
  if (!form) return;
  event.preventDefault();
  const password = form.querySelector('input[name="password"]')?.value ?? "";
  if (state.screen === "tool" && state.activeTool === "pdf-to-image") {
    const callback = pdfToImageSession?.passwordCallback;
    if (!callback) return;
    pdfToImageSession.passwordCallback = null;
    state.pdfPasswordError = "";
    render();
    callback(password);
    return;
  }
  getScreenModule("viewer")?.submitViewerPassword(state, password, { render });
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
  const reorderCard = event.target.closest("[data-reorder-page]");
  if (reorderCard) state.dragReorderPage = Number(reorderCard.dataset.reorderPage);
});
app.addEventListener("dragover", (event) => {
  const reorderTarget = event.target.closest("[data-reorder-page]");
  if (reorderTarget) {
    event.preventDefault();
    app.querySelectorAll(".reorder-drop-target").forEach((item) => item.classList.remove("reorder-drop-target"));
    reorderTarget.classList.add("reorder-drop-target");
  } else if (event.target.closest("[data-page-id]")) {
    event.preventDefault();
  }
});
app.addEventListener("dragleave", (event) => {
  const reorderTarget = event.target.closest("[data-reorder-page]");
  if (reorderTarget && !reorderTarget.contains(event.relatedTarget)) {
    reorderTarget.classList.remove("reorder-drop-target");
  }
});
app.addEventListener("drop", (event) => {
  const reorderTarget = event.target.closest("[data-reorder-page]");
  app.querySelectorAll(".reorder-drop-target").forEach((item) => item.classList.remove("reorder-drop-target"));
  if (reorderTarget && state.dragReorderPage) {
    event.preventDefault();
    const entry = state.files.find((f) => !f.status || f.status === "ready");
    const count = entry?.pages ?? 0;
    const order = [...(state.reorderOrder?.length === count
      ? state.reorderOrder
      : Array.from({ length: count }, (_, i) => i + 1))];
    const from = order.indexOf(state.dragReorderPage);
    const to = order.indexOf(Number(reorderTarget.dataset.reorderPage));
    if (from >= 0 && to >= 0) {
      order.splice(to, 0, order.splice(from, 1)[0]);
      state.reorderOrder = order;
    }
    state.dragReorderPage = null;
    render();
    return;
  }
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
app.addEventListener("dragend", () => {
  state.dragReorderPage = null;
  app.querySelectorAll(".reorder-drop-target").forEach((item) => item.classList.remove("reorder-drop-target"));
});

document.addEventListener("keydown", (event) => {
  if (state.screen !== "editor") return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  if (target && target.closest?.("input, textarea, select, [contenteditable]")) return;
  const deltas = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, 1],
    ArrowDown: [0, -1]
  };
  const delta = deltas[event.key];
  if (!delta || !state.editorSelectedId) return;
  event.preventDefault();
  const step = event.shiftKey ? 5 : 1;
  const editor = getScreenModule("editor");
  if (editor?.nudgeSelectedEditorAnnotation(state, delta[0] * step, delta[1] * step)) {
    editor.syncEditor(state, { render, toast: showToast });
  }
});

document.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === "o") {
    event.preventDefault();
    const openButton = app.querySelector('[data-action="open-file"]');
    if (openButton) openButton.click();
    else void setScreen("home");
  }
  if (key === "s") {
    event.preventDefault();
    app.querySelector('[data-action="save-editor"], [data-action="save-result"]')?.click();
  }
  if (key === "k") {
    event.preventDefault();
    void setScreen("tools").then(() => app.querySelector('[data-input="global-search"]')?.focus());
  }
  if (key === "z" && state.screen === "editor") {
    event.preventDefault();
    const removed = getScreenModule("editor")?.undoEditorAnnotation(state);
    if (removed) render();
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

window.addEventListener("online", () => {
  state.isOnline = true;
  render();
});

window.addEventListener("offline", () => {
  state.isOnline = false;
  render();
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  state.canInstall = true;
  render();
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  state.canInstall = false;
  state.isStandalone = true;
  render();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden || state.screen !== "scan") return;
  getScreenModule("scan")?.stopScanCamera(state);
  render();
});

window.addEventListener("pagehide", () => {
  getScreenModule("scan")?.stopScanCamera(state);
  destroyPrintSession();
  getScreenModule("presentation")?.destroyPresentationSession();
  getScreenModule("read-aloud")?.destroyReadAloudSession();
});

window.addEventListener("pdfceler:screen-loaded", () => render());

registerLaunchFileConsumer((file) => {
  void openPdfFile(file);
});
void initPwaUpdates({
  onUpdateAvailable: () => {
    state.updateAvailable = true;
    render();
  }
});

render();
