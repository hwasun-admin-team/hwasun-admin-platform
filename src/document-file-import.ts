export const documentFileLimit = 20 * 1024 * 1024;
export const documentLocalLimit = 100 * 1024 * 1024;
export type DocumentImportIssue = { filename: string; reason: string };
export type ImportedDocumentFile = { filename: string; mime: string; bytes: Uint8Array };

/** Read actual user-selected files sequentially without mounting editors or uploading bytes. */
export async function readDocumentFiles(
  files: readonly File[],
  remainingBytes: number,
  isCurrent: () => boolean,
): Promise<{ accepted: ImportedDocumentFile[]; issues: DocumentImportIssue[] } | null> {
  const accepted: ImportedDocumentFile[] = [], issues: DocumentImportIssue[] = [];
  let remaining = Math.max(0, remainingBytes);
  for (const file of files) {
    if (!isCurrent()) return null;
    const ext = file.name.split(".").pop()?.toLowerCase();
    let reason = !["hwp", "hwpx", "pdf"].includes(ext || "") ? "HWP·HWPX·PDF 형식만 추가할 수 있습니다."
      : file.size === 0 ? "내용이 없는 파일입니다."
      : !Number.isSafeInteger(file.size) || file.size < 0 || file.size > documentFileLimit ? "파일당 최대 20 MB까지 추가할 수 있습니다."
      : file.size > remaining ? "이 창의 개인 문서 합계는 100 MB까지 보관할 수 있습니다. 공동 저장 후 다시 추가하세요." : "";
    if (reason) { issues.push({filename:file.name,reason}); continue; }
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(await file.arrayBuffer()); }
    catch {
      if (!isCurrent()) return null;
      issues.push({filename:file.name,reason:"파일을 읽지 못했습니다. 원본 파일을 확인하고 다시 추가하세요."}); continue;
    }
    if (!isCurrent()) return null;
    const starts = (...values: number[]) => values.every((n, i) => bytes[i] === n);
    const valid = bytes.byteLength === file.size && (ext === "pdf" ? starts(0x25,0x50,0x44,0x46,0x2d)
      : ext === "hwpx" ? starts(0x50,0x4b,0x03,0x04) : starts(0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1));
    if (!valid) { issues.push({filename:file.name,reason:"확장자와 문서 형식이 일치하지 않습니다. 원본 파일을 확인하세요."}); continue; }
    const mime = ext === "pdf" ? "application/pdf" : ext === "hwpx" ? "application/vnd.hancom.hwpx" : "application/x-hwp";
    accepted.push({filename:file.name,mime,bytes}); remaining -= bytes.byteLength;
  }
  return isCurrent() ? {accepted,issues} : null;
}
