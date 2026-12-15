import { escapeHtml } from "../components.js";
import { parsePageSelection } from "../pdf/page-tools.js";
import { parsePageRanges } from "../pdf/split.js";
import { parsePdfToImageRange } from "../pdf/pdf-to-image.js";

export function validatePageRange(toolId, value, pageCount, mode = "range") {
  if (toolId === "split") {
    const parsed = parsePageRanges(value, pageCount);
    if (parsed.error) return parsed;
    const pages = Array.from(new Set(parsed.ranges.flatMap((range) => range.indices.map((index) => index + 1))))
      .sort((a, b) => a - b);
    return { pages };
  }
  if (toolId === "pdf-to-image") {
    return parsePdfToImageRange(value, pageCount, mode);
  }
  if (toolId === "page-numbers" || toolId === "add-watermark" || toolId === "header-and-footer" || toolId === "pdf-to-text" || toolId === "resize-pages" || toolId === "stamps" || toolId === "print") {
    const clean = String(value ?? "").trim();
    return parsePdfToImageRange(clean || "all", pageCount, !clean || clean.toLowerCase() === "all" ? "all" : "range");
  }
  return parsePageSelection(value, pageCount);
}

export function pageRangeForState(state) {
  const entry = state.files?.find((file) => !file.status || file.status === "ready");
  return validatePageRange(
    state.activeTool,
    state.pageRange ?? "",
    entry?.pages ?? 0,
    state.activeTool === "pdf-to-image" ? state.pdfToImageRangeMode ?? "all" : "range"
  );
}

export function renderPageRangeField({
  id = "page-range",
  label,
  toolId,
  value,
  pageCount,
  mode = "range",
  placeholder = "e.g. 1-3, 5",
  note = ""
}) {
  const validation = validatePageRange(toolId, value, pageCount, mode);
  const invalid = String(value ?? "").trim() !== "" && Boolean(validation.error);
  const selectedCount = invalid ? 0 : validation.pages?.length ?? 0;
  return `<div class="field"><label for="${id}">${escapeHtml(label)}</label>
    <input id="${id}" class="text-input${invalid ? " input-invalid" : ""}" value="${escapeHtml(value ?? "")}" data-input="${id === "picker-range" ? "picker-range" : "page-range"}" placeholder="${escapeHtml(placeholder)}"${invalid ? ' aria-invalid="true"' : ""}>
    ${invalid ? `<small class="range-error">${escapeHtml(validation.error)}</small>` : ""}
    <small class="range-selection-count">${selectedCount} selected</small>
    ${note ? `<small class="muted">${escapeHtml(note)}</small>` : ""}
  </div>`;
}
