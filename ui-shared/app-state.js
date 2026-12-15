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
    cropBox: { left: 0, top: 0, width: 1, height: 1 },
    printScope: "all",
    printLayout: "fit",
    printBusy: false,
    printProgress: 0,
    presentationPage: 1,
    presentationPageCount: 0,
    presentationAutoAdvance: 0,
    presentationFullscreen: false,
    presentationError: "",
    readAloudPage: 1,
    readAloudPageCount: 0,
    readAloudPages: [],
    readAloudChunkIndex: 0,
    readAloudSpeed: 1,
    readAloudVoice: "",
    readAloudStatus: "idle",
    readAloudExtracting: false,
    readAloudProgress: 0,
    readAloudHasText: null,
    readAloudNotice: "",
    readAloudError: ""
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
const RESIZE_TOOLS = new Set(["resize-pages"]);
const RUBBER_STAMP_TOOLS = new Set(["stamps"]);
const COMMENT_TOOLS = new Set(["comments"]);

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
  if (toolId === "presentation-mode") {
    return {
      ...state,
      screen: "presentation",
      activeTool: toolId,
      step: 1,
      result: null,
      toolError: "",
      files: [],
      presentationPage: 1,
      presentationPageCount: 0,
      presentationAutoAdvance: 0,
      presentationFullscreen: false,
      presentationError: ""
    };
  }
  if (toolId === "read-aloud") {
    return {
      ...state,
      screen: "read-aloud",
      activeTool: toolId,
      step: 1,
      result: null,
      toolError: "",
      files: [],
      readAloudPage: 1,
      readAloudPageCount: 0,
      readAloudPages: [],
      readAloudChunkIndex: 0,
      readAloudSpeed: 1,
      readAloudVoice: "",
      readAloudStatus: "idle",
      readAloudExtracting: false,
      readAloudProgress: 0,
      readAloudHasText: null,
      readAloudNotice: "",
      readAloudError: ""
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
    || toolId === "print"
    || PAGE_TOOLS.has(toolId)
    || STAMP_TOOLS.has(toolId)
    || TEXT_TOOLS.has(toolId)
    || CROP_TOOLS.has(toolId)
    || RESIZE_TOOLS.has(toolId)
    || RUBBER_STAMP_TOOLS.has(toolId)
    || COMMENT_TOOLS.has(toolId);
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
    ...(toolId === "print"
      ? {
          printScope: "all",
          printLayout: "fit",
          printBusy: false,
          printProgress: 0,
          pageRange: "1"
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
    ...(RESIZE_TOOLS.has(toolId)
      ? {
          resizePreset: "a4",
          resizeCustomWidth: 210,
          resizeCustomHeight: 297,
          resizeOrientation: "auto",
          resizeFit: "fit",
          resizeScope: "all",
          pageRange: "all"
        }
      : {}),
    ...(RUBBER_STAMP_TOOLS.has(toolId)
      ? {
          stampPreset: "approved",
          stampCustomText: "",
          stampColor: "red",
          stampPosition: "top-right",
          stampOpacity: 0.75,
          stampAngle: -15,
          stampBorder: "double",
          stampScope: "all",
          pageRange: "all"
        }
      : {}),
    ...(COMMENT_TOOLS.has(toolId)
      ? {
          commentPage: 1,
          commentColor: "yellow",
          commentAuthor: "",
          commentSelectedId: null,
          comments: []
        }
      : {}),
    ...(usesRealFiles ? { files: [] } : {})
  };
}

export function advanceWorkflow(state) {
  if (state.screen === "presentation" || state.screen === "read-aloud") {
    return state.step < 2 ? { ...state, step: 2 } : state;
  }
  if (state.screen !== "tool") return state;
  if (state.step < 3) return { ...state, step: state.step + 1 };
  return { ...state, screen: "result", step: 3 };
}
