import { isEncryptedPdfError } from "./errors.js";
import { loadPdfLib } from "./pdf-lib.js";
import { prepareFontPlan } from "./stamp.js";

function cleanFieldLabel(name) {
  const base = String(name ?? "")
    .replace(/\[\d+\]$/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!base) return "Field";
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function isSupportedFormChar(ch) {
  if (/\s/.test(ch)) return true;
  const cp = ch.codePointAt(0);
  if (cp >= 0x0020 && cp <= 0x024F) return true;
  if (cp >= 0x0B80 && cp <= 0x0BFF) return true;
  if (cp >= 0x2000 && cp <= 0x206F) return true;
  return false;
}

function abortError() {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

async function loadAcroFormDoc(bytes) {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error("This file is empty (0 bytes).");
  }
  const lib = await loadPdfLib();
  let pdfDoc;
  try {
    pdfDoc = await lib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    throw new Error(isEncryptedPdfError(error)
      ? "Encrypted PDFs are not supported yet."
      : "This file is corrupt or not a PDF.");
  }
  return { pdfDoc, lib };
}

export async function inspectPdfForm(bytes) {
  const { pdfDoc, lib } = await loadAcroFormDoc(bytes);
  const {
    PDFName,
    PDFTextField,
    PDFCheckBox,
    PDFRadioGroup,
    PDFDropdown,
    PDFOptionList
  } = lib;

  let hasXfa = false;
  try {
    const acro = pdfDoc.catalog.lookup(PDFName.of("AcroForm"));
    if (acro && typeof acro.has === "function") {
      hasXfa = acro.has(PDFName.of("XFA"));
    }
  } catch {
    hasXfa = false;
  }

  let rawFields = [];
  try {
    rawFields = pdfDoc.getForm().getFields();
  } catch {
    rawFields = [];
  }

  const fields = [];
  for (const field of rawFields) {
    const name = field.getName();
    const label = cleanFieldLabel(name);
    const readOnly = Boolean(field.isReadOnly?.());
    const required = Boolean(field.isRequired?.());

    if (field instanceof PDFTextField) {
      fields.push({
        name,
        label,
        type: "text",
        value: field.getText() ?? "",
        options: [],
        readOnly,
        multiline: Boolean(field.isMultiline?.()),
        maxLength: field.getMaxLength?.() ?? null,
        required
      });
    } else if (field instanceof PDFCheckBox) {
      fields.push({
        name,
        label,
        type: "checkbox",
        value: Boolean(field.isChecked?.()),
        options: [],
        readOnly,
        multiline: false,
        maxLength: null,
        required
      });
    } else if (field instanceof PDFRadioGroup) {
      fields.push({
        name,
        label,
        type: "radio",
        value: field.getSelected?.() ?? "",
        options: field.getOptions?.() ?? [],
        readOnly,
        multiline: false,
        maxLength: null,
        required
      });
    } else if (field instanceof PDFDropdown) {
      fields.push({
        name,
        label,
        type: "dropdown",
        value: field.getSelected?.()?.[0] ?? "",
        options: field.getOptions?.() ?? [],
        readOnly,
        multiline: false,
        maxLength: null,
        required
      });
    } else if (field instanceof PDFOptionList) {
      fields.push({
        name,
        label,
        type: "optionlist",
        value: field.getSelected?.()?.[0] ?? "",
        options: field.getOptions?.() ?? [],
        readOnly,
        multiline: false,
        maxLength: null,
        required
      });
    }
  }

  const fillableCount = fields.filter((f) => !f.readOnly).length;
  return {
    pageCount: pdfDoc.getPageCount(),
    fields,
    fillableCount,
    hasXfa
  };
}

export async function fillPdfForm({
  bytes,
  values = {},
  flatten = false,
  onProgress,
  signal
}) {
  if (signal?.aborted) throw abortError();
  const { pdfDoc, lib } = await loadAcroFormDoc(bytes);
  const {
    PDFTextField,
    PDFCheckBox,
    PDFRadioGroup,
    PDFDropdown,
    PDFOptionList
  } = lib;

  const form = pdfDoc.getForm();
  const rawFields = form.getFields();
  if (!rawFields.length) {
    throw new Error("No fillable form fields found in this PDF.");
  }

  const textInputs = [];
  for (const field of rawFields) {
    if (field.isReadOnly?.()) continue;
    if (field instanceof PDFTextField && Object.prototype.hasOwnProperty.call(values, field.getName())) {
      const str = String(values[field.getName()] ?? "");
      for (const ch of str) {
        if (!isSupportedFormChar(ch)) {
          throw new Error("Some characters are not supported yet. Currently English and Tamil are supported.");
        }
      }
      if (str) textInputs.push(str);
    }
  }

  let appearanceFont = null;
  if (textInputs.length) {
    const plan = await prepareFontPlan(pdfDoc, textInputs);
    if (!plan.isWinAnsi) {
      const sampleRuns = plan.splitRuns(textInputs.join(""));
      appearanceFont = sampleRuns.find((r) => r.font)?.font ?? null;
    }
  }

  if (signal?.aborted) throw abortError();

  let filledCount = 0;
  for (let i = 0; i < rawFields.length; i += 1) {
    if (signal?.aborted) throw abortError();
    const field = rawFields[i];
    const name = field.getName();
    if (field.isReadOnly?.()) continue;

    const hasVal = Object.prototype.hasOwnProperty.call(values, name);
    if (hasVal) {
      const val = values[name];
      if (field instanceof PDFTextField) {
        const maxLen = field.getMaxLength?.();
        const text = String(val ?? "");
        field.setText(typeof maxLen === "number" && maxLen > 0 ? text.slice(0, maxLen) : text);
        filledCount += 1;
      } else if (field instanceof PDFCheckBox) {
        if (val) field.check();
        else field.uncheck();
        filledCount += 1;
      } else if (field instanceof PDFRadioGroup) {
        const opts = field.getOptions?.() ?? [];
        if (val && opts.includes(String(val))) field.select(String(val));
        else field.clear();
        filledCount += 1;
      } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
        const opts = field.getOptions?.() ?? [];
        if (val && opts.includes(String(val))) field.select(String(val));
        else field.clear();
        filledCount += 1;
      }
    }

    onProgress?.({ done: i + 1, total: rawFields.length });
  }

  try {
    if (appearanceFont) form.updateFieldAppearances(appearanceFont);
    else form.updateFieldAppearances();
  } catch {
    // Some third-party PDFs have non-standard widget dictionaries; keep values even if appearance refresh skips one.
  }

  if (flatten) {
    form.flatten();
  }

  const outBytes = await pdfDoc.save();
  return {
    bytes: outBytes,
    size: outBytes.byteLength,
    pageCount: pdfDoc.getPageCount(),
    filledCount,
    flattened: Boolean(flatten)
  };
}
