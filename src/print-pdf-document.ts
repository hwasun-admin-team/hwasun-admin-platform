import { PDFDocument } from "pdf-lib";

// Only run the engine after print is requested. Never share document or account data.
async function loadPrintFontEngine() {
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

// Review may fetch the built module once. Printing still uses the fixed import above.
export function preparePrintFontEngine() {
  const url = document.querySelector<HTMLMetaElement>('meta[name="print-engine"]')?.content;
  if (!url || !/^\/assets\/fontkit\.es-[a-zA-Z0-9_-]+\.js$/.test(url) ||
      document.querySelector("link[data-print-engine]")) return;
  const link = document.createElement("link");
  if (!link.relList.supports?.("modulepreload")) return;
  link.rel = "modulepreload";
  link.href = location.origin + url;
  link.dataset.printEngine = "";
  document.head.append(link);
}
