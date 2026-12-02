import assert from "node:assert/strict";
import test from "node:test";
import { fileRows, toolScreen } from "../ui-shared/screens/tools.js";
import { renderPagePicker } from "../ui-shared/components/page-picker.js";

function workflowState(activeTool, options = {}) {
  return {
    activeTool,
    screen: "tool",
    step: 1,
    layout: "desktop",
    files: [],
    ...options
  };
}

test("step-one Continue is disabled without files or enough merge inputs", () => {
  const empty = toolScreen(workflowState("split"));
  assert.match(empty, /data-action="next-step"[^>]*disabled/);

  const reading = toolScreen(workflowState("split", {
    files: [{ name: "source.pdf", size: "1 KB", pages: 1 }],
    toolBusy: true
  }));
  assert.match(reading, /data-action="next-step"[^>]*disabled/);

  const oneMergeFile = toolScreen(workflowState("merge", {
    files: [{ name: "one.pdf", size: "1 KB", pages: 1 }]
  }));
  assert.match(oneMergeFile, /data-action="next-step"[^>]*disabled/);

  const readyMerge = toolScreen(workflowState("merge", {
    files: [
      { name: "one.pdf", size: "1 KB", pages: 1 },
      { name: "two.pdf", size: "1 KB", pages: 1 }
    ]
  }));
  assert.doesNotMatch(readyMerge, /data-action="next-step"[^>]*disabled/);
});

test("all range-based tools show invalid feedback, zero selected, and disable Create files", () => {
  for (const activeTool of ["split", "rotate-pages", "delete-pages", "extract-pages", "pdf-to-image"]) {
    const state = workflowState(activeTool, {
      step: 2,
      files: [{ name: "source.pdf", size: "1 KB", pages: 13 }],
      pageRange: "14",
      pickerSelected: [2],
      pdfToImageRangeMode: "range"
    });
    const html = toolScreen(state);

    assert.match(html, /This PDF has 13 pages\./, activeTool);
    assert.match(html, /0 selected/, activeTool);
    assert.match(html, /aria-invalid="true"/, activeTool);
    assert.match(html, /data-action="start-processing"[^>]*disabled/, activeTool);
  }
});

test("Fit image disables orientation choices and explains the constraint", () => {
  const html = toolScreen(workflowState("image-to-pdf", {
    step: 2,
    files: [{ name: "photo.png", size: "1 KB", status: "ready" }],
    imagePageSize: "fit"
  }));

  assert.match(html, /Orientation applies to A4 and Letter/);
  assert.match(html, /data-setting="imageOrientation:auto"[^>]*disabled/);
});

test("reorder thumbnails keep position captions and show original positions only when moved", () => {
  const html = renderPagePicker({
    activeTool: "reorder-pages",
    files: [{ name: "source.pdf", pages: 6 }],
    reorderOrder: [6, 2, 3, 4, 5, 1],
    pickerActivePage: 1
  }, { mode: "reorder" });

  assert.match(html, /Position #6 \(was page 1\) selected · 6 pages/);
  assert.match(html, /#1/);
  assert.match(html, /was 6/);
  assert.doesNotMatch(html, /#2[^]*?was 2/);
  assert.match(html, /data-action="picker-move-earlier"[^>]*>Move earlier</);
  assert.match(html, /data-action="picker-move-later"[^>]*>Move later</);
  assert.match(html, /data-action="picker-move-end"[^>]*disabled/);
  assert.match(html, /draggable="true"[^>]*data-reorder-page="6"/);

  const firstPosition = renderPagePicker({
    activeTool: "reorder-pages",
    files: [{ name: "source.pdf", pages: 6 }],
    pickerActivePage: 1
  }, { mode: "reorder" });
  assert.match(firstPosition, /data-action="picker-move-start" disabled/);
  assert.match(firstPosition, /data-action="picker-move-earlier" disabled/);
});

test("merge file rows expose boundary-disabled reordering and single-file tools have no drag handle", () => {
  const files = [
    { name: "one.pdf", size: "1 KB", pages: 1 },
    { name: "two.pdf", size: "1 KB", pages: 1 }
  ];
  const merge = fileRows({ activeTool: "merge", files });
  assert.match(merge, /data-action="move-file-up:0"[^>]*disabled/);
  assert.match(merge, /data-action="move-file-down:1"[^>]*disabled/);
  assert.doesNotMatch(merge, /File order cannot be changed in v1/);

  const split = fileRows({ activeTool: "split", files: [files[0]] });
  assert.doesNotMatch(split, /aria-label="Drag handle"/);
});
