import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { fillPdfForm, inspectPdfForm } from "../ui-shared/pdf/fill-form.js";
import { isWorkflowActionDisabled } from "../ui-shared/screens/tools.js";

const ACROFORM_FIXTURE = new URL("./fixtures/synthetic-acroform.pdf", import.meta.url);
const PASSWORD_FIXTURE = new URL("./fixtures/password-protected.pdf", import.meta.url);

test("inspectPdfForm detects all AcroForm field types and metadata on synthetic fixture", async () => {
  const bytes = new Uint8Array(await readFile(ACROFORM_FIXTURE));
  const info = await inspectPdfForm(bytes);
  assert.equal(info.pageCount, 1);
  assert.equal(info.fields.length, 6);
  assert.equal(info.fillableCount, 5);

  const byName = Object.fromEntries(info.fields.map((f) => [f.name, f]));
  assert.equal(byName.full_name.type, "text");
  assert.equal(byName.full_name.maxLength, 60);
  assert.equal(byName.notes.multiline, true);
  assert.equal(byName.agree_terms.type, "checkbox");
  assert.equal(byName.delivery_speed.type, "radio");
  assert.deepEqual(byName.delivery_speed.options, ["Standard", "Express"]);
  assert.equal(byName.country.type, "dropdown");
  assert.deepEqual(byName.country.options, ["India", "United States", "United Kingdom"]);
  assert.equal(byName.case_id.readOnly, true);
  assert.equal(byName.case_id.value, "CASE-001");
});

test("inspectPdfForm reports 0 fillable fields for non-form PDFs", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 400]);
  const bytes = new Uint8Array(await doc.save());

  const info = await inspectPdfForm(bytes);
  assert.equal(info.fields.length, 0);
  assert.equal(info.fillableCount, 0);
});

test("fillPdfForm populates all field types and preserves editability when flatten is false", async () => {
  const bytes = new Uint8Array(await readFile(ACROFORM_FIXTURE));
  const res = await fillPdfForm({
    bytes,
    flatten: false,
    values: {
      full_name: "Asha Raman",
      notes: "Line 1\nLine 2",
      agree_terms: true,
      delivery_speed: "Express",
      country: "India",
      case_id: "SHOULD-NOT-CHANGE"
    }
  });
  assert.equal(res.flattened, false);
  assert.equal(res.filledCount, 5);

  const outDoc = await PDFDocument.load(res.bytes);
  const outForm = outDoc.getForm();
  assert.equal(outForm.getTextField("full_name").getText(), "Asha Raman");
  assert.equal(outForm.getTextField("notes").getText(), "Line 1\nLine 2");
  assert.equal(outForm.getCheckBox("agree_terms").isChecked(), true);
  assert.equal(outForm.getRadioGroup("delivery_speed").getSelected(), "Express");
  assert.deepEqual(outForm.getDropdown("country").getSelected(), ["India"]);
  assert.equal(outForm.getTextField("case_id").getText(), "CASE-001");
});

test("fillPdfForm flattens fields when flatten is true so 0 editable fields remain", async () => {
  const bytes = new Uint8Array(await readFile(ACROFORM_FIXTURE));
  const res = await fillPdfForm({
    bytes,
    flatten: true,
    values: {
      full_name: "Flattened User",
      agree_terms: true,
      delivery_speed: "Standard",
      country: "United Kingdom"
    }
  });
  assert.equal(res.flattened, true);

  const outDoc = await PDFDocument.load(res.bytes);
  assert.equal(outDoc.getForm().getFields().length, 0);

  const task = pdfjsLib.getDocument({ data: new Uint8Array(res.bytes) });
  const pdf = await task.promise;
  const page = await pdf.getPage(1);
  const text = (await page.getTextContent()).items.map((i) => i.str).join(" ");
  page.cleanup();
  await task.destroy();
  assert.match(text, /Flattened User/);
});

test("fillPdfForm handles Tamil text and rejects unsupported scripts, encrypted, corrupt, 0-byte, and aborted runs", async () => {
  const bytes = new Uint8Array(await readFile(ACROFORM_FIXTURE));
  const tamilRes = await fillPdfForm({
    bytes,
    flatten: false,
    values: { full_name: "தமிழ்" }
  });
  assert.ok(tamilRes.size > 0);

  await assert.rejects(
    fillPdfForm({ bytes, values: { full_name: "नमस्ते" } }),
    /Currently English and Tamil are supported/i
  );

  const encrypted = new Uint8Array(await readFile(PASSWORD_FIXTURE));
  await assert.rejects(inspectPdfForm(encrypted), /Encrypted PDFs are not supported yet/i);
  await assert.rejects(inspectPdfForm(new TextEncoder().encode("bad")), /corrupt or not a PDF/i);
  await assert.rejects(inspectPdfForm(new Uint8Array(0)), /empty \(0 bytes\)/i);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    fillPdfForm({ bytes, values: { full_name: "Test" }, signal: controller.signal }),
    (err) => err?.name === "AbortError"
  );
});

test("Save Filled PDF CTA is disabled when 0 fillable fields exist", () => {
  assert.equal(
    isWorkflowActionDisabled({
      activeTool: "fill-form",
      step: 2,
      files: [{ name: "flat.pdf", pages: 1, status: "ready" }],
      formFields: []
    }),
    true
  );
  assert.equal(
    isWorkflowActionDisabled({
      activeTool: "fill-form",
      step: 2,
      files: [{ name: "form.pdf", pages: 1, status: "ready" }],
      formFields: [{ name: "a", readOnly: false }]
    }),
    false
  );
});
