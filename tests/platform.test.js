import assert from "node:assert/strict";
import test from "node:test";

function installBrowserStubs() {
  const state = {
    blobs: [],
    revoked: [],
    appended: [],
    clicks: 0,
    removed: 0
  };
  const anchor = {
    style: {},
    href: "",
    download: "",
    rel: "",
    click() { state.clicks += 1; },
    remove() { state.removed += 1; }
  };
  const previous = {
    document: globalThis.document,
    URL: globalThis.URL,
    window: globalThis.window
  };

  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "a");
      return anchor;
    },
    body: {
      appendChild(node) { state.appended.push(node); }
    }
  };
  globalThis.URL = {
    createObjectURL(blob) {
      state.blobs.push(blob);
      return "blob:test-url";
    },
    revokeObjectURL(url) { state.revoked.push(url); }
  };
  globalThis.window = {
    setTimeout(callback) { callback(); return 1; },
    clearTimeout() {}
  };

  return {
    anchor,
    state,
    restore() {
      if (previous.document === undefined) delete globalThis.document;
      else globalThis.document = previous.document;
      if (previous.URL === undefined) delete globalThis.URL;
      else globalThis.URL = previous.URL;
      if (previous.window === undefined) delete globalThis.window;
      else globalThis.window = previous.window;
    }
  };
}

test("saveFile downloads real bytes through a temporary anchor and revokes the URL", async () => {
  const browser = installBrowserStubs();
  try {
    const { saveFile } = await import("../platform/platform.js");
    const result = await saveFile(new Uint8Array([37, 80, 68, 70]), "merged.pdf");

    assert.deepEqual(result, { saved: true, name: "merged.pdf", size: 4 });
    assert.equal(browser.state.clicks, 1);
    assert.equal(browser.state.removed, 1);
    assert.equal(browser.anchor.href, "blob:test-url");
    assert.equal(browser.anchor.download, "merged.pdf");
    assert.deepEqual(browser.state.appended, [browser.anchor]);
    assert.deepEqual(browser.state.revoked, ["blob:test-url"]);
    assert.equal(browser.state.blobs[0].type, "application/pdf");
    assert.equal(browser.state.blobs[0].size, 4);
  } finally {
    browser.restore();
  }
});

test("saveFile marks ZIP exports with the ZIP mime type", async () => {
  const browser = installBrowserStubs();
  try {
    const { saveFile } = await import("../platform/platform.js");
    await saveFile(new Uint8Array([80, 75, 3, 4]), "split.zip");
    assert.equal(browser.state.blobs[0].type, "application/zip");
    assert.equal(browser.anchor.download, "split.zip");
  } finally {
    browser.restore();
  }
});

test("saveFile keeps the fake-save behavior used by demo tools", async () => {
  const { saveFile } = await import("../platform/platform.js");
  const result = await saveFile({ name: "Demo export.pdf" });
  assert.deepEqual(result, { saved: true, name: "Demo export.pdf" });
});
