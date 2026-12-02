import { advanceWorkflow, createInitialState, isDeveloperMode, layoutForWidth, openTool, tools } from "./app-state.js";
import { icon } from "./icons.js";
import { capturePhoto, openFile, saveFile, shareFile } from "../platform/platform.js";
import { storage } from "./storage.js";
import { toolGroups } from "./tools.js";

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
  processing: false
});

const filters = [
  ["all", "All"], ["organize", "Organize"], ["convert", "Convert"],
  ["optimize", "Optimize"], ["edit", "Edit"], ["sign", "Sign and Fill"],
  ["security", "Security"], ["scan", "Scan"]
];
const quickActions = ["merge", "split", "compress", "image-to-pdf", "fill-form", "pdf-to-image"];
const tintClass = (tint) => `tint-${tint}`;
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const getTool = (id) => tools.find((tool) => tool.id === id);
const activeTool = () => getTool(state.activeTool) ?? getTool("compress");

function showToast(message) {
  state.toast = message;
  render();
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => {
    state.toast = "";
    render();
  }, 3000);
}

function renderIconButton(action, label, iconName, extra = "") {
  return `<button class="icon-button ${extra}" type="button" data-action="${action}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${icon(iconName)}</button>`;
}

function toolIcon(tool, size = 20) {
  const iconName = tool.group === "organize" ? "merge"
    : tool.group === "optimize" ? "compress"
      : tool.group.startsWith("convert") ? "image"
        : tool.group === "edit" ? "pen"
          : tool.group === "sign" ? "pen"
            : tool.group === "security" ? "lock"
              : tool.group === "scan" ? "scan" : "file";
  return `<span class="icon-tile ${tintClass(tool.tint)}">${icon(iconName, "", size)}</span>`;
}

function sidebar() {
  const entries = [
    ["home", "Home", "home"], ["tools", "All tools", "grid"],
    ["files", "My files", "file"], ["settings", "Settings", "settings"]
  ];
  return `<aside class="sidebar">
    <div class="brand"><span class="brand-mark">${icon("file")}</span><span class="brand-name">PDF CELER</span></div>
    <nav class="nav-list" aria-label="Main navigation">
      ${entries.map(([screen, label, iconName]) => `<button class="nav-item" type="button" data-screen="${screen}" ${state.screen === screen ? 'aria-current="page"' : ""}>${icon(iconName)}<span class="nav-item-label">${label}</span></button>`).join("")}
    </nav>
    <p class="sidebar-caption">Your documents stay on this device.<br><br><span class="offline-badge">${icon("cloud", "", 15)} Works offline</span></p>
  </aside>`;
}

function topbar() {
  const isDesktop = state.layout === "desktop";
  const title = ({
    home: "Home", tools: "All tools", settings: "Settings", files: "My files",
    viewer: state.fileName, editor: state.fileName, pages: "Manage pages",
    scan: "Scan document", onboarding: "Welcome to PDF Celer",
    tool: activeTool().name, processing: activeTool().name, result: "All done"
  })[state.screen] ?? "PDF Celer";
  const brand = `<div class="brand"><span class="brand-mark">${icon("file")}</span><span>PDF CELER</span></div>`;
  const search = isDesktop || state.screen === "tools"
    ? `<label class="search-box topbar-search">${icon("search")}<input type="search" data-input="global-search" placeholder="Search tools" value="${escapeHtml(state.search)}" aria-label="Search tools">${isDesktop ? '<span class="key-hint">Ctrl K</span>' : ""}</label>`
    : "";
  const sidebarToggle = isDesktop
    ? `<button class="icon-button collapse-sidebar" type="button" data-action="collapse-sidebar" aria-label="Collapse sidebar" title="Collapse sidebar">${icon("panel-left")}</button>`
    : `<div class="mobile-brand">${brand}</div>`;
  const screenTitle = !isDesktop && state.screen === "tools"
    ? ""
    : `<div class="topbar-title">${escapeHtml(title)}${state.screen === "editor" && state.editorChanged ? '<span style="color:var(--accent)"> ●</span>' : ""}</div>`;
  const openButton = isDesktop
    ? `<button class="button ${state.screen === "viewer" ? "button-secondary" : "button-primary"} desktop-open" type="button" data-action="open-file">${icon("plus")}<span class="button-label">Open File</span></button>`
    : "";
  return `<header class="topbar ${state.screen === "tools" ? "screen-tools" : ""}">
    ${sidebarToggle}${screenTitle}
    ${search}
    <div class="topbar-actions">
      ${renderIconButton("theme", state.theme === "dark" ? "Switch to light theme" : "Switch to dark theme", state.theme === "dark" ? "sun" : "moon")}
      ${openButton}
      ${state.screen === "viewer" ? `<button class="button button-primary" type="button" data-screen="editor">${icon("pen")}<span class="button-label">Edit</span></button>` : ""}
      ${state.screen === "editor" ? `<button class="button button-primary" type="button" data-action="save-editor">${icon("check")}<span class="button-label">Save</span></button>` : ""}
    </div>
  </header>`;
}

function mobileNavigation() {
  if (state.layout !== "mobile") return "";
  const entries = [["home", "Home", "home"], ["tools", "Tools", "grid"], ["files", "Files", "file"], ["settings", "Settings", "settings"]];
  const current = ["viewer", "editor", "pages", "tool", "processing", "result", "scan"].includes(state.screen) ? "" : state.screen;
  const mobileActions = state.screen === "viewer" ? "" : `
    <button class="mobile-plus" type="button" data-action="toggle-plus" aria-label="Open, create, or scan">${icon(state.plusMenu ? "close" : "plus")}</button>
    <div class="mobile-plus-menu" ${state.plusMenu ? "" : "hidden"}>
      <button class="button button-secondary" type="button" data-action="open-file">${icon("file")} Open file</button>
      <button class="button button-secondary" type="button" data-action="create-new">${icon("plus")} Create new</button>
      <button class="button button-secondary" type="button" data-action="start-scan">${icon("scan")} Scan document</button>
    </div>`;
  return `<nav class="mobile-nav" aria-label="Main navigation">${entries.map(([screen, label, iconName]) => `<button type="button" data-screen="${screen}" ${current === screen ? 'aria-current="page"' : ""}>${icon(iconName)}<span>${label}</span></button>`).join("")}</nav>
    ${mobileActions}`;
}

function homeScreen() {
  const quick = quickActions.map((id) => {
    const tool = getTool(id);
    return `<button type="button" class="quick-tile" data-tool="${tool.id}">${toolIcon(tool, 18)}<span>${tool.name}</span></button>`;
  }).join("");
  return `<section class="screen-enter">
    <p class="eyebrow">Good to see you</p>
    <h1 class="page-heading">What do you want to do${state.layout === "desktop" ? "<br>" : " "}with your PDF?</h1>
    <div class="drop-zone" data-drop-zone>
      <span class="drop-icon">${icon("file", "", 28)}</span>
      <p class="drop-title">${state.layout === "desktop" ? "Drop a PDF here or browse" : "Open a PDF to get started"}</p>
      ${state.layout === "desktop" ? '<p class="muted">Your files stay private and on this device.</p>' : ""}
      <div class="drop-actions">
        <button class="button button-primary" type="button" data-action="open-file">${icon("plus")}Open File</button>
        <button class="button button-secondary" type="button" data-action="create-new">Create New</button>
        <button class="button button-secondary" type="button" data-action="start-scan">${icon("scan")}Scan Document</button>
      </div>
    </div>
    <div class="section-header"><h2 class="section-title">Quick actions</h2><button class="button button-quiet" type="button" data-screen="tools">All tools ${icon("arrow", "", 16)}</button></div>
    <div class="quick-grid">${quick}</div>
    <div class="section-header"><h2 class="section-title">Recent files</h2>${state.recent ? '<button class="button button-quiet" type="button" data-action="clear-recent">Clear all</button>' : ""}</div>
    ${state.recent ? `<div class="recent-grid">${recentCard()}</div>` : `<div class="empty-state"><span class="empty-illustration">${icon("clock", "", 25)}</span><strong>No recent files</strong><p>Files you open will show up here.</p><button class="button button-secondary" type="button" data-action="open-file">Open a file</button></div>`}
    <footer class="privacy-line">Works offline. Your files never leave your device.</footer>
  </section>`;
}

function recentCard() {
  return `<div class="recent-card">
    <button class="recent-open" type="button" data-screen="viewer" aria-label="Open Quarterly report PDF">
      <span class="page-thumb"><span class="page-paper"></span><span class="page-count">1 / 12</span></span>
      <span class="recent-card-copy"><span class="recent-name">${escapeHtml(state.fileName)}</span>
      <span class="recent-meta"><span>12 pages</span><span class="meta-dot">·</span><span>2.4 MB</span><span class="meta-dot">·</span><span>Today</span>
      <span class="local-tag">${icon("lock", "", 12)} Local</span></span></span>
    </button>
    <span class="recent-menu">${renderIconButton("recent-menu", "File actions", "more")}</span>
  </div>`;
}

function toolCard(tool) {
  const badge = tool.status === "soon" ? '<span class="badge badge-soon">Soon</span>'
    : tool.status === "basic" ? '<span class="badge">Basic</span>' : "";
  return `<button type="button" class="tool-card" data-tool="${tool.id}" ${tool.status === "soon" ? "disabled" : ""} aria-label="${escapeHtml(tool.name)}${tool.status === "soon" ? ", coming soon" : ""}">
    ${toolIcon(tool)}
    <span class="tool-card-copy"><span class="tool-name">${escapeHtml(tool.name)}</span><span class="tool-description">${escapeHtml(tool.description)}</span></span>
    ${badge}${icon("chevron", "tool-arrow", 17)}
  </button>`;
}

function isFiltered(tool) {
  const query = state.search.trim().toLowerCase();
  const matchesQuery = !query || `${tool.name} ${tool.description}`.toLowerCase().includes(query);
  const matchesFilter = state.filter === "all" ||
    (state.filter === "convert" ? tool.group.startsWith("convert")
      : state.filter === "sign" ? tool.group === "sign"
        : state.filter === "edit" ? tool.group === "edit"
          : tool.group === state.filter);
  return matchesQuery && matchesFilter;
}

function toolsScreen() {
  const visible = tools.filter(isFiltered);
  const groups = toolGroups.filter((group) => visible.some((tool) => tool.group === group.id));
  return `<section class="screen-enter">
    <p class="eyebrow">Everything you need in one place</p><h1 class="page-heading">All tools</h1>
    <div class="tool-status"><span class="offline-badge">${icon("cloud", "", 15)} Offline</span></div>
    <div class="filter-row" role="group" aria-label="Filter tools">${filters.map(([id, label]) => `<button class="filter-chip" type="button" data-filter="${id}" aria-pressed="${state.filter === id}">${label}</button>`).join("")}</div>
    ${groups.length ? groups.map((group) => `<section class="tool-group"><h2 class="section-title">${group.name}</h2><div class="tool-grid">${visible.filter((tool) => tool.group === group.id).map(toolCard).join("")}</div></section>`).join("") : `<div class="no-results"><span class="empty-illustration">${icon("search", "", 24)}</span><strong>No tool found</strong><p>Try a different name or category.</p><button class="button button-secondary" type="button" data-action="clear-search">Clear search</button></div>`}
  </section>`;
}

function stepper() {
  return `<div class="stepper" aria-label="Step ${state.step} of 3">
    ${["Add files", "Options", "Result"].map((label, index) => {
      const step = index + 1;
      return `${index ? '<span class="step-line"></span>' : ""}<div class="step-node ${step === state.step ? "active" : ""} ${step < state.step ? "done" : ""}"><span class="step-number">${step < state.step ? icon("check", "", 14) : step}</span><span>${label}</span></div>`;
    }).join("")}
  </div>`;
}

function workflowOptions() {
  const id = activeTool().id;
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

function fileRows() {
  return state.files.map((file, index) => `<div class="file-row">${icon("file", "muted")}
    <span class="file-row-copy"><strong>${escapeHtml(file.name)}</strong><small>${escapeHtml(file.size)} · ${file.pages} pages</small></span>
    <span class="muted" aria-label="Drag handle">${icon("drag")}</span>
    ${renderIconButton(`remove-file:${index}`, "Remove file", "close")}
  </div>`).join("");
}

function toolScreen() {
  const tool = activeTool();
  const step = state.step;
  return `<section class="tool-flow screen-enter">
    <button class="back-link" type="button" data-action="back-workflow">${icon("back")} All tools</button>
    <h1 class="page-heading">${escapeHtml(tool.name)}</h1>${stepper()}
    <div class="flow-layout">
      <div class="panel flow-main">
        <h2 class="flow-title">${step === 1 ? "Add files" : "Options"}</h2>
        <p class="muted">${step === 1 ? "Choose the files for this demo workflow." : `Set up your ${escapeHtml(tool.name.toLowerCase())} preview.`}</p>
        ${step === 1 ? `<div class="panel" style="padding:0 12px;margin:17px 0">${fileRows()}</div>
          <button class="button button-secondary" type="button" data-action="add-file">${icon("plus")}Add more</button>`
          : state.layout === "mobile" ? `<div class="flow-side-mobile">${workflowOptions()}</div>` : ""}
        <div class="flow-actions">
          <button class="button button-quiet" type="button" data-action="${step === 1 ? "back-workflow" : "previous-step"}">${step === 1 ? "Cancel" : "Back"}</button>
          <button class="button button-primary" type="button" data-action="${step === 1 ? "next-step" : "start-processing"}">${step === 1 ? "Continue" : "Create preview"}${icon("arrow", "", 17)}</button>
        </div>
      </div>
      ${state.layout === "desktop" ? `<aside class="panel flow-side">${step === 1 ? `<h2 class="flow-title">Step 1</h2><p class="muted">Your sample files are only shown in this prototype. Nothing is uploaded.</p>` : `<h2 class="flow-title">Step 2</h2><p class="muted">Options are for preview only. No PDF processing will run.</p>${workflowOptions()}`}</aside>` : ""}
    </div>
  </section>`;
}

function processingScreen() {
  return `<section class="result-card panel screen-enter">
    <span class="drop-icon">${icon("compress", "", 25)}</span>
    <h1 class="page-heading" style="font-size:25px;margin:10px 0">Preparing your preview</h1>
    <p class="muted">This demo is simulating the ${escapeHtml(activeTool().name.toLowerCase())} workflow.</p>
    <div class="processing"><div class="progress-track"><div class="progress-fill" style="width:${state.progress ?? 0}%"></div></div><p class="mono">${state.progress ?? 0}%</p></div>
    <button class="button button-secondary" type="button" data-action="cancel-processing">Cancel</button>
  </section>`;
}

function resultScreen() {
  return `<section class="result-card panel screen-enter">
    <span class="result-check">${icon("check", "", 30)}</span>
    <p class="eyebrow">Demo complete</p><h1 class="page-heading" style="font-size:27px;margin:0">Your preview is ready</h1>
    ${stepper()}<p class="muted">This is a fake success result. No PDF was changed.</p>
    <div class="result-file">${icon("file", "tint-orange")}<span class="file-row-copy"><strong>${escapeHtml(state.outputName)}</strong><small>2.4 MB → 1.6 MB · Preview result</small></span></div>
    <div class="result-actions">
      <button class="button button-primary" type="button" data-action="save-result">${icon("file")}Save</button>
      <button class="button button-secondary" type="button" data-action="share-result">${icon("arrow")}Share</button>
      <button class="button button-secondary" type="button" data-action="open-editor">${icon("pen")}Open in Editor</button>
      <button class="button button-quiet" type="button" data-action="do-another">Do another</button>
    </div>
  </section>`;
}

function settingsScreen() {
  const choices = (group, values, current) => `<div class="setting-control">${values.map((value) => `<button class="choice" type="button" data-setting="${group}:${value.toLowerCase()}" aria-pressed="${current === value.toLowerCase()}">${value}</button>`).join("")}</div>`;
  const row = (title, description, control) => `<div class="panel setting-card"><div class="setting-copy"><strong>${title}</strong><small>${description}</small></div><div class="setting-control">${control}</div></div>`;
  return `<section class="screen-enter"><p class="eyebrow">Make it yours</p><h1 class="page-heading">Settings</h1><div class="settings-list">
    ${row("Appearance", "Choose how PDF Celer looks.", choices("theme", ["Dark", "Light", "System"], state.theme))}
    ${row("Default save location", "Files are saved on this device.", '<button class="choice" type="button" data-action="show-save-location">On this device</button>')}
    ${row("Default compression", "Used for new compression previews.", choices("compression", ["Low", "Medium", "High"], (state.compression ?? "Medium").toLowerCase()))}
    ${row("Language", "Interface language.", choices("language", ["English", "Tamil"], state.language ?? "english"))}
    ${row("OCR languages", "Language packs are not available in this UI round.", '<button class="choice" type="button" disabled>English · 18 MB · Soon</button><button class="choice" type="button" disabled>Tamil · 22 MB · Soon</button>')}
    ${row("Storage used", "Local demo data only.", '<span class="mono">2.4 MB</span>')}
    ${row("Recent files", "Remove the recent file list.", '<button class="choice" type="button" data-action="clear-recent">Clear recent list</button>')}
    ${row("Privacy", "Works offline. Your files stay on your device.", `<button class="choice" type="button" data-action="privacy">${icon("shield", "", 15)} Privacy Policy</button>`)}
  </div>
  ${state.developerMode ? `<section class="developer-section"><h2 class="section-title">Developer</h2><div class="settings-list">
    ${row("Preview states", "Explore dialogs and app states.", '<button class="choice" type="button" data-action="recover">Recovery</button><button class="choice" type="button" data-action="error-preview">Error preview</button><button class="choice" type="button" data-action="large-file">Large file</button><button class="choice" type="button" data-action="skeleton-preview">Loading skeleton</button>')}
    ${row("Rate app", "Share feedback about this prototype.", '<button class="choice" type="button" data-action="rate-app">Rate PDF Celer</button>')}
    ${row("About", "PDF Celer UI prototype · version 0.1.0", '<button class="choice" type="button" data-screen="onboarding">About and onboarding</button>')}
  </div></section>` : ""}
  </section>`;
}

function viewerScreen() {
  const page = state.page || 1;
  const isDesktop = state.layout === "desktop";
  const desktopHeader = isDesktop ? `<div class="section-header" style="margin-top:0"><div><p class="eyebrow">Viewing locally</p><h1 class="page-heading" style="font-size:22px;margin:0">${escapeHtml(state.fileName)}</h1></div>
    <div class="toolbar"><span class="mono">${page} / 12</span>${renderIconButton("zoom-out", "Zoom out", "search")}<span class="mono">${state.zoom}%</span>${renderIconButton("zoom-in", "Zoom in", "plus")}${renderIconButton("viewer-search", "Search document", "search")}${renderIconButton("bookmarks", "Bookmarks", "file")}<button class="button button-secondary" type="button" data-action="print">${icon("file")}Print</button></div></div>` : "";
  const desktopRail = isDesktop ? `<aside class="panel thumb-rail" aria-label="Page thumbnails">${[1,2,3,4].map((p) => `<button class="thumb-rail-item" type="button" data-page="${p}" aria-current="${page === p ? "page" : "false"}"><span class="page-paper"></span><small>${p}</small></button>`).join("")}</aside>` : "";
  const mobileToolbar = !isDesktop ? `<div class="toolbar viewer-toolbar"><button class="button button-quiet" type="button" data-page="${Math.max(1, page - 1)}">${icon("back")}Pages</button><span class="mono">Page ${page} of 12</span><button class="button button-quiet" type="button" data-page="${Math.min(12, page + 1)}">Next ${icon("arrow", "", 16)}</button></div>` : "";
  return `<section class="screen-enter">
    ${desktopHeader}
    ${state.searchPanel ? `<div class="panel" style="padding:14px;margin-bottom:12px"><label class="search-box">${icon("search")}<input placeholder="Find in document" aria-label="Find in document"><span class="muted">0 results</span></label></div>` : ""}
    ${state.bookmarkPanel ? `<div class="panel" style="padding:14px;margin-bottom:12px"><strong>Bookmarks</strong><p class="muted">No bookmarks in this sample document.</p></div>` : ""}
    <div class="viewer-layout">${desktopRail}
      <div class="desk"><article class="document-page"><h2 class="doc-title">Quarterly report</h2><p class="muted">A sample document preview</p>${Array.from({ length: 10 }, (_, i) => `<div class="doc-line ${i % 3 === 0 ? "short" : ""}"></div>`).join("")}<p class="mono muted" style="margin-top:25px">Page ${page}</p></article></div>
    </div>${mobileToolbar}
  </section>`;
}

function editorScreen() {
  const editTools = ["Select", "Text", "Highlight", "Underline", "Draw", "Shape", "Image", "Signature", "Stamp", "Comment", "Eraser"];
  const desktopRail = state.layout === "desktop" ? `<aside class="panel thumb-rail" aria-label="Editor page thumbnails">${[1,2,3,4].map((p) => `<button class="thumb-rail-item" type="button" data-page="${p}" aria-current="${state.page === p ? "page" : "false"}"><span class="page-paper"></span><small>${p}</small></button>`).join("")}</aside>` : "";
  return `<section class="screen-enter">
    <div class="toolbar" style="justify-content:space-between"><div class="toolbar">${renderIconButton("undo", "Undo", "back")}${renderIconButton("redo", "Redo", "arrow")}<span class="mono">Page ${state.page} / 12</span>${renderIconButton("zoom-out", "Zoom out", "search")}${renderIconButton("zoom-in", "Zoom in", "plus")}</div><button class="button button-secondary" type="button" data-screen="pages">${icon("file")}Pages</button></div>
    <div class="editor-tools" role="toolbar" aria-label="Editor tools">${editTools.map((name) => `<button class="button ${state.editorTool === name ? "button-primary" : "button-secondary"}" type="button" data-editor-tool="${name}">${name}</button>`).join("")}</div>
    <div class="editor-layout">${desktopRail}
      <div class="editor-workspace"><div class="desk"><article class="editor-paper"><h2 class="doc-title">Quarterly report</h2><p>Tap the page to select an object.</p>${Array.from({ length: 8 }, () => '<div class="doc-line"></div>').join("")}<button class="editor-selection" type="button" data-action="select-object">Sample text</button></article></div>
      <aside class="panel editor-properties" ${state.objectSelected ? "" : "hidden"}><h2 class="flow-title">Properties</h2><div class="field"><label for="font">Font</label><select id="font"><option>Inter</option><option>Sora</option></select></div><div class="field"><label for="font-size">Size</label><input id="font-size" type="number" value="14"></div><div class="field"><label for="color">Colour</label><input id="color" type="color" value="#ff6b3d"></div><div class="field"><label for="opacity">Opacity</label><input id="opacity" type="range" min="10" max="100" value="100"></div><button class="button button-danger" type="button" data-action="delete-object">${icon("trash")}Delete object</button></aside></div>
    </div><p class="muted" style="text-align:center">Editor tools are interactive previews only.</p>
  </section>`;
}

function pagesScreen() {
  const count = state.pageCount ?? 12;
  return `<section class="screen-enter"><div class="section-header" style="margin-top:0"><div><p class="eyebrow">${escapeHtml(state.fileName)}</p><h1 class="page-heading" style="font-size:25px;margin:0">Manage pages <span class="muted" style="font:400 14px var(--font-body)">· ${state.selectedPages.length} selected</span></h1></div>
    <button class="button button-secondary" type="button" data-screen="editor">Done</button></div>
    <div class="toolbar">${["Rotate", "Delete", "Extract", "Duplicate", "Insert blank", "Move"].map((action) => `<button class="button button-secondary" type="button" data-page-action="${action}" ${action !== "Insert blank" && !state.selectedPages.length ? "disabled" : ""}>${action}</button>`).join("")}</div>
    <div class="page-grid">${(state.pageOrder ?? Array.from({ length: count }, (_, index) => index + 1)).map((pageId, index) => `<button class="page-card" type="button" data-select-page="${pageId}" data-page-id="${pageId}" draggable="${window.innerWidth >= 700}" aria-pressed="${state.selectedPages.includes(pageId)}"><span class="page-paper"></span><span class="page-index">Page ${index + 1}</span></button>`).join("")}</div>
  </section>`;
}

function scanScreen() {
  const labels = { camera: "Capture your page", crop: "Adjust the crop", filters: "Choose a look" };
  if (state.scanStep === "filters") {
    return `<section class="screen-enter"><p class="eyebrow">Scan · Step 3 of 3</p><h1 class="page-heading">${labels.filters}</h1><div class="scan-frame"><div class="scan-paper"></div></div><div class="choice-row" style="justify-content:center">${["Original", "Clean", "B&W", "Photo"].map((name) => `<button class="choice" data-scan-filter="${name}" aria-pressed="${(state.scanFilter ?? "Original") === name}">${name}</button>`).join("")}</div><div class="toolbar" style="justify-content:space-between;margin-top:18px"><button class="button button-quiet" data-action="scan-back" type="button">Back</button><button class="button button-primary" data-action="scan-export" type="button">Export as PDF ${icon("arrow")}</button></div></section>`;
  }
  return `<section class="screen-enter"><p class="eyebrow">Scan · Step ${state.scanStep === "camera" ? "1" : "2"} of 3</p><h1 class="page-heading">${labels[state.scanStep]}</h1>
    <div class="scan-frame"><div class="scan-paper">${state.scanStep === "crop" ? '<span class="scan-corner"></span><span class="scan-corner"></span><span class="scan-corner"></span><span class="scan-corner"></span>' : ""}</div></div>
    <div class="scan-controls">${renderIconButton("scan-gallery", "Add image", "image")}<button class="shutter" type="button" data-action="${state.scanStep === "camera" ? "capture" : "scan-next"}" aria-label="${state.scanStep === "camera" ? "Capture page" : "Continue"}"></button>${renderIconButton("scan-flash", "Toggle flash", "sun")}</div>
    <div class="toolbar" style="justify-content:space-between;margin-top:20px"><button class="button button-quiet" type="button" data-screen="home">Cancel</button><button class="button button-primary" type="button" data-action="${state.scanStep === "camera" ? "capture" : "scan-next"}">${state.scanStep === "camera" ? "Capture page" : "Continue"} ${icon("arrow", "", 16)}</button></div>
    <p class="muted" style="text-align:center">Camera preview is simulated. Add images is a demo action.</p>
  </section>`;
}

function onboardingScreen() {
  const slides = [
    ["Your files stay yours", "Work with a private, offline-first PDF workspace.", "lock"],
    ["Everything in one place", "Organize, convert, sign, and annotate from one calm workspace.", "tools"],
    ["Ready when you are", "Choose a tool to start. Every workflow in this preview uses sample data.", "check"]
  ];
  const [title, body, graphic] = slides[state.modalStep % slides.length];
  return `<section class="result-card panel screen-enter"><span class="drop-icon">${icon(graphic, "", 28)}</span><p class="eyebrow">Welcome · ${state.modalStep + 1} of 3</p><h1 class="page-heading" style="font-size:26px;margin:4px 0">${title}</h1><p class="muted">${body}</p><div class="stepper" style="justify-content:center">${slides.map((_, i) => `<span class="step-number ${i === state.modalStep ? "active" : ""}">${i + 1}</span>`).join("")}</div><div class="result-actions"><button class="button button-quiet" type="button" data-action="skip-onboarding">Skip</button><button class="button button-primary" type="button" data-action="next-onboarding">${state.modalStep === 2 ? "Get started" : "Next"} ${icon("arrow")}</button></div></section>`;
}

function screenContent() {
  switch (state.screen) {
    case "home": return homeScreen();
    case "tools": return toolsScreen();
    case "tool": return toolScreen();
    case "processing": return processingScreen();
    case "result": return resultScreen();
    case "settings": return settingsScreen();
    case "viewer": return viewerScreen();
    case "editor": return editorScreen();
    case "pages": return pagesScreen();
    case "scan": return scanScreen();
    case "onboarding": return onboardingScreen();
    case "files": return `<section class="screen-enter"><p class="eyebrow">On this device</p><h1 class="page-heading">My files</h1>${state.recent ? `<div class="recent-grid">${recentCard()}</div>` : `<div class="empty-state"><span class="empty-illustration">${icon("file")}</span><strong>No files yet</strong><p>Open a file to see it here.</p><button class="button button-primary" type="button" data-action="open-file">Open a file</button></div>`}</section>`;
    case "error": return `<section class="result-card panel"><span class="drop-icon" style="color:var(--danger)">${icon("close")}</span><h1 class="page-heading" style="font-size:25px">We couldn't complete that</h1><p class="muted">${escapeHtml(state.errorMessage ?? "Something went wrong. Your original file is unchanged.")}</p><div class="result-actions"><button class="button button-primary" type="button" data-action="try-again">Try again</button><button class="button button-quiet" type="button" data-screen="home">Go home</button></div></section>`;
    case "skeleton": return `<section class="screen-enter"><p class="eyebrow">Loading preview</p><h1 class="page-heading">Getting things ready</h1><div class="skeleton" style="height:140px;margin-bottom:16px"></div><div class="skeleton" style="height:24px;width:62%;margin-bottom:10px"></div><div class="skeleton" style="height:18px;width:86%;margin-bottom:10px"></div><div class="skeleton" style="height:18px;width:72%;margin-bottom:22px"></div><button class="button button-secondary" type="button" data-action="finish-skeleton">Continue</button></section>`;
    default: return homeScreen();
  }
}

function modal() {
  if (!state.dialog) return "";
  if (state.dialog === "recent-menu") {
    return `<div class="modal-backdrop" data-action="close-dialog"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">File actions</h2><div class="settings-list"><button class="button button-secondary" data-screen="viewer">Open</button><button class="button button-secondary" data-action="rename">Rename</button><button class="button button-secondary" data-action="share-result">Share</button><button class="button button-danger" data-action="remove-recent">Remove from list</button></div></section></div>`;
  }
  if (state.dialog === "rename") {
    return `<div class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">Rename file</h2><label class="field"><span>File name</span><input id="rename-input" class="text-input" value="${escapeHtml(state.fileName)}"></label><div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" data-action="close-dialog">Cancel</button><button class="button button-primary" data-action="confirm-rename">Save name</button></div></section></div>`;
  }
  if (state.dialog === "recover") {
    return `<div class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">Recover your draft?</h2><p>A sample unsaved document was found. This is a demo dialog; no draft data is stored.</p><div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" data-action="dismiss-recovery">Discard</button><button class="button button-primary" data-action="recover-draft">Recover draft</button></div></section></div>`;
  }
  if (state.dialog === "confirm-delete") {
    return `<div class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">Remove this file?</h2><p>This only removes the file from your recent list. The original file won't be deleted.</p><div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" data-action="close-dialog">Cancel</button><button class="button button-danger" data-action="confirm-remove">Remove from list</button></div></section></div>`;
  }
  if (state.dialog === "large-file") {
    return `<div class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">This file is large</h2><p>This file is large and may be slow on this device. This sample warning does not open or process a real file.</p><div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" data-action="close-dialog">Cancel</button><button class="button button-primary" data-action="continue-large-file">Continue</button></div></section></div>`;
  }
  if (state.dialog === "unsaved") {
    return `<div class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">Discard unsaved changes?</h2><p>Your demo annotations haven't been saved.</p><div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" data-action="keep-editing">Keep editing</button><button class="button button-danger" data-action="discard-unsaved">Discard changes</button></div></section></div>`;
  }
  return "";
}

function render() {
  document.documentElement.dataset.theme = state.theme === "system"
    ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
    : state.theme;
  app.innerHTML = `<div class="app-shell ${state.sidebarCollapsed ? "sidebar-collapsed" : ""}">
    ${state.layout === "desktop" ? sidebar() : ""}<div class="main-column">${topbar()}<main class="content" id="main-content">${screenContent()}</main></div>
    ${mobileNavigation()}${modal()}<div class="toast" role="status" aria-live="polite" ${state.toast ? "" : "hidden"}>${escapeHtml(state.toast)}</div>
  </div>`;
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
        state.files = action === "add-file" ? [...state.files, file] : [file];
        state.fileName = file.name;
        state.recent = true;
        if (action === "open-file") state.screen = "viewer";
        render();
        return "Sample file opened";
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
  await runPlatform(openFile, (file) => {
    state.fileName = file.name;
    state.recent = true;
    state.screen = "viewer";
    render();
    return "Sample file opened";
  });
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
