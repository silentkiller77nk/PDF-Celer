import { tools } from "../app-state.js";
import { toolGroups } from "../tools.js";
import { icon } from "../icons.js";
import { formatFileSize } from "../format.js";
import { activeTool, escapeHtml, renderIconButton, toolIcon } from "../components.js";
import { renderPagePicker } from "../components/page-picker.js";
import { pageRangeForState, renderPageRangeField, validatePageRange } from "../components/page-range.js";
import { signatureWorkspace } from "./signature.js";

// Re-export the small helpers app.js needs alongside this screen module so the
// tool workflow and the signature editor share the same already-loaded chunk.
export { destroyPagePickerSession, syncPagePicker } from "../components/page-picker.js";
export { validatePageRange } from "../components/page-range.js";
export { formatPageSelection, parsePageSelection } from "../pdf/page-tools.js";
export { resetSignatureState, syncSignature } from "./signature.js";

const filters = [
  ["all", "All"], ["organize", "Organize"], ["convert", "Convert"],
  ["optimize", "Optimize"], ["edit", "Edit"], ["sign", "Sign and Fill"],
  ["security", "Security"], ["scan", "Scan"]
];

function eyeIcon(visible) {
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${visible
    ? '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/><path d="m4 4 16 16"/>'
    : '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/>'}</svg>`;
}

function passwordField({ id, label, value, visible, action, autocomplete, hint = "", error = "" }) {
  return `<div class="field"><label for="${id}">${label}</label>
    <div style="position:relative">
      <input id="${id}" class="text-input" type="${visible ? "text" : "password"}" value="${escapeHtml(value ?? "")}" data-input="${id}" autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false" style="min-height:44px;padding-right:48px">
      <button class="icon-button" type="button" data-action="${action}" aria-label="${visible ? "Hide password" : "Show password"}" aria-pressed="${visible}" title="${visible ? "Hide password" : "Show password"}" style="position:absolute;right:4px;top:50%;transform:translateY(-50%)">${eyeIcon(visible)}</button>
    </div>
    ${error ? `<small style="color:var(--danger)">${escapeHtml(error)}</small>` : hint ? `<small class="muted">${hint}</small>` : ""}
  </div>`;
}

export function toolCard(tool) {
  const badge = tool.status === "soon" ? '<span class="badge badge-soon">Soon</span>'
    : tool.status === "basic" ? '<span class="badge">Basic</span>' : "";
  return `<button type="button" class="tool-card" data-tool="${tool.id}" ${tool.status === "soon" ? "disabled" : ""} aria-label="${escapeHtml(tool.name)}${tool.status === "soon" ? ", coming soon" : ""}">
    ${toolIcon(tool)}
    <span class="tool-card-copy"><span class="tool-name">${escapeHtml(tool.name)}</span><span class="tool-description">${escapeHtml(tool.description)}</span></span>
    ${badge}${icon("chevron", "tool-arrow", 17)}
  </button>`;
}

export function isFiltered(tool, state) {
  const query = state.search.trim().toLowerCase();
  const matchesQuery = !query || `${tool.name} ${tool.description}`.toLowerCase().includes(query);
  const matchesFilter = state.filter === "all" ||
    (state.filter === "convert" ? tool.group.startsWith("convert")
      : state.filter === "sign" ? tool.group === "sign"
        : state.filter === "edit" ? tool.group === "edit"
          : tool.group === state.filter);
  return matchesQuery && matchesFilter;
}

export function toolsScreen(state) {
  const visible = tools.filter((tool) => isFiltered(tool, state));
  const groups = toolGroups.filter((group) => visible.some((tool) => tool.group === group.id));
  return `<section class="screen-enter">
    <p class="eyebrow">Everything you need in one place</p><h1 class="page-heading">All tools</h1>
    ${state.isOnline === false ? `<div class="tool-status"><span class="offline-badge">${icon("cloud", "", 15)} Offline</span></div>` : ""}
    <div class="filter-row" role="group" aria-label="Filter tools">${filters.map(([id, label]) => `<button class="filter-chip" type="button" data-filter="${id}" aria-pressed="${state.filter === id}">${label}</button>`).join("")}</div>
    ${groups.length ? groups.map((group) => `<section class="tool-group"><h2 class="section-title">${group.name}</h2><div class="tool-grid">${visible.filter((tool) => tool.group === group.id).map(toolCard).join("")}</div></section>`).join("") : `<div class="no-results"><span class="empty-illustration">${icon("search", "", 24)}</span><strong>No tool found</strong><p>Try a different name or category.</p><button class="button button-secondary" type="button" data-action="clear-search">Clear search</button></div>`}
  </section>`;
}

export function stepper(state) {
  return `<div class="stepper" aria-label="Step ${state.step} of 3">
    ${["Add files", "Options", "Result"].map((label, index) => {
      const step = index + 1;
      return `${index ? '<span class="step-line"></span>' : ""}<div class="step-node ${step === state.step ? "active" : ""} ${step < state.step ? "done" : ""}"><span class="step-number">${step < state.step ? icon("check", "", 14) : step}</span><span>${label}</span></div>`;
    }).join("")}
  </div>`;
}

function mergeOptions(state) {
  const ready = state.files.filter((file) => !file.status || file.status === "ready");
  return `<div class="field"><span class="field-title">Merge order</span>
    ${ready.length
      ? `<ol class="muted" style="margin:0;padding-left:19px;line-height:1.9">${ready.map((file) => `<li>${escapeHtml(file.name)} <span class="mono">(${file.pages} page${file.pages === 1 ? "" : "s"})</span></li>`).join("")}</ol>`
      : `<p class="muted" style="margin:0">No readable PDFs added yet.</p>`}
    <small class="muted">Pages are combined in this confirmed order.</small>
  </div>`;
}

function splitOptions(state) {
  const mode = state.splitMode ?? "range";
  const pageCount = state.files.find((file) => !file.status || file.status === "ready")?.pages ?? 0;
  return `<div class="field"><span class="field-title">Split into</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="splitMode:range" aria-pressed="${mode === "range"}">Page ranges</button>
        <button class="choice" type="button" data-setting="splitMode:every" aria-pressed="${mode === "every"}">Every page</button>
      </div>
    </div>
    ${mode === "range"
      ? renderPageRangeField({
          label: "Page range",
          toolId: "split",
          value: state.pageRange ?? "1-3",
          pageCount,
          placeholder: "e.g. 1-3, 5, 7-9",
          note: "Each comma-separated range becomes its own PDF."
        })
      : `<p class="muted">Each page becomes its own PDF. Multiple files are saved together as a ZIP.</p>`}`;
}

function cropOptions(state) {
  const scope = state.cropScope ?? "all";
  const pageCount = state.files.find((file) => !file.status || file.status === "ready")?.pages ?? 0;
  return `<div class="field"><span class="field-title">Apply crop to</span>
      <div class="choice-row">
        ${[["all", "All pages"], ["current", "Current page"], ["range", "Page range"]].map(([value, label]) =>
          `<button class="choice" type="button" data-setting="cropScope:${value}" aria-pressed="${scope === value}">${label}</button>`
        ).join("")}
      </div>
    </div>
    ${scope === "range"
      ? renderPageRangeField({
          label: "Pages",
          toolId: "crop-pages",
          value: state.pageRange ?? "",
          pageCount,
          placeholder: "e.g. 1-3, 5",
          note: "The crop box is applied to these pages."
        })
      : `<p class="muted">The same crop box is applied to every page, or only to the page shown above.</p>`}
    <p class="muted">Cropping changes page boxes only; text and vector content stay intact.</p>`;
}

function commentsOptions(state) {
  const ready = (state.comments ?? []).filter((comment) => String(comment.text ?? "").trim()).length;
  return `<p class="muted">Click the page preview to place a numbered sticky note. Each note keeps its own text, author, and color.</p>
    <p class="muted" data-comments-count>${ready ? `<strong>${ready}</strong> comment${ready === 1 ? "" : "s"} ready to save.` : "Add at least one comment to save the PDF."}</p>`;
}

function resizeOptions(state) {
  const preset = state.resizePreset ?? "a4";
  const orientation = state.resizeOrientation ?? "auto";
  const fit = state.resizeFit ?? "fit";
  const scope = state.resizeScope ?? "all";
  const pageCount = state.files.find((file) => !file.status || file.status === "ready")?.pages ?? 0;
  const presets = [["a4", "A4"], ["letter", "Letter"], ["legal", "Legal"], ["a5", "A5"], ["custom", "Custom"]];
  return `<div class="field"><span class="field-title">Page size</span>
      <div class="choice-row">
        ${presets.map(([value, label]) =>
          `<button class="choice" type="button" data-setting="resizePreset:${value}" aria-pressed="${preset === value}">${label}</button>`
        ).join("")}
      </div>
    </div>
    ${preset === "custom"
      ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div class="field"><label for="resize-custom-width">Width (mm)</label><input id="resize-custom-width" class="text-input" type="number" min="50" max="1500" step="1" value="${escapeHtml(state.resizeCustomWidth ?? 210)}" data-input="resize-custom-width"></div>
          <div class="field"><label for="resize-custom-height">Height (mm)</label><input id="resize-custom-height" class="text-input" type="number" min="50" max="1500" step="1" value="${escapeHtml(state.resizeCustomHeight ?? 297)}" data-input="resize-custom-height"></div>
        </div>
        <small class="muted">Width and height must be between 50 and 1500 mm.</small>`
      : ""}
    <div class="field"><span class="field-title">Orientation</span>
      <div class="choice-row">
        ${[["auto", "Auto"], ["portrait", "Portrait"], ["landscape", "Landscape"]].map(([value, label]) =>
          `<button class="choice" type="button" data-setting="resizeOrientation:${value}" aria-pressed="${orientation === value}">${label}</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Scaling</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="resizeFit:fit" aria-pressed="${fit === "fit"}">Fit whole page</button>
        <button class="choice" type="button" data-setting="resizeFit:fill" aria-pressed="${fit === "fill"}">Fill page</button>
      </div>
      <small class="muted">${fit === "fill" ? "Content is scaled up to fill the new page and may be cropped at the edges." : "Every page is scaled down to fit inside the new page with no cropping."}</small>
    </div>
    <div class="field"><span class="field-title">Pages</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="resizeScope:all" aria-pressed="${scope === "all"}">All pages</button>
        <button class="choice" type="button" data-setting="resizeScope:range" aria-pressed="${scope === "range"}">Page range</button>
      </div>
    </div>
    ${scope === "range"
      ? renderPageRangeField({
          label: "Pages",
          toolId: "resize-pages",
          value: state.pageRange ?? "all",
          pageCount,
          placeholder: "all or 1-3, 5",
          note: "Only these pages are resized; every other page is copied unchanged."
        })
      : ""}`;
}

function stampsOptions(state) {
  const preset = state.stampPreset ?? "approved";
  const color = state.stampColor ?? "red";
  const position = state.stampPosition ?? "top-right";
  const border = state.stampBorder ?? "double";
  const angle = Number(state.stampAngle ?? -15);
  const opacity = Math.round((Number(state.stampOpacity ?? 0.75) || 0.75) * 100);
  const scope = state.stampScope ?? "all";
  const pageCount = state.files.find((file) => !file.status || file.status === "ready")?.pages ?? 0;
  const presets = [
    ["approved", "APPROVED"], ["confidential", "CONFIDENTIAL"], ["draft", "DRAFT"], ["paid", "PAID"],
    ["final", "FINAL"], ["void", "VOID"], ["copy", "COPY"], ["custom", "Custom"]
  ];
  const colors = [
    ["red", "#DC2626", "Red"], ["green", "#16A34A", "Green"], ["blue", "#2563EB", "Blue"], ["dark", "#111827", "Dark"]
  ];
  return `<div class="field"><span class="field-title">Stamp text</span>
      <div class="choice-row">
        ${presets.map(([value, label]) =>
          `<button class="choice" type="button" data-setting="stampPreset:${value}" aria-pressed="${preset === value}">${label}</button>`
        ).join("")}
      </div>
    </div>
    ${preset === "custom"
      ? `<div class="field"><label for="stamp-custom-text">Custom text</label><input id="stamp-custom-text" class="text-input" value="${escapeHtml(state.stampCustomText ?? "")}" data-input="stamp-custom-text" placeholder="e.g. REVIEWED" maxlength="80"></div>`
      : ""}
    <div class="field"><span class="field-title">Color</span>
      <div class="choice-row">
        ${colors.map(([value, hex, label]) =>
          `<button class="choice stamp-color-choice" type="button" data-setting="stampColor:${value}" aria-pressed="${color === value}" aria-label="${label} stamp color" style="--stamp-swatch:${hex}"><span class="stamp-swatch" aria-hidden="true"></span>${label}</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Position</span>
      <div class="choice-row">
        ${[["top-right", "Top right"], ["top-left", "Top left"], ["center", "Center"], ["bottom-right", "Bottom right"], ["bottom-left", "Bottom left"]].map(([value, label]) =>
          `<button class="choice" type="button" data-setting="stampPosition:${value}" aria-pressed="${position === value}">${label}</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Border</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="stampBorder:double" aria-pressed="${border === "double"}">Double</button>
        <button class="choice" type="button" data-setting="stampBorder:rounded" aria-pressed="${border === "rounded"}">Rounded</button>
      </div>
    </div>
    <div class="field"><label for="stamp-opacity">Opacity <span class="mono">${opacity}%</span></label><input id="stamp-opacity" type="range" min="30" max="100" step="5" value="${opacity}" data-input="stamp-opacity"></div>
    <div class="field"><span class="field-title">Tilt</span>
      <div class="choice-row">
        ${[-15, 0, -30].map((value) =>
          `<button class="choice" type="button" data-setting="stampAngle:${value}" aria-pressed="${angle === value}">${value}°</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Pages</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="stampScope:all" aria-pressed="${scope === "all"}">All pages</button>
        <button class="choice" type="button" data-setting="stampScope:first" aria-pressed="${scope === "first"}">First page</button>
        <button class="choice" type="button" data-setting="stampScope:range" aria-pressed="${scope === "range"}">Page range</button>
      </div>
    </div>
    ${scope === "range"
      ? renderPageRangeField({
          label: "Pages",
          toolId: "stamps",
          value: state.pageRange ?? "all",
          pageCount,
          placeholder: "all or 1-3, 5"
        })
      : ""}`;
}

function imageToPdfOptions(state) {
  const pageSize = state.imagePageSize ?? "fit";
  const orientation = state.imageOrientation ?? "auto";
  const margin = state.imageMargin ?? "none";
  const fitImage = pageSize === "fit";
  return `<div class="field"><span class="field-title">Page size</span>
      <div class="choice-row">
        ${[["fit", "Fit image"], ["a4", "A4"], ["letter", "Letter"]].map(([val, label]) =>
          `<button class="choice" type="button" data-setting="imagePageSize:${val}" aria-pressed="${pageSize === val}">${label}</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Orientation</span>
      <div class="choice-row">
        ${[["auto", "Auto"], ["portrait", "Portrait"], ["landscape", "Landscape"]].map(([val, label]) =>
          `<button class="choice" type="button" data-setting="imageOrientation:${val}" aria-pressed="${orientation === val}" ${fitImage ? "disabled" : ""}>${label}</button>`
        ).join("")}
      </div>
      ${fitImage ? `<small class="muted">Orientation applies to A4 and Letter.</small>` : ""}
    </div>
    <div class="field"><span class="field-title">Margin</span>
      <div class="choice-row">
        ${[["none", "None"], ["small", "Small"], ["big", "Big"]].map(([val, label]) =>
          `<button class="choice" type="button" data-setting="imageMargin:${val}" aria-pressed="${margin === val}">${label}</button>`
        ).join("")}
      </div>
    </div>`;
}

function pdfToImageOptions(state) {
  const format = state.imageFormat ?? "png";
  const quality = state.quality ?? 85;
  const scale = String(state.imageScale ?? 2);
  const rangeMode = state.pdfToImageRangeMode ?? "all";
  const pageCount = state.files.find((file) => !file.status || file.status === "ready")?.pages ?? 0;
  return `<div class="field"><span class="field-title">Format</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="imageFormat:png" aria-pressed="${format === "png"}">PNG</button>
        <button class="choice" type="button" data-setting="imageFormat:jpeg" aria-pressed="${format === "jpeg"}">JPEG</button>
      </div>
    </div>
    ${format === "jpeg"
      ? `<div class="field"><label for="quality">JPEG quality <span class="mono">${quality}%</span></label><input id="quality" type="range" min="10" max="100" value="${quality}" data-input="quality"></div>`
      : ""}
    <div class="field"><span class="field-title">Resolution</span>
      <div class="choice-row">
        ${[["1", "Low 1x"], ["2", "Medium 2x"], ["3", "High 3x"]].map(([val, label]) =>
          `<button class="choice" type="button" data-setting="imageScale:${val}" aria-pressed="${scale === val}">${label}</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Page range</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="pdfToImageRangeMode:all" aria-pressed="${rangeMode === "all"}">All pages</button>
        <button class="choice" type="button" data-setting="pdfToImageRangeMode:range" aria-pressed="${rangeMode === "range"}">Page range</button>
      </div>
    </div>
    ${rangeMode === "range"
      ? renderPageRangeField({
          label: "Pages",
          toolId: "pdf-to-image",
          value: state.pageRange ?? "1-3, 5",
          pageCount,
          mode: rangeMode,
          placeholder: "all or 1-3, 5",
          note: "Single page downloads as an image; multiple pages download as a ZIP."
        })
      : `<p class="muted">Single-page PDFs download as one image; multi-page PDFs download as a ZIP.</p>`}`;
}

function rotateOptions(state) {
  const angle = Number(state.rotateAngle ?? 90);
  return `<div class="field"><span class="field-title">Rotation angle</span>
      <div class="choice-row">
        ${[90, 180, 270].map((val) =>
          `<button class="choice" type="button" data-setting="rotateAngle:${val}" aria-pressed="${angle === val}">${val}°</button>`
        ).join("")}
      </div>
      <small class="muted">Adds to each selected page's existing rotation.</small>
    </div>`;
}

function insertBlankOptions(state) {
  const position = state.blankPosition ?? "end";
  const count = state.blankCount ?? 1;
  const size = state.blankSize ?? "neighbour";
  const maxPage = state.files.find((f) => !f.status || f.status === "ready")?.pages ?? 1;
  return `<div class="field"><span class="field-title">Position</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="blankPosition:end" aria-pressed="${position === "end"}">At end</button>
        <button class="choice" type="button" data-setting="blankPosition:before" aria-pressed="${position === "before"}">Before page</button>
      </div>
    </div>
    ${position === "before"
      ? `<div class="field"><label for="blank-before">Before page</label><input id="blank-before" class="text-input" type="number" min="1" max="${maxPage}" value="${state.blankBefore ?? 1}" data-input="blank-before"></div>`
      : ""}
    <div class="field"><label for="blank-count">How many blank pages</label><input id="blank-count" class="text-input" type="number" min="1" max="50" value="${count}" data-input="blank-count"></div>
    <div class="field"><span class="field-title">Page size</span>
      <div class="choice-row">
        ${[["neighbour", "Same as neighbouring"], ["a4", "A4"], ["letter", "Letter"]].map(([val, label]) =>
          `<button class="choice" type="button" data-setting="blankSize:${val}" aria-pressed="${size === val}">${label}</button>`
        ).join("")}
      </div>
    </div>`;
}

function pageNumbersOptions(state) {
  const position = state.numberPosition ?? "bottom-center";
  const format = state.numberFormat ?? "num";
  const pageCount = state.files.find((f) => !f.status || f.status === "ready")?.pages ?? 1;
  const positions = [
    ["top-left", "Top left"],
    ["top-center", "Top center"],
    ["top-right", "Top right"],
    ["bottom-left", "Bottom left"],
    ["bottom-center", "Bottom center"],
    ["bottom-right", "Bottom right"]
  ];
  return `<div class="field"><span class="field-title">Position</span>
      <div class="choice-row" style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">
        ${positions.map(([val, label]) =>
          `<button class="choice" type="button" data-setting="numberPosition:${val}" aria-pressed="${position === val}">${label}</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Format</span>
      <div class="choice-row">
        ${[["num", "1"], ["page-of", "Page 1 of N"], ["slash", "1 / N"]].map(([val, label]) =>
          `<button class="choice" type="button" data-setting="numberFormat:${val}" aria-pressed="${format === val}">${label}</button>`
        ).join("")}
      </div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
      <div class="field"><label for="number-start">Start</label><input id="number-start" class="text-input" type="number" min="1" value="${state.numberStart ?? 1}" data-input="number-start"></div>
      <div class="field"><label for="number-font-size">Size</label><input id="number-font-size" class="text-input" type="number" min="6" max="48" value="${state.numberFontSize ?? 11}" data-input="number-font-size"></div>
      <div class="field"><label for="number-margin">Margin</label><input id="number-margin" class="text-input" type="number" min="4" max="100" value="${state.numberMargin ?? 28}" data-input="number-margin"></div>
    </div>
    ${renderPageRangeField({
      label: "Page range",
      toolId: "page-numbers",
      value: state.pageRange ?? "all",
      pageCount,
      placeholder: "all or 1-3, 5"
    })}
    <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
      <input type="checkbox" data-toggle="skipFirstPage" ${state.skipFirstPage ? "checked" : ""}> Skip first page
    </label>`;
}

function watermarkOptions(state) {
  const color = state.watermarkColor ?? "#ff6b3d";
  const opacity = state.watermarkOpacity ?? 30;
  const rotation = Number(state.watermarkRotation ?? 45);
  const position = state.watermarkPosition ?? "center";
  const pageCount = state.files.find((f) => !f.status || f.status === "ready")?.pages ?? 1;
  return `<div class="field"><label for="watermark-text">Watermark text</label><input id="watermark-text" class="text-input" value="${escapeHtml(state.watermarkText ?? "CONFIDENTIAL")}" data-input="watermark-text" placeholder="Enter watermark text"></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <div class="field"><label for="watermark-font-size">Font size</label><input id="watermark-font-size" class="text-input" type="number" min="10" max="144" value="${state.watermarkFontSize ?? 48}" data-input="watermark-font-size"></div>
      <div class="field"><label for="watermark-color">Colour</label><input id="watermark-color" type="color" value="${escapeHtml(color)}" data-input="watermark-color" style="width:100%;height:38px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2);cursor:pointer"></div>
    </div>
    <div class="field"><label for="watermark-opacity">Opacity <span class="mono">${opacity}%</span></label><input id="watermark-opacity" type="range" min="10" max="100" value="${opacity}" data-input="watermark-opacity"></div>
    <div class="field"><span class="field-title">Rotation</span>
      <div class="choice-row">
        ${[0, 45, -45, 90].map((val) =>
          `<button class="choice" type="button" data-setting="watermarkRotation:${val}" aria-pressed="${rotation === val}">${val}°</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Position</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="watermarkPosition:center" aria-pressed="${position === "center"}">Center</button>
        <button class="choice" type="button" data-setting="watermarkPosition:tiled" aria-pressed="${position === "tiled"}">Tiled</button>
      </div>
    </div>
    ${renderPageRangeField({
      label: "Page range",
      toolId: "add-watermark",
      value: state.pageRange ?? "all",
      pageCount,
      placeholder: "all or 1-3, 5"
    })}`;
}

function headerFooterOptions(state) {
  const pageCount = state.files.find((f) => !f.status || f.status === "ready")?.pages ?? 1;
  return `<div class="field"><span class="field-title">Header (left / center / right)</span>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">
        <input class="text-input" aria-label="Header left" placeholder="Left" value="${escapeHtml(state.hfHeaderLeft ?? "")}" data-input="hf-header-left">
        <input class="text-input" aria-label="Header center" placeholder="Center" value="${escapeHtml(state.hfHeaderCenter ?? "")}" data-input="hf-header-center">
        <input class="text-input" aria-label="Header right" placeholder="Right" value="${escapeHtml(state.hfHeaderRight ?? "")}" data-input="hf-header-right">
      </div>
    </div>
    <div class="field"><span class="field-title">Footer (left / center / right)</span>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">
        <input class="text-input" aria-label="Footer left" placeholder="Left" value="${escapeHtml(state.hfFooterLeft ?? "")}" data-input="hf-footer-left">
        <input class="text-input" aria-label="Footer center" placeholder="Center" value="${escapeHtml(state.hfFooterCenter ?? "")}" data-input="hf-footer-center">
        <input class="text-input" aria-label="Footer right" placeholder="Right" value="${escapeHtml(state.hfFooterRight ?? "")}" data-input="hf-footer-right">
      </div>
      <small class="muted">Tokens: <code>{page}</code>, <code>{pages}</code>, <code>{date}</code></small>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <div class="field"><label for="hf-font-size">Font size</label><input id="hf-font-size" class="text-input" type="number" min="6" max="36" value="${state.hfFontSize ?? 10}" data-input="hf-font-size"></div>
      <div class="field"><label for="hf-margin">Margin</label><input id="hf-margin" class="text-input" type="number" min="4" max="100" value="${state.hfMargin ?? 28}" data-input="hf-margin"></div>
    </div>
    ${renderPageRangeField({
      label: "Page range",
      toolId: "header-and-footer",
      value: state.pageRange ?? "all",
      pageCount,
      placeholder: "all or 1-3, 5"
    })}
    <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
      <input type="checkbox" data-toggle="skipFirstPage" ${state.skipFirstPage ? "checked" : ""}> Skip first page
    </label>`;
}

function pdfToTextOptions(state) {
  const pageCount = state.files.find((f) => !f.status || f.status === "ready")?.pages ?? 1;
  return `${renderPageRangeField({
      label: "Page range",
      toolId: "pdf-to-text",
      value: state.pageRange ?? "all",
      pageCount,
      placeholder: "all or 1-3, 5"
    })}
    <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
      <input type="checkbox" data-toggle="includePageHeaders" ${state.includePageHeaders !== false ? "checked" : ""}> Include page headers (--- Page N ---)
    </label>`;
}

function textToPdfOptions(state) {
  const pageSize = state.textPdfPageSize ?? "a4";
  const fontSize = Number(state.textPdfFontSize ?? 12);
  const margin = state.textPdfMargin ?? "normal";
  return `<div class="field"><label for="text-pdf-title">Filename / Title (optional)</label><input id="text-pdf-title" class="text-input" value="${escapeHtml(state.textPdfTitle ?? "")}" data-input="text-pdf-title" placeholder="document"></div>
    <div class="field"><span class="field-title">Page size</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="textPdfPageSize:a4" aria-pressed="${pageSize === "a4"}">A4</button>
        <button class="choice" type="button" data-setting="textPdfPageSize:letter" aria-pressed="${pageSize === "letter"}">Letter</button>
      </div>
    </div>
    <div class="field"><span class="field-title">Font size</span>
      <div class="choice-row">
        ${[10, 12, 14, 16].map((val) =>
          `<button class="choice" type="button" data-setting="textPdfFontSize:${val}" aria-pressed="${fontSize === val}">${val} pt</button>`
        ).join("")}
      </div>
    </div>
    <div class="field"><span class="field-title">Margins</span>
      <div class="choice-row">
        ${[["normal", "Normal"], ["narrow", "Narrow"], ["wide", "Wide"]].map(([val, label]) =>
          `<button class="choice" type="button" data-setting="textPdfMargin:${val}" aria-pressed="${margin === val}">${label}</button>`
        ).join("")}
      </div>
    </div>`;
}

function fillFormOptions(state) {
  return `<div class="field">
      <label style="display:flex;align-items:center;gap:10px;min-height:44px;font-size:13px;cursor:pointer">
        <input type="checkbox" data-toggle="formFlatten" ${state.formFlatten ? "checked" : ""} style="width:18px;height:18px">
        <span>Flatten form (make fields non-editable)</span>
      </label>
      <small class="muted">Flattening merges field values into the page so they can no longer be edited.</small>
    </div>`;
}

function fillFormFieldsView(state) {
  const fields = state.formFields ?? [];
  const fillableCount = fields.filter((f) => !f.readOnly).length;
  if (!fields.length || fillableCount === 0) {
    return `<div class="panel" style="padding:18px;margin:14px 0">
      <strong>No fillable form fields found in this PDF.</strong>
      <p class="muted" style="margin:6px 0 0">${state.formHasXfa
        ? "This PDF uses XFA forms, which are not supported. Only standard AcroForm PDFs can be filled."
        : "Scanned PDFs and flat documents do not contain fillable AcroForm fields."}</p>
    </div>`;
  }

  const values = state.formValues ?? {};
  const rows = fields.map((field, index) => {
    const id = `form-field-${index}`;
    const val = Object.prototype.hasOwnProperty.call(values, field.name) ? values[field.name] : field.value;
    const ro = field.readOnly;
    const roTag = ro ? ' <span class="badge" style="font-size:10px">Read-only</span>' : "";
    const reqTag = field.required ? ' <span style="color:var(--danger)" aria-hidden="true">*</span>' : "";

    if (field.type === "checkbox") {
      return `<div class="field" style="margin-bottom:12px">
        <label for="${id}" style="display:flex;align-items:center;gap:10px;min-height:44px;cursor:${ro ? "not-allowed" : "pointer"}">
          <input id="${id}" type="checkbox" data-form-field="${escapeHtml(field.name)}" ${val ? "checked" : ""} ${ro ? "disabled" : ""} style="width:20px;height:20px">
          <span>${escapeHtml(field.label)}${reqTag}${roTag}</span>
        </label>
      </div>`;
    }

    if (field.type === "radio") {
      return `<fieldset class="field" style="border:0;padding:0;margin:0 0 12px">
        <legend class="field-title">${escapeHtml(field.label)}${reqTag}${roTag}</legend>
        <div style="display:flex;flex-wrap:wrap;gap:10px">
          ${field.options.map((opt, optIdx) => {
            const optId = `${id}-${optIdx}`;
            return `<label for="${optId}" style="display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 10px;border:1px solid var(--border);border-radius:8px;cursor:${ro ? "not-allowed" : "pointer"}">
              <input id="${optId}" type="radio" name="${escapeHtml(id)}" value="${escapeHtml(opt)}" data-form-field="${escapeHtml(field.name)}" ${val === opt ? "checked" : ""} ${ro ? "disabled" : ""} style="width:18px;height:18px">
              <span>${escapeHtml(opt)}</span>
            </label>`;
          }).join("")}
        </div>
      </fieldset>`;
    }

    if (field.type === "dropdown" || field.type === "optionlist") {
      return `<div class="field" style="margin-bottom:12px">
        <label for="${id}">${escapeHtml(field.label)}${reqTag}${roTag}</label>
        <select id="${id}" class="text-input" data-form-field="${escapeHtml(field.name)}" ${ro ? "disabled" : ""} style="min-height:44px">
          <option value="">Select…</option>
          ${field.options.map((opt) => `<option value="${escapeHtml(opt)}" ${val === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (field.multiline) {
      return `<div class="field" style="margin-bottom:12px">
        <label for="${id}">${escapeHtml(field.label)}${reqTag}${roTag}</label>
        <textarea id="${id}" class="text-input" rows="3" data-form-field="${escapeHtml(field.name)}" ${field.maxLength ? `maxlength="${field.maxLength}"` : ""} ${ro ? "readonly disabled" : ""} style="width:100%;min-height:72px;resize:vertical">${escapeHtml(val ?? "")}</textarea>
      </div>`;
    }

    return `<div class="field" style="margin-bottom:12px">
      <label for="${id}">${escapeHtml(field.label)}${reqTag}${roTag}</label>
      <input id="${id}" type="text" class="text-input" value="${escapeHtml(val ?? "")}" data-form-field="${escapeHtml(field.name)}" ${field.maxLength ? `maxlength="${field.maxLength}"` : ""} ${ro ? "readonly disabled" : ""} style="min-height:44px">
    </div>`;
  }).join("");

  return `<div class="panel" style="padding:14px;margin:14px 0">
    <p class="muted" style="margin:0 0 12px"><strong>${fillableCount} fillable field${fillableCount === 1 ? "" : "s"} found</strong></p>
    ${rows}
  </div>`;
}

function printOptions(state) {
  const entry = (state.files ?? []).find((file) => !file.status || file.status === "ready");
  const pageCount = entry?.pages ?? 0;
  const scope = state.printScope === "range" ? "range" : "all";
  const rangeText = String(state.pageRange ?? "").trim();
  const validation = scope === "range" && rangeText
    ? validatePageRange("print", rangeText, pageCount)
    : null;
  const selected = scope === "all"
    ? pageCount
    : validation && !validation.error ? validation.pages?.length ?? 0 : 0;
  const layout = state.printLayout === "actual" ? "actual" : "fit";
  const busy = Boolean(state.printBusy);
  const progress = Math.max(0, Math.min(100, Number(state.printProgress) || 0));
  return `<div class="field">
      <span class="field-title">Pages to print</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="printScope:all" aria-pressed="${scope === "all"}">All pages</button>
        <button class="choice" type="button" data-setting="printScope:range" aria-pressed="${scope === "range"}">Custom range</button>
      </div>
    </div>
    ${scope === "range" ? renderPageRangeField({
      label: "Custom pages",
      toolId: "print",
      value: rangeText,
      pageCount,
      note: "Use commas for separate pages or ranges, for example 1, 3-5."
    }) : ""}
    <div class="print-selection-summary" role="status"><strong>${selected}</strong> of ${pageCount} page${pageCount === 1 ? "" : "s"} selected</div>
    <div class="field">
      <span class="field-title">Scale</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="printLayout:fit" aria-pressed="${layout === "fit"}">Fit to page</button>
        <button class="choice" type="button" data-setting="printLayout:actual" aria-pressed="${layout === "actual"}">Actual size</button>
      </div>
    </div>
    ${busy
      ? `<div class="print-progress" role="status"><progress max="100" value="${progress}" aria-label="Print preparation progress"></progress><span class="mono">${progress}%</span></div><p class="muted" style="margin:6px 0 0">Rendering pages at 150 DPI. Your print dialog opens after all selected pages are ready.</p>`
      : `<p class="muted" style="margin:0">Pages are rendered one at a time at 150 DPI, then sent once to your browser's print dialog. Nothing is uploaded.</p>`}
  `;
}

function compressOptions(state) {
  const mode = state.compressMode ?? "lossless";
  const preset = state.compressPreset ?? "balanced";
  const strong = mode === "strong";
  return `<div class="field"><span class="field-title">Mode</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="compressMode:lossless" aria-pressed="${!strong}">Lossless</button>
        <button class="choice" type="button" data-setting="compressMode:strong" aria-pressed="${strong}">Strong</button>
      </div>
      <small class="muted">${strong
        ? "Best for scanned or photo-heavy PDFs. Converts pages to images — text will not be selectable."
        : "Keeps selectable text &amp; links. Usually saves 0–10%."}</small>
    </div>
    ${strong
      ? `<div class="panel" style="padding:12px 14px;margin:0 0 14px;border-left:3px solid var(--tint-orange, #ff6b3d)">
          <strong>Strong mode converts every page to a compressed image.</strong>
          <p class="muted" style="margin:6px 0 0">Text will not be selectable and links are lost. Scanned or photo-heavy PDFs shrink the most.</p>
        </div>
        <div class="field"><span class="field-title">Quality</span>
          <div class="choice-row">
            ${[["high", "High quality"], ["balanced", "Balanced"], ["smallest", "Smallest"]].map(([value, label]) =>
              `<button class="choice" type="button" data-setting="compressPreset:${value}" aria-pressed="${preset === value}">${label}</button>`
            ).join("")}
          </div>
          <small class="muted">${[
            "High quality · ~180 DPI · larger files",
            "Balanced · ~144 DPI · recommended",
            "Smallest · ~110 DPI · smallest files"
          ][["high", "balanced", "smallest"].indexOf(preset)] ?? "Balanced · ~144 DPI · recommended"}</small>
        </div>`
      : ""}`;
}

function flattenOptions(state) {
  const mode = state.flattenMode ?? "forms";
  const quality = state.flattenQuality ?? "standard";
  const fieldCount = state.flattenFieldCount ?? 0;
  const formsDisabled = !(fieldCount > 0);
  return `<div class="field"><span class="field-title">Detected content</span>
      <p class="muted" style="margin:0">${fieldCount > 0
        ? `<strong>${fieldCount} form field${fieldCount === 1 ? "" : "s"} found</strong>`
        : "No interactive form fields found"}</p>
    </div>
    <div class="field"><span class="field-title">What to flatten</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="flattenMode:forms" aria-pressed="${mode === "forms"}" ${formsDisabled ? "disabled" : ""}>Form fields only</button>
        <button class="choice" type="button" data-setting="flattenMode:full" aria-pressed="${mode === "full"}">Full visual flatten</button>
      </div>
      <small class="muted">${formsDisabled
        ? "Form fields only is unavailable because this PDF has no interactive form fields — choose Full visual flatten."
        : mode === "full"
          ? "Converts every page to an image so forms, annotations, and stamps cannot be edited. Text will not be selectable."
          : "Locks form field values into the page. Text stays selectable."}</small>
    </div>
    ${mode === "full"
      ? `<div class="field"><span class="field-title">Quality</span>
          <div class="choice-row">
            <button class="choice" type="button" data-setting="flattenQuality:standard" aria-pressed="${quality === "standard"}">Standard · 150 DPI</button>
            <button class="choice" type="button" data-setting="flattenQuality:high" aria-pressed="${quality === "high"}">High · 200 DPI</button>
          </div>
          <small class="muted">Higher DPI gives sharper images and larger files.</small>
        </div>`
      : ""}`;
}

function protectOptions(state) {
  const password = String(state.protectPassword ?? "");
  const confirm = String(state.protectConfirm ?? "");
  const mismatch = confirm.length > 0 && confirm !== password;
  const allowPrinting = state.protectAllowPrinting !== false;
  const allowCopying = state.protectAllowCopying !== false;
  return `${passwordField({
    id: "protect-password",
    label: "Password",
    value: password,
    visible: Boolean(state.protectShowPassword),
    action: "toggle-protect-password",
    autocomplete: "new-password",
    hint: "This password is used only in this tab. It is never stored or uploaded."
  })}
    ${passwordField({
      id: "protect-confirm",
      label: "Confirm password",
      value: confirm,
      visible: Boolean(state.protectShowConfirm),
      action: "toggle-protect-confirm",
      autocomplete: "new-password",
      hint: "Re-enter the same password.",
      error: mismatch ? "Passwords do not match." : ""
    })}
    <div class="field"><span class="field-title">Permissions</span>
      <label style="display:flex;align-items:center;gap:10px;min-height:44px;font-size:13px;cursor:pointer">
        <input type="checkbox" data-toggle="protectAllowPrinting" ${allowPrinting ? "checked" : ""} style="width:18px;height:18px">
        <span>Allow printing</span>
      </label>
      <label style="display:flex;align-items:center;gap:10px;min-height:44px;font-size:13px;cursor:pointer">
        <input type="checkbox" data-toggle="protectAllowCopying" ${allowCopying ? "checked" : ""} style="width:18px;height:18px">
        <span>Allow copying text</span>
      </label>
      <small class="muted">Editing is always restricted. Some viewers ignore PDF permissions; the password is the real protection.</small>
    </div>
    <div class="panel" style="padding:12px 14px;margin:0 0 4px;border-left:3px solid var(--tint-orange, #ff6b3d)">
      <strong>128-bit password protection</strong>
      <p class="muted" style="margin:6px 0 0">Uses the PDF Standard security handler (RC4, 128-bit). Text and vector content stay intact.</p>
    </div>`;
}

function unlockOptions(state) {
  const quality = state.unlockQuality ?? "standard";
  return `${passwordField({
    id: "unlock-password",
    label: "PDF password",
    value: state.unlockPassword ?? "",
    visible: Boolean(state.unlockShowPassword),
    action: "toggle-unlock-password",
    autocomplete: "current-password",
    hint: "The password is used only in this tab. It is never stored or uploaded."
  })}
    <div class="field"><span class="field-title">Image quality</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="unlockQuality:standard" aria-pressed="${quality === "standard"}">Standard · 150 DPI</button>
        <button class="choice" type="button" data-setting="unlockQuality:high" aria-pressed="${quality === "high"}">High · 200 DPI</button>
      </div>
      <small class="muted">Higher DPI gives sharper pages and larger files.</small>
    </div>
    <div class="panel" style="padding:12px 14px;margin:0 0 4px;border-left:3px solid var(--tint-orange, #ff6b3d)">
      <strong>Pages are rebuilt as images</strong>
      <p class="muted" style="margin:6px 0 0">Removes the password by rebuilding pages as images. Text will not be selectable.</p>
    </div>`;
}

function metadataOptions(state) {
  const strip = Boolean(state.metaStrip);
  const disabled = strip ? "disabled" : "";
  return `<div class="field"><label for="meta-title">Title</label>
      <input id="meta-title" class="text-input" type="text" value="${escapeHtml(state.metaTitle ?? "")}" data-input="meta-title" placeholder="Document title" ${disabled} style="min-height:44px">
    </div>
    <div class="field"><label for="meta-author">Author</label>
      <input id="meta-author" class="text-input" type="text" value="${escapeHtml(state.metaAuthor ?? "")}" data-input="meta-author" placeholder="Author name" ${disabled} style="min-height:44px">
    </div>
    <div class="field"><label for="meta-subject">Subject</label>
      <input id="meta-subject" class="text-input" type="text" value="${escapeHtml(state.metaSubject ?? "")}" data-input="meta-subject" placeholder="Subject" ${disabled} style="min-height:44px">
    </div>
    <div class="field"><label for="meta-keywords">Keywords</label>
      <input id="meta-keywords" class="text-input" type="text" value="${escapeHtml(state.metaKeywords ?? "")}" data-input="meta-keywords" placeholder="Comma-separated keywords" ${disabled} style="min-height:44px">
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div class="field"><label for="meta-creator">Creator</label>
        <input id="meta-creator" class="text-input" type="text" value="${escapeHtml(state.metaCreator ?? "")}" readonly disabled style="min-height:44px">
      </div>
      <div class="field"><label for="meta-producer">Producer</label>
        <input id="meta-producer" class="text-input" type="text" value="${escapeHtml(state.metaProducer ?? "")}" readonly disabled style="min-height:44px">
      </div>
    </div>
    <div class="field">
      <label for="meta-strip" style="display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer">
        <input id="meta-strip" type="checkbox" data-toggle="metaStrip" ${strip ? "checked" : ""} style="width:20px;height:20px">
        <span>Remove all metadata (Privacy clean)</span>
      </label>
      ${strip
        ? `<div class="panel" style="padding:12px 14px;margin:0 0 4px;border-left:3px solid var(--danger,#ff6b6b)">
             <strong>All metadata will be cleared.</strong>
             <p class="muted" style="margin:6px 0 0">Title, Author, Subject, Keywords, Creator, and Producer — including the hidden XMP metadata — will be removed. Pages and text stay intact.</p>
           </div>`
        : `<small class="muted">Creator and Producer are shown read-only. The privacy clean above removes them too.</small>`}
    </div>`;
}

export function workflowOptions(state) {
  const id = activeTool(state).id;
  if (id === "merge") return mergeOptions(state);
  if (id === "split") return splitOptions(state);
  if (id === "image-to-pdf") return imageToPdfOptions(state);
  if (id === "pdf-to-image") return pdfToImageOptions(state);
  if (id === "rotate-pages") return rotateOptions(state);
  if (id === "delete-pages") return `<p class="muted">Select the pages to remove. At least one page must remain.</p>`;
  if (id === "extract-pages") return `<p class="muted">Select the pages to extract into a new PDF.</p>`;
  if (id === "reorder-pages") return `<p class="muted">Select a page thumbnail and use the move buttons to change its order.</p>`;
  if (id === "insert-blank-page") return insertBlankOptions(state);
  if (id === "crop-pages") return cropOptions(state);
  if (id === "resize-pages") return resizeOptions(state);
  if (id === "stamps") return stampsOptions(state);
  if (id === "comments") return commentsOptions(state);
  if (id === "page-numbers") return pageNumbersOptions(state);
  if (id === "add-watermark") return watermarkOptions(state);
  if (id === "header-and-footer") return headerFooterOptions(state);
  if (id === "pdf-to-text") return pdfToTextOptions(state);
  if (id === "text-to-pdf") return textToPdfOptions(state);
  if (id === "fill-form") return fillFormOptions(state);
  if (id === "flatten-pdf") return flattenOptions(state);
  if (id === "edit-metadata") return metadataOptions(state);
  if (id === "protect-with-password") return protectOptions(state);
  if (id === "unlock-pdf") return unlockOptions(state);
  if (id === "print") return printOptions(state);
  if (id === "add-signature") {
    return `<p class="muted">Create a signature, then click the PDF page to place it. Drag to move it and use the corner handle or the − / + buttons to resize.</p>`;
  }
  if (id === "compress") {
    return compressOptions(state);
  }
  if (["extract-pages", "delete-pages", "rotate-pages"].includes(id)) {
    return `<div class="field"><label for="page-range">Page range</label><input id="page-range" class="text-input" value="${escapeHtml(state.pageRange ?? "1-3")}" data-input="page-range" placeholder="e.g. 1-3, 5"></div>`;
  }
  if (id === "add-watermark" || id === "header-and-footer") {
    return `<div class="field"><label for="watermark-text">Text</label><input id="watermark-text" class="text-input" placeholder="Enter your text"></div><div class="field"><label for="opacity">Opacity</label><input id="opacity" type="range" min="10" max="100" value="50"></div>`;
  }
  if (id === "page-numbers") {
    return `<div class="field"><label for="number-position">Position</label><select id="number-position"><option>Bottom center</option><option>Bottom right</option><option>Top right</option></select></div><div class="field"><label for="number-start">Start at</label><input id="number-start" class="text-input" type="number" value="1"></div>`;
  }
  if (id === "fill-form") {
    return `<div class="field"><span class="field-title">Preview options</span><label><input type="checkbox" checked> Keep original layout</label><label><input type="checkbox"> Add a date</label></div>`;
  }
  return `<div class="field"><span class="field-title">Output</span><select><option>Save as a new PDF</option><option>Replace current file</option></select></div>
    <div class="field"><span class="field-title">Page range</span><input class="text-input" value="All pages" aria-label="Page range"></div>`;
}

export function fileRows(state) {
  const isImageTool = state.activeTool === "image-to-pdf";
  const isMergeTool = state.activeTool === "merge";
  return state.files.map((file, index) => {
    const failed = file.status && file.status !== "ready";
    const meta = failed
      ? `${file.size} · ${file.error}`
      : isImageTool
        ? `${file.size}${file.format ? ` · ${file.format.toUpperCase()}` : ""}`
        : `${file.size} · ${file.pages} page${file.pages === 1 ? "" : "s"}`;
    const leading = isImageTool && file.thumbUrl
      ? `<img src="${file.thumbUrl}" alt="" style="width:40px;height:40px;object-fit:cover;border-radius:6px;flex-shrink:0;background:var(--surface-2)">`
      : icon(isImageTool ? "image" : "file", "muted");
    const reorderButtons = (isImageTool || isMergeTool) && !failed
      ? `<button class="icon-button" type="button" data-action="move-file-up:${index}" aria-label="Move up" title="Move up" ${index === 0 ? "disabled" : ""}>${icon("up")}</button>
         <button class="icon-button" type="button" data-action="move-file-down:${index}" aria-label="Move down" title="Move down" ${index === state.files.length - 1 ? "disabled" : ""}>${icon("down")}</button>`
      : "";
    const badgeLabel = file.status === "not-protected"
      ? "Not protected"
      : file.status === "encrypted" || file.status === "unsupported" ? "Unsupported" : "Skipped";
    return `<div class="file-row">${leading}
      <span class="file-row-copy"><strong>${escapeHtml(file.name)}</strong><small${failed ? ' style="color:var(--danger)"' : ""}>${escapeHtml(meta)}</small></span>
      ${failed
        ? `<span class="badge" style="background:rgba(255,107,107,.12);color:var(--danger)">${badgeLabel}</span>`
        : reorderButtons}
      ${renderIconButton(`remove-file:${index}`, "Remove file", "close")}
    </div>`;
  }).join("");
}

function stepCopy(tool, step) {
  if (step === 1) {
    if (tool.id === "merge") return "Add two or more PDFs. They are merged in the order shown.";
    if (tool.id === "split") return "Choose the PDF you want to split.";
    if (tool.id === "compress") return "Choose the PDF you want to compress.";
    if (tool.id === "image-to-pdf") return "Add JPG, PNG, or WebP images. They are combined in the order shown.";
    if (tool.id === "pdf-to-image") return "Choose the PDF you want to export as images.";
    if (tool.id === "rotate-pages") return "Choose the PDF whose pages you want to rotate.";
    if (tool.id === "delete-pages") return "Choose the PDF you want to remove pages from.";
    if (tool.id === "extract-pages") return "Choose the PDF you want to extract pages from.";
    if (tool.id === "reorder-pages") return "Choose the PDF whose pages you want to reorder.";
    if (tool.id === "insert-blank-page") return "Choose the PDF where you want to insert blank pages.";
    if (tool.id === "crop-pages") return "Choose the PDF you want to crop.";
    if (tool.id === "resize-pages") return "Choose the PDF whose page size you want to change.";
    if (tool.id === "stamps") return "Choose the PDF you want to stamp.";
    if (tool.id === "comments") return "Choose the PDF you want to add comments to.";
    if (tool.id === "page-numbers") return "Choose the PDF you want to add page numbers to.";
    if (tool.id === "add-watermark") return "Choose the PDF you want to add a watermark to.";
    if (tool.id === "header-and-footer") return "Choose the PDF you want to add headers and footers to.";
    if (tool.id === "pdf-to-text") return "Choose the PDF you want to extract text from.";
    if (tool.id === "text-to-pdf") return "Type or paste English or Tamil text, or import a .txt file.";
    if (tool.id === "fill-form") return "Choose a PDF with fillable AcroForm fields.";
    if (tool.id === "flatten-pdf") return "Choose the PDF you want to flatten.";
    if (tool.id === "edit-metadata") return "Choose the PDF whose metadata you want to view or edit.";
    if (tool.id === "protect-with-password") return "Choose the PDF you want to password-protect.";
    if (tool.id === "unlock-pdf") return "Choose a password-protected PDF. You will enter its password in the next step.";
    if (tool.id === "add-signature") return "Choose the PDF you want to sign.";
    if (tool.id === "open-in-editor") return "Choose the PDF you want to add text, marks, highlights, drawings, or images to.";
    if (tool.id === "print") return "Choose the PDF you want to print.";
    return "Choose the files for this demo workflow.";
  }
  if (tool.id === "merge") return "Confirm the merge order.";
  if (tool.id === "split") return "Choose a page range or split every page.";
  if (tool.id === "compress") return "Choose a mode: Lossless keeps text selectable, Strong shrinks scanned or photo-heavy files.";
  if (tool.id === "image-to-pdf") return "Choose page size, orientation, and margins.";
  if (tool.id === "pdf-to-image") return "Choose image format, resolution, and pages.";
  if (tool.id === "rotate-pages") return "Select pages and choose the rotation angle.";
  if (tool.id === "delete-pages") return "Select the pages you want to delete.";
  if (tool.id === "extract-pages") return "Select the pages you want to extract.";
  if (tool.id === "reorder-pages") return "Arrange pages in your preferred order.";
  if (tool.id === "insert-blank-page") return "Choose where to insert blank pages, how many, and the page size.";
  if (tool.id === "crop-pages") return "Drag the corners to set the crop box.";
  if (tool.id === "resize-pages") return "Choose a page size, orientation, scaling, and pages.";
  if (tool.id === "stamps") return "Choose stamp text, color, position, border, tilt, and pages.";
  if (tool.id === "comments") return "Click the page to place notes, then add text, author, and color.";
  if (tool.id === "page-numbers") return "Choose position, format, and page range.";
  if (tool.id === "add-watermark") return "Set watermark text, style, and page range.";
  if (tool.id === "header-and-footer") return "Set header and footer text, tokens, and page range.";
  if (tool.id === "pdf-to-text") return "Choose page range and header options.";
  if (tool.id === "text-to-pdf") return "Choose page size, font size, margins, and optional title.";
  if (tool.id === "fill-form") return "Fill in the form fields and choose whether to flatten.";
  if (tool.id === "flatten-pdf") return "Choose what to flatten and the output quality.";
  if (tool.id === "edit-metadata") return "Edit the metadata fields or remove them all.";
  if (tool.id === "protect-with-password") return "Set a password and choose what the document allows.";
  if (tool.id === "unlock-pdf") return "Enter the current password and choose the image quality.";
  if (tool.id === "add-signature") return "Create a signature, then click the page to place it.";
  if (tool.id === "print") return "Choose pages, scale, and the page layout for printing.";
  return `Set up your ${tool.name.toLowerCase()} preview.`;
}

const PAGE_TOOLS = new Set(["rotate-pages", "delete-pages", "extract-pages", "reorder-pages", "insert-blank-page"]);
const STAMP_TOOLS = new Set(["page-numbers", "add-watermark", "header-and-footer"]);
const TEXT_TOOLS = new Set(["pdf-to-text", "text-to-pdf"]);
const CROP_TOOLS = new Set(["crop-pages"]);
const RESIZE_TOOLS = new Set(["resize-pages"]);
const RUBBER_STAMP_TOOLS = new Set(["stamps"]);
const COMMENT_TOOLS = new Set(["comments"]);
const REAL_TOOLS = new Set(["merge", "split", "compress", "image-to-pdf", "pdf-to-image", "fill-form", "flatten-pdf", "edit-metadata", "protect-with-password", "unlock-pdf", "open-in-editor", "add-signature", "scan-document-to-pdf", "print", ...CROP_TOOLS, ...RESIZE_TOOLS, ...RUBBER_STAMP_TOOLS, ...COMMENT_TOOLS, ...PAGE_TOOLS, ...STAMP_TOOLS, ...TEXT_TOOLS]);

function fillableFieldCount(state) {
  return (state.formFields ?? []).filter((field) => !field.readOnly).length;
}

function fillFormEditorBridge(state) {
  if (state.activeTool !== "fill-form" || state.toolBusy) return "";
  const entry = (state.files ?? []).find((file) => !file.status || file.status === "ready");
  if (!entry || fillableFieldCount(state) > 0) return "";
  return `<div class="panel" style="padding:16px;margin:14px 0">
    <strong>No fillable form fields found in this PDF.</strong>
    <p class="muted" style="margin:6px 0 14px">${state.formHasXfa
      ? "This PDF uses XFA forms, which are not supported. You can still add text and marks on top of the pages."
      : "Scanned PDFs and flat documents do not contain fillable AcroForm fields. You can add text and marks on top of the pages instead."}</p>
    <button class="button button-primary" type="button" data-action="open-fill-editor">${icon("pen")}Open in Editor to fill manually</button>
  </div>`;
}

function stampPreview(state, toolId) {
  if (!STAMP_TOOLS.has(toolId)) return "";
  let overlay = "";
  if (toolId === "page-numbers") {
    const pos = state.numberPosition ?? "bottom-center";
    const fmt = state.numberFormat ?? "num";
    const start = Math.max(1, Number(state.numberStart) || 1);
    const total = state.files[0]?.pages ?? 1;
    const label = fmt === "page-of" ? `Page ${start} of ${total}` : fmt === "slash" ? `${start} / ${total}` : `${start}`;
    const [v, h] = pos.split("-");
    const style = `position:absolute;${v === "top" ? "top:6px;" : "bottom:6px;"}${h === "left" ? "left:8px;" : h === "right" ? "right:8px;" : "left:50%;transform:translateX(-50%);"}font-size:10px;color:#1e293b;font-weight:600;white-space:nowrap;`;
    overlay = `<span style="${style}">${escapeHtml(label)}</span>`;
  } else if (toolId === "add-watermark") {
    const text = state.watermarkText ?? "CONFIDENTIAL";
    const color = state.watermarkColor ?? "#ff6b3d";
    const opacity = Math.min(1, Math.max(0.1, (Number(state.watermarkOpacity) || 30) / 100));
    const rot = Number(state.watermarkRotation ?? 45);
    const style = `position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(${-rot}deg);font-size:12px;font-weight:700;color:${escapeHtml(color)};opacity:${opacity};white-space:nowrap;pointer-events:none;`;
    overlay = `<span style="${style}">${escapeHtml(text)}</span>`;
  } else if (toolId === "header-and-footer") {
    const total = state.files[0]?.pages ?? 1;
    const dateStr = new Date().toISOString().slice(0, 10);
    const expand = (t) => String(t ?? "").replace(/\{page\}/gi, "1").replace(/\{pages\}/gi, String(total)).replace(/\{date\}/gi, dateStr);
    overlay = `
      <span style="position:absolute;top:5px;left:6px;font-size:8px;color:#1e293b">${escapeHtml(expand(state.hfHeaderLeft))}</span>
      <span style="position:absolute;top:5px;left:50%;transform:translateX(-50%);font-size:8px;color:#1e293b">${escapeHtml(expand(state.hfHeaderCenter))}</span>
      <span style="position:absolute;top:5px;right:6px;font-size:8px;color:#1e293b">${escapeHtml(expand(state.hfHeaderRight))}</span>
      <span style="position:absolute;bottom:5px;left:6px;font-size:8px;color:#1e293b">${escapeHtml(expand(state.hfFooterLeft))}</span>
      <span style="position:absolute;bottom:5px;left:50%;transform:translateX(-50%);font-size:8px;color:#1e293b">${escapeHtml(expand(state.hfFooterCenter))}</span>
      <span style="position:absolute;bottom:5px;right:6px;font-size:8px;color:#1e293b">${escapeHtml(expand(state.hfFooterRight))}</span>
    `;
  }
  return `<div class="panel" style="padding:12px;margin:14px 0;display:flex;align-items:center;gap:14px">
    <div style="position:relative;width:80px;min-height:104px;background:#fff;border-radius:4px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.15);flex-shrink:0">
      <canvas data-picker-thumb="1" width="80" height="104" style="display:block;width:80px;height:auto"></canvas>
      ${overlay}
    </div>
    <div><strong>Page 1 preview</strong><p class="muted" style="margin:4px 0 0;font-size:12px">Preview is approximate.</p></div>
  </div>`;
}

function pagePickerForTool(state, toolId) {
  if (STAMP_TOOLS.has(toolId)) return stampPreview(state, toolId);
  if (!PAGE_TOOLS.has(toolId)) return "";
  if (toolId === "reorder-pages") return renderPagePicker(state, { mode: "reorder" });
  if (toolId === "insert-blank-page") {
    return (state.blankPosition ?? "end") === "before"
      ? renderPagePicker(state, { mode: "single" })
      : "";
  }
  return renderPagePicker(state, { mode: "multi" });
}

function textToPdfBytesCount(text) {
  return new TextEncoder().encode(String(text ?? "")).byteLength;
}

function textToPdfEditor(state) {
  const body = state.textPdfBody ?? "";
  const byteLen = textToPdfBytesCount(body);
  const overLimit = byteLen > 500 * 1024;
  const charCount = body.length;
  return `<div class="field" style="margin:14px 0">
      <label for="text-pdf-body">Document text</label>
      <textarea id="text-pdf-body" class="text-input" rows="10" data-input="text-pdf-body" placeholder="Type or paste English or Tamil text here…" style="width:100%;resize:vertical;font-family:inherit;line-height:1.5">${escapeHtml(body)}</textarea>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;gap:8px;flex-wrap:wrap">
        <button class="button button-secondary" type="button" data-action="import-text-file">${icon("file")}Import .txt file</button>
        <small class="muted" ${overLimit ? 'style="color:var(--danger)"' : ""}>${charCount.toLocaleString()} chars · ${formatFileSize(byteLen)}${overLimit ? " (exceeds 500 KB limit)" : ""}</small>
      </div>
    </div>`;
}

export function isWorkflowActionDisabled(state) {
  if (state.toolBusy) return true;
  if (state.activeTool === "text-to-pdf") {
    const body = String(state.textPdfBody ?? "");
    return !body.trim() || textToPdfBytesCount(body) > 500 * 1024;
  }
  const files = state.files ?? [];
  const readyFiles = files.filter((file) => !file.status || file.status === "ready");
  if (state.step === 1) {
    if (state.activeTool === "merge") return readyFiles.length < 2;
    if (state.activeTool === "fill-form" && readyFiles.length > 0) {
      return fillableFieldCount(state) === 0;
    }
    return readyFiles.length === 0;
  }
  if (!readyFiles.length) return true;

  if (state.activeTool === "print") {
    if (state.printBusy) return true;
    if ((state.printScope ?? "all") !== "range") return (readyFiles[0].pages ?? 0) < 1;
    const rangeText = String(state.pageRange ?? "").trim();
    if (!rangeText) return true;
    const printValidation = validatePageRange("print", rangeText, readyFiles[0].pages ?? 0);
    return Boolean(printValidation.error) || printValidation.pages.length === 0;
  }

  if (state.activeTool === "merge") return readyFiles.length < 2;
  if (state.activeTool === "image-to-pdf") return readyFiles.length === 0;
  if (state.activeTool === "split" && (state.splitMode ?? "range") === "every") {
    return readyFiles[0].pages < 1;
  }
  if (state.activeTool === "reorder-pages") {
    return readyFiles[0].pages < 1 || !(state.reorderOrder?.length ?? readyFiles[0].pages);
  }
  if (state.activeTool === "insert-blank-page") return false;
  if (state.activeTool === "crop-pages") {
    if ((state.cropScope ?? "all") !== "range") return false;
    const cropValidation = validatePageRange("crop-pages", String(state.pageRange ?? ""), readyFiles[0].pages ?? 0);
    return Boolean(cropValidation.error) || cropValidation.pages.length === 0;
  }
  if (state.activeTool === "resize-pages") {
    if ((state.resizePreset ?? "a4") === "custom") {
      const width = Number(state.resizeCustomWidth);
      const height = Number(state.resizeCustomHeight);
      if (!Number.isFinite(width) || width < 50 || width > 1500 || !Number.isFinite(height) || height < 50 || height > 1500) {
        return true;
      }
    }
    if ((state.resizeScope ?? "all") === "range") {
      const resizeValidation = validatePageRange("resize-pages", String(state.pageRange ?? ""), readyFiles[0].pages ?? 0);
      return Boolean(resizeValidation.error) || resizeValidation.pages.length === 0;
    }
    return false;
  }
  if (state.activeTool === "stamps") {
    if ((state.stampPreset ?? "approved") === "custom" && !String(state.stampCustomText ?? "").trim()) {
      return true;
    }
    if ((state.stampScope ?? "all") === "range") {
      const stampValidation = validatePageRange("stamps", String(state.pageRange ?? ""), readyFiles[0].pages ?? 0);
      return Boolean(stampValidation.error) || stampValidation.pages.length === 0;
    }
    return false;
  }
  if (state.activeTool === "comments") {
    return !(state.comments ?? []).some((comment) => String(comment?.text ?? "").trim());
  }
  if (state.activeTool === "fill-form") {
    return fillableFieldCount(state) === 0;
  }
  if (state.activeTool === "flatten-pdf") {
    return (state.flattenMode ?? "forms") === "forms" && !(state.flattenFieldCount > 0);
  }
  if (state.activeTool === "edit-metadata") return false;
  if (state.activeTool === "protect-with-password") {
    const password = String(state.protectPassword ?? "");
    return !password.trim() || password !== String(state.protectConfirm ?? "");
  }
  if (state.activeTool === "unlock-pdf") {
    return !String(state.unlockPassword ?? "").trim();
  }
  if (state.activeTool === "add-signature") {
    return (state.signaturePlacements ?? []).length === 0;
  }
  if (state.activeTool === "add-watermark" && !String(state.watermarkText ?? "CONFIDENTIAL").trim()) {
    return true;
  }
  if (state.activeTool === "header-and-footer") {
    const hasAny = [
      state.hfHeaderLeft, state.hfHeaderCenter, state.hfHeaderRight,
      state.hfFooterLeft, state.hfFooterCenter, state.hfFooterRight
    ].some((v) => String(v ?? "").trim().length > 0);
    if (!hasAny) return true;
  }

  if (state.activeTool === "compress") return false;

  const validation = pageRangeForState(state);
  if (validation.error || validation.pages.length === 0) return true;
  if ((state.activeTool === "page-numbers" || state.activeTool === "header-and-footer") && state.skipFirstPage) {
    return validation.pages.filter((p) => p !== 1).length === 0;
  }
  return false;
}

export function toolScreen(state) {
  const tool = activeTool(state);
  const step = state.step;
  const realTool = REAL_TOOLS.has(tool.id);
  const singlePdf = tool.id === "split" || tool.id === "compress" || tool.id === "pdf-to-image" || tool.id === "pdf-to-text" || tool.id === "fill-form" || tool.id === "flatten-pdf" || tool.id === "edit-metadata" || tool.id === "protect-with-password" || tool.id === "unlock-pdf" || tool.id === "open-in-editor" || tool.id === "add-signature" || tool.id === "crop-pages" || tool.id === "print" || RESIZE_TOOLS.has(tool.id) || RUBBER_STAMP_TOOLS.has(tool.id) || COMMENT_TOOLS.has(tool.id) || PAGE_TOOLS.has(tool.id) || STAMP_TOOLS.has(tool.id);
  const step2Cta = tool.id === "page-numbers" ? "Add page numbers"
    : tool.id === "add-watermark" ? "Add watermark"
      : tool.id === "header-and-footer" ? "Add header and footer"
        : tool.id === "compress" ? "Compress PDF"
        : tool.id === "pdf-to-text" ? "Extract Text"
          : tool.id === "text-to-pdf" ? "Create PDF"
            : tool.id === "fill-form" ? "Save Filled PDF"
                  : tool.id === "add-signature" ? "Save Signed PDF"
                   : tool.id === "crop-pages" ? "Crop PDF"
                     : tool.id === "resize-pages" ? "Resize Pages"
                       : tool.id === "stamps" ? "Apply Stamp"
                         : tool.id === "comments" ? "Save Comments"
                     : tool.id === "flatten-pdf" ? "Flatten PDF"
                       : tool.id === "edit-metadata" ? (state.metaStrip ? "Remove Metadata" : "Save Metadata")
                         : tool.id === "protect-with-password" ? "Protect PDF"
                           : tool.id === "unlock-pdf" ? "Unlock PDF"
                : tool.id === "print" ? "Print PDF"
                : realTool ? "Create files" : "Create preview";
  const addLabel = tool.id === "merge" ? "Add PDFs"
    : singlePdf ? "Choose PDF"
      : tool.id === "image-to-pdf" ? "Add images"
        : "Add more";
  const emptyTitle = tool.id === "image-to-pdf" ? "No images added yet" : "No PDFs added yet";
  const emptyCopy = tool.id === "image-to-pdf"
    ? "Your images are processed locally and never uploaded."
    : "Your files are processed locally and never uploaded.";
  const sideStep2Copy = tool.id === "pdf-to-image" || tool.id === "pdf-to-text"
    ? "Everything runs in your browser with PDF.js."
    : tool.id === "crop-pages"
      ? "Preview renders with PDF.js; cropping uses pdf-lib and stays on this device."
       : tool.id === "resize-pages"
      ? "Pages are embedded losslessly with pdf-lib; text stays selectable. Nothing is uploaded."
       : tool.id === "stamps"
      ? "Stamp text and vector borders are drawn locally with pdf-lib. Nothing is uploaded."
       : tool.id === "comments"
      ? "The page preview renders with PDF.js; comments are written locally with pdf-lib. Nothing is uploaded."
       : tool.id === "compress"
       ? "Lossless uses pdf-lib; Strong renders pages with PDF.js. Everything stays on this device."
       : tool.id === "flatten-pdf"
       ? "Form fields only uses pdf-lib and keeps text selectable; Full visual flatten renders one page at a time with PDF.js. Everything stays on this device."
       : tool.id === "edit-metadata"
       ? "Metadata is read and written locally with pdf-lib. Nothing is uploaded."
       : tool.id === "protect-with-password"
       ? "The file is encrypted locally with the PDF Standard security handler (RC4, 128-bit). Nothing is uploaded."
       : tool.id === "unlock-pdf"
       ? "Pages are rendered one at a time with PDF.js and rebuilt as images locally. Nothing is uploaded."
       : tool.id === "print"
        ? "Each selected page is rendered once at 150 DPI with PDF.js, then handed to your browser's print dialog. Nothing is uploaded."
        : "Everything runs in your browser with pdf-lib.";
  const passwordPrompt = state.pdfPasswordRequired ? `<div class="modal-backdrop"><form class="dialog" data-viewer-password-form role="dialog" aria-modal="true" aria-labelledby="pdf-password-title">
    <h2 id="pdf-password-title">Password required</h2>
    <p>This PDF is protected. Enter its password to open it.</p>
    <label class="field"><span>Password</span><input name="password" type="password" class="text-input" autocomplete="current-password" autofocus></label>
    ${state.pdfPasswordError ? `<p style="color:var(--danger);margin:0 0 12px">${escapeHtml(state.pdfPasswordError)}</p>` : ""}
    <div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" type="button" data-action="cancel-password">Cancel</button><button class="button button-primary" type="submit">Unlock PDF</button></div>
  </form></div>` : "";
  const step1Body = tool.id === "text-to-pdf"
    ? textToPdfEditor(state)
    : `<div class="panel" style="padding:0 12px;margin:17px 0">
        ${state.files.length === 0 && realTool
          ? `<div class="empty-state" style="border:0;padding:24px 10px"><strong>${emptyTitle}</strong><p>${emptyCopy}</p></div>`
          : fileRows(state)}
      </div>
      <button class="button button-secondary" type="button" data-action="add-file" ${state.toolBusy ? "disabled" : ""}>${icon("plus")}${state.toolBusy ? "Reading files…" : addLabel}</button>
      ${fillFormEditorBridge(state)}`;
  const step2Body = tool.id === "text-to-pdf"
    ? `${textToPdfEditor(state)}${state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}`
    : tool.id === "fill-form"
      ? `${fillFormFieldsView(state)}${state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}`
       : tool.id === "add-signature"
         ? `${signatureWorkspace(state)}${state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}`
       : tool.id === "crop-pages"
         ? `<div data-crop-root></div>${state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}`
       : tool.id === "comments"
         ? `<div data-comments-root></div>${state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}`
       : `${pagePickerForTool(state, tool.id)}${state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}`;
  return `<section class="tool-flow screen-enter">
    <button class="back-link" type="button" data-action="back-workflow">${icon("back")} All tools</button>
    <h1 class="page-heading">${escapeHtml(tool.name)}</h1>${stepper(state)}
    <div class="flow-layout">
      <div class="panel flow-main">
        <h2 class="flow-title">${step === 1 ? (tool.id === "text-to-pdf" ? "Enter text" : singlePdf ? "Choose a PDF" : "Add files") : "Options"}</h2>
        <p class="muted">${stepCopy(tool, step)}</p>
        ${step === 1 ? step1Body : step2Body}
        ${state.toolError ? `<p class="muted" style="color:var(--danger);margin:12px 0 0">${escapeHtml(state.toolError)}</p>` : ""}
        <div class="flow-actions">
          <button class="button button-quiet" type="button" data-action="${step === 1 ? "back-workflow" : "previous-step"}">${step === 1 ? "Cancel" : "Back"}</button>
          ${tool.id === "print" && state.printBusy
            ? `<button class="button button-primary" type="button" data-action="cancel-print">Cancel printing</button>`
            : `<button class="button button-primary" type="button" data-action="${step === 1 ? "next-step" : "start-processing"}" ${isWorkflowActionDisabled(state) ? "disabled" : ""}>${step === 1 ? "Continue" : step2Cta}${icon("arrow", "", 17)}</button>`}
        </div>
      </div>
      ${state.layout === "desktop" ? `<aside class="panel flow-side">${step === 1
        ? `<h2 class="flow-title">Step 1</h2><p class="muted">${realTool ? "Files are processed locally on this device. Nothing is uploaded." : "Your sample files are only shown in this prototype. Nothing is uploaded."}</p>`
        : `<h2 class="flow-title">Step 2</h2><p class="muted">${realTool ? sideStep2Copy : "Options are for preview only. No PDF processing will run."}</p>${workflowOptions(state)}`}</aside>` : ""}
    </div>
    ${passwordPrompt}
  </section>`;
}

export function processingScreen(state) {
  const tool = activeTool(state);
  const real = REAL_TOOLS.has(tool.id);
  const title = tool.id === "merge" ? "Merging your PDFs"
    : tool.id === "split" ? "Splitting your PDF"
      : tool.id === "image-to-pdf" ? "Creating your PDF"
        : tool.id === "pdf-to-image" ? "Exporting PDF pages"
          : tool.id === "rotate-pages" ? "Rotating pages"
            : tool.id === "delete-pages" ? "Deleting pages"
              : tool.id === "extract-pages" ? "Extracting pages"
                : tool.id === "reorder-pages" ? "Reordering pages"
                   : tool.id === "insert-blank-page" ? "Inserting blank pages"
                     : tool.id === "crop-pages" ? "Cropping your PDF"
                    : tool.id === "resize-pages" ? "Resizing pages"
                      : tool.id === "stamps" ? "Applying stamp"
                        : tool.id === "comments" ? "Saving comments"
                    : tool.id === "page-numbers" ? "Adding page numbers"
                      : tool.id === "add-watermark" ? "Adding watermark"
                        : tool.id === "header-and-footer" ? "Adding header and footer"
                          : tool.id === "compress" ? "Compressing your PDF"
                          : tool.id === "pdf-to-text" ? "Extracting text"
                            : tool.id === "text-to-pdf" ? "Creating your PDF"
                                 : tool.id === "fill-form" ? "Filling PDF form"
                                   : tool.id === "flatten-pdf" ? "Flattening your PDF"
                                     : tool.id === "edit-metadata" ? "Updating metadata"
                                 : tool.id === "protect-with-password" ? "Protecting your PDF"
                                   : tool.id === "unlock-pdf" ? "Unlocking your PDF"
                                 : tool.id === "add-signature" ? "Placing your signature"
                                  : tool.id === "scan-document-to-pdf" ? "Creating your scanned PDF"
                                    : "Preparing your preview";
  const copy = real
    ? "Processing happens locally on this device. Keep this tab open."
    : `This demo is simulating the ${escapeHtml(tool.name.toLowerCase())} workflow.`;
  return `<section class="result-card panel screen-enter">
    <span class="drop-icon">${icon(tool.id === "split" ? "split" : tool.id === "merge" ? "merge" : tool.id === "image-to-pdf" || tool.id === "pdf-to-image" ? "image" : tool.id === "protect-with-password" ? "lock" : tool.id === "unlock-pdf" ? "shield" : "file", "", 25)}</span>
    <h1 class="page-heading" style="font-size:25px;margin:10px 0">${title}</h1>
    <p class="muted">${copy}</p>
    <div class="processing"><div class="progress-track"><div class="progress-fill" style="width:${state.progress ?? 0}%"></div></div><p class="mono">${state.progress ?? 0}%</p></div>
    <button class="button button-secondary" type="button" data-action="cancel-processing">Cancel</button>
  </section>`;
}

function realResultMeta(result) {
  const pages = `${result.pageCount} page${result.pageCount === 1 ? "" : "s"}`;
  if (result.kind === "merge") {
    return `${result.files} file${result.files === 1 ? "" : "s"} combined · ${pages}`;
  }
  if (result.kind === "image-to-pdf") {
    return `${result.convertedCount} image${result.convertedCount === 1 ? "" : "s"} · ${pages}`;
  }
  if (result.kind === "scan-document-to-pdf") {
    return `${result.convertedCount} scanned image${result.convertedCount === 1 ? "" : "s"} · ${pages}`;
  }
  if (result.kind === "pdf-to-image") {
    return `${result.pageCount} ${result.format} image${result.pageCount === 1 ? "" : "s"}${result.multiFile ? " in ZIP" : ""}`;
  }
  if (result.kind === "pdf-to-text") {
    return `${result.extractedPages} page${result.extractedPages === 1 ? "" : "s"} · ${result.wordCount.toLocaleString()} words · ${result.charCount.toLocaleString()} chars`;
  }
  if (result.kind === "fill-form") {
    return `${result.filledCount} field${result.filledCount === 1 ? "" : "s"} filled · ${result.flattened ? "Flattened" : "Editable"} · ${pages}`;
  }
  if (result.kind === "add-signature") {
    return `${result.signaturesPlaced} signature${result.signaturesPlaced === 1 ? "" : "s"} placed · ${result.pagesSigned} page${result.pagesSigned === 1 ? "" : "s"} signed`;
  }
  if (result.kind === "crop-pages") {
    return `${result.croppedCount} of ${result.pageCount} page${result.pageCount === 1 ? "" : "s"} cropped`;
  }
  if (result.kind === "resize-pages") {
    const dims = result.targetWidth && result.targetHeight
      ? ` · ${Math.round(result.targetWidth)} × ${Math.round(result.targetHeight)} pt`
      : "";
    return `${result.resizedCount} page${result.resizedCount === 1 ? "" : "s"} resized · ${result.presetLabel ?? "Custom"}${dims}`;
  }
  if (result.kind === "stamps") {
    return `${result.stampedCount} page${result.stampedCount === 1 ? "" : "s"} stamped · ${result.stampText ?? "Stamp"}`;
  }
  if (result.kind === "comments") {
    return `${result.commentCount} comment${result.commentCount === 1 ? "" : "s"} added · ${pages}`;
  }
  if (result.kind === "flatten-pdf") {
    const modeLabel = result.mode === "full" ? `Full visual flatten · ${result.dpi} DPI` : "Form fields only";
    return `${modeLabel} · ${result.flattenedPages ?? result.pageCount} page${(result.flattenedPages ?? result.pageCount) === 1 ? "" : "s"} flattened · ${pages}`;
  }
  if (result.kind === "edit-metadata") {
    return `${result.action === "strip" ? "All metadata stripped" : "Metadata updated"} · ${pages}`;
  }
  if (result.kind === "protect-with-password") {
    return `${result.encryption} · ${result.allowPrinting ? "Printing allowed" : "Printing blocked"} · ${result.allowCopying ? "Copying allowed" : "Copying blocked"} · ${pages}`;
  }
  if (result.kind === "unlock-pdf") {
    return `${result.dpi} DPI page images · ${pages}`;
  }
  if (result.multiFile) return `${result.outputs.length} PDFs · ${pages} in total`;
  return `1 PDF · ${pages}`;
}

const PREVIEW_CHAR_LIMIT = 50_000;

function compressResultMeta(result) {
  const before = formatFileSize(result.originalSize);
  const after = formatFileSize(result.size);
  const modeLabel = result.mode === "strong" ? "Strong" : "Lossless";
  if (result.alreadyOptimized) {
    return `${before} → ${before} · no savings · ${modeLabel} mode`;
  }
  const amount = result.savedPercent === 0 && result.savedBytes > 0
    ? "<1% smaller"
    : `${result.savedPercent}% smaller`;
  return `${before} → ${after} · ${amount} · ${modeLabel} mode`;
}

export function resultScreen(state) {
  const result = state.result;
  const real = Boolean(result?.bytes);
  const title = !real ? "Your preview is ready"
    : result.kind === "merge" ? "Your merged PDF is ready"
      : result.kind === "compress" ? "Your compressed PDF is ready"
      : result.kind === "image-to-pdf" || result.kind === "text-to-pdf" ? "Your PDF is ready"
        : result.kind === "pdf-to-image" ? (result.multiFile ? "Your images are ready" : "Your image is ready")
          : result.kind === "pdf-to-text" ? "Your extracted text is ready"
            : result.kind === "split" ? "Your split files are ready"
       : result.kind === "add-signature" ? "Your signed PDF is ready"
        : result.kind === "crop-pages" ? "Your cropped PDF is ready"
        : result.kind === "resize-pages" ? "Your resized PDF is ready"
        : result.kind === "stamps" ? "Your stamped PDF is ready"
        : result.kind === "comments" ? "Your commented PDF is ready"
        : result.kind === "flatten-pdf" ? "Your flattened PDF is ready"
          : result.kind === "edit-metadata" ? (result.action === "strip" ? "Your cleaned PDF is ready" : "Your updated PDF is ready")
          : result.kind === "protect-with-password" ? "Your protected PDF is ready"
            : result.kind === "unlock-pdf" ? "Your unlocked PDF is ready"
          : result.kind === "scan-document-to-pdf" ? "Your scanned PDF is ready"
                  : "Your updated PDF is ready";
  const subtitle = !real ? "This is a fake success result. No PDF was changed."
    : result.kind === "merge" ? "Pages were copied in file order."
      : result.kind === "compress" ? (result.mode === "strong"
        ? "Pages were converted to compressed images (text is not selectable)."
        : "Text and links were preserved; the file was re-saved with compressed object streams.")
      : result.kind === "image-to-pdf" ? "Images were combined into a PDF locally."
        : result.kind === "text-to-pdf" ? "Text was formatted into a PDF locally."
          : result.kind === "pdf-to-image" ? "Pages were rendered locally to images."
            : result.kind === "pdf-to-text" ? "Text was extracted locally from your PDF."
              : result.kind === "split" ? "The requested pages were saved as new PDFs."
                : result.kind === "page-numbers" ? `Added page numbers to ${result.stampedCount} page${result.stampedCount === 1 ? "" : "s"}.`
                  : result.kind === "add-watermark" ? `Added watermark to ${result.stampedCount} page${result.stampedCount === 1 ? "" : "s"}.`
                    : result.kind === "header-and-footer" ? `Added header and footer to ${result.stampedCount} page${result.stampedCount === 1 ? "" : "s"}.`
                      : result.kind === "fill-form" ? (result.flattened ? "Form fields were filled and flattened into the page." : "Form fields were filled and remain editable.")
                         : result.kind === "add-signature" ? `Placed ${result.signaturesPlaced} signature${result.signaturesPlaced === 1 ? "" : "s"} on ${result.pagesSigned} page${result.pagesSigned === 1 ? "" : "s"}.`
                            : result.kind === "crop-pages" ? `Cropped ${result.croppedCount} of ${result.pageCount} page${result.pageCount === 1 ? "" : "s"} locally.`
                            : result.kind === "resize-pages" ? `Resized ${result.resizedCount} page${result.resizedCount === 1 ? "" : "s"} to ${result.presetLabel ?? "the selected size"}; page content was embedded losslessly.`
                            : result.kind === "stamps" ? `Applied the ${result.stampText ?? "selected"} stamp to ${result.stampedCount} page${result.stampedCount === 1 ? "" : "s"}.`
                            : result.kind === "comments" ? `Added ${result.commentCount} sticky-note comment${result.commentCount === 1 ? "" : "s"}; page content and existing annotations were preserved.`
                            : result.kind === "flatten-pdf" ? (result.mode === "full"
                              ? `Every page was rendered to an image at ${result.dpi} DPI, so forms, annotations, and stamps can no longer be edited. Text is not selectable.`
                              : "Form field values were locked into the page. Text stays selectable.")
                            : result.kind === "edit-metadata" ? (result.action === "strip"
                              ? "All metadata was stripped, including Creator, Producer, and hidden XMP metadata. Pages and text are unchanged."
                              : "Metadata was updated. Pages and text are unchanged.")
                           : result.kind === "protect-with-password" ? "The PDF now requires the password to open. 128-bit RC4 encryption keeps text and vectors intact; permissions follow the PDF standard."
                             : result.kind === "unlock-pdf" ? `Every page was rebuilt as a ${result.dpi} DPI image, so the password is gone and text is not selectable.`
                           : result.kind === "scan-document-to-pdf" ? "Scanned pages were cropped, enhanced, and combined into a PDF locally."
                            : "Your PDF pages were updated locally.";
  const name = real ? result.name : state.outputName;
  const meta = real
    ? (result.kind === "compress" ? compressResultMeta(result) : `${formatFileSize(result.size)} · ${realResultMeta(result)}`)
    : "2.4 MB → 1.6 MB · Preview result";
  const textPreview = real && result.kind === "pdf-to-text"
    ? (() => {
        const full = result.text ?? "";
        const truncated = full.length > PREVIEW_CHAR_LIMIT;
        const shown = truncated ? full.slice(0, PREVIEW_CHAR_LIMIT) : full;
        return `<div class="panel" style="padding:12px 14px;margin:0 auto 18px;max-width:560px;text-align:left">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
              <strong>Text preview</strong>
              ${truncated ? '<small class="muted">Truncated to 50,000 chars</small>' : ""}
            </div>
            <pre data-text-preview style="margin:0;max-height:240px;overflow:auto;white-space:pre-wrap;word-break:break-word;font:12px/1.5 var(--font-mono);color:var(--text)">${escapeHtml(shown)}</pre>
          </div>`;
      })()
    : "";
  const scaleNote = real && result.clampedPages?.length
    ? `<div class="panel" style="padding:12px 14px;margin:0 auto 18px;max-width:560px;text-align:left">
        <strong>Scale adjusted for memory safety</strong>
        <p class="muted" style="margin:6px 0 0">Page${result.clampedPages.length === 1 ? "" : "s"} ${escapeHtml(result.clampedPages.join(", "))} exceeded 16 million pixels at the requested resolution, so the scale was lowered automatically.</p>
      </div>`
    : "";
  const compressNote = real && result.kind === "compress" && result.alreadyOptimized
    ? `<div class="panel" style="padding:12px 14px;margin:0 auto 18px;max-width:560px;text-align:left">
        <strong>No smaller file was possible</strong>
        <p class="muted" style="margin:6px 0 0">${result.mode === "strong"
          ? "This PDF could not be made smaller."
          : "This PDF is already well-optimized. Try Strong mode for scanned or image-heavy files."}</p>
      </div>`
    : "";
  const failures = real && result.failures?.length
    ? `<div class="panel" style="padding:12px 14px;margin:0 auto 18px;max-width:560px;text-align:left">
        <strong>Skipped files</strong>
        <ul class="muted" style="margin:8px 0 0;padding-left:18px">${result.failures.map((failure) => `<li>${escapeHtml(failure.name)} — ${escapeHtml(failure.message)}</li>`).join("")}</ul>
      </div>`
    : "";
  const outputs = real && (result.kind === "split" || result.kind === "pdf-to-image") && result.outputs.length > 1
    ? `<div class="panel" style="padding:12px 14px;margin:0 auto 18px;max-width:560px;text-align:left">
        <strong>${result.outputs.length} ${result.kind === "pdf-to-image" ? "images" : "PDFs"} inside the ZIP</strong>
        <ul class="muted" style="margin:8px 0 0;padding-left:18px">${result.outputs.slice(0, 6).map((output) => `<li>${escapeHtml(output.name)} <span class="mono">· ${formatFileSize(output.size)}</span></li>`).join("")}${result.outputs.length > 6 ? `<li>…and ${result.outputs.length - 6} more</li>` : ""}</ul>
      </div>`
    : "";
  return `<section class="result-card panel screen-enter">
    <span class="result-check">${icon("check", "", 30)}</span>
    <p class="eyebrow">${real ? "Done" : "Demo complete"}</p><h1 class="page-heading" style="font-size:27px;margin:0">${title}</h1>
    ${stepper(state)}<p class="muted">${subtitle}</p>
    <div class="result-file">${icon(result?.kind === "pdf-to-image" ? "image" : "file", "tint-orange")}<span class="file-row-copy"><strong>${escapeHtml(name)}</strong><small>${meta}</small></span></div>
    ${scaleNote}${compressNote}${failures}${outputs}${textPreview}
    <div class="result-actions">
      ${real && result.kind === "pdf-to-text" ? `<button class="button button-secondary" type="button" data-action="copy-text">${icon("file")}Copy text</button>` : ""}
      <button class="button button-primary" type="button" data-action="save-result">${icon("file")}${real && result.kind === "pdf-to-text" ? "Download .txt" : real && result.kind === "add-signature" ? "Save Signed PDF" : real && result.kind === "crop-pages" ? "Save cropped PDF" : real && result.kind === "resize-pages" ? "Save resized PDF" : real && result.kind === "stamps" ? "Save stamped PDF" : real && result.kind === "comments" ? "Save commented PDF" : real && result.kind === "protect-with-password" ? "Save protected PDF" : real && result.kind === "unlock-pdf" ? "Save unlocked PDF" : "Save"}</button>
      ${real ? "" : `<button class="button button-secondary" type="button" data-action="share-result">${icon("arrow")}Share</button>`}
      ${real && !result.multiFile && result.kind !== "pdf-to-image" && result.kind !== "pdf-to-text" && result.kind !== "scan-document-to-pdf" && result.kind !== "protect-with-password" && result.kind !== "unlock-pdf" ? `<button class="button button-secondary" type="button" data-action="open-editor">${icon("pen")}Open in Editor</button>` : ""}
      <button class="button button-quiet" type="button" data-action="do-another">Do another</button>
    </div>
  </section>`;
}
