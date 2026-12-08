import { useEffect, useRef, useState } from "react";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";

type Props = {
  files: readonly StaffWorkflowFile[];
  title: string;
  loadFile: (file: StaffWorkflowFile) => Promise<Blob>;
  refreshFiles: () => Promise<readonly StaffWorkflowFile[]>;
  active?: () => boolean;
};

export function WorkflowEvidenceBundleDownload({ files, title, loadFile, refreshFiles, active }: Props) {
  const [completed, setCompleted] = useState<number | null>(null);
  const [error, setError] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => {
    setCompleted(null);
    setError("");
    return () => { inFlight.current?.abort(); inFlight.current = null; };
  }, [files]);
  async function download() {
    if (inFlight.current || !files.length || active?.() === false) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const current = () => !controller.signal.aborted && active?.() !== false;
    setCompleted(0);
    setError("");
    try {
      const { makeEvidenceArchive, evidenceArchiveName } = await import("./staff-workflow-evidence-zip");
      const archive = await makeEvidenceArchive(files, loadFile, current, setCompleted, refreshFiles);
      if (!current()) return;
      const url = URL.createObjectURL(archive);
      const link = document.createElement("a");
      link.href = url;
      link.download = evidenceArchiveName(title);
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      if (current()) setError(reason instanceof Error ? reason.message : "파일철을 받지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (inFlight.current === controller) { inFlight.current = null; if (!controller.signal.aborted) setCompleted(null); }
    }
  }
  if (!files.length) return null;
  return <div>
    <button type="button" disabled={completed !== null} onClick={() => void download()}>증빙 파일철 ZIP 받기</button>
    {completed !== null && <p role="status">원본 자료 확인 중 · {completed}/{files.length}건</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
