import { tools } from "./tools.js";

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
    scanStep: "camera"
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

export function openTool(state, toolId) {
  const tool = tools.find((item) => item.id === toolId);
  if (!tool || tool.status === "soon") return state;
  const usesRealFiles = toolId === "merge"
    || toolId === "split"
    || toolId === "image-to-pdf"
    || toolId === "pdf-to-image"
    || PAGE_TOOLS.has(toolId)
    || STAMP_TOOLS.has(toolId);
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
    ...(STAMP_TOOLS.has(toolId) ? { pageRange: "all" } : {}),
    ...(usesRealFiles ? { files: [] } : {})
  };
}

export function advanceWorkflow(state) {
  if (state.screen !== "tool") return state;
  if (state.step < 3) return { ...state, step: state.step + 1 };
  return { ...state, screen: "result", step: 3 };
}
