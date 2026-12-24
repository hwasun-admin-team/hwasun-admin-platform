import { useEffect, useId, useRef, useState } from "react";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import type { SupabaseClient } from "@supabase/supabase-js";
import { boardQuickId, type RailBoardTemplate } from "./shared-duty-board-defaults";
import type { SharedDuty, SharedDutyScope } from "./shared-staff-duty-api";
import "./staff-duty-board-association.css";

type Props = {
  task: SharedDuty;
  childIndex?: number;
  middle?: string;
  entries: readonly RailBoardTemplate[];
  client: SupabaseClient;
  scope: SharedDutyScope;
  active: () => boolean;
  manager: boolean;
  blocked: boolean;
  onEditDefault?: (opener: HTMLElement) => void;
  onSaved: () => void;
};

export function DutyBoardAssociation({ task, childIndex, middle, entries, client, scope, active, manager, blocked, onEditDefault, onSaved }: Props) {
  const fieldId = useId();
  const source = task.boardSource;
  const current = source ? boardQuickId(source) : "";
  const allowed = entries.filter(entry => manager || entry.assigned || !entry.roleId);
  const original = entries.find(entry => boardQuickId(entry.source) === current);
  const title = original ? [original.parentTitle, original.title].filter(Boolean).join(" › ") : source?.retrospective?.title;
  const canLink = (task.assigneeId === scope.userId || manager) && (!source || !!source.retrospective);
  const [selection, select] = useState(current);
  const [pending, setPending] = useState(false);
  const [savedRevision, setSavedRevision] = useState(0);
  const refreshing = (task.boardAssociationRevision ?? 0) < savedRevision;
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { select(current); }, [current, task.id, task.boardAssociationRevision]);

  useCalendarDrawerDraft({dirty: canLink && !refreshing && selection !== current, busy: pending, label: selection ? "분장 업무 연결 저장" : "분장 업무 연결 해제",
    canSave: canLink && !blocked, discard: () => select(current), save});

  async function save() {
    if (busy.current || refreshing || blocked || !canLink || !active() || selection === current) return false;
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
      setSavedRevision(data);
      setFailed(false);
      setMessage(target ? "분장 업무에 연결했습니다." : "분장 업무 연결을 해제했습니다.");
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

  return <section className="shared-duty-drawer-summary duty-board-association" aria-label="업무분장표 연결">
    <h3>{task.title}</h3>
    {childIndex !== undefined && <p>등록 업무와 모든 체크 항목에 같은 중분류 연결을 적용합니다.</p>}
    <dl className="shared-duty-summary-facts">
      <div><dt>현재 중분류</dt><dd>{middle || "미지정"}</dd></div>
      <div><dt>연결된 분장 업무</dt><dd>{title || (source ? "기존 분장 업무" : "미연결")}</dd></div>
    </dl>
    {canLink && <div className="duty-board-association-fields">
      <label htmlFor={fieldId}>상위 분장 업무</label>
      <select id={fieldId} value={selection} disabled={blocked || pending || refreshing || !allowed.length && !current} onChange={event => {
        select(event.currentTarget.value); setMessage("");
      }}>
        <option value="">연결 안 함</option>
        {current && !allowed.some(entry => boardQuickId(entry.source) === current) && <option value={current}>{title || "기존 연결"}</option>}
        {allowed.map(entry => <option key={boardQuickId(entry.source)} value={boardQuickId(entry.source)}>
          {[entry.structure.section, entry.parentTitle, entry.title].filter(Boolean).join(" › ")}
        </option>)}
      </select>
      {!allowed.length && <p>연결할 수 있는 저장된 분장 업무가 없습니다.</p>}
      <div className="shared-duty-drawer-actions">
        <button type="button" className="shared-duty-primary" disabled={blocked || pending || refreshing || current === selection} onClick={() => void save()}>
          {pending ? "저장 중…" : selection ? "연결 저장" : "연결 해제"}
        </button>
        {!refreshing && selection !== current && <button type="button" disabled={blocked || pending} onClick={() => { select(current); setMessage(""); }}>변경 취소</button>}
      </div>
    </div>}
    {source && !source.retrospective && <p>등록 시 선택한 공식 분장 업무에 연결되어 있습니다.</p>}
    {onEditDefault && <button type="button" disabled={blocked || pending || selection !== current}
      onClick={event => onEditDefault(event.currentTarget)}>내 중분류 기본값 수정</button>}
    {!canLink && (!source || source.retrospective) && <p>분장 업무 연결은 담당자 또는 관리자가 변경할 수 있습니다.</p>}
    {message && <p role={failed ? "alert" : "status"}>{message}</p>}
  </section>;
}
