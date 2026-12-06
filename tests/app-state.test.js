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
    "Extract Pages", "Insert Blank Page", "Crop Pages", "Resize Pages",
    "Compress", "PDF to Image", "PDF to Text", "PDF to Word", "PDF to Excel",
    "PDF to PPT", "Image to PDF", "Text to PDF", "Word to PDF", "Excel to PDF",
    "Open in Editor", "Add Watermark", "Header and Footer", "Page Numbers",
    "Stamps", "Comments", "Fill Form", "Add Signature", "Protect with Password",
    "Unlock PDF", "Scan Document to PDF", "Make Searchable (OCR)", "Read Aloud",
    "Presentation Mode", "Print"
  ];

  assert.deepEqual(tools.map((tool) => tool.name), expectedNames);
  const expectedReady = [
    "Merge", "Split", "Rotate Pages", "Reorder Pages", "Delete Pages",
    "Extract Pages", "Insert Blank Page", "Compress", "PDF to Image", "PDF to Text",
    "Image to PDF", "Text to PDF", "Open in Editor", "Add Watermark", "Header and Footer",
    "Page Numbers", "Fill Form", "Add Signature", "Scan Document to PDF"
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
    const expectedScreen = tool.id === "scan-document-to-pdf" ? "scan" : "tool";
    assert.equal(opened.screen, expectedScreen, `${tool.name} should open its workflow`);
    assert.equal(opened.activeTool, tool.id);
    if (tool.id === "scan-document-to-pdf") {
      assert.deepEqual(opened.scanPages, []);
      assert.match(opened.scanFilename, /^scan - \d{4}-\d{2}-\d{2}\.pdf$/);
    }
  }
});

test("soon tools cannot be opened", async () => {
  const { createInitialState, openTool } = await loadAppState();
  const state = createInitialState();

  assert.equal(openTool(state, "crop-pages"), state);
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
