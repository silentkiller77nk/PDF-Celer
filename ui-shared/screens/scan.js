import { icon } from "../icons.js";
import { renderIconButton } from "../components.js";

export function scanScreen(state) {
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
