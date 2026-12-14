import { decodeFoundationText, previewFoundationCSV } from "./foundation-csv-preview";
import { staffWorkflowFileMaxBytes, workflowFileContentType, workflowFileDigest } from "./staff-workflow-files-api";

export function materialCopyName(name: string) {
  const extension = name.slice(name.lastIndexOf("."));
  const suffix = " (수정본)" + extension;
  const title = name.slice(0, -extension.length).replace(/ \(수정본\)$/, "");
  return title.slice(0, 200 - suffix.length).replace(/[\ud800-\udbff]$/, "") + suffix;
}

/** Normalize the browser MIME from validated bytes and detach the copy from the file on disk. */
export async function materialCopy(input: File, originalHash: string) {
  if (!input.size || input.size > staffWorkflowFileMaxBytes) throw new Error("빈 파일은 사용할 수 없습니다. 20 MB 이하 파일을 선택해 주세요.");
  const buffer = await input.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const type = workflowFileContentType(input.name, bytes);
  if (await workflowFileDigest(buffer) === originalHash) throw new Error("원본과 내용이 같습니다. 수정한 파일을 선택해 주세요.");
  return new File([buffer], materialCopyName(input.name), { type });
}

export function materialTextCopy(source: File, text: string, original: string) {
  if (!text.trim()) throw new Error("수정본 내용을 입력해 주세요.");
  const csv = /\.csv$/i.test(source.name);
  const body = original.includes("\r\n") ? text.replace(/\r?\n/g, "\r\n") : text;
  const bytes = new TextEncoder().encode((csv ? "\ufeff" : "") + body);
  if (csv) previewFoundationCSV(bytes);
  else decodeFoundationText(bytes, staffWorkflowFileMaxBytes);
  return new File([bytes], source.name, { type: csv ? "text/csv" : "text/plain" });
}

export async function rotatedMaterial(source: File, image: HTMLImageElement, turns: number) {
  const w = image.naturalWidth, h = image.naturalHeight;
  if (!w || !h || w * h > 16_000_000) throw new Error("고해상도 사진은 기기에서 회전한 뒤 수정본을 선택해 주세요.");
  const canvas = document.createElement("canvas");
  canvas.width = turns % 2 ? h : w;
  canvas.height = turns % 2 ? w : h;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("사진을 회전할 수 없습니다.");
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(turns * Math.PI / 2);
  context.drawImage(image, -w / 2, -h / 2);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, source.type, 0.95));
  if (!blob || blob.type !== source.type) throw new Error("기기에서 사진을 회전한 뒤 수정본을 선택해 주세요.");
  return new File([blob], source.name, { type: blob.type });
}
