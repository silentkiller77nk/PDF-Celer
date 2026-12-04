import { escapeHtml, mobileNavigation, modal, sidebar, topbar } from "../components.js";
import {
  errorScreen, filesScreen, homeScreen, onboardingScreen, skeletonScreen
} from "../screens/home.js";
import { processingScreen, resultScreen, toolScreen, toolsScreen } from "../screens/tools.js";
import { viewerScreen } from "../screens/viewer.js";
import { editorScreen } from "../screens/editor.js";
import { settingsScreen } from "../screens/settings.js";
import { scanScreen } from "../screens/scan.js";
import { pagesScreen } from "../screens/pages-manager.js";

const app = document.querySelector("#app");

export function screenContent(state) {
  switch (state.screen) {
    case "home": return homeScreen(state);
    case "tools": return toolsScreen(state);
    case "tool": return toolScreen(state);
    case "processing": return processingScreen(state);
    case "result": return resultScreen(state);
    case "settings": return settingsScreen(state);
    case "viewer": return viewerScreen(state);
    case "editor": return editorScreen(state);
    case "pages": return pagesScreen(state);
    case "scan": return scanScreen(state);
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
