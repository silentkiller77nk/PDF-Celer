import { icon } from "../icons.js";
import { escapeHtml, getTool, renderIconButton, toolIcon } from "../components.js";

const quickActions = ["merge", "split", "rotate-pages", "image-to-pdf", "extract-pages", "pdf-to-image"];

export function homeScreen(state) {
  const quick = quickActions.map((id) => {
    const tool = getTool(id);
    return `<button type="button" class="quick-tile" data-tool="${tool.id}" ${tool.status === "soon" ? "disabled" : ""}>${toolIcon(tool, 18)}<span>${tool.name}</span></button>`;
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
    ${state.recent ? `<div class="recent-grid">${recentCard(state)}</div>` : `<div class="empty-state"><span class="empty-illustration">${icon("clock", "", 25)}</span><strong>No recent files</strong><p>Files you open will show up here.</p><button class="button button-secondary" type="button" data-action="open-file">Open a file</button></div>`}
    <footer class="privacy-line">Works offline. Your files never leave your device.</footer>
  </section>`;
}

export function recentCard(state) {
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

export function filesScreen(state) {
  return `<section class="screen-enter"><p class="eyebrow">On this device</p><h1 class="page-heading">My files</h1>${state.recent ? `<div class="recent-grid">${recentCard(state)}</div>` : `<div class="empty-state"><span class="empty-illustration">${icon("file")}</span><strong>No files yet</strong><p>Open a file to see it here.</p><button class="button button-primary" type="button" data-action="open-file">Open a file</button></div>`}</section>`;
}

export function onboardingScreen(state) {
  const slides = [
    ["Your files stay yours", "Work with a private, offline-first PDF workspace.", "lock"],
    ["Everything in one place", "Organize, convert, sign, and annotate from one calm workspace.", "tools"],
    ["Ready when you are", "Choose a tool to start. Every workflow in this preview uses sample data.", "check"]
  ];
  const [title, body, graphic] = slides[state.modalStep % slides.length];
  return `<section class="result-card panel screen-enter"><span class="drop-icon">${icon(graphic, "", 28)}</span><p class="eyebrow">Welcome · ${state.modalStep + 1} of 3</p><h1 class="page-heading" style="font-size:26px;margin:4px 0">${title}</h1><p class="muted">${body}</p><div class="stepper" style="justify-content:center">${slides.map((_, i) => `<span class="step-number ${i === state.modalStep ? "active" : ""}">${i + 1}</span>`).join("")}</div><div class="result-actions"><button class="button button-quiet" type="button" data-action="skip-onboarding">Skip</button><button class="button button-primary" type="button" data-action="next-onboarding">${state.modalStep === 2 ? "Get started" : "Next"} ${icon("arrow")}</button></div></section>`;
}

export function errorScreen(state) {
  return `<section class="result-card panel"><span class="drop-icon" style="color:var(--danger)">${icon("close")}</span><h1 class="page-heading" style="font-size:25px">We couldn't complete that</h1><p class="muted">${escapeHtml(state.errorMessage ?? "Something went wrong. Your original file is unchanged.")}</p><div class="result-actions"><button class="button button-primary" type="button" data-action="try-again">Try again</button><button class="button button-quiet" type="button" data-screen="home">Go home</button></div></section>`;
}

export function skeletonScreen() {
  return `<section class="screen-enter"><p class="eyebrow">Loading preview</p><h1 class="page-heading">Getting things ready</h1><div class="skeleton" style="height:140px;margin-bottom:16px"></div><div class="skeleton" style="height:24px;width:62%;margin-bottom:10px"></div><div class="skeleton" style="height:18px;width:86%;margin-bottom:10px"></div><div class="skeleton" style="height:18px;width:72%;margin-bottom:22px"></div><button class="button button-secondary" type="button" data-action="finish-skeleton">Continue</button></section>`;
}
