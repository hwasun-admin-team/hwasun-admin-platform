import { PDFDocument } from "pdf-lib";

// Only load the font engine when the user starts printing. Do not retain document or account data.
export async function loadPrintFontEngine() {
  try {
    return (await import("@pdf-lib/fontkit")).default;
  } catch {
    // A browser can remember a failed module request until this page is closed.
    throw new Error("PDF 출력 도구를 불러오지 못했습니다. 연결을 확인하고 작성 중인 내용을 보존한 뒤, 새 창에서 PDF 출력만 다시 시도하세요.");
  }
}

export async function createPrintDocument() {
  const [document, fontkit] = await Promise.all([PDFDocument.create(), loadPrintFontEngine()]);
  document.registerFontkit(fontkit);
  return document;
}
