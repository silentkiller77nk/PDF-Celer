export async function openFile() {
  return { name: "Sample document.pdf", size: "1.8 MB", pages: 8 };
}

export async function saveFile(file) {
  return { saved: true, name: file?.name ?? "PDF Celer export.pdf" };
}

export async function shareFile(file) {
  return { shared: true, name: file?.name ?? "PDF Celer export.pdf" };
}

export async function capturePhoto() {
  return { captured: true, name: "Scan page 1.jpg" };
}
