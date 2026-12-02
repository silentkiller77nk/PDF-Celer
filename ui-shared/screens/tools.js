import { tools } from "../app-state.js";
import { toolGroups } from "../tools.js";
import { icon } from "../icons.js";
import { formatFileSize } from "../format.js";
import { activeTool, escapeHtml, renderIconButton, toolIcon } from "../components.js";
import { renderPagePicker } from "../components/page-picker.js";
import { pageRangeForState, renderPageRangeField } from "../components/page-range.js";

const filters = [
  ["all", "All"], ["organize", "Organize"], ["convert", "Convert"],
  ["optimize", "Optimize"], ["edit", "Edit"], ["sign", "Sign and Fill"],
  ["security", "Security"], ["scan", "Scan"]
];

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
    <div class="tool-status"><span class="offline-badge">${icon("cloud", "", 15)} Offline</span></div>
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
  if (id === "compress") {
    return `<div class="field"><span class="field-title">Compression level</span><div class="choice-row">${["Low", "Medium", "High"].map((value) => `<button type="button" class="choice" data-choice="${value}" aria-pressed="${(state.compression ?? "Medium") === value}">${value}</button>`).join("")}</div><small class="muted">Higher compression makes smaller files.</small></div>`;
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
  if (id === "protect-with-password") {
    return `<div class="field"><label for="password-demo">Password</label><input id="password-demo" class="text-input" type="password" placeholder="Demo only — not applied"></div>`;
  }
  if (id === "fill-form" || id === "add-signature") {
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
    return `<div class="file-row">${leading}
      <span class="file-row-copy"><strong>${escapeHtml(file.name)}</strong><small${failed ? ' style="color:var(--danger)"' : ""}>${escapeHtml(meta)}</small></span>
      ${failed
        ? `<span class="badge" style="background:rgba(255,107,107,.12);color:var(--danger)">${file.status === "encrypted" || file.status === "unsupported" ? "Unsupported" : "Skipped"}</span>`
        : reorderButtons}
      ${renderIconButton(`remove-file:${index}`, "Remove file", "close")}
    </div>`;
  }).join("");
}

function stepCopy(tool, step) {
  if (step === 1) {
    if (tool.id === "merge") return "Add two or more PDFs. They are merged in the order shown.";
    if (tool.id === "split") return "Choose the PDF you want to split.";
    if (tool.id === "image-to-pdf") return "Add JPG, PNG, or WebP images. They are combined in the order shown.";
    if (tool.id === "pdf-to-image") return "Choose the PDF you want to export as images.";
    if (tool.id === "rotate-pages") return "Choose the PDF whose pages you want to rotate.";
    if (tool.id === "delete-pages") return "Choose the PDF you want to remove pages from.";
    if (tool.id === "extract-pages") return "Choose the PDF you want to extract pages from.";
    if (tool.id === "reorder-pages") return "Choose the PDF whose pages you want to reorder.";
    if (tool.id === "insert-blank-page") return "Choose the PDF where you want to insert blank pages.";
    return "Choose the files for this demo workflow.";
  }
  if (tool.id === "merge") return "Confirm the merge order.";
  if (tool.id === "split") return "Choose a page range or split every page.";
  if (tool.id === "image-to-pdf") return "Choose page size, orientation, and margins.";
  if (tool.id === "pdf-to-image") return "Choose image format, resolution, and pages.";
  if (tool.id === "rotate-pages") return "Select pages and choose the rotation angle.";
  if (tool.id === "delete-pages") return "Select the pages you want to delete.";
  if (tool.id === "extract-pages") return "Select the pages you want to extract.";
  if (tool.id === "reorder-pages") return "Arrange pages in your preferred order.";
  if (tool.id === "insert-blank-page") return "Choose where to insert blank pages, how many, and the page size.";
  return `Set up your ${tool.name.toLowerCase()} preview.`;
}

const PAGE_TOOLS = new Set(["rotate-pages", "delete-pages", "extract-pages", "reorder-pages", "insert-blank-page"]);
const REAL_TOOLS = new Set(["merge", "split", "image-to-pdf", "pdf-to-image", ...PAGE_TOOLS]);

function pagePickerForTool(state, toolId) {
  if (!PAGE_TOOLS.has(toolId)) return "";
  if (toolId === "reorder-pages") return renderPagePicker(state, { mode: "reorder" });
  if (toolId === "insert-blank-page") {
    return (state.blankPosition ?? "end") === "before"
      ? renderPagePicker(state, { mode: "single" })
      : "";
  }
  return renderPagePicker(state, { mode: "multi" });
}

export function isWorkflowActionDisabled(state) {
  if (state.toolBusy) return true;
  const files = state.files ?? [];
  const readyFiles = files.filter((file) => !file.status || file.status === "ready");
  if (state.step === 1) {
    if (state.activeTool === "merge") return readyFiles.length < 2;
    return readyFiles.length === 0;
  }
  if (!readyFiles.length) return true;

  if (state.activeTool === "merge") return readyFiles.length < 2;
  if (state.activeTool === "image-to-pdf") return readyFiles.length === 0;
  if (state.activeTool === "split" && (state.splitMode ?? "range") === "every") {
    return readyFiles[0].pages < 1;
  }
  if (state.activeTool === "reorder-pages") {
    return readyFiles[0].pages < 1 || !(state.reorderOrder?.length ?? readyFiles[0].pages);
  }
  if (state.activeTool === "insert-blank-page") return false;

  const validation = pageRangeForState(state);
  return Boolean(validation.error) || validation.pages.length === 0;
}

export function toolScreen(state) {
  const tool = activeTool(state);
  const step = state.step;
  const realTool = REAL_TOOLS.has(tool.id);
  const singlePdf = tool.id === "split" || tool.id === "pdf-to-image" || PAGE_TOOLS.has(tool.id);
  const addLabel = tool.id === "merge" ? "Add PDFs"
    : singlePdf ? "Choose PDF"
      : tool.id === "image-to-pdf" ? "Add images"
        : "Add more";
  const emptyTitle = tool.id === "image-to-pdf" ? "No images added yet" : "No PDFs added yet";
  const emptyCopy = tool.id === "image-to-pdf"
    ? "Your images are processed locally and never uploaded."
    : "Your files are processed locally and never uploaded.";
  const sideStep2Copy = tool.id === "pdf-to-image"
    ? "Everything runs in your browser with PDF.js."
    : "Everything runs in your browser with pdf-lib.";
  const passwordPrompt = state.pdfPasswordRequired ? `<div class="modal-backdrop"><form class="dialog" data-viewer-password-form role="dialog" aria-modal="true" aria-labelledby="pdf-password-title">
    <h2 id="pdf-password-title">Password required</h2>
    <p>This PDF is protected. Enter its password to open it.</p>
    <label class="field"><span>Password</span><input name="password" type="password" class="text-input" autocomplete="current-password" autofocus></label>
    ${state.pdfPasswordError ? `<p style="color:var(--danger);margin:0 0 12px">${escapeHtml(state.pdfPasswordError)}</p>` : ""}
    <div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" type="button" data-action="cancel-password">Cancel</button><button class="button button-primary" type="submit">Unlock PDF</button></div>
  </form></div>` : "";
  return `<section class="tool-flow screen-enter">
    <button class="back-link" type="button" data-action="back-workflow">${icon("back")} All tools</button>
    <h1 class="page-heading">${escapeHtml(tool.name)}</h1>${stepper(state)}
    <div class="flow-layout">
      <div class="panel flow-main">
        <h2 class="flow-title">${step === 1 ? (singlePdf ? "Choose a PDF" : "Add files") : "Options"}</h2>
        <p class="muted">${stepCopy(tool, step)}</p>
        ${step === 1 ? `<div class="panel" style="padding:0 12px;margin:17px 0">
            ${state.files.length === 0 && realTool
              ? `<div class="empty-state" style="border:0;padding:24px 10px"><strong>${emptyTitle}</strong><p>${emptyCopy}</p></div>`
              : fileRows(state)}
          </div>
          <button class="button button-secondary" type="button" data-action="add-file" ${state.toolBusy ? "disabled" : ""}>${icon("plus")}${state.toolBusy ? "Reading files…" : addLabel}</button>`
          : `${pagePickerForTool(state, tool.id)}${state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}`}
        ${state.toolError ? `<p class="muted" style="color:var(--danger);margin:12px 0 0">${escapeHtml(state.toolError)}</p>` : ""}
        <div class="flow-actions">
          <button class="button button-quiet" type="button" data-action="${step === 1 ? "back-workflow" : "previous-step"}">${step === 1 ? "Cancel" : "Back"}</button>
          <button class="button button-primary" type="button" data-action="${step === 1 ? "next-step" : "start-processing"}" ${isWorkflowActionDisabled(state) ? "disabled" : ""}>${step === 1 ? "Continue" : (realTool ? "Create files" : "Create preview")}${icon("arrow", "", 17)}</button>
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
                    : "Preparing your preview";
  const copy = real
    ? "Processing happens locally on this device. Keep this tab open."
    : `This demo is simulating the ${escapeHtml(tool.name.toLowerCase())} workflow.`;
  return `<section class="result-card panel screen-enter">
    <span class="drop-icon">${icon(tool.id === "split" ? "split" : tool.id === "merge" ? "merge" : tool.id === "image-to-pdf" || tool.id === "pdf-to-image" ? "image" : "file", "", 25)}</span>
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
  if (result.kind === "pdf-to-image") {
    return `${result.pageCount} ${result.format} image${result.pageCount === 1 ? "" : "s"}${result.multiFile ? " in ZIP" : ""}`;
  }
  if (result.multiFile) return `${result.outputs.length} PDFs · ${pages} in total`;
  return `1 PDF · ${pages}`;
}

export function resultScreen(state) {
  const result = state.result;
  const real = Boolean(result?.bytes);
  const title = !real ? "Your preview is ready"
    : result.kind === "merge" ? "Your merged PDF is ready"
      : result.kind === "image-to-pdf" ? "Your PDF is ready"
        : result.kind === "pdf-to-image" ? (result.multiFile ? "Your images are ready" : "Your image is ready")
          : result.kind === "split" ? "Your split files are ready"
            : "Your updated PDF is ready";
  const subtitle = !real ? "This is a fake success result. No PDF was changed."
    : result.kind === "merge" ? "Pages were copied in file order."
      : result.kind === "image-to-pdf" ? "Images were combined into a PDF locally."
        : result.kind === "pdf-to-image" ? "Pages were rendered locally to images."
          : result.kind === "split" ? "The requested pages were saved as new PDFs."
            : "Your PDF pages were updated locally.";
  const name = real ? result.name : state.outputName;
  const meta = real ? `${formatFileSize(result.size)} · ${realResultMeta(result)}` : "2.4 MB → 1.6 MB · Preview result";
  const scaleNote = real && result.clampedPages?.length
    ? `<div class="panel" style="padding:12px 14px;margin:0 auto 18px;max-width:560px;text-align:left">
        <strong>Scale adjusted for memory safety</strong>
        <p class="muted" style="margin:6px 0 0">Page${result.clampedPages.length === 1 ? "" : "s"} ${escapeHtml(result.clampedPages.join(", "))} exceeded 16 million pixels at the requested resolution, so the scale was lowered automatically.</p>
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
    ${scaleNote}${failures}${outputs}
    <div class="result-actions">
      <button class="button button-primary" type="button" data-action="save-result">${icon("file")}Save</button>
      ${real ? "" : `<button class="button button-secondary" type="button" data-action="share-result">${icon("arrow")}Share</button>`}
      ${real && !result.multiFile && result.kind !== "pdf-to-image" ? `<button class="button button-secondary" type="button" data-action="open-editor">${icon("pen")}Open in Editor</button>` : ""}
      <button class="button button-quiet" type="button" data-action="do-another">Do another</button>
    </div>
  </section>`;
}
