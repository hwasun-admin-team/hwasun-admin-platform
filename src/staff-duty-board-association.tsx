import { useEffect, useId, useRef, useState } from "react";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import type { SupabaseClient } from "@supabase/supabase-js";
import { boardQuickId, recordedDutyTitles, type RailBoardTemplate } from "./shared-duty-board-defaults";
import type { SharedDuty, SharedDutyScope } from "./shared-staff-duty-api";
import "./staff-duty-board-association.css";

type Props = {
  task: SharedDuty;
  middle?: string;
  entries: readonly RailBoardTemplate[];
  client: SupabaseClient;
  scope: SharedDutyScope;
  active: () => boolean;
  manager: boolean;
  blocked: boolean;
  onSaved: () => void;
};

export function DutyBoardAssociation({ task, middle, entries, client, scope, active, manager, blocked, onSaved }: Props) {
  const fieldId = useId();
  const source = task.boardSource;
  const current = source ? boardQuickId(source) : "";
  const allowed = entries.filter(entry => manager || entry.assigned || !entry.roleId);
  const original = entries.find(entry => boardQuickId(entry.source) === current);
  const title = original ? [original.parentTitle, original.originalTitle].filter(Boolean).join(" › ") : source?.retrospective?.title;
  const shownInSummary = !!middle && (title === middle ||
    recordedDutyTitles(task).some(name => title === middle + " › " + name));
  const canLink = (task.assigneeId === scope.userId || manager) && (!source || !!source.retrospective);
  const [editing, edit] = useState(false);
  const [selection, select] = useState(current);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { select(current); edit(false); }, [current, task.id, task.boardAssociationRevision]);

  useCalendarDrawerDraft({dirty: editing && selection !== current, busy: pending, label: selection ? "분장 업무 연결 저장" : "분장 업무 연결 해제",
    canSave: canLink && !blocked, discard: () => { select(current); edit(false); }, save});

  async function save() {
    if (busy.current || blocked || !canLink || !active() || selection === current) return false;
    const target = allowed.find(entry => boardQuickId(entry.source) === selection);
    if (selection && !target) return false;
    busy.current = true;
    setPending(true);
    setMessage("");
    try {
      const { data, error } = await client.rpc("portal_staff_duty_board_association_set_v1", {
        p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_duty_id: task.id,
        p_board_task_id: target?.source.taskId ?? null, p_board_item_id: target?.source.itemId ?? null,
        p_expected_revision: task.boardAssociationRevision ?? 0,
      });
      if (!active() || !mounted.current) return false;
      if (error) {
        if (error.code === "40001") {
          onSaved();
          throw Error("다른 담당자가 연결을 변경했습니다. 최신 연결을 확인한 뒤 다시 선택해 주세요.");
        }
        if (error.code === "42501") throw Error("업무 배정이나 분장표가 변경되었습니다. 연결 가능한 항목을 다시 확인해 주세요.");
        throw Error("분장 업무 연결 결과를 확인하지 못했습니다. 다시 저장해 주세요.");
      }
      if (!Number.isInteger(data) || data < 1) throw Error("분장 업무 연결 결과를 확인하지 못했습니다.");
      setFailed(false);
      setMessage(target ? "분장 업무에 연결했습니다." : "분장 업무 연결을 해제했습니다.");
      edit(false);
      onSaved();
      return true;
    } catch (error) {
      if (active() && mounted.current) {
        setFailed(true);
        setMessage(error instanceof Error ? error.message : "저장 결과를 확인하지 못했습니다.");
      }
      return false;
    } finally {
      busy.current = false;
      if (active() && mounted.current) setPending(false);
    }
  }

  if (shownInSummary && !canLink) return null;
  return <section className="duty-board-association" aria-label="업무분장표 연결">
    <div className="duty-board-association-head">
      <div><strong>업무분장표 연결</strong>{!shownInSummary &&
        <p>{title || (source ? "기존 분장 업무" : "아직 연결한 분장 업무가 없습니다.")}</p>}</div>
      {canLink && !editing && <button type="button" disabled={blocked || pending} onClick={() => {
        select(current); edit(true); setMessage("");
      }}>{source ? "연결 변경" : "분장 업무 연결"}</button>}
    </div>
    {editing && <div className="duty-board-association-fields">
      <label htmlFor={fieldId}>상위 분장 업무</label>
      <select id={fieldId} value={selection} disabled={blocked || pending} onChange={event => select(event.target.value)}>
        <option value="">연결 안 함</option>
        {current && !allowed.some(entry => boardQuickId(entry.source) === current) && <option value={current}>{title || "기존 연결"}</option>}
        {allowed.map(entry => <option key={boardQuickId(entry.source)} value={boardQuickId(entry.source)}>
          {[entry.structure.section, entry.parentTitle, entry.title].filter(Boolean).join(" › ")}
        </option>)}
      </select>
      {!allowed.length && <p>연결할 수 있는 저장된 분장 업무가 없습니다.</p>}
      <div><button type="button" disabled={pending} onClick={() => edit(false)}>취소</button>{" "}
        <button type="button" disabled={blocked || pending || current === selection} onClick={() => void save()}>
          {pending ? "저장 중…" : selection ? "연결 저장" : "연결 해제"}
        </button></div>
    </div>}
    {message && <p role={failed ? "alert" : "status"}>{message}</p>}
  </section>;
}
