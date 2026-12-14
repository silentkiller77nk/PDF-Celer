import { tools } from "./tools.js";
import { defaultScanFilename } from "./pdf/scan-name.js";

export { tools };

export function layoutForWidth(width) {
  return width >= 700 ? "desktop" : "mobile";
}

export function isDeveloperMode(search) {
  return new URLSearchParams(search).get("dev") === "1";
}

export function createInitialState() {
  return {
    screen: "home",
    activeTool: null,
    step: 1,
    theme: "dark",
    search: "",
    filter: "all",
    files: [{ name: "Quarterly report.pdf", size: "2.4 MB", pages: 12 }],
    selectedPages: [],
    scanPages: [],
    scanActivePage: null,
    scanMode: "capture",
    scanCameraStatus: "idle",
    scanCameraError: "",
    scanError: "",
    scanBusy: false,
    scanFilename: defaultScanFilename(),
    scanPageSize: "fit",
    protectPassword: "",
    protectConfirm: "",
    protectShowPassword: false,
    protectShowConfirm: false,
    protectAllowPrinting: true,
    protectAllowCopying: true,
    unlockPassword: "",
    unlockShowPassword: false,
    unlockQuality: "standard",
    cropScope: "all",
    cropPage: 1,
    cropBox: { left: 0, top: 0, width: 1, height: 1 }
  };
}

const PAGE_TOOLS = new Set([
  "rotate-pages",
  "delete-pages",
  "extract-pages",
  "reorder-pages",
  "insert-blank-page"
]);

const STAMP_TOOLS = new Set([
  "page-numbers",
  "add-watermark",
  "header-and-footer"
]);

const TEXT_TOOLS = new Set([
  "pdf-to-text",
  "text-to-pdf"
]);

const CROP_TOOLS = new Set(["crop-pages"]);

export function openTool(state, toolId) {
  const tool = tools.find((item) => item.id === toolId);
  if (!tool || tool.status === "soon") return state;
  if (toolId === "scan-document-to-pdf") {
    return {
      ...state,
      screen: "scan",
      activeTool: toolId,
      step: 1,
      result: null,
      toolError: "",
      scanPages: [],
      scanActivePage: null,
      scanMode: "capture",
      scanCameraStatus: "idle",
      scanCameraError: "",
      scanError: "",
      scanBusy: false,
      scanFilename: defaultScanFilename(),
      scanPageSize: "fit"
    };
  }
  const usesRealFiles = toolId === "merge"
    || toolId === "split"
    || toolId === "compress"
    || toolId === "image-to-pdf"
    || toolId === "pdf-to-image"
    || toolId === "fill-form"
    || toolId === "open-in-editor"
    || toolId === "add-signature"
    || toolId === "flatten-pdf"
    || toolId === "edit-metadata"
    || toolId === "protect-with-password"
    || toolId === "unlock-pdf"
    || PAGE_TOOLS.has(toolId)
    || STAMP_TOOLS.has(toolId)
    || TEXT_TOOLS.has(toolId)
    || CROP_TOOLS.has(toolId);
  return {
    ...state,
    screen: "tool",
    activeTool: toolId,
    step: 1,
    result: null,
    toolError: "",
    ...(PAGE_TOOLS.has(toolId)
      ? {
          pickerSelected: [],
          pickerActivePage: 1,
          reorderOrder: null,
          pageRange: ""
        }
      : {}),
    ...(STAMP_TOOLS.has(toolId) || toolId === "pdf-to-text" ? { pageRange: "all" } : {}),
    ...(toolId === "text-to-pdf" ? { textPdfBody: "", textPdfTitle: "" } : {}),
    ...(toolId === "fill-form" ? { formFields: [], formValues: {}, formFlatten: false, formHasXfa: false } : {}),
    ...(toolId === "flatten-pdf"
      ? { flattenMode: "forms", flattenQuality: "standard", flattenFieldCount: null, flattenPageCount: 0 }
      : {}),
    ...(toolId === "edit-metadata"
      ? {
          metaTitle: "",
          metaAuthor: "",
          metaSubject: "",
          metaKeywords: "",
          metaCreator: "",
          metaProducer: "",
          metaStrip: false
        }
      : {}),
    ...(toolId === "protect-with-password"
      ? {
          protectPassword: "",
          protectConfirm: "",
          protectShowPassword: false,
          protectShowConfirm: false,
          protectAllowPrinting: true,
          protectAllowCopying: true
        }
      : {}),
    ...(toolId === "unlock-pdf"
      ? {
          unlockPassword: "",
          unlockShowPassword: false,
          unlockQuality: "standard"
        }
      : {}),
    ...(CROP_TOOLS.has(toolId)
      ? {
          cropScope: "all",
          cropPage: 1,
          cropBox: { left: 0, top: 0, width: 1, height: 1 },
          pageRange: ""
        }
      : {}),
    ...(usesRealFiles ? { files: [] } : {})
  };
}

export function advanceWorkflow(state) {
  if (state.screen !== "tool") return state;
  if (state.step < 3) return { ...state, step: state.step + 1 };
  return { ...state, screen: "result", step: 3 };
}
