import { icon } from "../icons.js";
import { escapeHtml } from "../components.js";

export function pagesScreen(state) {
  const count = state.pageCount ?? 12;
  return `<section class="screen-enter"><div class="section-header" style="margin-top:0"><div><p class="eyebrow">${escapeHtml(state.fileName)}</p><h1 class="page-heading" style="font-size:25px;margin:0">Manage pages <span class="muted" style="font:400 14px var(--font-body)">· ${state.selectedPages.length} selected</span></h1></div>
    <button class="button button-secondary" type="button" data-screen="editor">Done</button></div>
    <div class="toolbar">${["Rotate", "Delete", "Extract", "Duplicate", "Insert blank", "Move"].map((action) => `<button class="button button-secondary" type="button" data-page-action="${action}" ${action !== "Insert blank" && !state.selectedPages.length ? "disabled" : ""}>${action}</button>`).join("")}</div>
    <div class="page-grid">${(state.pageOrder ?? Array.from({ length: count }, (_, index) => index + 1)).map((pageId, index) => `<button class="page-card" type="button" data-select-page="${pageId}" data-page-id="${pageId}" draggable="${window.innerWidth >= 700}" aria-pressed="${state.selectedPages.includes(pageId)}"><span class="page-paper"></span><span class="page-index">Page ${index + 1}</span></button>`).join("")}</div>
  </section>`;
}
