import { inventoryReceiptLimits } from "./inventory-receipt";

type ClipboardEvidence = { files: File[]; text: string };

const fileTypes: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/csv": "csv",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
const keyboardHint = "재고 등록 화면에서 Ctrl+V(Mac은 ⌘V)를 누르거나 파일을 선택하세요.";
const textLimitMessage = "붙여넣을 표나 영수증 텍스트를 512KB 이내로 나누어 주세요.";

function clipboardFile(blob: Blob, type: string): File {
  if (blob instanceof File && /\.[a-z0-9]+$/i.test(blob.name)) return blob;
  const suffix = fileTypes[type];
  if (!suffix) return blob instanceof File ? blob : new File([blob], "붙여넣은 파일");
  const name = blob instanceof File && blob.name ? blob.name : `붙여넣은-증빙-${crypto.randomUUID()}`;
  return new File([blob], name + "." + suffix, {
    type,
    lastModified: blob instanceof File ? blob.lastModified : Date.now(),
  });
}

function tableFromHtml(html: string): string {
  if (!html) return "";
  if (html.length > inventoryReceiptLimits.bytes || new TextEncoder().encode(html).byteLength > inventoryReceiptLimits.bytes)
    throw new Error(textLimitMessage);
  // Template content lives in an inert document. Never attach pasted markup to the page.
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("script,style,template").forEach(node => node.remove());
  const tables = template.content.querySelectorAll("table");
  if (tables.length !== 1) throw new Error("한 개의 표를 복사하거나 Excel에서 셀 범위를 선택해 붙여 넣어 주세요.");
  return Array.from(tables[0].rows, row =>
    Array.from(row.cells, cell => {
      if (cell.colSpan !== 1 || cell.rowSpan !== 1) throw new Error("병합된 셀이 있습니다. Excel에서 병합을 풀거나 원본 파일을 선택하세요.");
      const text = (cell.textContent || "").trim();
      return /["\t\r\n]/u.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
    }).join("\t")
  ).join("\n");
}

function isCopiedTable(text: string) { return text.includes("\t") && /[\r\n]/u.test(text); }

async function readItemText(item: ClipboardItem, type: string, signal: AbortSignal) {
  if (!item.types.includes(type)) return "";
  const blob = await item.getType(type);
  signal.throwIfAborted();
  if (blob.size > inventoryReceiptLimits.bytes) throw new Error(textLimitMessage);
  const text = await blob.text();
  signal.throwIfAborted();
  return text;
}

export function evidenceFromPaste(data: DataTransfer): ClipboardEvidence {
  const items = Array.from(data.items);
  const files = Array.from(data.files);
  if (!files.length) for (const item of items) {
    const file = item.kind === "file" ? item.getAsFile() : null;
    if (file) files.push(file);
  }
  const text = data.getData("text/plain");
  // Excel can supply both TSV cells and a bitmap of those very same cells.
  const hasDocumentFile = files.some(file => !file.type.startsWith("image/"));
  if (!hasDocumentFile) {
    if (isCopiedTable(text)) return { files: [], text };
    const html = data.getData("text/html");
    if (/<table[\s>]/iu.test(html)) return { files: [], text: tableFromHtml(html) };
    if (!files.length) return { files: [], text };
  }
  return { files: files.map(file => clipboardFile(file, file.type)), text: "" };
}

export async function readEvidenceClipboard(signal: AbortSignal): Promise<ClipboardEvidence> {
  const clipboard = navigator.clipboard;
  if (!clipboard?.read) {
    if (clipboard?.readText) return { files: [], text: await clipboard.readText() };
    throw new Error(keyboardHint);
  }
  const items = await clipboard.read();
  signal.throwIfAborted();
  if (items.length > 10) throw new Error("한 번에 증빙 10개까지 붙여 넣을 수 있습니다.");
  const files: File[] = [];
  const texts: string[] = [];
  for (const item of items) {
    const type = Object.keys(fileTypes).find(type => item.types.includes(type));
    if (!type || type.startsWith("image/")) {
      const text = await readItemText(item, "text/plain", signal);
      if (isCopiedTable(text)) { texts.push(text); continue; }
      const html = await readItemText(item, "text/html", signal);
      if (/<table[\s>]/iu.test(html)) { texts.push(tableFromHtml(html)); continue; }
      if (text.trim() && !type) { texts.push(text); continue; }
    }
    if (!type) throw new Error("이 복사 형식을 읽을 수 없습니다. " + keyboardHint);
    files.push(clipboardFile(await item.getType(type), type));
    signal.throwIfAborted();
  }
  if (texts.length > 1 || (texts.length > 0 && files.length > 0)) throw new Error("서로 다른 문서의 표와 파일은 각각 붙여 넣어 주세요.");
  return { files, text: texts[0] ?? "" };
}

export function clipboardFailure(error: unknown) {
  if (error instanceof DOMException) return "클립보드를 열 수 없습니다. " + keyboardHint;
  return error instanceof Error ? error.message : keyboardHint;
}
