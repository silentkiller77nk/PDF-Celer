import assert from "node:assert/strict";
import test from "node:test";

async function loadAppState() {
  const module = await import("../ui-shared/app-state.js").catch(() => null);
  assert.ok(module, "the shared app-state module should exist");
  return module;
}

test("the tool catalog contains every specified tool and marks v1 exclusions as soon", async () => {
  const { tools } = await loadAppState();
  const expectedNames = [
    "Merge", "Split", "Rotate Pages", "Reorder Pages", "Delete Pages",
    "Extract Pages", "Insert Blank Page", "Crop PDF", "Resize Pages",
    "Flatten PDF", "Compress", "PDF to Image", "PDF to Text", "PDF to Word", "PDF to Excel",
    "PDF to PPT", "Image to PDF", "Text to PDF", "Word to PDF", "Excel to PDF",
    "Open in Editor", "Add Watermark", "Header and Footer", "Page Numbers",
    "Stamps", "Comments", "Fill Form", "Add Signature", "Edit Metadata", "Protect PDF",
    "Unlock PDF", "Scan Document to PDF", "Make Searchable (OCR)", "Read Aloud",
    "Presentation Mode", "Print"
  ];

  assert.deepEqual(tools.map((tool) => tool.name), expectedNames);
  const expectedReady = [
    "Merge", "Split", "Rotate Pages", "Reorder Pages", "Delete Pages",
    "Extract Pages", "Insert Blank Page", "Crop PDF", "Resize Pages", "Flatten PDF", "Compress", "PDF to Image", "PDF to Text",
    "Image to PDF", "Text to PDF", "Open in Editor", "Add Watermark", "Header and Footer",
    "Page Numbers", "Stamps", "Comments", "Fill Form", "Add Signature", "Edit Metadata", "Protect PDF", "Unlock PDF", "Scan Document to PDF",
    "Read Aloud", "Presentation Mode", "Print"
  ];
  assert.deepEqual(tools.filter((tool) => tool.status !== "soon").map((tool) => tool.name), expectedReady);
  assert.equal(tools.find((tool) => tool.name === "Compress").status, "basic");
  assert.ok(tools.every((tool) => ["ready", "basic", "soon"].includes(tool.status)));
});

test("every available tool opens the shared three-step flow and reaches a fake result", async () => {
  const { createInitialState, openTool, advanceWorkflow } = await loadAppState();
  const initial = createInitialState();
  const opened = openTool(initial, "merge");

  assert.equal(opened.screen, "tool");
  assert.equal(opened.activeTool, "merge");
  assert.equal(opened.step, 1);
  assert.equal(advanceWorkflow(opened).step, 2);
  assert.equal(advanceWorkflow(advanceWorkflow(opened)).step, 3);
  assert.equal(advanceWorkflow(advanceWorkflow(advanceWorkflow(opened))).screen, "result");
});

test("each non-soon catalog tool opens its real workflow", async () => {
  const { tools, createInitialState, openTool } = await loadAppState();

  for (const tool of tools.filter((item) => item.status !== "soon")) {
    const opened = openTool(createInitialState(), tool.id);
    const expectedScreen = tool.id === "scan-document-to-pdf" ? "scan"
      : tool.id === "presentation-mode" ? "presentation"
        : tool.id === "read-aloud" ? "read-aloud"
          : "tool";
    assert.equal(opened.screen, expectedScreen, `${tool.name} should open its workflow`);
    assert.equal(opened.activeTool, tool.id);
    if (tool.id === "scan-document-to-pdf") {
      assert.deepEqual(opened.scanPages, []);
      assert.match(opened.scanFilename, /^scan - \d{4}-\d{2}-\d{2}\.pdf$/);
    }
  }
});

test("crop-pages opens as a real single-PDF workflow with crop state", async () => {
  const { createInitialState, openTool, advanceWorkflow } = await loadAppState();
  const opened = openTool(createInitialState(), "crop-pages");

  assert.equal(opened.screen, "tool");
  assert.equal(opened.activeTool, "crop-pages");
  assert.equal(opened.step, 1);
  assert.deepEqual(opened.files, []);
  assert.equal(opened.cropScope, "all");
  assert.equal(opened.cropPage, 1);
  assert.deepEqual(opened.cropBox, { left: 0, top: 0, width: 1, height: 1 });
  assert.equal(advanceWorkflow(opened).step, 2);
});

test("resize, stamps, and comments open as real single-PDF workflows with defaults", async () => {
  const { createInitialState, openTool } = await loadAppState();
  const resize = openTool(createInitialState(), "resize-pages");
  assert.equal(resize.screen, "tool");
  assert.equal(resize.activeTool, "resize-pages");
  assert.deepEqual(resize.files, []);
  assert.equal(resize.resizePreset, "a4");
  assert.equal(resize.resizeOrientation, "auto");
  assert.equal(resize.resizeFit, "fit");
  assert.equal(resize.resizeScope, "all");
  assert.equal(resize.resizeCustomWidth, 210);
  assert.equal(resize.resizeCustomHeight, 297);
  assert.equal(resize.pageRange, "all");

  const stamps = openTool(createInitialState(), "stamps");
  assert.equal(stamps.screen, "tool");
  assert.deepEqual(stamps.files, []);
  assert.equal(stamps.stampPreset, "approved");
  assert.equal(stamps.stampColor, "red");
  assert.equal(stamps.stampPosition, "top-right");
  assert.equal(stamps.stampOpacity, 0.75);
  assert.equal(stamps.stampAngle, -15);
  assert.equal(stamps.stampBorder, "double");
  assert.equal(stamps.stampScope, "all");
  assert.equal(stamps.pageRange, "all");

  const comments = openTool(createInitialState(), "comments");
  assert.equal(comments.screen, "tool");
  assert.deepEqual(comments.files, []);
  assert.equal(comments.commentPage, 1);
  assert.equal(comments.commentColor, "yellow");
  assert.deepEqual(comments.comments, []);
});

test("print opens as a real single-PDF workflow with print defaults", async () => {
  const { createInitialState, openTool, advanceWorkflow } = await loadAppState();
  const opened = openTool(createInitialState(), "print");

  assert.equal(opened.screen, "tool");
  assert.equal(opened.activeTool, "print");
  assert.equal(opened.step, 1);
  assert.deepEqual(opened.files, []);
  assert.equal(opened.printScope, "all");
  assert.equal(opened.printLayout, "fit");
  assert.equal(opened.printBusy, false);
  assert.equal(opened.printProgress, 0);
  assert.equal(opened.pageRange, "1");
  assert.equal(advanceWorkflow(opened).step, 2);
});

test("presentation mode and read aloud open their own lazy screens", async () => {
  const { createInitialState, openTool, advanceWorkflow } = await loadAppState();

  const presentation = openTool(createInitialState(), "presentation-mode");
  assert.equal(presentation.screen, "presentation");
  assert.equal(presentation.activeTool, "presentation-mode");
  assert.equal(presentation.step, 1);
  assert.deepEqual(presentation.files, []);
  assert.equal(presentation.presentationPage, 1);
  assert.equal(presentation.presentationPageCount, 0);
  assert.equal(presentation.presentationAutoAdvance, 0);
  assert.equal(presentation.presentationFullscreen, false);
  assert.equal(advanceWorkflow(presentation).step, 2);

  const readAloud = openTool(createInitialState(), "read-aloud");
  assert.equal(readAloud.screen, "read-aloud");
  assert.equal(readAloud.activeTool, "read-aloud");
  assert.equal(readAloud.step, 1);
  assert.deepEqual(readAloud.files, []);
  assert.equal(readAloud.readAloudPage, 1);
  assert.equal(readAloud.readAloudSpeed, 1);
  assert.equal(readAloud.readAloudVoice, "");
  assert.equal(readAloud.readAloudStatus, "idle");
  assert.equal(readAloud.readAloudHasText, null);
  assert.equal(advanceWorkflow(readAloud).step, 2);
});

test("soon tools cannot be opened", async () => {
  const { createInitialState, openTool } = await loadAppState();
  const state = createInitialState();

  assert.equal(openTool(state, "pdf-to-word"), state);
  assert.equal(openTool(state, "make-searchable-ocr"), state);
});

test("security tools start with empty passwords and safe permission defaults", async () => {
  const { createInitialState, openTool } = await loadAppState();

  const protect = openTool(createInitialState(), "protect-with-password");
  assert.equal(protect.screen, "tool");
  assert.deepEqual(protect.files, []);
  assert.equal(protect.protectPassword, "");
  assert.equal(protect.protectConfirm, "");
  assert.equal(protect.protectAllowPrinting, true);
  assert.equal(protect.protectAllowCopying, true);

  const unlock = openTool(createInitialState(), "unlock-pdf");
  assert.equal(unlock.screen, "tool");
  assert.deepEqual(unlock.files, []);
  assert.equal(unlock.unlockPassword, "");
  assert.equal(unlock.unlockQuality, "standard");
});

test("the responsive shell uses the mobile layout below 700px", async () => {
  const { layoutForWidth } = await loadAppState();
  assert.equal(typeof layoutForWidth, "function");
  assert.equal(layoutForWidth(699), "mobile");
  assert.equal(layoutForWidth(700), "desktop");
});

test("developer-only UI is enabled only by the dev query parameter", async () => {
  const { isDeveloperMode } = await loadAppState();
  assert.equal(typeof isDeveloperMode, "function");
  assert.equal(isDeveloperMode("?dev=1"), true);
  assert.equal(isDeveloperMode("?dev=0"), false);
  assert.equal(isDeveloperMode(""), false);
});
