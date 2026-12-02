import { icon } from "../icons.js";
import { renderIconButton } from "../components.js";

export function editorScreen(state) {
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
