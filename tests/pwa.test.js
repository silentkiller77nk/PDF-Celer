import assert from "node:assert/strict";
import test from "node:test";
import { isIosSafari, isStandaloneMode, registerLaunchFileConsumer } from "../platform/platform.js";
import { sidebar, topbar } from "../ui-shared/components.js";
import { createInitialState } from "../ui-shared/app-state.js";
import { settingsScreen } from "../ui-shared/screens/settings.js";
import { toolsScreen } from "../ui-shared/screens/tools.js";

test("isStandaloneMode, isIosSafari, and registerLaunchFileConsumer are safe in non-browser and unusual environments", async () => {
  assert.equal(isStandaloneMode(), false);
  assert.equal(isIosSafari(), false);
  registerLaunchFileConsumer(() => {});

  const prevWindow = globalThis.window;
  let capturedConsumer = null;
  globalThis.window = {
    launchQueue: {
      setConsumer(fn) { capturedConsumer = fn; }
    }
  };
  try {
    let launchedFile = null;
    registerLaunchFileConsumer((file) => { launchedFile = file; });
    assert.equal(typeof capturedConsumer, "function");
    await capturedConsumer({ files: [{ getFile: async () => ({ name: "opened.pdf" }) }] });
    assert.deepEqual(launchedFile, { name: "opened.pdf" });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test("offline badge renders only when offline while keeping static privacy line", () => {
  const onlineState = { ...createInitialState(), layout: "desktop", isOnline: true };
  assert.doesNotMatch(sidebar(onlineState), /offline-badge/);
  assert.match(sidebar(onlineState), /Your files stay on this device\./);
  assert.doesNotMatch(toolsScreen(onlineState), /offline-badge/);

  const offlineState = { ...onlineState, isOnline: false };
  assert.match(sidebar(offlineState), /offline-badge/);
  assert.match(toolsScreen(offlineState), /offline-badge/);
});

test("install button and iOS Safari hint respect canInstall, isIosSafari, and isStandalone", () => {
  const base = { ...createInitialState(), layout: "desktop", theme: "dark" };
  assert.doesNotMatch(topbar(base), /install-app/);
  assert.doesNotMatch(settingsScreen(base), /install-app/);

  const installable = { ...base, canInstall: true, isStandalone: false };
  assert.match(topbar(installable), /install-app/);
  assert.match(settingsScreen(installable), /install-app/);

  const ios = { ...base, canInstall: false, isIosSafari: true, isStandalone: false };
  assert.match(settingsScreen(ios), /Share → Add to Home Screen/);

  const installed = { ...base, canInstall: true, isIosSafari: true, isStandalone: true };
  assert.doesNotMatch(topbar(installed), /install-app/);
  assert.doesNotMatch(settingsScreen(installed), /install-app/);
  assert.doesNotMatch(settingsScreen(installed), /Share → Add to Home Screen/);
});
