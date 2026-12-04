import { icon } from "../icons.js";

export function settingsScreen(state) {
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
    ${!state.isStandalone && state.canInstall
      ? row("Install app", "Install PDF Celer on this device.", '<button class="choice" type="button" data-action="install-app">Install app</button>')
      : !state.isStandalone && state.isIosSafari
        ? row("Install app", "Add PDF Celer to your Home Screen in Safari.", '<span class="muted">Share → Add to Home Screen</span>')
        : ""}
    ${row("Privacy", "Your files stay on this device.", `<button class="choice" type="button" data-action="privacy">${icon("shield", "", 15)} Privacy Policy</button>`)}
  </div>
  ${state.developerMode ? `<section class="developer-section"><h2 class="section-title">Developer</h2><div class="settings-list">
    ${row("Preview states", "Explore dialogs and app states.", '<button class="choice" type="button" data-action="recover">Recovery</button><button class="choice" type="button" data-action="error-preview">Error preview</button><button class="choice" type="button" data-action="large-file">Large file</button><button class="choice" type="button" data-action="skeleton-preview">Loading skeleton</button>')}
    ${row("Rate app", "Share feedback about this prototype.", '<button class="choice" type="button" data-action="rate-app">Rate PDF Celer</button>')}
    ${row("About", "PDF Celer UI prototype · version 0.1.0", '<button class="choice" type="button" data-screen="onboarding">About and onboarding</button>')}
  </div></section>` : ""}
  </section>`;
}
