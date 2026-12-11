# Project Audit — PDF Celer

**Audit date:** 2026-12-07  
**Audit type:** Read-only repository audit. No existing source/config file was modified, deleted, renamed, or refactored. Only `_audit/` was created.  
**Claim legend:** **CONFIRMED** = directly observed in a named file/command. **ASSUMED** = reasonable inference, not directly proven. **UNKNOWN** = no evidence available.

**Coverage:** All application source, config, CSS, HTML, tests, and public text files were read. Binary assets were intentionally not opened as text: `assets/fonts/*.woff2`, `assets/fonts/*.ttf`, `public/icons/*.png`, `tests/fixtures/*.pdf`. The gitignored private blueprint `PDFGEAR_COMPLETE_ANALYSIS_AND_WEB_REBUILD.md` was sampled by title/outline for product context only; its full contents were not audited.

**Unreadable files:** None. No text/source/config file failed to read.

---

## 1. Project name, purpose, and intended users

- **Name:** PDF Celer. **CONFIRMED** — `package.json` (`"name": "pdf-celer"`), `README.md` line 1, `index.html` `<title>PDF Celer</title>`, PWA manifest in `vite.config.js`.
- **One-line purpose:** A lightweight, offline-first, browser-based PDF toolkit whose files never leave the device. **CONFIRMED** — `README.md` line 3, `index.html` meta description, `vite.config.js` manifest description, `ui-shared/components.js` privacy line "Your files stay on this device."
- **Product origin/blueprint:** The repository contains a gitignored document titled "PDFgear Desktop 2.1.15 — Complete Static Analysis & Client-Side Web Rebuild Blueprint" (`PDFGEAR_COMPLETE_ANALYSIS_AND_WEB_REBUILD.md`). This audit treats it as the likely product/feature blueprint behind PDF Celer. **ASSUMED** that it is the origin; the document itself is **CONFIRMED**.
- **Intended users (evidence-based):**
  - Individuals who need common PDF actions (merge, split, rotate, compress, convert, sign, scan) without uploading files. **CONFIRMED** by the tool catalog in `ui-shared/tools.js` and privacy copy.
  - Desktop and mobile browser users. **CONFIRMED** by `ui-desktop/desktop.css`, `ui-mobile/mobile.css`, and `layoutForWidth()` in `ui-shared/app-state.js` (breakpoint 700 px).
  - English and Tamil document users. **CONFIRMED** by `assets/fonts/NotoSansTamil-Regular.ttf`, Tamil font strategy in `ui-shared/pdf/stamp.js`, `ui-shared/pdf/text-to-pdf.js`, and Tamil test cases.
  - PWA/offline users. **CONFIRMED** by `vite-plugin-pwa` config, `ui-shared/pwa.js`, and `public/_headers`.
- **Who it is probably not for (ASSUMED):** teams needing cloud storage, shared workspaces, server-side batch automation, enterprise e-signature audit trails, or OCR-first document management. No such code exists in the repository.
- **Documentation conflict:** `README.md` line 5 says "Status: UI prototype v0.1 (no PDF logic yet)", but real PDF engines and 135 passing tests exist. **CONFIRMED** — `README.md` vs `ui-shared/pdf/*` and `npm test` output. The README is stale.

---

## 2. Tech stack and dependency versions

| Area | Technology | Version | Evidence |
|---|---|---|---|
| Language/module system | JavaScript ES modules, no TypeScript | n/a | `package.json` `"type": "module"`; all source is `.js` |
| Build/dev server | Vite | **8.4.1** | `package.json` devDependencies |
| PWA/offline | vite-plugin-pwa (Workbox `generateSW`) | **2.0.0** | `package.json`, `vite.config.js` |
| PDF creation/editing | pdf-lib | **1.17.1** | `package.json`, `ui-shared/pdf/pdf-lib.js` |
| Font embedding | @pdf-lib/fontkit | **1.1.1** | `package.json`, `ui-shared/pdf/stamp.js` |
| PDF rendering/text | pdfjs-dist | **6.5.438** | `package.json`, `ui-shared/pdf/pdfjs.js` |
| Legacy async runtime | regenerator-runtime | **0.14.1** | `package.json`, loaded before fontkit in `ui-shared/pdf/stamp.js` |
| Styling | Hand-written CSS custom properties, no framework | n/a | `ui-shared/tokens.css`, `ui-desktop/desktop.css`, `ui-mobile/mobile.css` |
| Tests | Node.js built-in test runner (`node --test`) + `assert/strict` | Node version **UNKNOWN** (no `engines` field) | `package.json` script `"test": "node --test"`; `tests/*.test.js` |
| Test count | 135 tests, 0 failures, ~7.3 s | verified | Ran `npm test` on 2026-12-07 |
| Build result | 233 modules transformed, 658 ms, PWA precache 52 entries / 5609.36 KiB | verified | Ran `npx vite build --outDir <temp>` on 2026-12-07 |
| Lint/format | None configured | n/a | No ESLint/Prettier/Biome config at repository root |
| Hosting hints | Static hosting with Cloudflare-style `_headers` | n/a | `public/_headers`; actual host **UNKNOWN** |

**Notable dependency behavior (CONFIRMED):**
- pdf-lib and pdf.js are dynamically imported only when needed (`ui-shared/pdf/pdf-lib.js`, `ui-shared/pdf/pdfjs.js`).
- The 2 MB `NotoSans-Regular.ttf` is embedded whole for math/Unicode text; the smaller Tamil font is subset for English+Tamil text. Documented in `tests/text-tools.test.js` comments and verified by tests.
- `regenerator-runtime` is injected globally before `@pdf-lib/fontkit` to support the fontkit build.

---

## 3. Folder structure (important files)

```
PDF Celer/
├─ index.html                         App shell; loads tokens/desktop/mobile CSS and ui-shared/app.js
├─ package.json                       Scripts + exact dependency pins
├─ package-lock.json                  npm lockfile (excluded from ALL_CODE.md)
├─ vite.config.js                     Vite + PWA manifest, file handler, Workbox precache/runtime cache
├─ README.md                          Stale v0.1 "no PDF logic" README
├─ .gitignore                         Ignores node_modules, dist, .env, logs, private test/docs files
├─ PDFGEAR_COMPLETE_ANALYSIS_AND_WEB_REBUILD.md   Gitignored private reverse-engineering/rebuild blueprint
├─ core/
│  └─ index.js                        Dead file: only `export {};`
├─ platform/
│  └─ platform.js                     File pickers, save/download, camera, PWA launch queue, platform shims
├─ ui-shared/
│  ├─ app.js                          Main controller: global state, event delegation, tool run functions
│  ├─ app-state.js                    Initial state, tool opening, 3-step workflow, responsive breakpoint
│  ├─ tools.js                        34-tool catalog with ready/basic/soon status
│  ├─ components.js                   Shell: sidebar, topbar, mobile nav, modals, tool icons, helpers
│  ├─ storage.js                      In-memory Map only (theme not persisted across reloads)
│  ├─ pwa.js                          Service-worker update registration/apply
│  ├─ icons.js                        Inline SVG icon set
│  ├─ format.js                       File-size formatting
│  ├─ tokens.css                      Font faces, dark/light design tokens
│  ├─ components/
│  │  ├─ page-picker.js               Thumbnail page selection/reorder UI
│  │  └─ page-range.js                Page-range validation/rendering
│  ├─ router/
│  │  ├─ render.js                    Full-shell render + screen dispatch
│  │  └─ lazy.js                      Lazy screen module loading/caching
│  ├─ screens/
│  │  ├─ home.js                      Home, recent files, My Files, onboarding, error, skeleton
│  │  ├─ tools.js                     Tool catalog, 3-step wizard, processing/result screens
│  │  ├─ viewer.js                    pdf.js viewer, thumbnails, password prompt, fake search/bookmarks
│  │  ├─ editor.js                    Canvas editor UI: text/marks/highlight/draw, colors, undo
│  │  ├─ signature.js                 Signature workspace: draw/type/upload, placement handles
│  │  ├─ scan.js                      Camera/photo capture, crop, rotate, filters, page order
│  │  ├─ pages-manager.js             Preview-only page manager (mutates fake page order)
│  │  └─ settings.js                  Settings UI (some controls are cosmetic)
│  └─ pdf/
│     ├─ pdf-lib.js                   Lazy pdf-lib loader
│     ├─ pdfjs.js                     Lazy pdf.js loader + worker URL
│     ├─ errors.js                    Encrypted/corrupt error classification
│     ├─ inspect.js                   PDF byte/file inspection
│     ├─ merge.js                     Merge engine
│     ├─ split.js                     Split + page-range parsing
│     ├─ zip.js                       Store-only ZIP writer + CRC32
│     ├─ compress.js                  Lossless re-save + strong raster compression
│     ├─ page-tools.js                Rotate/delete/extract/reorder/insert-blank engines
│     ├─ stamp.js                     Watermark/header-footer/page-number engine + font strategy
│     ├─ image-to-pdf.js              JPEG/PNG/WebP to PDF, EXIF orientation, HEIC rejection
│     ├─ pdf-to-image.js              Render pages to PNG/JPEG or ZIP
│     ├─ text-to-pdf.js               Text to PDF, English/Tamil/math, pagination
│     ├─ pdf-to-text.js               Text extraction via pdf.js
│     ├─ fill-form.js                 AcroForm inspect/fill/flatten
│     ├─ signature.js                 Signature image cleanup + placement/embedding engine
│     ├─ editor-engine.js             Editor annotation → PDF drawing engine
│     ├─ scan.js                      Scan crop/filter/dimension helpers
│     └─ scan-name.js                 Safe scan filename helpers
├─ ui-desktop/desktop.css             Desktop layout + editor/viewer/scan refinements
├─ ui-mobile/mobile.css               Mobile layout, bottom nav, safe-area spacing
├─ public/
│  ├─ _headers                        nosniff, referrer policy, camera permission, cache rules
│  └─ icons/                          SVG/PNG app icons
├─ assets/fonts/                      Inter/Sora/JetBrains WOFF2, NotoSans + Tamil TTF, OFL licenses
├─ tests/                             16 Node test files (3,018 lines) + password/AcroForm PDF fixtures
├─ builds/README.md                   Stale build-target note (says prototype/dummy adapter)
└─ dist/                              Existing generated build output (skipped)
```

---

## 4. Architecture and data flow

### Runtime architecture (all CONFIRMED)

1. **Entry:** `index.html` mounts `<div id="app">` and loads `ui-shared/app.js` as a module.
2. **Controller:** `ui-shared/app.js` creates one mutable global `state` object (`Object.assign(createInitialState(), { ... })`), installs event listeners, and delegates all clicks through `data-*` attributes.
3. **Render loop:** every state change calls `render()` from `ui-shared/router/render.js`, which writes the whole shell into `app.innerHTML` and dispatches to a screen module.
4. **Lazy screen loading:** `ui-shared/router/lazy.js` dynamically imports `screens/tools.js`, `viewer.js`, `editor.js`, `scan.js`, or `pages-manager.js` on first use and caches the module promise.
5. **Tool workflow:** `openTool()` in `ui-shared/app-state.js` validates the tool status and seeds tool-specific state. The wizard is three steps (`step: 1 → 2 → 3`), rendered by `screens/tools.js`.
6. **PDF engines:** DOM-light modules in `ui-shared/pdf/*` do the actual work. They are dynamically imported by `run*` functions in `app.js`, so the initial shell stays small.
7. **Platform boundary:** `platform/platform.js` wraps browser APIs: hidden file input pickers, Blob download via temporary anchor, `getUserMedia` camera capture, PWA `launchQueue`, iOS detection.
8. **No backend:** no server, database, API client, authentication, analytics, or upload path exists. PDF bytes stay in memory and are saved through a Blob URL.

### Data flow for a real tool (example: Merge)

```
Click data-tool="merge"
  → openTool(state, "merge") → screen "tool", step 1, files []
  → data-action="add-file" → pickMultipleFiles() → File objects
  → inspectPdfFile()/pdf-lib → { name, size, pages, status }
  → state.files[] → step 2 → data-action="start-processing"
  → beginProcessing() → screen "processing", AbortController + runId
  → runMerge() → dynamic import pdf/merge.js → mergePdfs(entries)
  → Uint8Array bytes → state.result { name, bytes, pageCount, failures }
  → result screen → data-action="save-result" → saveFile(bytes, name)
  → Blob → temporary <a download> → URL.revokeObjectURL()
```

### Editor/Signature/Scan data flow (CONFIRMED)

- **Editor:** `screens/editor.js` renders the page with pdf.js to a canvas, paints an overlay canvas, keeps annotations in `state.editorAnnotations`, and saves through `pdf/editor-engine.js` → pdf-lib.
- **Signature:** `screens/signature.js` builds a signature PNG (draw pad, typed font, or uploaded photo), optionally removes paper background via `pdf/signature.js`, then `applySignatures()` embeds images at mapped PDF coordinates.
- **Scan:** `screens/scan.js` captures camera frames/files, applies crop/rotation/filter helpers from `pdf/scan.js` using canvas pixel data, then `runScan()` builds a PDF.
- **Viewer:** `screens/viewer.js` renders pages/thumbnails with pdf.js and supports password prompts; its in-app search and bookmark panels are placeholders (see §8).

### State and concurrency

- State is **in-memory only**. `ui-shared/storage.js` is a `Map`; only the theme is written to it, so the theme resets when the tab reloads. **CONFIRMED** — `storage.js` lines 1–13 and `app.js` lines 24, 1552–1554.
- Long jobs use `AbortController` plus a `Symbol` run token (`state.processingRun`) so cancelled/late results are discarded. **CONFIRMED** — `app.js` `beginProcessing()` and engines checking `signal`.
- Errors from engines are normalized to "Encrypted PDFs are not supported yet." or "This file is corrupt or not a PDF." **CONFIRMED** — `ui-shared/pdf/errors.js`.

---

## 5. Features — Working / Half-built / Broken / Planned (evidence only)

### 5.1 Working (real bytes, real processing)

| Feature | What works | Evidence |
|---|---|---|
| Merge PDFs | Copies every page in file order; skips corrupt/encrypted inputs with per-file failures; aborts if none usable | `ui-shared/pdf/merge.js`; `tests/merge-split.test.js`; `app.js runMerge()` |
| Split PDF | Range-based split and every-page split; ZIP output for multiple files; page-range parser with validation | `ui-shared/pdf/split.js`, `ui-shared/pdf/zip.js`; `tests/merge-split.test.js` |
| Compress | Lossless re-save with object streams; Strong raster mode with DPI/quality presets, 16 MP cap, cancellation; honest "already optimized" result | `ui-shared/pdf/compress.js`; `tests/compress.test.js`; `app.js runCompress()` |
| Rotate / Delete / Extract / Reorder / Insert blank | Real page operations via pdf-lib; rotation adds to existing rotation; cannot delete all pages; blank page sizes neighbour/A4/Letter | `ui-shared/pdf/page-tools.js`; `tests/page-tools.test.js` |
| Page numbers / Watermark / Header & footer | Real stamping; formats, ranges, skip-first-page, center/tiled watermark, token expansion, rotated/CropBox-aware coordinates | `ui-shared/pdf/stamp.js`; `tests/stamp.test.js` |
| English/Tamil/math text | Helvetica for ASCII, Tamil subset for English+Tamil, full NotoSans for math glyphs; unsupported scripts rejected with named characters | `ui-shared/pdf/stamp.js`, `text-to-pdf.js`; `tests/stamp.test.js`, `tests/text-tools.test.js` |
| Image → PDF | JPEG/PNG/WebP, EXIF orientation, 20 MP downscaling, A4/Letter/Fit, margins/orientation; HEIC/HEIF rejected clearly | `ui-shared/pdf/image-to-pdf.js`; `tests/image-pdf.test.js` |
| Text → PDF | Multi-page pagination, 500 KB limit, English/Tamil/math, title-based filename | `ui-shared/pdf/text-to-pdf.js`; `tests/text-tools.test.js` |
| PDF → Image | PNG/JPEG, page ranges, scale cap, ZIP for multiple pages, single image for one page, cancellation | `ui-shared/pdf/pdf-to-image.js`; `tests/image-pdf.test.js` |
| PDF → Text | Extracts selectable text via pdf.js with page headers/range; rejects scanned/no-text and encrypted files | `ui-shared/pdf/pdf-to-text.js`; `tests/text-tools.test.js` |
| Fill form | Detects text/checkbox/radio/dropdown/read-only fields; fills; editable or flattened export; Tamil support | `ui-shared/pdf/fill-form.js`; `tests/fill-form.test.js`; `tests/fixtures/synthetic-acroform.pdf` |
| Add signature | Draw/type/upload signature; paper-background removal; placement mapping for 0/90/180/270 and CropBox; embeds each unique signature once | `ui-shared/pdf/signature.js`, `screens/signature.js`; `tests/signature.test.js` |
| Scan → PDF | Camera capture with rear-camera fallback, photo picker fallback, crop handles/insets, 90° rotation, original/enhanced/grayscale/BW filters, page reorder/delete, A4/Letter/Fit | `platform/platform.js`, `screens/scan.js`, `pdf/scan.js`; `tests/scan.test.js` |
| Viewer | Real pdf.js rendering, page navigation/zoom, thumbnails, password prompt (wrong password handled) | `screens/viewer.js`; `tests/viewer.test.js`, `tests/pwa.test.js` |
| Editor | Text, checkmark, cross, highlight, freehand draw; auto font-size matching; color palette; move/nudge/duplicate/delete; undo; save to PDF; rotated/CropBox pages | `screens/editor.js`, `pdf/editor-engine.js`; `tests/editor.test.js` |
| PWA/offline | Manifest, standalone mode, update banner, service-worker registration, launch-file handler, install button, iOS hint | `vite.config.js`, `ui-shared/pwa.js`, `platform/platform.js`; `tests/pwa.test.js` |
| Responsive shell | Desktop sidebar vs mobile bottom navigation at 700 px; mobile content/toast clearance for FAB | `app-state.js layoutForWidth`; `tests/mobile-layout.test.js` |
| Theme switching | Dark/Light/System applied to `data-theme` | `app.js` lines 1550–1557, `router/render.js` line 54 |

### 5.2 Half-built (present but not complete/honest)

| Area | Status | Evidence |
|---|---|---|
| In-app PDF search | Panel opens, but result count is hardcoded `0 results`; no search logic | `screens/viewer.js` line 486 |
| Bookmarks | Panel shows "No bookmarks in this sample document."; no bookmark model | `screens/viewer.js` line 487 |
| Settings persistence | Theme is written to an in-memory Map, so it is lost on reload; compression default is stored but not used by runs; language choice has no i18n effect; "Storage used" is hardcoded 2.4 MB | `storage.js`; `settings.js` line 12; `app.js` line 1546; `grep compression` shows only assignment |
| Pages manager | Buttons mutate a fake `pageOrder` array and show "preview updated"; no real PDF is changed | `screens/pages-manager.js`; `app.js` lines 1567–1581 |
| Share | `shareFile()` returns `{ shared: true }` without Web Share API or file transfer | `platform/platform.js` lines 108–110; `app.js` lines 1869–1873 |
| Home "Recent files" | First load seeds `files: [{ name: "Quarterly report.pdf", size: "2.4 MB", pages: 12 }]` and renders hardcoded "12 pages · 2.4 MB · Today" even with no opened file | `app-state.js` line 22; `app.js` lines 25, 50; `screens/home.js` lines 32–42 |
| Print / save location / rate / privacy / undo / redo global actions | Toast-only "UI preview" stubs | `app.js` lines 2005–2011, 2356 |
| Onboarding copy | Says "Every workflow in this preview uses sample data", which is no longer true for 19 tools | `screens/home.js` line 52 |
| Settings "About" | Says "PDF Celer UI prototype · version 0.1.0" | `screens/settings.js` line 24 |
| `runPlatform` error copy | Real file-open failures say "The demo action could not be completed." | `app.js` line 454 |
| Dev-only preview states | Recovery/error/large-file/skeleton dialogs are intentionally demo-only | `settings.js` lines 21–24; `components.js` lines 98, 104 |

### 5.3 Broken or unsupported (real limitations)

- **Encrypted/password-protected PDFs are not editable or transformable.** Most engines throw "Encrypted PDFs are not supported yet."; the viewer can prompt for a password, but Merge/Split/Compress/Page tools/Stamps/Editor/Fill/Signature reject encrypted input. **CONFIRMED** — `pdf/errors.js`, `tests/*` rejection cases. PDF→Image is an exception because pdf.js can render with a password (`tests/image-pdf.test.js`).
- **HEIC/HEIF input is rejected** with a clear message; iPhone HEIC photos must be converted first. **CONFIRMED** — `pdf/image-to-pdf.js`, `tests/image-pdf.test.js`.
- **Only English + Tamil text is supported** for generated/stamped content; Hindi and other scripts are rejected with named characters. **CONFIRMED** — `tests/text-tools.test.js`, `tests/fill-form.test.js`.
- **OCR is not implemented.** Scanned PDFs are image-only; "Make Searchable (OCR)" is marked `soon`. **CONFIRMED** — `tools.js`; `tests/text-tools.test.js` confirms scanned PDFs have no selectable text.
- **Strong compression is lossy by design** (rasterizes pages; text becomes non-selectable). **CONFIRMED** — result copy in `screens/tools.js` lines 889–891 and `pdf/compress.js`.
- **No persistence for opened files, recent files, settings, drafts, or signatures.** Everything except a within-session theme value dies on reload. **CONFIRMED** — `storage.js`, global state in `app.js`.
- **Build emits chunk-size warnings** for `pdf.worker.min` (1.27 MB), `fontkit` (710.68 kB), `pdf` (444.22 kB), `es` (382.18 kB). **CONFIRMED** — build output. This is a performance warning, not a build failure.
- **pdf.js standard-font warning in Node tests:** `Ensure that the standardFontDataUrl API parameter is provided.` is printed repeatedly. Browser rendering may substitute standard fonts for some PDFs. Impact **UNKNOWN**, cause **CONFIRMED** in test output; `pdfjs.js` sets only `workerSrc`.

### 5.4 Planned only (tool catalog status `soon`) — 15 tools

Crop Pages, Resize Pages, PDF to Word, PDF to Excel, PDF to PPT, Word to PDF, Excel to PDF, Stamps, Comments, Protect with Password, Unlock PDF, Make Searchable (OCR), Read Aloud, Presentation Mode, Print.

**CONFIRMED** — `ui-shared/tools.js` definitions array; `openTool()` refuses tools whose status is `soon` (`app-state.js` line 57); `tests/app-state.test.js` asserts these are excluded from ready tools.

---

## 6. Install, run, build — exact commands

### Verified commands

```bash
# 1. Install dependencies (lockfile exists; npm ci is reproducible)
npm ci
# or, if intentionally updating dependencies:
npm install

# 2. Development server (Vite default port 5173)
npm run dev
# open http://localhost:5173

# 3. Production build (outputs to ./dist by default)
npm run build

# 4. Preview the production build
npm run preview

# 5. Run the test suite
npm test
# equivalent to: node --test
```

**Verified results (2026-12-07):**
- `npm test` → **135 tests, 135 pass, 0 fail, 0 cancelled, 0 skipped**, ~7.32 s. **CONFIRMED**.
- `npx vite build --outDir <temp>` → **success**, 233 modules transformed, 658 ms, PWA `generateSW`, **52 precache entries / 5609.36 KiB**. **CONFIRMED**.
- The build also emitted non-fatal `[plugin builtin:vite-reporter]` chunk-size warnings (>500 kB). **CONFIRMED**.

### Environment requirements

- Node.js + npm are required. **CONFIRMED** by `package.json` scripts and lockfile.
- Exact minimum Node version is **UNKNOWN** — `package.json` has no `engines` field. Vite 8's documented minimum was not independently verified in this audit.
- A modern browser is required for runtime features: ES modules, Canvas 2D, Blob/URL, Service Worker, `getUserMedia` (camera), `launchQueue` (PWA file handling), Clipboard API. **CONFIRMED** by API usage.
- Camera requires HTTPS or `localhost`; the app detects insecure context. **CONFIRMED** — `platform.js` lines 187–189, `cameraErrorMessage()`.

### What does **not** exist

- No `lint` script and no lint config. **CONFIRMED** — `package.json` has only `dev`, `build`, `preview`, `test`.
- No `typecheck` script (the project is plain JavaScript). **CONFIRMED**.
- No CI workflow file at the repository root. **CONFIRMED** by top-level listing.
- `builds/README.md` tells users to run `python -m http.server 8000` and says "No packages need to be installed"; this is **stale and misleading** for a Vite app with bare-module imports. **CONFIRMED**.

---

## 7. External services, APIs, databases, and environment variables

- **Backend/API:** None. **CONFIRMED** — no server code, no API client, no `fetch` to an application endpoint.
- **Database/storage service:** None. No IndexedDB, localStorage, sessionStorage, SQL, or remote storage usage. **CONFIRMED** — a full-text search for `localStorage|sessionStorage|indexedDB` found no matches in source; `storage.js` uses a `Map`.
- **Analytics/telemetry/error reporting:** None. **CONFIRMED** — no analytics SDK, no Sentry, no network calls.
- **Network calls:** The only runtime `fetch` in application code is `fetch(url)` for a bundled font asset in `ui-shared/pdf/stamp.js` (same-origin `assets/fonts/*.ttf`, with a Node filesystem fallback for tests). **CONFIRMED** — grep for `fetch(` returned only `stamp.js` line 31.
- **External browser APIs used:** File/Blob/URL, Canvas 2D, `navigator.mediaDevices.getUserMedia`, Service Worker/`virtual:pwa-register`, `window.launchQueue`, `navigator.clipboard`, `matchMedia`, `window.scrollTo`. **CONFIRMED**.
- **Environment variables:** None read. No `process.env`, `import.meta.env`, or `VITE_*` access. `.env` is listed in `.gitignore` but no `.env` file is present and no code reads one. **CONFIRMED**.
- **Secrets/API keys:** None found. A targeted scan for `API_KEY|SECRET|TOKEN|PASSWORD|process.env|import.meta.env`, cloud key patterns, and private-key blocks found no production credentials. The only "password" strings are UI labels, a viewer password callback, and a test-only PDF fixture whose password is used solely by tests. The generator redacts that fixture password in `_audit/ALL_CODE.md`. **CONFIRMED**; no secret values are reproduced in this audit.
- **Hosting configuration:** `public/_headers` contains `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self)`, and cache rules for `index.html`, `sw.js`, `manifest.webmanifest`, and `assets/*`. The file format matches Cloudflare Pages/Netlify-style static headers; the actual provider is **UNKNOWN**.
- **Third-party services at build time:** npm registry only (dependencies). **ASSUMED** normal npm usage; no private registry config was found.
- **License assets:** OFL license texts for the bundled fonts are present (`assets/fonts/OFL-LICENSES.txt`, `OFL-NOTO.txt`). **CONFIRMED**.

---

## 8. Bugs, errors, security issues, and dead code (ranked)

### High severity

1. **Misleading sample/recent-file state on first load.** `createInitialState()` seeds a fake "Quarterly report.pdf" (`app-state.js` line 22), and the home recent card renders hardcoded "1 / 12", "12 pages", "2.4 MB", "Today" (`screens/home.js` lines 33–38) while `pdfFile` is `null`. A new user sees a file they never opened. Clicking it opens the viewer, which correctly falls back to a "No PDF open" empty state (`screens/viewer.js` line 474), so the failure is confusing rather than a crash. **CONFIRMED**.
2. **Share reports success without sharing.** `shareFile()` returns `{ shared: true }` and never calls `navigator.share` or transfers bytes (`platform/platform.js` lines 108–110). The UI then toasts "Share preview ready" (`app.js` lines 1869–1873). **CONFIRMED**. Risk: user believes a file was shared when it was not. (The Share button is only rendered for demo results, but the stub is still a false-success API.)
3. **No real persistence despite persistence-shaped UI.** `storage.js` is an in-memory `Map`; theme resets on reload, settings are not saved, and opened files/recent files are never stored. `settings.js` presents "Default save location", "Storage used", and "Recent files" as if persistence exists. **CONFIRMED**. Risk: user expectation mismatch and loss of preferences.
4. **Stale/contradictory documentation.** `README.md` says "UI prototype v0.1 (no PDF logic yet)" and `builds/README.md` says the platform adapter returns dummy results and no packages are needed. Both are false for the current code and can cause wrong setup steps. **CONFIRMED**.

### Medium severity

5. **Viewer search and bookmarks are non-functional placeholders.** The search panel always shows "0 results"; bookmarks always say "No bookmarks in this sample document." (`screens/viewer.js` lines 486–487). **CONFIRMED**. Risk: users think search found nothing or that bookmarks are broken.
6. **Page manager edits a fake model, not the PDF.** `pages-manager.js` and `app.js` (lines 1567–1581) mutate `state.pageOrder` and toast "preview updated"; no bytes are produced or saved. **CONFIRMED**. Risk: user may believe pages were rotated/deleted/extracted.
7. **Encrypted-PDF behavior is inconsistent.** Viewer accepts a password, but most transformation engines reject encrypted input; the message is "not supported yet" (`pdf/errors.js`). **CONFIRMED**. Risk: confusing dead ends after a successful viewer unlock.
8. **Missing pdf.js `standardFontDataUrl`.** Test runs repeatedly warn `Ensure that the standardFontDataUrl API parameter is provided.` (`ui-shared/pdf/pdfjs.js` sets only `workerSrc`). **CONFIRMED warning**; user-visible impact is **UNKNOWN** (possible substitute fonts for some PDFs).
9. **No Content-Security-Policy.** `public/_headers` sets `nosniff`, referrer policy, and camera permission, but no CSP. The app renders large HTML strings through `innerHTML`. Dynamic values are generally passed through `escapeHtml`, but there is no automated XSS regression test. **CONFIRMED** for headers and `innerHTML`; residual XSS risk **ASSUMED** low but unproven.
10. **Large initial/offline payload.** Build precaches 52 entries / 5609.36 KiB, including a 2 MB NotoSans font and a 1.27 MB pdf.js worker; Vite warns about chunks >500 kB. **CONFIRMED**. Risk: slow first load and large cache on mobile.

### Low severity

11. **"Demo" error copy on real actions.** `runPlatform()` sets "The demo action could not be completed." for real file-open failures (`app.js` line 454). **CONFIRMED**.
12. **Dead code: `core/index.js` and an unused state flag.** `core/index.js` contains only `export {};` and is not imported anywhere; `state.processing: false` (`app.js` line 55) is never read or updated. **CONFIRMED**.
13. **Unreachable demo branches in `screens/tools.js`.** `renderDemoOptions`, the `password-demo` field, "This demo is simulating…", and "This is a fake success result. No PDF was changed." remain shipped, but `openTool()` refuses `soon` tools, so these paths cannot be reached through normal UI. **CONFIRMED** — `tools.js` lines 492–501, 822, 887; `app-state.js` line 57.
14. **Stale onboarding/settings copy.** "Every workflow in this preview uses sample data" and "UI prototype · version 0.1.0" contradict the implemented engines. **CONFIRMED** — `home.js` line 52; `settings.js` line 24.
15. **Hardcoded home accessibility label.** `aria-label="Open Quarterly report PDF"` does not follow the current filename. **CONFIRMED** — `home.js` line 34.
16. **No lint/format/CI gates.** Style and correctness are enforced only by tests. **CONFIRMED**.
17. **Test brittleness (minor).** Some tests assert exact user-facing strings (`tests/scan.test.js`, `tests/tool-workflow.test.js`, `tests/text-tools.test.js`), so copy edits can fail tests even when behavior is correct. **CONFIRMED**.
18. **`builds/` is a stale build-target document.** It recommends a Python static server, which would not resolve bare npm imports used by `pdfjs-dist`/`pdf-lib`. **CONFIRMED**.

### Security positives (verified)

- No hardcoded secrets, API keys, tokens, or private keys. **CONFIRMED**.
- No file upload or remote processing path; files stay in browser memory. **CONFIRMED**.
- No `eval`, `new Function`, or `document.write`. **CONFIRMED** — grep found none.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, camera permission limited to self, and immutable asset caching are present. **CONFIRMED**.
- `escapeHtml` is used for dynamic filenames, errors, text previews, and field values in the inspected screens. **CONFIRMED** by spot-check; completeness is **ASSUMED**.

---

## 9. Honest completion percentage

### Headline

- **Feature-breadth completion against the advertised 34-tool catalog: 19/34 ≈ 56%.** The catalog contains 19 workable tools (18 `ready` + Compress `basic`) and 15 `soon` tools. **CONFIRMED** — `ui-shared/tools.js`, `tests/app-state.test.js`.
- **Overall completion as a usable personal/offline v1 for the implemented tools: ≈ 65%.** **ASSUMED** weighted estimate, explained below.

### Why 65% (not higher)

| Area | Estimate | Reasoning |
|---|---:|---|
| Core PDF engines | 80% | Merge, split, compress, page tools, stamps, image/text conversions, form fill, signature, scan, editor are real and covered by 135 passing tests. Missing encrypted-PDF transforms and some edge cases. |
| Tool catalog | 56% | 15 tools are explicitly `soon`; Word/Excel/PPT/OCR/password tools are absent. |
| UI/UX shell | 80% | Polished responsive shell, dark/light tokens, PWA, tool wizard, mobile layout. Some controls are cosmetic (search, bookmarks, pages manager, share). |
| State/persistence | 20% | In-memory only; no localStorage/IndexedDB/File System Access; theme resets. |
| Documentation | 20% | README and `builds/README.md` are materially wrong; onboarding/settings copy stale. |
| Security/hardening | 65% | No secrets, no upload, no eval, nosniff/referrer policy; but no CSP, no XSS regression suite, no dependency audit automation. |
| Testing | 80% | 135 tests, strong engine coverage; no browser E2E for file picker/canvas/camera, no coverage report. |
| Performance | 65% | Lazy engines are good; 5.6 MB precache and >500 kB chunks are heavy for mobile. |

**If the product is judged only on the 19 implemented tools, it is close to a credible v1 (~75–80%).** If judged on the full 34-tool promise, it is just over half done. **ASSUMED** — the owner's target scope is unknown (see §11).

---

## 10. Prioritized task list

### P0 — correctness, trust, and honesty (do first)

1. **Remove the seeded fake file and hardcoded recent-file metadata.** Start with an empty state; only show a recent card after a real file is opened, and render real name/size/page count. Files: `app-state.js`, `app.js`, `screens/home.js`.
2. **Implement real sharing or remove the Share action.** Use `navigator.share({ files })` with capability detection, or delete the button and stub. Files: `platform/platform.js`, `app.js`, `screens/tools.js`.
3. **Implement real persistence or relabel the UI.** Store theme/settings in `localStorage` (or IndexedDB for recent-file metadata), and remove "Storage used / Default save location" claims until implemented. Files: `storage.js`, `app.js`, `screens/settings.js`.
4. **Fix documentation to match reality.** Update `README.md` (real status, Node/Vite requirements, commands), replace/remove `builds/README.md`, and correct onboarding/settings copy. Files: `README.md`, `builds/README.md`, `screens/home.js`, `screens/settings.js`.
5. **Make viewer search/bookmarks and pages manager either real or hidden.** Do not ship controls that silently do nothing. Files: `screens/viewer.js`, `screens/pages-manager.js`, `app.js`.

### P1 — robustness and security

6. **Unify encrypted-PDF handling.** Detect encryption early, offer password entry consistently, and either pass the password to engines that can support it or clearly block with one consistent message. Files: `pdf/errors.js`, `pdf/pdf-lib.js`, all engines, `app.js`.
7. **Add a CSP to `public/_headers`** (script/style/img/font/connect/worker directives compatible with Vite output) and add an XSS regression test for escaped fields. Files: `public/_headers`, new test.
8. **Add lint/format/CI.** ESLint + Prettier (or Biome), `npm run lint`, and a CI job running `npm ci && npm test && npm run build`. Files: `package.json`, new config, CI workflow.
9. **Provide `standardFontDataUrl` to pdf.js** by shipping/copying `standard_fonts` and setting the URL in `pdfjs.js`; verify standard-font PDFs render correctly. Files: `ui-shared/pdf/pdfjs.js`, `vite.config.js`.
10. **Reduce payload/cache size.** Manual chunking, lazy-load the 2 MB NotoSans font only when math text is used, consider excluding it from precache, and raise/justify the chunk warning budget. Files: `vite.config.js`, `pdf/stamp.js`, `pdf/text-to-pdf.js`.

### P2 — feature completion and quality

11. **Implement the highest-value `soon` tools:** Crop Pages, Resize Pages, Protect with Password, Unlock PDF, then OCR. Word/Excel/PPT conversions need a deliberate client-side or server strategy.
12. **Add browser E2E tests** (Playwright) for file picker, canvas editor, signature placement, camera fallback, and save download.
13. **Accessibility audit:** focus management in modals/editor, keyboard operation of page picker, ARIA live regions, color contrast beyond the existing light-theme check.
14. **Decide on Tamil UI localization.** Either implement the language setting or remove it.
15. **Add dependency/security automation** (`npm audit` in CI, Dependabot/Renovate) and a documented browser support matrix.
16. **Add real recent-file/draft storage only if privacy model allows it**, with an explicit clear/delete flow.

---

## 11. Questions only the owner can answer

1. **Target v1 scope:** Is v1 the 19 implemented tools, or must all 34 catalog entries work before launch?
2. **Hosting:** Where will this be deployed (Cloudflare Pages, Netlify, Vercel, self-hosted)? Is `public/_headers` written for that provider?
3. **Offline guarantee:** Must the app remain 100% offline after first load? If yes, how should Word/Excel/PPT conversion and OCR be delivered (WASM only, or is a server allowed)?
4. **Data retention/privacy:** Should recent files, drafts, signatures, and settings persist on the device? If yes, is localStorage/IndexedDB acceptable, or is "nothing is stored" a hard promise?
5. **Document support:** Is rejecting password-protected PDFs, HEIC photos, and non-English/Tamil scripts acceptable for v1?
6. **Language:** Is Tamil required for the interface, or only for generated PDF text? Should the Language setting be implemented or removed?
7. **Performance budget:** Is a ~5.6 MB offline precache (including a 2 MB font and 1.27 MB worker) acceptable on your target devices? What is the maximum file size/page count to support?
8. **Platforms:** Which browsers/devices are first-class (iOS Safari camera/PWA quirks, Android Chrome, desktop Chrome/Edge/Firefox/Safari)?
9. **Legal/IP:** Is PDF Celer intended as a clean-room rebuild inspired by PDFgear? Has the feature/blueprint document been reviewed for licensing/trademark risk? (The repository includes a reverse-engineering blueprint of PDFgear 2.1.15.)
10. **Branding:** Is "PDF Celer" the final product name, and are the current icons/colors final?
11. **Analytics/telemetry:** Is any crash reporting or usage analytics allowed, or must the app stay fully no-network?
12. **Accessibility target:** Is WCAG 2.2 AA a requirement? If yes, it should become an explicit acceptance gate.
13. **Distribution:** Is a native/desktop/mobile package planned? `builds/README.md` says Android and Windows are "not configured yet."
14. **Who is the primary user?** Personal/student use, small business, or enterprise? This changes priorities (OCR/forms/e-sign vs. simplicity).
15. **Test/quality bar:** Is the current 135-test suite the quality gate, or do you want coverage thresholds and browser E2E before release?
