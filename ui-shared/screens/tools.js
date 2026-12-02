import { tools } from "../app-state.js";
import { toolGroups } from "../tools.js";
import { icon } from "../icons.js";
import { formatFileSize } from "../format.js";
import { activeTool, escapeHtml, renderIconButton, toolIcon } from "../components.js";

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
    <small class="muted">Pages are combined in this order. File order cannot be changed in v1.</small>
  </div>`;
}

function splitOptions(state) {
  const mode = state.splitMode ?? "range";
  return `<div class="field"><span class="field-title">Split into</span>
      <div class="choice-row">
        <button class="choice" type="button" data-setting="splitMode:range" aria-pressed="${mode === "range"}">Page ranges</button>
        <button class="choice" type="button" data-setting="splitMode:every" aria-pressed="${mode === "every"}">Every page</button>
      </div>
    </div>
    ${mode === "range"
      ? `<div class="field"><label for="page-range">Page range</label><input id="page-range" class="text-input" value="${escapeHtml(state.pageRange ?? "1-3")}" data-input="page-range" placeholder="e.g. 1-3, 5, 7-9"><small class="muted">Each comma-separated range becomes its own PDF.</small></div>`
      : `<p class="muted">Each page becomes its own PDF. Multiple files are saved together as a ZIP.</p>`}`;
}

export function workflowOptions(state) {
  const id = activeTool(state).id;
  if (id === "merge") return mergeOptions(state);
  if (id === "split") return splitOptions(state);
  if (id === "compress") {
    return `<div class="field"><span class="field-title">Compression level</span><div class="choice-row">${["Low", "Medium", "High"].map((value) => `<button type="button" class="choice" data-choice="${value}" aria-pressed="${(state.compression ?? "Medium") === value}">${value}</button>`).join("")}</div><small class="muted">Higher compression makes smaller files.</small></div>`;
  }
  if (["extract-pages", "delete-pages", "rotate-pages"].includes(id)) {
    return `<div class="field"><label for="page-range">Page range</label><input id="page-range" class="text-input" value="${escapeHtml(state.pageRange ?? "1-3")}" data-input="page-range" placeholder="e.g. 1-3, 5"></div>`;
  }
  if (["pdf-to-image", "image-to-pdf"].includes(id)) {
    return `<div class="field"><label for="output-format">Output format</label><select id="output-format" data-change="format"><option>PNG</option><option>JPEG</option></select></div>
      <div class="field"><label for="quality">Image quality <span class="mono">${state.quality ?? 85}%</span></label><input id="quality" type="range" min="10" max="100" value="${state.quality ?? 85}" data-input="quality"></div>
      <div class="field"><label for="page-size">Page size</label><select id="page-size"><option>Original</option><option>A4</option><option>Letter</option></select></div>`;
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
  return state.files.map((file, index) => {
    const failed = file.status && file.status !== "ready";
    const meta = failed
      ? `${file.size} · ${file.error}`
      : `${file.size} · ${file.pages} page${file.pages === 1 ? "" : "s"}`;
    return `<div class="file-row">${icon("file", "muted")}
      <span class="file-row-copy"><strong>${escapeHtml(file.name)}</strong><small${failed ? ' style="color:var(--danger)"' : ""}>${escapeHtml(meta)}</small></span>
      ${failed
        ? `<span class="badge" style="background:rgba(255,107,107,.12);color:var(--danger)">${file.status === "encrypted" ? "Unsupported" : "Skipped"}</span>`
        : `<span class="muted" aria-label="Drag handle">${icon("drag")}</span>`}
      ${renderIconButton(`remove-file:${index}`, "Remove file", "close")}
    </div>`;
  }).join("");
}

function stepCopy(tool, step) {
  if (step === 1) {
    if (tool.id === "merge") return "Add two or more PDFs. They are merged in the order shown.";
    if (tool.id === "split") return "Choose the PDF you want to split.";
    return "Choose the files for this demo workflow.";
  }
  if (tool.id === "merge") return "Confirm the merge order.";
  if (tool.id === "split") return "Choose a page range or split every page.";
  return `Set up your ${tool.name.toLowerCase()} preview.`;
}

export function toolScreen(state) {
  const tool = activeTool(state);
  const step = state.step;
  const realTool = tool.id === "merge" || tool.id === "split";
  const addLabel = tool.id === "merge" ? "Add PDFs" : tool.id === "split" ? "Choose PDF" : "Add more";
  return `<section class="tool-flow screen-enter">
    <button class="back-link" type="button" data-action="back-workflow">${icon("back")} All tools</button>
    <h1 class="page-heading">${escapeHtml(tool.name)}</h1>${stepper(state)}
    <div class="flow-layout">
      <div class="panel flow-main">
        <h2 class="flow-title">${step === 1 ? (tool.id === "split" ? "Choose a PDF" : "Add files") : "Options"}</h2>
        <p class="muted">${stepCopy(tool, step)}</p>
        ${step === 1 ? `<div class="panel" style="padding:0 12px;margin:17px 0">
            ${state.files.length === 0 && realTool
              ? `<div class="empty-state" style="border:0;padding:24px 10px"><strong>No PDFs added yet</strong><p>Your files are processed locally and never uploaded.</p></div>`
              : fileRows(state)}
          </div>
          <button class="button button-secondary" type="button" data-action="add-file" ${state.toolBusy ? "disabled" : ""}>${icon("plus")}${state.toolBusy ? "Reading files…" : addLabel}</button>`
          : state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}
        ${state.toolError ? `<p class="muted" style="color:var(--danger);margin:12px 0 0">${escapeHtml(state.toolError)}</p>` : ""}
        <div class="flow-actions">
          <button class="button button-quiet" type="button" data-action="${step === 1 ? "back-workflow" : "previous-step"}">${step === 1 ? "Cancel" : "Back"}</button>
          <button class="button button-primary" type="button" data-action="${step === 1 ? "next-step" : "start-processing"}">${step === 1 ? "Continue" : (realTool ? "Create files" : "Create preview")}${icon("arrow", "", 17)}</button>
        </div>
      </div>
      ${state.layout === "desktop" ? `<aside class="panel flow-side">${step === 1
        ? `<h2 class="flow-title">Step 1</h2><p class="muted">${realTool ? "PDFs are processed locally on this device. Nothing is uploaded." : "Your sample files are only shown in this prototype. Nothing is uploaded."}</p>`
        : `<h2 class="flow-title">Step 2</h2><p class="muted">${realTool ? "Everything runs in your browser with pdf-lib." : "Options are for preview only. No PDF processing will run."}</p>${workflowOptions(state)}`}</aside>` : ""}
    </div>
  </section>`;
}

export function processingScreen(state) {
  const tool = activeTool(state);
  const real = tool.id === "merge" || tool.id === "split";
  const title = real
    ? (tool.id === "merge" ? "Merging your PDFs" : "Splitting your PDF")
    : "Preparing your preview";
  const copy = real
    ? "Processing happens locally on this device. Keep this tab open."
    : `This demo is simulating the ${escapeHtml(tool.name.toLowerCase())} workflow.`;
  return `<section class="result-card panel screen-enter">
    <span class="drop-icon">${icon(tool.id === "split" ? "split" : tool.id === "merge" ? "merge" : "compress", "", 25)}</span>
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
  if (result.multiFile) return `${result.outputs.length} PDFs · ${pages} in total`;
  return `1 PDF · ${pages}`;
}

export function resultScreen(state) {
  const result = state.result;
  const real = Boolean(result?.bytes);
  const tool = activeTool(state);
  const title = real
    ? (result.kind === "merge" ? "Your merged PDF is ready" : "Your split files are ready")
    : "Your preview is ready";
  const name = real ? result.name : state.outputName;
  const meta = real ? `${formatFileSize(result.size)} · ${realResultMeta(result)}` : "2.4 MB → 1.6 MB · Preview result";
  const failures = real && result.failures?.length
    ? `<div class="panel" style="padding:12px 14px;margin:0 auto 18px;max-width:560px;text-align:left">
        <strong>Skipped files</strong>
        <ul class="muted" style="margin:8px 0 0;padding-left:18px">${result.failures.map((failure) => `<li>${escapeHtml(failure.name)} — ${escapeHtml(failure.message)}</li>`).join("")}</ul>
      </div>`
    : "";
  const outputs = real && result.kind === "split" && result.outputs.length > 1
    ? `<div class="panel" style="padding:12px 14px;margin:0 auto 18px;max-width:560px;text-align:left">
        <strong>${result.outputs.length} PDFs inside the ZIP</strong>
        <ul class="muted" style="margin:8px 0 0;padding-left:18px">${result.outputs.slice(0, 6).map((output) => `<li>${escapeHtml(output.name)} <span class="mono">· ${formatFileSize(output.size)}</span></li>`).join("")}${result.outputs.length > 6 ? `<li>…and ${result.outputs.length - 6} more</li>` : ""}</ul>
      </div>`
    : "";
  return `<section class="result-card panel screen-enter">
    <span class="result-check">${icon("check", "", 30)}</span>
    <p class="eyebrow">${real ? "Done" : "Demo complete"}</p><h1 class="page-heading" style="font-size:27px;margin:0">${title}</h1>
    ${stepper(state)}<p class="muted">${real ? (tool.id === "merge" ? "Pages were copied in file order." : "The requested pages were saved as new PDFs.") : "This is a fake success result. No PDF was changed."}</p>
    <div class="result-file">${icon("file", "tint-orange")}<span class="file-row-copy"><strong>${escapeHtml(name)}</strong><small>${meta}</small></span></div>
    ${failures}${outputs}
    <div class="result-actions">
      <button class="button button-primary" type="button" data-action="save-result">${icon("file")}Save</button>
      ${real ? "" : `<button class="button button-secondary" type="button" data-action="share-result">${icon("arrow")}Share</button>`}
      ${real && !result.multiFile ? `<button class="button button-secondary" type="button" data-action="open-editor">${icon("pen")}Open in Editor</button>` : ""}
      <button class="button button-quiet" type="button" data-action="do-another">Do another</button>
    </div>
  </section>`;
}
