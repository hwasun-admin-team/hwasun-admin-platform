import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createStaffWorkflowFilesApi, type WorkflowMaterialItem } from "./staff-workflow-files-api";
import { WorkflowMaterialLibrary } from "./staff-workflow-material-library";
import { staffDutyArchiveHref } from "./staff-duty-access";
import {
  addEvidence, indicatorName, originalPresent, recheckEvidence, referenceKey, referenceOf, removeEvidence,
  type EvidenceRow,
} from "./evaluation-evidence-model";
import "./evaluation-evidence.css";

type Props = {
  client: SupabaseClient;
  projectId: string; userId: string;
  active: () => boolean;
  verify: () => Promise<boolean>;
};
const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium" });

/** The review is deliberately local to this authorized view. It cannot attach,
 * upload, submit or approve anything in the original case. */
export function EvaluationReview({ client, projectId, userId, active, verify }: Props) {
  const api = useMemo(() => createStaffWorkflowFilesApi(client, { projectId, userId }, active),
    [client, projectId, userId, active]);
  const [rows, setRows] = useState<EvidenceRow[]>([]);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const lock = useRef(false);
  const accessRevision = useRef(0);
  const sheet = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const restoreRow = useRef<HTMLButtonElement | null>(null);
  const target = indicatorName(name);
  const picked = new Set(rows.find(row => row.indicator === target)?.sources.map(referenceKey) ?? []);

  const accessLost = useCallback(() => {
    accessRevision.current++;
    setRows(previous => previous.filter(r => r.indicator).map(r => ({ indicator: r.indicator, sources: [], recheck: true })));
    setMessage("제출 자료의 접근 범위를 확인할 수 없습니다. 원본을 다시 조회하세요.");
  }, []);
  const forget = useCallback(() => {
    accessLost();
    setRefresh(revision => revision + 1);
  }, [accessLost]);

  const readers = useMemo(() => ({
    searchMaterials: api.searchMaterials,
    download: async (caseId: string, file: WorkflowMaterialItem["file"]) => {
      const version = accessRevision.current;
      const current = () => active() && accessRevision.current === version;
      try {
        if (!current() || !await verify() || !current() || !originalPresent({
          caseId: file.caseId, fileId: file.id, digest: file.sha256, name: file.name, uploadedAt: file.uploadedAt,
        }, await api.list(caseId)) || !current()) throw Error();
        const data = await api.download(caseId, file);
        if (!current()) throw Error();
        return data;
      } catch {
        if (current()) forget();
        throw Error("자료를 열 수 없습니다. 현재 업무의 원본과 권한을 다시 확인하세요.");
      }
    },
  }), [api, active, verify, forget]);

  const check = useCallback(async (item?: WorkflowMaterialItem, confirmIndicator?: string) => {
    if (lock.current || !active()) return;
    const version = accessRevision.current;
    const current = () => active() && accessRevision.current === version;
    lock.current = true;
    setBusy(true);
    setMessage("원본과 열람 권한을 확인하고 있습니다.");
    try {
      if (!await verify() || !current()) throw Error();
      if (item) {
        const source = referenceOf(item);
        if (!originalPresent(source, await api.list(source.caseId)) || !current()) throw Error();
        setRows(addEvidence(rows, target, source));
        if (sheet.current) sheet.current.open = true;
        setMessage("검토표에 원본 위치를 담았습니다. 파일은 복사하지 않았습니다.");
      } else {
        const checked = await recheckEvidence(rows, api.list, current, confirmIndicator);
        if (!current()) return;
        setRows(checked);
        setRefresh(revision => revision + 1);
        const confirmed = confirmIndicator !== undefined &&
          checked.some(row => row.indicator === confirmIndicator && row.sources.length && !row.recheck);
        setMessage(confirmed ? "선택한 지표의 현재 원본을 확인했습니다. 이전에 제외된 자료는 복원되지 않습니다."
          : checked.some(row => row.recheck) ? "다시 확인할 자료가 있습니다. 현재 열 수 있는 원본만 남겼습니다."
          : "제출 자료를 다시 조회했습니다.");
      }
    } catch {
      if (current()) forget();
    } finally {
      lock.current = false;
      if (active()) setBusy(false);
    }
  }, [active, api, verify, rows, target, forget]);

  useEffect(() => {
    if (busy || !restoreRow.current) return;
    const button = restoreRow.current;
    restoreRow.current = null;
    if (active() && button.isConnected && document.activeElement === document.body) button.focus();
  }, [active, busy]);

  useEffect(() => {
    const regain = () => { if (!document.hidden && active() && !lock.current) void check(); };
    document.addEventListener("visibilitychange", regain);
    return () => document.removeEventListener("visibilitychange", regain);
  }, [active, check]);

  return <div className="evidence-review">
    <div className="workflow-action-heading">
      <h2>제출 자료 찾기</h2>
      <button type="button" className="admin-button" disabled={busy} onClick={() => void check()}>원본 다시 확인</button>
    </div>
    <p className="ev-hint">검토표는 이 화면에서만 사용합니다. 화면을 나가면 비워지며 저장·제출되지 않습니다.</p>
    <details ref={sheet} className="ev-sheet">
      <summary>지표별 임시 검토표</summary>
      <form className="ev-add" onSubmit={event => {
        event.preventDefault();
        if (busy || !active() || !target) return;
        setRows(addEvidence(rows, target));
        setMessage("아래 제출 자료에서 이 항목에 담을 원본을 선택하세요.");
        input.current?.select();
      }}>
        <label>검토할 지표 <input ref={input} value={name} autoComplete="off" maxLength={100} disabled={busy}
          onChange={event => setName(event.target.value)} placeholder="지표 번호 또는 이름" /></label>
        <button className="admin-button" disabled={busy || !target} type="submit">항목 추가</button>
      </form>
      {rows.length === 0 && <p>필요한 지표를 추가하면 아직 자료를 담지 않은 항목을 확인할 수 있습니다.</p>}
      <ul className="ev-rows" hidden={busy}>{rows.map(row => <li key={row.indicator}>
        <div className="ev-row-heading">
          <button type="button" disabled={busy} aria-pressed={row.indicator === target}
            onClick={() => setName(row.indicator)}>{row.indicator || "지표 미지정"}</button>
          {row.recheck ? <span>원본 재확인 필요</span> : !row.sources.length && <span>자료 필요</span>}
          {row.recheck && row.sources.length > 0 && <button type="button" disabled={busy}
            onClick={event => {
              restoreRow.current = event.currentTarget.closest("li")?.querySelector<HTMLButtonElement>("button[aria-pressed]") ?? null;
              void check(undefined, row.indicator);
            }}>현재 자료로 다시 확인</button>}
          <button type="button" disabled={busy} onClick={() => {
            setRows(removeEvidence(rows, row.indicator));
            if (target === row.indicator) setName("");
            setMessage("임시 검토표에서 항목을 제외했습니다. 원본은 그대로입니다.");
          }}>항목 제외</button>
        </div>
        {row.sources.map(source => <div key={referenceKey(source)} className="ev-source">
          <div><strong>{source.name}</strong>
            <p>{[source.caseTitle, source.step, source.dot].filter(Boolean).join(" › ")}</p>
            <p>제출 {date.format(new Date(source.uploadedAt))} · 원본 식별값 {source.digest.slice(0, 10)}</p>
          </div>
          <div><a href={staffDutyArchiveHref + "&dutyCase=" + source.caseId}
            target="_blank" rel="noopener noreferrer">원본 업무 열기 <span>(새 창)</span></a>
            <button disabled={busy} type="button" aria-label={source.name + " 검토표에서 제외"} onClick={() => {
              setRows(removeEvidence(rows, row.indicator, referenceKey(source)));
              setMessage("검토표에서만 제외했습니다. 원본은 그대로입니다.");
            }}>검토표에서 제외</button>
          </div>
        </div>)}
      </li>)}</ul>
    </details>
    <p role="status">{message}</p>
    {target && <p>담을 지표 <strong>{target}</strong></p>}
    <WorkflowMaterialLibrary fileApi={readers} disabled={busy} reloadToken={refresh}
      review={{ picked, accessLost, pick: item => { void check(item); } }} />
  </div>;
}
