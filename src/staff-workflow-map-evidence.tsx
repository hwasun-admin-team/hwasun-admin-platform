import { useEffect, useRef, useState } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import { staffWorkflowOriginalKey, type createStaffWorkflowFilesApi, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import type { WorkflowMapEvidenceItem, WorkflowMapLink, WorkflowMapNode } from "./staff-workflow-map";

type FileApi = ReturnType<typeof createStaffWorkflowFilesApi>;
type MapApi = ReturnType<typeof createStaffWorkflowApi>;
type EvidenceRow = Pick<WorkflowMapEvidenceItem, "file"> & Partial<Omit<WorkflowMapEvidenceItem, "file">>;
const pageSize = 30;
const originNames = { submitted: "제출", reused: "다시 연결", linked: "업무 간 연결" } as const;
export function WorkMapEvidence({ node, link, linkLabel, api, fileApi, active, reloadToken, onOpenCase }: {
  node: Pick<WorkflowMapNode, "caseId" | "stepKey" | "dotKey" | "materialCount" | "rollupMaterialCount">; link?: WorkflowMapLink; linkLabel?: string; api: MapApi; fileApi: FileApi; active: () => boolean; reloadToken: number; onOpenCase: (id: string, stepKey?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<EvidenceRow[]>([]);
  const [cursor, setCursor] = useState<{ offset: number; reload: number }>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const target = useRef(false);
  useEffect(() => { target.current = true; return () => { target.current = false; }; }, []);
  const { caseId, stepKey, dotKey } = node;
  const rollup = !link && node.rollupMaterialCount !== undefined;
  const count = link?.materialCount ?? node.rollupMaterialCount ?? node.materialCount;
  const offset = cursor?.reload === reloadToken ? cursor.offset : 0;
  useEffect(() => {
    let current = true;
    if (!open || !active()) return;
    async function read(): Promise<{ items: EvidenceRow[]; hasMore: boolean }> {
      if (link) {
        const flow = await api.flow(link.caseId);
        const record = flow.links.find(row => row.id === link.id && row.caseId === link.caseId && row.dutyId === link.dutyId);
        if (!record) throw new SharedDutyError("access", "연결이 변경되었습니다. 업무 지도를 다시 확인해 주세요.");
        return { items: record.files.map(file => ({ file })), hasMore: false };
      }
      if (!caseId) return { items: [], hasMore: false };
      if (rollup) return api.map.evidence(caseId, offset);
      const [files, flow] = await Promise.all([
        fileApi.list(caseId),
        stepKey && !dotKey ? api.flow(caseId) : Promise.resolve(null),
      ]);
      const direct = files.filter(file => (!stepKey || file.stepKey === stepKey) && (!dotKey || file.dotKey === dotKey));
      const attached = flow?.links.filter(row => row.caseId === caseId && row.stepKey === stepKey).flatMap(row => row.files) ?? [];
      return { items: [...direct, ...attached].map(file => ({ file })), hasMore: false };
    }
    setError(""); setLoading(true);
    if (!offset) { setRows([]); setHasMore(false); }
    void read().then(page => {
      if (!current || !active()) return;
      setRows(previous => [...new Map([...(offset ? previous : []), ...page.items].map(row => [staffWorkflowOriginalKey(row.file), row])).values()]);
      setHasMore(page.hasMore);
    }).catch((error: unknown) => {
      if (!current || !active()) return;
      if (error instanceof SharedDutyError && error.code === "access") { setRows([]); setHasMore(false); }
      setError(error instanceof Error ? error.message : "제출 자료를 확인하지 못했습니다.");
    }).finally(() => { if (current && active()) setLoading(false); });
    return () => { current = false; };
  }, [open, caseId, stepKey, dotKey, link, api, fileApi, rollup, active, offset, retry, reloadToken]);

  async function download(file: StaffWorkflowFile) {
    if (!active() || downloading) return;
    setDownloading(true); setError("");
    try {
      const blob = await fileApi.download(file.caseId, file);
      if (target.current && active()) saveWorkflowFile(blob, file.name);
    } catch (error) {
      if (target.current && active()) {
        if (error instanceof SharedDutyError && error.code === "access") { setRows([]); setHasMore(false); }
        setError(error instanceof Error ? error.message : "원본을 받을 수 없습니다.");
      }
    } finally { if (target.current && active()) setDownloading(false); }
  }
  if (!count || !caseId && !link) return null;
  return <details className="work-map-evidence" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (!event.currentTarget.open) setCursor(undefined);
  }}>
    <summary>{linkLabel && linkLabel + " 연결 · "}제출 자료 보기<span className="duty-disclosure-value"> · {count}건</span></summary>
    {open && <>
      {loading && <p role="status">원본 목록을 확인하고 있습니다.</p>}
      {error && <p role="alert">{error} <button type="button" onClick={() => setRetry(n => n + 1)}>다시 확인</button></p>}
      {!!rows.length && <ul>{rows.map(({ file, direct, origins, originalCaseTitle }) => <li key={staffWorkflowOriginalKey(file)}>
        <button type="button" disabled={downloading} aria-label={file.name + " 원본 받기"} onClick={() => void download(file)}>{file.name}</button>
        {originalCaseTitle && <small>{direct ? "이 업무의 증빙" : "연결 업무의 증빙"} · 최초 제출 업무 {originalCaseTitle}</small>}
        {!!origins?.length && <details><summary>사용 위치<span className="duty-disclosure-value"> {origins.length}곳</span></summary>
          <ul>{origins.map((origin, index) => <li key={index}><button type="button"
            onClick={() => onOpenCase(origin.caseId, origin.stepKey ?? undefined)}>
            {originNames[origin.kind]} · {[origin.caseTitle, origin.stepTitle, origin.dotTitle].filter(Boolean).join(" › ")}</button></li>)}</ul>
        </details>}
      </li>)}</ul>}
      {!loading && !error && !rows.length && <p>현재 열람할 수 있는 자료가 없습니다.</p>}
      {hasMore && !error && <button type="button" disabled={loading} onClick={() => setCursor({ offset: offset + pageSize, reload: reloadToken })}>
        제출 자료 더 보기</button>}
    </>}
  </details>;
}
