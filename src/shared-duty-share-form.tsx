import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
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
  onShared: (scope: DutyShareCommand["scope"], summary?: string) => void;
};

type Recipient = Props["recipients"][number];
type Delivery = {
  recipient: Recipient;
  command: DutyShareCommand;
  requestId: string;
  state: "waiting" | "sent" | "failed";
  error?: string;
};

function ShareRecipients({ people, existing, selected, single, change }: {
  people: Recipient[];
  existing: Set<string>;
  selected: string[];
  single: boolean;
  change: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase("ko");
  const results = people.filter(person => (person.name + " " + (person.team ?? "")).toLocaleLowerCase("ko").includes(search));
  const selectable = results.filter(person => !existing.has(person.id));
  const selectedPeople = people.filter(person => selected.includes(person.id));
  return <fieldset className="duty-share-people">
    <legend>받는 직원</legend>
    <div className="duty-share-toolbar">
      <span role="status">{selected.length}명 선택{single ? " · 한 명만 선택" : " · 여러 명 선택 가능"}</span>
      {!single && <button type="button" disabled={!selectable.some(person => !selected.includes(person.id))}
        onClick={() => change([...new Set([...selected, ...selectable.map(person => person.id)])])}>
        {search ? "검색 결과 선택" : "전체 선택"}
      </button>}
      <button type="button" disabled={!selected.length} onClick={() => change([])}>선택 해제</button>
    </div>
    {people.length > 6 && <input type="search" aria-label="직원 검색" value={query} placeholder="이름 또는 팀 검색"
      onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} onChange={event => setQuery(event.currentTarget.value)} />}
    {people.length > 6 && !!selectedPeople.length && <div className="duty-share-chips">
      {selectedPeople.map(person => <button type="button" key={person.id} aria-label={person.name + " 선택 해제"}
        onClick={() => change(selected.filter(id => id !== person.id))}>{person.name} <span aria-hidden>×</span></button>)}
    </div>}
    <div className="duty-share-choices">
      {results.map(person => {
        const shared = existing.has(person.id);
        const checked = selected.includes(person.id);
        return <label key={person.id} data-selected={checked || undefined} data-existing={shared || undefined}>
          <input type={single ? "radio" : "checkbox"} name="share-recipient" value={person.id}
            disabled={shared} checked={checked} onChange={() => change(single ? [person.id] : checked
              ? selected.filter(id => id !== person.id) : [...selected, person.id])} />
          <span>{person.name}{person.team && <small>{person.team}</small>}</span>
          {shared && <small>공유 중</small>}
        </label>;
      })}
    </div>
    {!results.length && <p>{search ? "검색 결과가 없습니다." : "업무를 공유할 수 있는 직원이 없습니다."}</p>}
    {!!people.length && people.every(person => existing.has(person.id)) && <p>모든 직원이 이미 공동 담당자입니다.</p>}
  </fieldset>;
}

export function DutyShareForm({ api, duty, caseId, actorId, recipients, occurrenceOn, repeats, onClose, onShared }: Props) {
  const [scope, setScope] = useState<DutyShareCommand["scope"]>("whole");
  const [selected, setSelected] = useState<string[]>([]);
  const [stages, setStages] = useState<string[]>([]);
  const [step, setStep] = useState("");
  const [dot, setDot] = useState("");
  const [note, setNote] = useState("");
  const [assign, setAssign] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [retry, setRetry] = useState(0);
  const savingRef = useRef(false);
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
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
  const people = [...new Map(recipients.filter(item => item.id !== actorId && item.id !== duty.assigneeId)
    .map(person => [person.id, person])).values()];
  const existing = new Set(scope === "whole" ? duty.coAssignees?.map(person => person.id) : []);
  const targets = people.filter(person => selected.includes(person.id) && !existing.has(person.id));
  const single = scope === "dot" || scope === "stages" && assign;
  const validRecipient = targets.length > 0 && targets.length === selected.length && (!single || targets.length === 1);
  const sent = deliveries.filter(row => row.state === "sent").length;
  const failed = deliveries.filter(row => row.state === "failed").length;
  const action = scope === "dot" ? "점 업무 맡기기" : "공유하기";
  const validStageSelection = stages.length > 0 && stages.every(key => available.some(item => item.key === key));
  const canShareParts = !!detail && (detail.canEdit || detail.canManage) && detail.case.status === "open";
  const canSave = validRecipient && (scope === "whole" || canShareParts &&
    (scope === "stages" ? validStageSelection : !!selectedDot && !done && !!plans));

  function commandFor(recipientId: string): DutyShareCommand {
    const base = { dutyId: duty.id, expectedRevision: duty.revision ?? 1, recipientId, note: scope === "whole" ? "" : note.trim() };
    if (scope === "whole") return { ...base, scope };
    if (detail && scope === "stages") return { ...base, scope, workflowRevision: detail.case.revision,
      stageKeys: [...stages].sort(), assignUnowned: assign, occurrenceOn };
    if (scope === "dot" && detail && selectedStep && selectedDot) return { ...base, scope, workflowRevision: detail.case.revision,
      stepKey: selectedStep.key, dotKey: selectedDot.key, occurrenceOn: dotDay, planRevision: current?.revision ?? 0 };
    throw new Error("공유할 범위를 확인해 주세요.");
  }

  function close() {
    if (savingRef.current) return;
    if (sent) onShared(scope, sent + "명에게 공유했습니다. " + failed + "명의 공유 결과는 확인이 필요합니다.");
    else onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (savingRef.current || (deliveries.length ? !failed : !canSave)) return;
    // Each recipient is a separate server transaction. Keep the exact payload and
    // request number after a lost response, even when session storage is unavailable.
    const batch: Delivery[] = deliveries.length ? deliveries.map(row => row.state === "sent" ? row :
      { ...row, state: "waiting", error: undefined }) : targets.map(recipient => ({
      recipient, command: commandFor(recipient.id), requestId: crypto.randomUUID(), state: "waiting",
    }));
    savingRef.current = true;
    setSaving(true);
    setDeliveries([...batch]);
    try {
      for (const [index, row] of batch.entries()) {
        if (row.state === "sent") continue;
        try {
          await api.shareDuty(row.command, row.requestId);
          batch[index] = { ...row, state: "sent" };
        } catch (reason) {
          batch[index] = { ...row, state: "failed", error: reason instanceof Error ? reason.message : "결과를 확인하지 못했습니다." };
        }
        if (!active.current) return;
        setDeliveries([...batch]);
      }
      if (batch.every(row => row.state === "sent")) onShared(scope, scope === "dot" ? undefined :
        batch.length + "명에게 " + (scope === "whole" ? "업무를 공유했습니다." : "선택한 단계를 인계했습니다."));
    } finally { savingRef.current = false; setSaving(false); }
  }

  return <CalendarDrawerShell taskDetail centered title="업무 공유" blocked={saving} onClose={close}>
    <form className="duty-share-form" onSubmit={event => { void submit(event); }}>
      <strong className="duty-share-title">{duty.title}</strong>
      {deliveries.length > 0 ? <>
        <p role="status" className="duty-share-result">
          {saving ? "보내는 중" : "공유 결과"} · {deliveries.length}명 중 {sent}명 완료
        </p>
        <ul className="duty-share-progress">
          {deliveries.map(row => <li key={row.recipient.id} data-result={row.state}>
            <span>{row.recipient.name}{row.recipient.team && " · " + row.recipient.team}</span>
            <strong>{row.state === "sent" ? "완료" : row.state === "waiting" ? "처리 중" : "확인 필요"}</strong>
            {row.error && <small>{row.error}</small>}
          </li>)}
        </ul>
        {!saving && failed > 0 && <p role="alert">{sent > 0
          ? "완료된 공유는 유지됩니다. 확인이 필요한 직원에게만 다시 시도합니다."
          : "직원별 안내를 확인하거나 같은 내용으로 다시 시도하세요."}</p>}
        <div className="duty-share-actions">
          {!sent && !saving && <button type="button" onClick={() => setDeliveries([])}>선택 수정</button>}
          {sent > 0 && !saving && <button type="button" onClick={close}>완료한 공유 유지하고 닫기</button>}
          <button type="submit" className="shared-duty-primary" disabled={saving || !failed}>
            {saving ? "보내는 중" : failed + "명 다시 시도"}
          </button>
        </div>
      </> : <fieldset>
        <div className="duty-share-purpose">
          <p><strong>공유</strong> 진행 내용을 함께 열람합니다.</p>
          <p><strong>협조</strong> 답변이나 자료 제출은 ‘협조 요청’에서 요청하세요.</p>
        </div>
        {caseId && <label>공유 범위<select value={scope} onChange={event => {
          const next = event.currentTarget.value;
          if (next === "whole" || next === "stages" || next === "dot") {
            setScope(next);
            setAssign(false);
            if (next === "dot" && selected.length > 1) setSelected([]);
            if (next === "whole") setSelected(selected.filter(id => !duty.coAssignees?.some(person => person.id === id)));
          }
        }}><option value="whole">업무 전체</option><option value="stages">선택한 진행 단계</option><option value="dot">점 업무 하나 맡기기</option></select></label>}
        {scope === "whole" ? <p>선택한 직원을 공동 담당자로 추가합니다. 각자의 ‘내 업무’에서 열람할 수 있고 팀 공개 설정은 바뀌지 않습니다.</p>
          : scope === "stages" ? <p>선택한 단계의 점 업무 목록과 메모만 직원별 인계함에 보냅니다.</p>
            : <p>이 점 업무를 직접 처리할 직원 한 명을 선택하세요.</p>}
        <ShareRecipients people={people} existing={existing} selected={selected} change={setSelected} single={single} />
        {targets.length !== selected.length && <p role="alert">직원 목록이 바뀌었습니다. 선택을 해제하고 다시 선택하세요.</p>}
        {scope === "whole" ? null
          : !detail ? <ReadState error={info?.error} retry={() => setRetry(value => value + 1)} />
            : !canShareParts ? <p>진행 중이고 관리 권한이 있는 업무의 단계만 선택할 수 있습니다.</p>
              : scope === "stages" ? <>
                <fieldset className="duty-share-stage-list"><legend>보낼 진행 단계</legend>
                  {available.map(item => <label key={item.key}><input type="checkbox" checked={stages.includes(item.key)}
                    onChange={event => setStages(event.currentTarget.checked ? [...stages, item.key] : stages.filter(key => key !== item.key))} />
                    <span>{item.title}{!!item.subtasks?.length && <small>점 업무 {item.subtasks.length}개</small>}</span></label>)}
                </fieldset>
                <label className="duty-share-option"><input type="checkbox" checked={assign} disabled={selected.length > 1}
                  onChange={event => setAssign(event.currentTarget.checked)} />담당자가 없는 미완료 점 업무도 맡기기</label>
                {selected.length > 1 && <p>점 업무까지 맡기려면 받는 직원을 한 명만 선택하세요.</p>}
              </> : <>
                <label>진행 단계<select required value={step} onChange={event => { setStep(event.currentTarget.value); setDot(""); }}>
                  <option value="">단계 선택</option>{available.filter(item => item.subtasks?.length).map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
                </select></label>
                <label>맡길 점 업무<select required value={dot} onChange={event => setDot(event.currentTarget.value)}>
                  <option value="">점 업무 선택</option>{selectedStep?.subtasks?.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
                </select></label>
                {dotDay && <p>배정 회차 {dotDay}</p>}
                {done && <p>이미 완료된 점 업무입니다.</p>}
                {current?.assigneeName && current.assigneeId !== selected[0] && <p>확인하면 현재 담당자 {current.assigneeName}의 배정을 선택한 직원에게 옮깁니다.</p>}
                <p>받는 직원은 점 업무 협조 요청함에서 담당 업무를 직접 처리할 수 있습니다.</p>
              </>}
        {scope !== "whole" && <label>전달 메모<textarea rows={3} maxLength={1200} value={note} onChange={event => setNote(event.currentTarget.value)} /></label>}
        <div className="duty-share-actions"><button type="button" onClick={close}>취소</button><button type="submit"
          className="shared-duty-primary" disabled={!canSave}>{targets.length > 1 ? targets.length + "명에게 " + action : action}</button></div>
      </fieldset>}
    </form>
  </CalendarDrawerShell>;
}
