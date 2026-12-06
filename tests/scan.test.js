import assert from "node:assert/strict";
import test from "node:test";
import { scanScreen } from "../ui-shared/screens/scan.js";
import { processingScreen, resultScreen } from "../ui-shared/screens/tools.js";

async function loadScanHelpers() {
  const module = await import("../ui-shared/pdf/scan.js").catch(() => null);
  assert.ok(module, "the DOM-free scan helpers should exist");
  return module;
}

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should equal ${expected}`);
}

function fullCrop() {
  return { left: 0, top: 0, width: 1, height: 1 };
}

function scanPage(id, name = `Page ${id}.jpg`) {
  return {
    id,
    name,
    url: "",
    rotation: 0,
    crop: fullCrop(),
    filter: "original"
  };
}

function scanState(pages = []) {
  return {
    screen: "scan",
    activeTool: "scan-document-to-pdf",
    layout: "desktop",
    scanMode: pages.length ? "review" : "capture",
    scanPages: pages,
    scanActivePage: pages[0]?.id ?? null,
    scanCameraStatus: "idle",
    scanCameraError: "",
    scanError: "",
    scanBusy: false,
    scanFilename: "scan - 2026-12-05.pdf",
    scanPageSize: "fit",
    dialog: null
  };
}

test("crop normalization keeps a usable selection inside the image", async () => {
  const { normalizeCrop } = await loadScanHelpers();
  const crop = normalizeCrop({ left: -0.2, top: 0.1, width: 1.4, height: 0.5 });
  assert.deepEqual(crop, { left: 0, top: 0.1, width: 1, height: 0.5 });

  const tiny = normalizeCrop({ left: 0.99, top: 0.99, width: 0, height: 0 });
  assert.ok(tiny.width >= 0.02 && tiny.height >= 0.02);
  assert.ok(tiny.left + tiny.width <= 1);
  assert.ok(tiny.top + tiny.height <= 1);
});

test("dragging crop handles preserves the opposite corner", async () => {
  const { moveCropHandle } = await loadScanHelpers();
  const northWest = moveCropHandle(fullCrop(), "nw", 0.1, 0.2);
  assert.deepEqual(northWest, { left: 0.1, top: 0.2, width: 0.9, height: 0.8 });

  const southEast = moveCropHandle(fullCrop(), "se", 0.8, 0.9);
  assert.deepEqual(southEast, { left: 0, top: 0, width: 0.8, height: 0.9 });

  const crossed = moveCropHandle(fullCrop(), "nw", 1.2, -0.2);
  assert.ok(crossed.width >= 0.02 && crossed.height >= 0.02);
  assert.ok(crossed.left >= 0 && crossed.top >= 0);
});

test("crop inset controls measure right and bottom from their respective edges", async () => {
  const { setCropInset } = await loadScanHelpers();
  const left = setCropInset(fullCrop(), "left", 0.1);
  assert.deepEqual(left, { left: 0.1, top: 0, width: 0.9, height: 1 });
  const both = setCropInset(left, "right", 0.1);
  closeTo(both.width, 0.8);
  assert.equal(both.left, 0.1);

  const bottom = setCropInset(fullCrop(), "bottom", 0.25);
  assert.deepEqual(bottom, { left: 0, top: 0, width: 1, height: 0.75 });
});

test("rotating a page also rotates its normalized crop clockwise", async () => {
  const { rotateCrop90 } = await loadScanHelpers();
  const rotated = rotateCrop90({ left: 0.1, top: 0.2, width: 0.3, height: 0.2 });
  closeTo(rotated.left, 0.6);
  closeTo(rotated.top, 0.1);
  closeTo(rotated.width, 0.2);
  closeTo(rotated.height, 0.3);
});

test("scan output dimensions apply rotation, crop, and the 2400px long-edge cap", async () => {
  const { scanOutputDimensions } = await loadScanHelpers();
  assert.deepEqual(scanOutputDimensions(4000, 2000, 0, fullCrop()), { width: 2400, height: 1200 });
  assert.deepEqual(scanOutputDimensions(4000, 2000, 90, fullCrop()), { width: 1200, height: 2400 });
  assert.deepEqual(
    scanOutputDimensions(1000, 800, 0, { left: 0.1, top: 0.2, width: 0.5, height: 0.5 }),
    { width: 500, height: 400 }
  );
  assert.deepEqual(
    scanOutputDimensions(1000, 800, 90, { left: 0.1, top: 0.2, width: 0.5, height: 0.5 }),
    { width: 400, height: 500 }
  );
});

test("document filters produce distinct grayscale, enhanced, and bilevel pixels", async () => {
  const { applyScanFilter } = await loadScanHelpers();
  const source = {
    width: 2,
    height: 1,
    data: new Uint8ClampedArray([
      40, 40, 40, 255,
      240, 240, 240, 255
    ])
  };
  const originalData = new Uint8ClampedArray(source.data);

  const original = applyScanFilter(source, "original");
  assert.deepEqual(original.data, originalData);
  assert.notEqual(original.data, source.data, "the source pixels should not be aliased");
  assert.deepEqual(source.data, originalData, "filtering should not mutate the source");

  const grayscale = applyScanFilter({
    width: 1,
    height: 1,
    data: new Uint8ClampedArray([100, 150, 200, 255])
  }, "grayscale");
  assert.equal(grayscale.data[0], grayscale.data[1]);
  assert.equal(grayscale.data[1], grayscale.data[2]);
  assert.equal(grayscale.data[3], 255);

  const enhanced = applyScanFilter(source, "enhanced");
  assert.ok(enhanced.data[0] <= 40, "dark text should stay dark or become darker");
  assert.ok(enhanced.data[4] >= 240, "paper should stay white or become brighter");

  const mono = applyScanFilter(source, "bw");
  assert.equal(mono.data[0], 0);
  assert.equal(mono.data[4], 255);
  for (const value of mono.data.slice(0, 3)) assert.ok(value === 0 || value === 255);
  for (const value of mono.data.slice(4, 7)) assert.ok(value === 0 || value === 255);
});

test("scan filenames have a real date default and a safe PDF fallback", async () => {
  const { defaultScanFilename, ensurePdfFilename } = await loadScanHelpers();
  assert.equal(defaultScanFilename(new Date(2026, 11, 5)), "scan - 2026-12-05.pdf");
  assert.equal(ensurePdfFilename("Receipt scan"), "Receipt scan.pdf");
  assert.equal(ensurePdfFilename("Receipt.PDF"), "Receipt.PDF");
  assert.equal(ensurePdfFilename("   "), "scanned-document.pdf");
});

test("the empty scan screen offers real capture and photo actions and disables Create PDF", () => {
  const html = scanScreen(scanState());
  assert.match(html, /data-scan-action="open-camera"/);
  assert.match(html, /data-scan-action="add-photos"/);
  assert.match(html, /data-action="scan-export"[^>]*disabled/);
  assert.doesNotMatch(html, /simulated|demo action|UI preview/i);
});

test("the scan review exposes crop, rotate, filters, reorder, delete, and export options", () => {
  const pages = [scanPage(1, "first.jpg"), scanPage(2, "second.jpg")];
  const html = scanScreen(scanState(pages));
  assert.equal((html.match(/data-crop-handle=/g) ?? []).length, 4);
  assert.match(html, /Rotate 90°/);
  for (const filter of ["original", "enhanced", "grayscale", "bw"]) {
    assert.match(html, new RegExp(`data-filter-id="${filter}"`));
  }
  assert.match(html, /data-scan-action="move-up"/);
  assert.match(html, /data-scan-action="move-down"/);
  assert.match(html, /data-scan-action="delete-page"/);
  assert.match(html, /data-setting="scanPageSize:a4"/);
  assert.match(html, /data-setting="scanPageSize:letter"/);
  assert.match(html, /data-input="scan-filename"/);
  assert.doesNotMatch(html, /data-action="scan-export"[^>]*disabled/);
});

test("leaving a non-empty scan asks before discarding its pages", () => {
  const state = scanState([scanPage(1)]);
  state.dialog = "scan-unsaved";
  const html = scanScreen(state);
  assert.match(html, /Discard scanned pages\?/);
  assert.match(html, /data-action="keep-scan"/);
  assert.match(html, /data-action="discard-scan"/);
});

test("scan processing and result screens describe a real PDF rather than a demo", () => {
  const processing = processingScreen({
    activeTool: "scan-document-to-pdf",
    progress: 40
  });
  assert.match(processing, /Creating your scanned PDF/);
  assert.match(processing, /Processing happens locally/);
  assert.doesNotMatch(processing, /demo is simulating/);

  const result = resultScreen({
    activeTool: "scan-document-to-pdf",
    step: 3,
    outputName: "scan.pdf",
    result: {
      kind: "scan-document-to-pdf",
      name: "scan.pdf",
      bytes: new Uint8Array([1]),
      size: 1024,
      pageCount: 2,
      convertedCount: 2,
      failures: []
    }
  });
  assert.match(result, /Your scanned PDF is ready/);
  assert.match(result, /2 pages/);
  assert.match(result, /data-action="save-result"/);
});

test("stopCamera immediately stops every media track", async () => {
  const { stopCamera } = await import("../platform/platform.js");
  const stopped = [];
  const tracks = [
    { kind: "video", stop: () => stopped.push("first") },
    { kind: "audio", stop: () => stopped.push("second") }
  ];
  stopCamera({ getTracks: () => tracks });
  assert.deepEqual(stopped, ["first", "second"]);
  stopCamera({ stream: { getTracks: () => tracks } });
  assert.deepEqual(stopped, ["first", "second", "first", "second"]);
});

function replaceGlobal(name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return () => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  };
}

test("startCamera retries with the default camera when the rear-camera request fails", async (context) => {
  const { startCamera, stopCamera } = await import("../platform/platform.js");
  const constraints = [];
  let stopped = 0;
  const stream = { getTracks: () => [{ stop: () => { stopped += 1; } }] };
  const video = {
    readyState: 4,
    videoWidth: 640,
    videoHeight: 480,
    play: async () => {},
    pause: () => {},
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  const restores = [
    replaceGlobal("navigator", {
      mediaDevices: {
        getUserMedia: async (request) => {
          constraints.push(request);
          if (constraints.length === 1) {
            const error = new Error("No rear camera");
            error.name = "OverconstrainedError";
            throw error;
          }
          return stream;
        }
      }
    }),
    replaceGlobal("window", { isSecureContext: true, setTimeout, clearTimeout }),
    replaceGlobal("document", { createElement: (tag) => {
      assert.equal(tag, "video");
      return video;
    } })
  ];
  context.after(() => restores.reverse().forEach((restore) => restore()));

  const camera = await startCamera();
  assert.equal(camera.stream, stream);
  assert.equal(camera.video, video);
  assert.equal(video.srcObject, stream);
  assert.deepEqual(constraints, [
    { video: { facingMode: { ideal: "environment" } }, audio: false },
    { video: true, audio: false }
  ]);
  stopCamera(camera);
  assert.equal(stopped, 1);
  assert.equal(video.srcObject, null);
});

test("capturePhoto falls back to a cancelled native photo picker after camera denial", async (context) => {
  const { capturePhoto } = await import("../platform/platform.js");
  const constraints = [];
  const listeners = {};
  const input = {
    style: {},
    files: [],
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, callback) { listeners[name] = callback; },
    removeEventListener(name) { delete listeners[name]; },
    click() { queueMicrotask(() => listeners.cancel?.()); },
    remove() {}
  };
  const restores = [
    replaceGlobal("navigator", {
      mediaDevices: {
        getUserMedia: async (request) => {
          constraints.push(request);
          const error = new Error("Denied");
          error.name = "NotAllowedError";
          throw error;
        }
      }
    }),
    replaceGlobal("window", {
      isSecureContext: true,
      setTimeout,
      clearTimeout,
      addEventListener: () => {},
      removeEventListener: () => {}
    }),
    replaceGlobal("document", {
      createElement: (tag) => {
        assert.equal(tag, "input");
        return input;
      },
      body: { appendChild: () => {} }
    })
  ];
  context.after(() => restores.reverse().forEach((restore) => restore()));

  const result = await capturePhoto();
  assert.equal(result, null, "picker cancellation should not create a scan page");
  assert.equal(constraints.length, 1, "a permission denial should not trigger a second permission prompt");
  assert.deepEqual(constraints[0], { video: { facingMode: { ideal: "environment" } }, audio: false });
  assert.equal(input.type, "file");
  assert.equal(input.accept, "image/*");
  assert.equal(input.capture, "environment");
});
