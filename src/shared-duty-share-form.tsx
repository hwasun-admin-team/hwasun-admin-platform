import { useCallback, useRef, useState, type FormEvent } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { ReadState, useRead } from "./staff-workflow-flow-panel";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { SharedDuty, SharedDutyList } from "./shared-staff-duty-api";
import type { DutyShareCommand } from "./shared-duty-share";
import "./shared-duty-share-form.css";

type Props = {
  api: ReturnType<typeof createStaffWorkflowApi>;
  duty: SharedDuty;
  caseId?: string;
  actorId: string;
  recipients: SharedDutyList["assignees"];
  occurrenceOn: string | null;
  repeats: boolean;
  onClose: () => void;
  onShared: (scope: DutyShareCommand["scope"]) => void;
};

export function DutyShareForm({ api, duty, caseId, actorId, recipients, occurrenceOn, repeats, onClose, onShared }: Props) {
  const [scope, setScope] = useState<DutyShareCommand["scope"]>("whole");
  const [person, setPerson] = useState("");
  const [stages, setStages] = useState<string[]>([]);
  const [step, setStep] = useState("");
  const [dot, setDot] = useState("");
  const [note, setNote] = useState("");
  const [assign, setAssign] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const savingRef = useRef(false);
  const load = useCallback(() => scope !== "whole" && caseId
    ? Promise.all([api.get(caseId), scope === "dot" ? api.dotPlans.byCase(caseId) : Promise.resolve([])])
    : Promise.resolve(null), [api, caseId, scope]);
  const info = useRead(load, retry);
  const [detail, plans] = info?.value ?? [];
  const available = detail?.case.steps.filter(item => item.status !== "skipped" && item.status !== "not_applicable") ?? [];
  const selectedStep = available.find(item => item.key === step);
  const selectedDot = selectedStep?.subtasks?.find(item => item.key === dot);
  const dotDay = selectedDot?.recurrence === "repeat" || repeats ? occurrenceOn : null;
  const current = plans?.find(plan => plan.stepKey === step && plan.dotKey === dot && plan.occurrenceOn === dotDay);
  const done = dotDay ? !!current?.done : !!selectedDot?.done;
  const people = recipients.filter(item => item.id !== actorId && item.id !== duty.assigneeId);
  const validRecipient = people.some(item => item.id === person);
  const validStageSelection = stages.length > 0 && stages.every(key => available.some(item => item.key === key));
  const canShareParts = !!detail && (detail.canEdit || detail.canManage) && detail.case.status === "open";
  const canSave = validRecipient && (scope === "whole" || canShareParts &&
    (scope === "stages" ? validStageSelection : !!selectedDot && !done && !!plans));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSave || savingRef.current) return;
    const base = { dutyId: duty.id, expectedRevision: duty.revision ?? 1, recipientId: person, note: scope === "whole" ? "" : note.trim() };
    let command: DutyShareCommand;
    if (scope === "whole") command = { ...base, scope };
    else if (detail && scope === "stages") command = { ...base, scope, workflowRevision: detail.case.revision,
      stageKeys: [...stages].sort(), assignUnowned: assign, occurrenceOn };
    else if (detail && selectedStep && selectedDot) command = { ...base, scope: "dot", workflowRevision: detail.case.revision,
      stepKey: selectedStep.key, dotKey: selectedDot.key, occurrenceOn: dotDay, planRevision: current?.revision ?? 0 };
    else return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      await api.shareDuty(command);
      onShared(command.scope);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "공유 결과를 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.");
    } finally { savingRef.current = false; setSaving(false); }
  }

  return <CalendarDrawerShell taskDetail centered title="업무 공유" blocked={saving} onClose={onClose}>
    <form className="duty-share-form" onSubmit={event => { void submit(event); }}>
      <strong className="duty-share-title">{duty.title}</strong>
      <fieldset disabled={saving}>
        {caseId && <label>공유 범위<select value={scope} onChange={event => {
          const next = event.currentTarget.value;
          if (next === "whole" || next === "stages" || next === "dot") setScope(next);
          setError("");
        }}><option value="whole">업무 전체</option><option value="stages">선택한 진행 단계</option><option value="dot">점 업무 하나 맡기기</option></select></label>}
        <label>받는 직원<select required value={person} onChange={event => setPerson(event.currentTarget.value)}>
          <option value="">직원 선택</option>{people.map(item => <option key={item.id} value={item.id}>
            {item.name}{item.team ? ` · ${item.team}` : ""}</option>)}
        </select></label>
        {!people.length && <p>업무를 공유할 수 있는 직원이 없습니다.</p>}
        {scope === "whole" ? <p>공동 담당자로 추가되어 내 업무에서 진행 내용을 볼 수 있습니다.</p>
          : !detail ? <ReadState error={info?.error} retry={() => setRetry(value => value + 1)} />
            : !canShareParts ? <p>진행 중이고 관리 권한이 있는 업무의 단계만 선택할 수 있습니다.</p>
              : scope === "stages" ? <>
                <fieldset className="duty-share-stage-list"><legend>보낼 진행 단계</legend>
                  {available.map(item => <label key={item.key}><input type="checkbox" checked={stages.includes(item.key)}
                    onChange={event => setStages(event.currentTarget.checked ? [...stages, item.key] : stages.filter(key => key !== item.key))} />
                    <span>{item.title}{!!item.subtasks?.length && <small>점 업무 {item.subtasks.length}개</small>}</span></label>)}
                </fieldset>
                <label className="duty-share-option"><input type="checkbox" checked={assign} onChange={event => setAssign(event.currentTarget.checked)} />담당자가 없는 미완료 점 업무도 맡기기</label>
                <p>받는 직원의 인계함에 선택한 단계의 점 업무 목록과 전달 메모가 표시됩니다.</p>
              </> : <>
                <label>진행 단계<select required value={step} onChange={event => { setStep(event.currentTarget.value); setDot(""); }}>
                  <option value="">단계 선택</option>{available.filter(item => item.subtasks?.length).map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
                </select></label>
                <label>맡길 점 업무<select required value={dot} onChange={event => setDot(event.currentTarget.value)}>
                  <option value="">점 업무 선택</option>{selectedStep?.subtasks?.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
                </select></label>
                {dotDay && <p>배정 회차 {dotDay}</p>}
                {done && <p>이미 완료된 점 업무입니다.</p>}
                {current?.assigneeName && current.assigneeId !== person && <p>확인하면 현재 담당자 {current.assigneeName}의 배정을 선택한 직원에게 옮깁니다.</p>}
                <p>받는 직원은 점 업무 협조 요청함에서 담당 업무를 직접 처리할 수 있습니다.</p>
              </>}
        {scope !== "whole" && <label>전달 메모<textarea rows={3} maxLength={1200} value={note} onChange={event => setNote(event.currentTarget.value)} /></label>}
        {error && <p role="alert">{error}</p>}
        <div className="duty-share-actions"><button type="button" onClick={onClose}>취소</button><button type="submit"
          className="shared-duty-primary" disabled={!canSave || saving}>{saving ? "보내는 중" : scope === "dot" ? "점 업무 맡기기" : "공유하기"}</button></div>
      </fieldset>
    </form>
  </CalendarDrawerShell>;
}
