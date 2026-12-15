import assert from "node:assert/strict";
import test from "node:test";
import {
  computePresentationViewport,
  PRESENTATION_AUTO_OPTIONS,
  PRESENTATION_MAX_DPR,
  PRESENTATION_MAX_PIXELS,
  presentationKeyAction,
  swipeDirection
} from "../ui-shared/screens/presentation.js";

test("computePresentationViewport fits the page to the available view", () => {
  const fitScale = Math.min(1200 / 612, 900 / 792);
  const view = computePresentationViewport(612, 792, 1200, 900, { dpr: 1 });

  assert.ok(Math.abs(view.fitScale - fitScale) < 1e-9);
  assert.ok(Math.abs(view.cssWidth - 612 * fitScale) < 1e-9);
  assert.ok(Math.abs(view.cssHeight - 792 * fitScale) < 1e-9);
  assert.equal(view.pixelWidth, Math.floor(612 * fitScale));
  assert.equal(view.pixelHeight, Math.floor(792 * fitScale));
  assert.equal(view.clamped, false);
  assert.ok(view.pixelWidth * view.pixelHeight <= PRESENTATION_MAX_PIXELS);
});

test("computePresentationViewport caps the device pixel ratio at 2", () => {
  const view = computePresentationViewport(612, 792, 800, 600, { dpr: 3 });
  assert.equal(view.dpr, PRESENTATION_MAX_DPR);
  assert.ok(Math.abs(view.renderScale - view.fitScale * 2) < 1e-9);

  const low = computePresentationViewport(612, 792, 800, 600, { dpr: 0.5 });
  assert.equal(low.dpr, 1);
});

test("computePresentationViewport clamps giant renders to the pixel budget", () => {
  const view = computePresentationViewport(612, 792, 6000, 6000, { dpr: 2 });
  assert.equal(view.clamped, true);
  assert.ok(view.pixelWidth * view.pixelHeight <= PRESENTATION_MAX_PIXELS);
  assert.ok(view.pixelWidth >= 1 && view.pixelHeight >= 1);
  // The on-screen size still fills the view even though fewer pixels are rendered.
  assert.ok(view.cssWidth > 3000 && view.cssHeight > 3000);
});

test("presentationKeyAction maps every supported key", () => {
  assert.equal(presentationKeyAction("ArrowRight"), "next");
  assert.equal(presentationKeyAction("PageDown"), "next");
  assert.equal(presentationKeyAction(" "), "next");
  assert.equal(presentationKeyAction("ArrowLeft"), "prev");
  assert.equal(presentationKeyAction("PageUp"), "prev");
  assert.equal(presentationKeyAction("Home"), "first");
  assert.equal(presentationKeyAction("End"), "last");
  assert.equal(presentationKeyAction("Escape"), "exit");
  assert.equal(presentationKeyAction("f"), "fullscreen");
  assert.equal(presentationKeyAction("F"), "fullscreen");
  assert.equal(presentationKeyAction("x"), "");
});

test("swipeDirection only reacts to clearly horizontal swipes", () => {
  assert.equal(swipeDirection(200, 200, 120, 205), "next");
  assert.equal(swipeDirection(120, 200, 200, 205), "prev");
  assert.equal(swipeDirection(200, 200, 200, 120), "");
  assert.equal(swipeDirection(200, 200, 190, 205), "");
  assert.equal(swipeDirection(200, 200, 120, 205, 100), "");
});

test("presentation auto-advance options stay fixed", () => {
  assert.deepEqual(PRESENTATION_AUTO_OPTIONS, [0, 5, 10, 15]);
});
