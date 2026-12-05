import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [componentsSource, viewerSource, homeSource, renderSource, mobileCss, tokensCss] = await Promise.all([
  readFile(new URL("../ui-shared/components.js", import.meta.url), "utf8"),
  readFile(new URL("../ui-shared/screens/viewer.js", import.meta.url), "utf8"),
  readFile(new URL("../ui-shared/screens/home.js", import.meta.url), "utf8"),
  readFile(new URL("../ui-shared/router/render.js", import.meta.url), "utf8"),
  readFile(new URL("../ui-mobile/mobile.css", import.meta.url), "utf8"),
  readFile(new URL("../ui-shared/tokens.css", import.meta.url), "utf8")
]);

function lightThemeTokens() {
  const block = tokensCss.match(/:root\[data-theme="light"\]\s*\{([^}]+)\}/)?.[1];
  assert.ok(block, "the light theme token block should exist");
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#(?:[\da-fA-F]{6}|[\da-fA-F]{3}))(?=;)/g)]
      .map(([, name, value]) => [name, value])
  );
}

function luminance(hex) {
  let value = hex.slice(1);
  if (value.length === 3) value = value.split("").map((channel) => channel.repeat(2)).join("");
  const channels = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255);
  const linear = channels.map((channel) => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(first, second) {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

test("light theme text and success colors remain readable on mobile surfaces", () => {
  const tokens = lightThemeTokens();

  for (const token of ["accent", "success", "muted"]) {
    for (const surface of ["background", "surface"]) {
      assert.ok(
        contrast(tokens[token], tokens[surface]) >= 4.5,
        `light theme ${token} should meet 4.5:1 on ${surface}`
      );
    }
  }
});

test("light theme borders remain visible against the page and cards", () => {
  const tokens = lightThemeTokens();

  for (const surface of ["background", "surface"]) {
    assert.ok(
      contrast(tokens.border, tokens[surface]) >= 1.5,
      `light theme borders should be distinguishable from ${surface}`
    );
  }
});

test("mobile content reserves scroll clearance for the bottom navigation and FAB", () => {
  assert.match(
    mobileCss,
    /\.content\s*\{[^}]*padding:\s*24px 16px calc\(64px \+ 52px \+ 16px \+ env\(safe-area-inset-bottom,\s*0px\)\)/s
  );
});

test("mobile toasts sit above the FAB and fixed page controls", () => {
  assert.match(
    mobileCss,
    /\.toast\s*\{[^}]*bottom:\s*calc\(64px \+ 52px \+ 32px \+ env\(safe-area-inset-bottom,\s*0px\)\)/s
  );
});

test("mobile Viewer keeps Edit in the top bar and omits the duplicate toolbar button", () => {
  const toolbar = viewerSource.match(/const mobileToolbar = ([^\n]+);/)?.[0];
  assert.ok(toolbar, "the mobile Viewer toolbar should exist");
  assert.doesNotMatch(toolbar, /data-screen="editor"/);
  assert.match(componentsSource, /state\.screen === "viewer" \? `<button class="button button-primary"[^`]*data-screen="editor"/);
});

test("the mobile Viewer and Editor hide the floating action button above fixed page controls", () => {
  assert.match(componentsSource, /const mobileActions = state\.screen === "viewer" \|\| state\.screen === "editor" \? "" :/);
});

test("the mobile Files screen renders recent files or an empty state", () => {
  assert.match(renderSource, /case "files": return filesScreen\(state\);/);
  assert.match(homeSource, /export function filesScreen\(state\) \{/);
  assert.match(homeSource, /My files/);
  assert.match(homeSource, /recentCard\(state\)/);
  assert.match(homeSource, /empty-state/);
});
