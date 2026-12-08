import { strToU8, Zip, ZipPassThrough } from "fflate";
import { inventoryCsv } from "./inventory-csv";
import { staffWorkflowOriginalKey, type StaffWorkflowFile } from "./staff-workflow-files-api";

const koreaTime = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "medium" });

function filePart(name: string) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, "_")
    .trim().replace(/^\.+|[. ]+$/gu, "").slice(0, 160) || "자료";
}

export function evidenceArchiveName(title: string) {
  return "증빙파일철_" + filePart(title) + ".zip";
}

export async function makeEvidenceArchive(files: readonly StaffWorkflowFile[], loadFile: (file: StaffWorkflowFile) => Promise<Blob>,
  active: () => boolean, progress: (completed: number) => void, refreshFiles: () => Promise<readonly StaffWorkflowFile[]>) {
  const check = () => {
    if (!active()) throw new Error("현재 인계 내용이나 계정이 변경되었습니다. 파일철을 다시 열어 주세요.");
  };
  check();
  if (!files.length) throw new Error("파일철에 담긴 증빙이 없습니다.");
  const parts: Blob[] = [];
  const zip = new Zip((error, bytes) => {
    if (error) throw error;
    if (bytes.length) parts.push(new Blob([Uint8Array.from(bytes)]));
  });
  function add(path: string, bytes: Uint8Array) {
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    entry.push(bytes, true);
  }
  try {
    const rows: (string | number)[][] = [["순번", "원본 자료명", "파일철 경로", "등록 일시 (한국시간)", "SHA-256"]];
    for (const [index, file] of files.entries()) {
      check();
      const blob = await loadFile(file);
      check();
      if (blob.size !== file.size) throw new Error("원본 자료의 크기가 달라졌습니다. 파일철을 다시 조회해 주세요.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      check();
      const path = "증빙/" + String(index + 1).padStart(2, "0") + "_" + filePart(file.name);
      add(path, bytes);
      rows.push([index + 1, file.name, path, koreaTime.format(new Date(file.uploadedAt)), file.sha256]);
      progress(index + 1);
    }
    check();
    // An earlier original may have been withdrawn while a later file was loading.
    const latest = new Map((await refreshFiles()).map(file => [staffWorkflowOriginalKey(file), file]));
    check();
    if (files.some(file => {
      const row = latest.get(staffWorkflowOriginalKey(file));
      return !row || row.sha256 !== file.sha256 || row.size !== file.size;
    })) throw new Error("파일철의 자료나 열람 권한이 변경되었습니다. 다시 조회해 주세요.");
    add("증빙목록.csv", strToU8(inventoryCsv(rows)));
    zip.end();
    return new Blob(parts, { type: "application/zip" });
  } catch (error) {
    zip.terminate();
    throw error;
  }
}
