import { icon } from "./icons.js";
import { tools } from "./app-state.js";

export const tintClass = (tint) => `tint-${tint}`;
export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
export const getTool = (id) => tools.find((tool) => tool.id === id);
export const activeTool = (state) => getTool(state.activeTool) ?? getTool("compress");

export function renderIconButton(action, label, iconName, extra = "") {
  return `<button class="icon-button ${extra}" type="button" data-action="${action}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${icon(iconName)}</button>`;
}

export function toolIcon(tool, size = 20) {
  const iconName = tool.group === "organize" ? "merge"
    : tool.group === "optimize" ? "compress"
      : tool.group.startsWith("convert") ? "image"
        : tool.group === "edit" ? "pen"
          : tool.group === "sign" ? "pen"
            : tool.group === "security" ? "lock"
              : tool.group === "scan" ? "scan" : "file";
  return `<span class="icon-tile ${tintClass(tool.tint)}">${icon(iconName, "", size)}</span>`;
}

export function sidebar(state) {
  const entries = [
    ["home", "Home", "home"], ["tools", "All tools", "grid"],
    ["files", "My files", "file"], ["settings", "Settings", "settings"]
  ];
  return `<aside class="sidebar">
    <div class="brand"><span class="brand-mark">${icon("file")}</span><span class="brand-name">PDF CELER</span></div>
    <nav class="nav-list" aria-label="Main navigation">
      ${entries.map(([screen, label, iconName]) => `<button class="nav-item" type="button" data-screen="${screen}" ${state.screen === screen ? 'aria-current="page"' : ""}>${icon(iconName)}<span class="nav-item-label">${label}</span></button>`).join("")}
    </nav>
    <p class="sidebar-caption">Your files stay on this device.${state.isOnline === false ? `<br><br><span class="offline-badge">${icon("cloud", "", 15)} Offline</span>` : ""}</p>
  </aside>`;
}

export function topbar(state) {
  const isDesktop = state.layout === "desktop";
  const title = ({
    home: "Home", tools: "All tools", settings: "Settings", files: "My files",
    viewer: state.fileName, editor: state.fileName, pages: "Manage pages",
    scan: "Scan document", onboarding: "Welcome to PDF Celer",
    presentation: "Presentation Mode", "read-aloud": "Read Aloud",
    tool: activeTool(state).name, processing: activeTool(state).name, result: "All done"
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
      ${isDesktop && state.canInstall && !state.isStandalone ? '<button class="button button-secondary" type="button" data-action="install-app">Install app</button>' : ""}
      ${renderIconButton("theme", state.theme === "dark" ? "Switch to light theme" : "Switch to dark theme", state.theme === "dark" ? "sun" : "moon")}
      ${openButton}
      ${state.screen === "viewer" ? `<button class="button button-primary" type="button" data-screen="editor">${icon("pen")}<span class="button-label">Edit</span></button>` : ""}
      ${state.screen === "editor" ? `<button class="button button-primary" type="button" data-action="save-editor" ${(state.editorAnnotations?.length ?? 0) > 0 && !state.editorSaving ? "" : "disabled"}>${icon("check")}<span class="button-label">Save</span></button>` : ""}
    </div>
  </header>`;
}

export function mobileNavigation(state) {
  if (state.layout !== "mobile") return "";
  const entries = [["home", "Home", "home"], ["tools", "Tools", "grid"], ["files", "Files", "file"], ["settings", "Settings", "settings"]];
  const current = ["viewer", "editor", "pages", "tool", "processing", "result", "scan", "presentation", "read-aloud"].includes(state.screen) ? "" : state.screen;
  const mobileActions = state.screen === "viewer" || state.screen === "editor" ? "" : `
    <button class="mobile-plus" type="button" data-action="toggle-plus" aria-label="Open, create, or scan">${icon(state.plusMenu ? "close" : "plus")}</button>
    <div class="mobile-plus-menu" ${state.plusMenu ? "" : "hidden"}>
      <button class="button button-secondary" type="button" data-action="open-file">${icon("file")} Open file</button>
      <button class="button button-secondary" type="button" data-action="create-new">${icon("plus")} Create new</button>
      <button class="button button-secondary" type="button" data-action="start-scan">${icon("scan")} Scan document</button>
    </div>`;
  return `<nav class="mobile-nav" aria-label="Main navigation">${entries.map(([screen, label, iconName]) => `<button type="button" data-screen="${screen}" ${current === screen ? 'aria-current="page"' : ""}>${icon(iconName)}<span>${label}</span></button>`).join("")}</nav>
    ${mobileActions}`;
}

export function modal(state) {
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
    return `<div class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">Discard unsaved changes?</h2><p>Your edits have not been saved into a new PDF yet.</p><div class="button-row" style="justify-content:flex-end"><button class="button button-quiet" data-action="keep-editing">Keep editing</button><button class="button button-danger" data-action="discard-unsaved">Discard changes</button></div></section></div>`;
  }
  return "";
}
