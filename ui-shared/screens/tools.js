import { tools } from "../app-state.js";
import { toolGroups } from "../tools.js";
import { icon } from "../icons.js";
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

export function workflowOptions(state) {
  const id = activeTool(state).id;
  if (id === "compress") {
    return `<div class="field"><span class="field-title">Compression level</span><div class="choice-row">${["Low", "Medium", "High"].map((value) => `<button type="button" class="choice" data-choice="${value}" aria-pressed="${(state.compression ?? "Medium") === value}">${value}</button>`).join("")}</div><small class="muted">Higher compression makes smaller files.</small></div>`;
  }
  if (["split", "extract-pages", "delete-pages", "rotate-pages"].includes(id)) {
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
  return state.files.map((file, index) => `<div class="file-row">${icon("file", "muted")}
    <span class="file-row-copy"><strong>${escapeHtml(file.name)}</strong><small>${escapeHtml(file.size)} · ${file.pages} pages</small></span>
    <span class="muted" aria-label="Drag handle">${icon("drag")}</span>
    ${renderIconButton(`remove-file:${index}`, "Remove file", "close")}
  </div>`).join("");
}

export function toolScreen(state) {
  const tool = activeTool(state);
  const step = state.step;
  return `<section class="tool-flow screen-enter">
    <button class="back-link" type="button" data-action="back-workflow">${icon("back")} All tools</button>
    <h1 class="page-heading">${escapeHtml(tool.name)}</h1>${stepper(state)}
    <div class="flow-layout">
      <div class="panel flow-main">
        <h2 class="flow-title">${step === 1 ? "Add files" : "Options"}</h2>
        <p class="muted">${step === 1 ? "Choose the files for this demo workflow." : `Set up your ${escapeHtml(tool.name.toLowerCase())} preview.`}</p>
        ${step === 1 ? `<div class="panel" style="padding:0 12px;margin:17px 0">${fileRows(state)}</div>
          <button class="button button-secondary" type="button" data-action="add-file">${icon("plus")}Add more</button>`
          : state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions(state)}</div>` : ""}
        <div class="flow-actions">
          <button class="button button-quiet" type="button" data-action="${step === 1 ? "back-workflow" : "previous-step"}">${step === 1 ? "Cancel" : "Back"}</button>
          <button class="button button-primary" type="button" data-action="${step === 1 ? "next-step" : "start-processing"}">${step === 1 ? "Continue" : "Create preview"}${icon("arrow", "", 17)}</button>
        </div>
      </div>
      ${state.layout === "desktop" ? `<aside class="panel flow-side">${step === 1 ? `<h2 class="flow-title">Step 1</h2><p class="muted">Your sample files are only shown in this prototype. Nothing is uploaded.</p>` : `<h2 class="flow-title">Step 2</h2><p class="muted">Options are for preview only. No PDF processing will run.</p>${workflowOptions(state)}`}</aside>` : ""}
    </div>
  </section>`;
}

export function processingScreen(state) {
  return `<section class="result-card panel screen-enter">
    <span class="drop-icon">${icon("compress", "", 25)}</span>
    <h1 class="page-heading" style="font-size:25px;margin:10px 0">Preparing your preview</h1>
    <p class="muted">This demo is simulating the ${escapeHtml(activeTool(state).name.toLowerCase())} workflow.</p>
    <div class="processing"><div class="progress-track"><div class="progress-fill" style="width:${state.progress ?? 0}%"></div></div><p class="mono">${state.progress ?? 0}%</p></div>
    <button class="button button-secondary" type="button" data-action="cancel-processing">Cancel</button>
  </section>`;
}

export function resultScreen(state) {
  return `<section class="result-card panel screen-enter">
    <span class="result-check">${icon("check", "", 30)}</span>
    <p class="eyebrow">Demo complete</p><h1 class="page-heading" style="font-size:27px;margin:0">Your preview is ready</h1>
    ${stepper(state)}<p class="muted">This is a fake success result. No PDF was changed.</p>
    <div class="result-file">${icon("file", "tint-orange")}<span class="file-row-copy"><strong>${escapeHtml(state.outputName)}</strong><small>2.4 MB → 1.6 MB · Preview result</small></span></div>
    <div class="result-actions">
      <button class="button button-primary" type="button" data-action="save-result">${icon("file")}Save</button>
      <button class="button button-secondary" type="button" data-action="share-result">${icon("arrow")}Share</button>
      <button class="button button-secondary" type="button" data-action="open-editor">${icon("pen")}Open in Editor</button>
      <button class="button button-quiet" type="button" data-action="do-another">Do another</button>
    </div>
  </section>`;
}
