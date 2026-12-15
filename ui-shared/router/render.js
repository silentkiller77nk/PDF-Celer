import { escapeHtml, mobileNavigation, modal, sidebar, topbar } from "../components.js";
import {
  errorScreen, filesScreen, homeScreen, onboardingScreen, skeletonScreen
} from "../screens/home.js";
import { settingsScreen } from "../screens/settings.js";
import { getScreenModule, loadScreen, screenModuleName } from "./lazy.js";

const app = document.querySelector("#app");

function loadingScreen() {
  return `<section class="screen-enter" aria-busy="true">
    <p class="eyebrow">Loading</p>
    <div class="skeleton" style="height:140px;margin-bottom:16px"></div>
    <div class="skeleton" style="height:22px;width:58%;margin-bottom:10px"></div>
    <div class="skeleton" style="height:18px;width:82%"></div>
  </section>`;
}

const screenRenderers = {
  tools: (state, module) => (state.screen === "tool" ? module.toolScreen(state)
    : state.screen === "processing" ? module.processingScreen(state)
      : state.screen === "result" ? module.resultScreen(state)
        : module.toolsScreen(state)),
  viewer: (state, module) => module.viewerScreen(state),
  editor: (state, module) => module.editorScreen(state),
  scan: (state, module) => module.scanScreen(state),
  pages: (state, module) => module.pagesScreen(state),
  presentation: (state, module) => module.presentationScreen(state),
  "read-aloud": (state, module) => module.readAloudScreen(state)
};

export function screenContent(state) {
  const name = screenModuleName(state.screen);
  if (name) {
    const module = getScreenModule(name);
    if (!module) {
      void loadScreen(name).then(() => {
        if (typeof window !== "undefined") window.dispatchEvent(new Event("pdfceler:screen-loaded"));
      }).catch(() => {});
      return loadingScreen();
    }
    return screenRenderers[name](state, module);
  }
  switch (state.screen) {
    case "home": return homeScreen(state);
    case "settings": return settingsScreen(state);
    case "onboarding": return onboardingScreen(state);
    case "files": return filesScreen(state);
    case "error": return errorScreen(state);
    case "skeleton": return skeletonScreen();
    default: return homeScreen(state);
  }
}

export function render(state) {
  document.documentElement.dataset.theme = state.theme === "system"
    ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
    : state.theme;
  app.innerHTML = `<div class="app-shell ${state.sidebarCollapsed ? "sidebar-collapsed" : ""}">
    ${state.layout === "desktop" ? sidebar(state) : ""}<div class="main-column">${topbar(state)}<main class="content" id="main-content">${screenContent(state)}</main></div>
    ${mobileNavigation(state)}${modal(state)}<div class="toast" role="status" aria-live="polite" ${state.toast ? "" : "hidden"}>${escapeHtml(state.toast)}</div>
    ${state.updateAvailable && state.screen !== "processing"
      ? `<div class="toast" data-update-banner role="status" aria-live="polite" style="display:flex;align-items:center;gap:10px;bottom:${state.toast ? "74px" : "20px"}"><span>New version available</span><button class="button button-primary" type="button" data-action="refresh-app" style="padding:5px 12px;font-size:12px">Refresh</button></div>`
      : ""}
  </div>`;
}
