// pdf-lib throws a plain Error for encrypted documents in the browser build
// ("Input document to `PDFDocument.load` is encrypted"), and the exported
// EncryptedPDFError class does not match across the CJS/ESM copies, so the
// message is the reliable signal.
export function isEncryptedPdfError(error) {
  return /encrypted/i.test(error?.message ?? "")
    || /encrypted/i.test(error?.name ?? "")
    || error?.name === "PasswordException";
}

export function pdfFailureMessage(error) {
  return isEncryptedPdfError(error)
    ? "Encrypted PDFs are not supported yet."
    : "This file is corrupt or not a PDF.";
}
