import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import type { WorkflowStep } from "./staff-workflow-model";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { WorkflowActionIcon } from "./workflow-action-button";
import { DutyShareHelp } from "./shared-duty-share-help";
import { ReadState, useRead } from "./staff-workflow-flow-panel";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import { shareDirectory } from "./share-directory-search";
import { HelpTerms, helpTermsError } from "./staff-workflow-help-terms";
import { SharedDutyError, type SharedDuty, type SharedDutyList } from "./shared-staff-duty-api";
import type { DutyShareCommand } from "./shared-duty-share";
import type { StageHelpCommand } from "./staff-workflow-stage-help-api";
import { materialHandoffMessage } from "./staff-workflow-help-presentation";
import { materialByOwner, materialHint, materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import "./shared-duty-share-form.css";

type Props = {
  api: ReturnType<typeof createStaffWorkflowApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  canManage: boolean;
  duty: SharedDuty;
  caseId?: string;
  actorId: string;
  recipients: SharedDutyList["assignees"];
  occurrenceOn: string | null;
  repeats: boolean;
  onManage?: () => void;
  onClose: () => void;
  onShared: (scope: DutyShareCommand["scope"] | "help", summary?: string) => void;
};

type Recipient = Props["recipients"][number];
type DotRole = "material" | "complete";
type ShareCommand = DutyShareCommand | Extract<StageHelpCommand, { op: "request" }>;
type Delivery = {
  recipient: Recipient;
  command: ShareCommand;
  requestId: string;
  state: "waiting" | "sent" | "rejected" | "unconfirmed";
  error?: string;
};
const deliveryLabels = {
  waiting: "처리 중", sent: "서버 저장 완료", rejected: "처리 실패", unconfirmed: "결과 확인 필요",
} as const;
function recipientLabel(person: Recipient) {
  return person.team ? person.name + " (" + person.team + ")" : person.name;
}

function DotResponsibility({ role, change }: { role: DotRole | null; change: (value: DotRole) => void }) {
  return <fieldset className="duty-share-role">
    <legend>받는 직원이 할 일 <small>필수</small></legend>
    {(["material", "complete"] as const).map(value => {
      const material = value === "material";
      const label = material ? "자료만 제출" : "직접 완료 처리";
      return <label key={value} data-selected={role === value || undefined}>
        <input type="radio" name="dot-role" required aria-label={label} aria-describedby={"dot-role-" + value}
          checked={role === value} onChange={() => change(value)} />
        <span><strong><WorkflowActionIcon icon={material ? "attach" : "check"} />{label}</strong>
          <small id={"dot-role-" + value}>{material ? "자료를 보내면 끝납니다. 담당자는 그대로입니다." : "담당자로 배정되어 점 업무 완료를 누릅니다."}</small>
        </span>
      </label>;
    })}
  </fieldset>;
}

function ShareRecipients({ people, existing, selected, single, change }: {
  people: Recipient[];
  existing: Set<string>;
  selected: string[];
  single: boolean;
  change: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase("ko");
  const results = shareDirectory(people, query);
  const selectable = results.filter(person => !existing.has(person.id));
  const selectedPeople = people.filter(person => selected.includes(person.id));
  return <fieldset className="duty-share-people">
    <legend>{single ? "협조 담당자" : "받는 직원"}</legend>
    <div className="duty-share-toolbar">
      <span role="status">{single ? "한 명만 선택" : selected.length + "명 선택 · 여러 명 선택 가능"}{search && " · 검색 결과 " + results.length + "명"}</span>
      {!single && <button type="button" disabled={!selectable.some(person => !selected.includes(person.id))}
        onClick={() => change([...new Set([...selected, ...selectable.map(person => person.id)])])}>
        {search ? "검색 결과 선택" : "전체 선택"}
      </button>}
      <button type="button" disabled={!selected.length} onClick={() => change([])}>선택 해제</button>
    </div>
    {people.length > 6 && <input type="search" aria-label="직원 검색" value={query} placeholder="이름 또는 팀 검색"
      onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }} onChange={event => setQuery(event.currentTarget.value)} />}
    {!!search && <button type="button" onClick={() => setQuery("")}>검색어 지우기</button>}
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

// A missing entry is unselected. Only stages without any dots can have an empty selection.
function ShareStage({ stage, selection, unavailable, change }: {
  stage: WorkflowStep;
  selection?: string[];
  unavailable?: Map<string, string>;
  change: (keys?: string[]) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(!!selection);
  const dots = stage.subtasks ?? [];
  const selectable = dots.filter(dot => !unavailable?.has(dot.key));
  const count = selection?.length ?? 0;
  const all = !!selection && count === selectable.length;
  const mixed = !!selection && !all;
  return <div className="duty-share-stage" data-selected={!!selection || undefined}>
    <div className="duty-share-stage-head">
      <label>
        <input type="checkbox" disabled={!!unavailable && !selectable.length} checked={all} aria-label={stage.title} aria-describedby={id + "-count"}
          ref={input => { if (input) input.indeterminate = mixed; }}
          onChange={event => {
            const checked = event.currentTarget.checked;
            change(checked ? selectable.map(dot => dot.key) : undefined);
            setExpanded(checked);
          }} />
        <span>{stage.title}</span>
      </label>
      {dots.length ? <button type="button" data-disclosure="" aria-expanded={expanded} aria-controls={id}
        aria-label={stage.title + " 점 업무 " + (expanded ? "접기" : "펼치기")} onClick={() => setExpanded(!expanded)}>
        <span id={id + "-count"}>{unavailable ? "배정 가능" : "점 업무"} {count}/{selectable.length}개</span>
      </button> : <small id={id + "-count"}>단계만 공유</small>}
    </div>
    {!!dots.length && <div id={id} role="group" aria-label={stage.title + " 점 업무"} hidden={!expanded}>
      {dots.map(dot => <label key={dot.key}>
        <input type="checkbox" aria-label={dot.title} aria-description={unavailable?.get(dot.key)}
          disabled={unavailable?.has(dot.key)} checked={selection?.includes(dot.key) ?? false} onChange={event => {
          const selected = new Set(selection);
          if (event.currentTarget.checked) selected.add(dot.key);
          else selected.delete(dot.key);
          change(selected.size ? dots.filter(item => selected.has(item.key)).map(item => item.key) : undefined);
        }} />
        <span>{dot.title}{unavailable?.has(dot.key) && <small>{unavailable.get(dot.key)}</small>}</span>
      </label>)}
    </div>}
  </div>;
}

const actions = {
  whole: { label: "업무 전체", detail: "공동 담당자로 추가해 ‘내 업무’에서 함께 봅니다. 팀 공개 설정은 바뀌지 않습니다." },
  stages: { label: "단계·점 업무", detail: "받는 직원은 공유 업무 보관함에서 선택한 단계와 점 업무 이름, 전달 메모만 확인할 수 있습니다. 담당자는 바뀌지 않습니다." },
  dot: { label: "한 건 맡기기", detail: "자료 제출만 요청하거나 점 업무 완료까지 맡길 수 있습니다. 띠 업무 담당자는 그대로입니다." },
  batch: { label: "여러 건 맡기기", detail: "선택한 점 업무를 직원 한 명에게 맡깁니다. 받는 직원은 공유 업무 보관함에서 목록과 메모를 확인할 수 있습니다." },
  help: { label: "답변·자료 요청", detail: "알림으로 답변이나 자료 제출을 요청합니다. 업무 담당자는 바뀌지 않습니다." },
};
type Mode = keyof typeof actions;
const purposes = {
  share: { label: "공유", icon: "share", hint: "업무 내용을 함께 봅니다", modes: ["whole", "stages"] },
  cooperate: { label: "협조", icon: "help", hint: "처리나 답변을 요청합니다", modes: ["dot", "batch", "help"] },
} as const;
type Purpose = keyof typeof purposes;

function ShareMode({ mode, purpose, choose, locked }: {
  mode: Mode; purpose: Purpose; choose: (mode: Mode) => void; locked: boolean;
}) {
  const lastMode = useRef<Record<Purpose, Mode>>({ share: "whole", cooperate: "dot" });
  function switchPurpose(next: Purpose) {
    if (next === purpose) return;
    lastMode.current[purpose] = mode;
    choose(lastMode.current[next]);
  }
  return <>
    <div className="duty-share-purpose" role="group" aria-label="업무 전달 목적">
      {(["share", "cooperate"] as const).map(key => {
        const item = purposes[key];
        return <button key={key} type="button" aria-label={item.label} aria-description={item.hint}
          disabled={locked} aria-pressed={key === purpose} onClick={() => switchPurpose(key)}>
          <span className="duty-purpose-symbol"><WorkflowActionIcon icon={item.icon} /></span>
          <span><strong>{item.label}</strong><small>{item.hint}</small></span>
          {key === purpose && <WorkflowActionIcon icon="check" />}
        </button>;
      })}
    </div>
    <div className="duty-share-mode" role="group" aria-label={purpose === "share" ? "공유 범위" : "협조 방식"}>
      {purposes[purpose].modes.map(key => <button type="button" key={key} disabled={locked}
        aria-pressed={key === mode} onClick={() => choose(key)}>{actions[key].label}</button>)}
    </div>
  </>;
}

function emptyDraft() {
  return { selected: [] as string[], stages: new Map<string, string[]>(), step: "", dot: "", note: "" };
}

export function DutyShareForm({ api, fileApi, canManage, duty, caseId, actorId, recipients, occurrenceOn, repeats, onManage, onClose, onShared }: Props) {
  const [mode, setMode] = useState<Mode>("whole");
  const memoId = useId();
  const [drafts, setDrafts] = useState(() => ({
    whole: emptyDraft(), stages: emptyDraft(), dot: emptyDraft(), batch: emptyDraft(),
  }));
  const [dotRole, setDotRole] = useState<DotRole | null>(null);
  const [terms, setTerms] = useState({format:"",dueOn:""});
  const [materialDraft, setMaterialDraft] = useState<string>();
  const [confirmedTransfer, setConfirmedTransfer] = useState<string>();
  const [helpBusy, setHelpBusy] = useState(false);
  const [helpDirty, setHelpDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const scope = mode === "batch" ? "stages" : mode;
  const assign = mode === "batch";
  const purpose: Purpose = mode === "whole" || mode === "stages" ? "share" : "cooperate";
  // The two stage operations have the same wire format but different consequences.
  // Never carry recipients, notes or selections from one action into another.
  const { selected, stages, step, dot, note } = mode === "help" ? emptyDraft() : drafts[mode];
  function update(fields: Partial<ReturnType<typeof emptyDraft>>) {
    if (mode !== "help") setDrafts(previous => ({ ...previous, [mode]: { ...previous[mode], ...fields } }));
  }
  const dirty = !!terms.format || !!terms.dueOn || !!dotRole || Object.values(drafts).some(item => item.stages.size || item.selected.length || item.step || item.note.trim());
  const navigation = useRef<DrawerNavigation | null>(null);
  const [saving, setSaving] = useState(false);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [retry, setRetry] = useState(0);
  const savingRef = useRef(false);
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  // Changes of step or purpose keep the other drafts. Only a pending help request
  // needs confirmation here because changing its step unmounts the composer.
  function leaveHelp(next: () => void) {
    if (helpDirty) navigation.current?.(next);
    else next();
  }
  function choose(next: Mode) {
    if (savingRef.current || helpBusy || mode === next) return;
    if (mode === "help") leaveHelp(() => setMode(next));
    else setMode(next);
  }
  const single = mode === "dot" || assign;
  const needsDetail = mode !== "whole";
  const load = useCallback(() => needsDetail && caseId
    ? Promise.all([api.get(caseId), single ? api.dotPlans.byCase(caseId) : Promise.resolve([])])
    : Promise.resolve(null), [api, caseId, needsDetail, single]);
  const info = useRead(load, retry);
  const [detail, plans] = info?.value ?? [];
  const canShareParts = !!detail && (detail.canEdit || (canManage && detail.canManage)) &&
    detail.case.status === "open" && !duty.completedAt;
  const available = detail?.case.steps.filter(item => item.status !== "skipped" && item.status !== "not_applicable"
    && (!single || !!item.subtasks?.length)) ?? [];
  const selectedStep = available.find(item => item.key === step);
  const selectedDot = selectedStep?.subtasks?.find(item => item.key === dot);
  const recurring = selectedDot?.recurrence === "repeat" || repeats;
  const dotDay = recurring ? occurrenceOn : null;
  const requestOnly = scope === "dot" && dotRole === "material";
  const material = materialDraft ?? (materialHint(selectedDot?.evidenceHint) || selectedDot?.title || "").replace(/\s+/g, " ").slice(0, 160);
  const validMaterial = !!material.trim() && !/[\u0000-\u001f\u007f]/u.test(material);
  const current = plans?.find(plan => plan.stepKey === step && plan.dotKey === dot && plan.occurrenceOn === dotDay);
  const done = dotDay ? !!current?.done : !!selectedDot?.done;
  const people = [...new Map(recipients.filter(item => item.id !== actorId && item.id !== duty.assigneeId)
    .map(person => [person.id, person])).values()];
  const existing = new Set(scope === "whole" ? duty.coAssignees?.map(person => person.id) : []);
  const targets = people.filter(person => selected.includes(person.id) && !existing.has(person.id));
  const unavailable = new Map<string, Map<string, string>>();
  if (assign) for (const stage of available) {
    const reasons = new Map<string, string>();
    for (const item of stage.subtasks ?? []) {
      const day = item.recurrence === "repeat" || repeats ? occurrenceOn : null;
      const plan = plans?.find(row => row.stepKey === stage.key && row.dotKey === item.key && row.occurrenceOn === day);
      if (plan?.done || (!day && item.done)) reasons.set(item.key, "완료");
      else if (plan?.assigneeId) reasons.set(item.key, "협조 담당자 지정됨" + (plan.assigneeName ? " · " + plan.assigneeName : ""));
    }
    unavailable.set(stage.key, reasons);
  }
  const parts = available.filter(stage => stages.has(stage.key)).map(stage => {
    const keys = stages.get(stage.key)!;
    const dots = (stage.subtasks ?? []).filter(item => keys.includes(item.key) && !unavailable.get(stage.key)?.has(item.key));
    const titles = dots.map(item => item.title).join(", ");
    const message = [note.trim(), titles && "점 업무 · " + titles].filter(Boolean).join("\n\n");
    return { stage, dots, keys, tooLong: Array.from(message).length > 2000 };
  });
  const dotCount = parts.reduce((sum, part) => sum + part.dots.length, 0);
  const stale = parts.length !== stages.size || parts.some(({ stage, dots, keys }) =>
    dots.length !== keys.length || (!dots.length && !!stage.subtasks?.length));
  const tooLong = parts.find(part => part.tooLong);
  const transferring = scope === "dot" && dotRole === "complete" && !done && current?.assigneeId &&
    targets.length === 1 && current.assigneeId !== targets[0].id;
  const transferKey = transferring && (current.response.trim() || current.sharedFiles.length)
    ? [current.id, current.revision, targets[0].id].join("/") : undefined;
  const validRecipient = targets.length > 0 && targets.length === selected.length && (!single || targets.length === 1);
  const sent = deliveries.filter(row => row.state === "sent").length;
  const unconfirmed = deliveries.filter(row => row.state === "unconfirmed").length;
  const rejected = deliveries.filter(row => row.state === "rejected").length;
  const failed = unconfirmed + rejected;
  const action = requestOnly ? "자료 요청 보내기" : scope === "dot" ? "점 업무 맡기기" : assign ? "선택한 업무 맡기기" : "공유하기";
  const validStageSelection = stages.size > 0 && !stale && !tooLong && (!assign || dotCount > 0);
  const canSave = validRecipient && (scope === "whole" || canShareParts &&
    (scope === "stages" ? validStageSelection : scope === "dot" && !!selectedDot && !done && !!plans && !!dotRole &&
      (requestOnly ? validMaterial && !helpTermsError(terms) : (!recurring || !!dotDay) && (!transferKey || confirmedTransfer === transferKey))));

  function commandFor(recipientId: string): ShareCommand {
    const base = { dutyId: duty.id, expectedRevision: duty.revision ?? 1, recipientId, note: scope === "whole" ? "" : note.trim() };
    if (scope === "whole") return { ...base, scope };
    if (detail && scope === "stages") return { ...base, scope, workflowRevision: detail.case.revision,
      stageKeys: [...stages.keys()].sort(), stageDotKeys: Object.fromEntries(parts.map(({ stage, keys }) => [stage.key, keys])),
      assignUnowned: assign, occurrenceOn };
    // A request never writes the assignment, shares an existing attachment or grants completion rights.
    if (requestOnly && caseId && selectedStep?.subtasks && selectedDot) return {
      op: "request", caseId, stepKey: selectedStep.key, dotKey: selectedDot.key, recipientId,
      expectedDot: { title: selectedDot.title, position: selectedStep.subtasks.indexOf(selectedDot) + 1 },
      ...(terms.format.trim() && {format:terms.format.trim()}), ...(terms.dueOn && {dueOn:terms.dueOn}),
      material: material.trim(), note: [materialHandoffMessage, dotDay && (dotDay + " 회차"), note.trim()].filter(Boolean).join("\n"),
    };
    if (scope === "dot" && dotRole === "complete" && detail && selectedStep && selectedDot) return { ...base, scope, workflowRevision: detail.case.revision,
      note: base.note || "처리를 마친 뒤 ‘점 업무 완료’를 눌러 주세요.",
      stepKey: selectedStep.key, dotKey: selectedDot.key, occurrenceOn: dotDay, planRevision: current?.revision ?? 0 };
    throw new Error("공유할 범위를 확인해 주세요.");
  }

  function close() {
    if (savingRef.current) return;
    if (sent && scope !== "help") onShared(scope, [
      actions[mode].label, sent && "서버 저장 완료 " + sent + "명", rejected && "실패 " + rejected + "명",
      unconfirmed && "결과 확인 필요 " + unconfirmed + "명",
    ].filter(Boolean).join(" · "));
    else onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (scope === "help" || savingRef.current || (deliveries.length ? !failed : !canSave)) return;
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
          if ("op" in row.command) await api.help.command(row.command, row.requestId);
          else await api.shareDuty(row.command, row.requestId);
          batch[index] = { ...row, state: "sent" };
        } catch (reason) {
          // A denied retry does not resolve a missing receipt for the original request.
          const refused = deliveries[index]?.state !== "unconfirmed" && reason instanceof SharedDutyError && reason.code !== "unavailable";
          batch[index] = { ...row, state: refused ? "rejected" : "unconfirmed",
            error: reason instanceof Error ? reason.message : "결과를 확인하지 못했습니다." };
        }
        if (!active.current) return;
        setDeliveries([...batch]);
      }
      if (batch.every(row => row.state === "sent")) {
        // Replaying a request can return its original receipt even when a
        // later edit removed that coworker. Never infer a live assignment.
        if (scope === "whole" && deliveries.length) {
          onShared(scope, `전체 공유 요청 ${batch.length}건의 저장 기록을 확인했습니다. 현재 공동 담당자는 업무 상세에서 확인하세요.`);
          return;
        }
        const outcome = requestOnly ? "자료를 요청했습니다. 답변은 ‘보낸 요청’에서 확인하세요."
          : scope === "dot" ? "점 업무 완료를 맡겼습니다."
          : scope === "whole" ? "공동 담당자로 추가했습니다."
          : assign ? "점 업무 처리를 요청했습니다." : "선택한 내용을 공유 업무 보관함으로 보냈습니다.";
        const recipients = single ? batch[0].recipient.name + " 님에게 " :
          batch.length + (scope === "whole" ? "명을 " : "명에게 ");
        onShared(scope, recipients + outcome + " 수신자의 열람 여부는 별도로 확인해 주세요.");
      }
    } finally { savingRef.current = false; setSaving(false); }
  }

  const title = "업무 공유·협조";
  const pending = saving || helpBusy;
  const hint = !validRecipient ? single ? "협조 담당자를 선택하세요." : "받는 직원을 선택하세요."
    : scope === "stages" && !stages.size ? assign ? "맡길 점 업무를 선택하세요." : "보낼 단계를 선택하세요."
    : scope === "dot" && !selectedDot ? "맡길 점 업무를 선택하세요." : scope === "dot" && !dotRole ? "받는 직원이 할 일을 선택하세요." : "";
  const recipientsField = <ShareRecipients key={mode} people={people} existing={existing} selected={selected}
    change={ids => { update({selected:ids}); if (scope === "dot") setConfirmedTransfer(undefined); }} single={single} />;
  const sections = scope === "stages" ? <fieldset className="duty-share-stage-list">
    <legend>{assign ? "맡길 점 업무" : "보낼 진행 단계"}</legend>
    <p>{assign ? "보낼 때 이미 완료됐거나 협조 담당자가 지정된 건은 배정에서 제외됩니다." : "단계를 체크하면 전체가 선택됩니다. 개수를 눌러 일부만 고를 수 있습니다."}</p>
    {available.map(item => <ShareStage key={item.key} stage={item} selection={stages.get(item.key)}
      unavailable={unavailable.get(item.key)} change={keys => {
        const next = new Map(stages);
        if (keys) next.set(item.key, keys);
        else next.delete(item.key);
        update({ stages: next });
      }} />)}
    {!available.length && <p>선택할 수 있는 단계가 없습니다.</p>}
    {stale && <div role="alert">단계나 점 업무가 변경되었습니다.
      <button type="button" onClick={() => update({stages:new Map()})}>단계 선택 초기화</button>
    </div>}
  </fieldset> : scope === "dot" ? <div className="duty-share-dot">
    <label>진행 단계<select required value={selectedStep?.key ?? ""} onChange={event => { update({step:event.currentTarget.value, dot:""}); setMaterialDraft(undefined); setConfirmedTransfer(undefined); }}>
      <option value="">단계 선택</option>{available.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
    </select>
      {selectedStep && <span className="duty-select-value" aria-hidden="true">{selectedStep.title}</span>}
    </label>
    <label>맡길 점 업무<select required disabled={!selectedStep} value={selectedDot?.key ?? ""} onChange={event => { update({dot:event.currentTarget.value}); setMaterialDraft(undefined); setConfirmedTransfer(undefined); }}>
      <option value="">{selectedStep ? "점 업무 선택" : "먼저 단계를 선택하세요"}</option>
      {selectedStep?.subtasks?.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
    </select>
      {selectedDot && <span className="duty-select-value" aria-hidden="true">{selectedDot.title}</span>}
    </label>
    {!available.length && <p>맡길 점 업무가 없습니다.</p>}
    {selectedDot && dotDay && <p>{requestOnly ? "요청에 표시할 회차" : "배정 회차"} {dotDay}</p>}
    {dotRole === "complete" && selectedDot && recurring && !dotDay &&
      <p role="alert">캘린더에서 맡길 회차의 날짜를 선택한 뒤 공유해 주세요.</p>}
    {done && <p role="alert">이미 완료된 점 업무입니다.</p>}
    {requestOnly && selectedDot && !done && <>
      <label>요청 자료<input value={material} required maxLength={160} placeholder="필요한 자료 이름"
        onChange={event => setMaterialDraft(event.currentTarget.value)} /></label>
      <HelpTerms value={terms} change={setTerms} />
      <p>기존 파일은 보내지 않습니다. 답변은 ‘보낸 요청’에서 확인하세요.</p>
    </>}
    {transferring && <div className="duty-share-transfer">
      <p role="status">확인하면 현재 담당자 {current.assigneeName}의 배정을 선택한 직원에게 옮깁니다.</p>
      {transferKey && <label className="duty-share-option"><input type="checkbox" required
        checked={confirmedTransfer === transferKey}
        onChange={event => setConfirmedTransfer(event.currentTarget.checked ? transferKey : undefined)} />
        기존 답변과 파일 공유 설정이 초기화되는 것을 확인했습니다.</label>}
    </div>}
  </div> : null;

  return <CalendarDrawerShell taskDetail centered title={title} blocked={pending} onClose={close}
    navigation={navigation} draft={{ label: "업무 공유·협조", dirty: !deliveries.length && !helpDirty && dirty }}>
    <div className="duty-share-form" data-purpose={purpose} onKeyDown={event => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing &&
          event.target instanceof HTMLInputElement && event.target.type === "text") event.preventDefault();
    }}>
      <div className="duty-share-context">
        <WorkflowActionIcon icon="calendar" /><strong>{duty.title}</strong>
        <span>대표 담당 {duty.assigneeName} · {duty.visibility === "team" ? "팀 공개 유지" : "팀 비공개 유지"}</span>
      </div>
      {deliveries.length > 0 ? <form onSubmit={event => { void submit(event); }}>
        <p role="status" className="duty-share-result">
          {saving ? "보내는 중" : actions[mode].label + " 결과"} · {deliveries.length}명 중 {sent}명 서버 저장 완료
        </p>
        {!!sent && <p>서버에 저장한 결과입니다. 수신자의 열람이나 응답은 별도로 확인해 주세요.</p>}
        <ul className="duty-share-progress">
          {deliveries.map(row => <li key={row.recipient.id} data-result={row.state}>
            <span>{recipientLabel(row.recipient)}</span>
            <strong>{deliveryLabels[row.state]}</strong>
            {row.error && <small>{row.error}</small>}
          </li>)}
        </ul>
        {!saving && failed > 0 && <p role="alert">{sent > 0
          ? "완료된 공유는 유지됩니다. 실패하거나 확인이 필요한 직원에게만 다시 시도합니다."
          : unconfirmed ? "결과를 확인하지 못했습니다. 중복을 막기 위해 같은 요청으로 다시 시도하세요."
          : "직원별 안내를 확인한 뒤 선택을 수정하거나 다시 시도하세요."}</p>}
        <div className="duty-share-actions">
          {!sent && !unconfirmed && !saving && <button type="button" onClick={() => setDeliveries([])}>선택 수정</button>}
          {sent > 0 && !saving && <button type="button" onClick={close}>완료한 공유 유지하고 닫기</button>}
          <button type="submit" className="shared-duty-primary" disabled={saving || !failed}>
            {saving ? "보내는 중" : failed + "명 다시 시도"}
          </button>
        </div>
      </form> : <>
        {caseId && <ShareMode mode={mode} purpose={purpose} locked={pending} choose={choose} />}
        <p className="duty-share-description" role="status">{actions[mode].detail}</p>
        {!caseId && <p>진행 단계를 연결하면 자료만 요청하거나 점 업무 처리를 맡길 수 있습니다.</p>}
        {mode === "whole" && onManage && (!!duty.coAssignees?.length || duty.visibility === "team") &&
          <div className="duty-share-manage">
            <button type="button" onClick={() => navigation.current?.(() => { onClose(); onManage(); })}>공동 담당·팀 공유 변경 또는 해제</button>
            <small>공개 범위와 자료 권한은 각각 관리합니다. 이미 내려받은 사본은 회수할 수 없습니다.</small>
          </div>}
        {notice && <p role="status">{notice}</p>}
        {needsDetail && !detail ? <ReadState error={info?.error} retry={() => setRetry(value => value + 1)} />
          : needsDetail && !canShareParts ? <p role="alert">진행 중이고 관리 권한이 있는 업무에서만 사용할 수 있습니다.</p>
          : mode === "help" && caseId ? <DutyShareHelp api={api} fileApi={fileApi} steps={available}
            caseId={caseId} actorId={actorId} leaveHelp={leaveHelp} onDirtyChange={setHelpDirty} locked={helpBusy} onPending={setHelpBusy}
            onCancel={() => navigation.current?.(close)}
            onSent={(message, navigating) => {
              const result = message + " 답변은 ‘보낸 요청’에서 확인하세요.";
              if (navigating) setNotice(result);
              else onShared("help", result);
            }} />
          : <form className="duty-share-selection" onSubmit={event => { void submit(event); }}>
            {scope === "dot" && <DotResponsibility role={dotRole} change={role => { setDotRole(role); setConfirmedTransfer(undefined); }} />}
            <div className="duty-share-fields" data-split={sections ? scope : undefined}>
              {recipientsField}
              {sections && <div className="duty-share-target">{sections}</div>}
              {sections && <div className="duty-share-note">
                <label htmlFor={memoId}>전달 메모</label>
                <textarea id={memoId} rows={3} maxLength={1200} placeholder="함께 전달할 내용을 적어 주세요."
                  value={note} onChange={event => update({note:event.currentTarget.value})} />
              </div>}
            </div>
            {scope === "whole" && existing.size > 0 && !duty.completedAt && <p>
              공동 담당 해제는 수정 가능한 업무의 ‘수정’에서 ‘담당·협조·공유’를 열어 진행하세요.
            </p>}
            {targets.length > 0 && <section aria-label="전달 내용 확인" aria-live="polite" className="duty-share-handoff duty-share-preview">
              <strong>{scope === "whole" ? "공동 담당 추가" : assign ? "점 업무 담당 배정" : scope === "stages" ? "선택 내용 열람" :
                requestOnly ? "자료만 제출" : dotRole ? "직접 완료 처리" : "역할 선택 필요"} · {targets.map(recipientLabel).join(", ")}</strong>
              <span>{duty.visibility === "team" ? "팀 공개 유지" : "팀 비공개 유지"} · 새 첨부 없음</span>
              {scope === "whole" ? <span>대표 담당자는 그대로입니다. 첨부 자료는 열람 권한에 따라 보입니다.</span> :
                scope === "stages" ? <span>{assign ? "미완료·미배정 점 업무만 맡깁니다." : "선택한 이름과 메모만 열람하고 담당자는 그대로입니다."} 원본 파일은 보내지 않습니다.</span> :
                dotRole && targets.length === 1 && selectedDot && !done && <>
                  <span>{selectedStep?.title} › {selectedDot.title}</span>
                  {requestOnly ? <>
                    <span>완료 담당 · {current?.assigneeName || duty.assigneeName}</span>
                    <span>{terms.format.trim() || "형식 자유"} · {terms.dueOn || "기한 미지정"}</span>
                  </> : <span>이 점 업무의 완료를 맡깁니다. 기존 자료는 열람 권한에 따릅니다.</span>}
                  {!requestOnly && needsNewMaterial(selectedDot.evidenceHint) && <span>자료 등록·알림 · {
                    materialByOwner(selectedDot.evidenceHint) ? duty.assigneeName || "업무 담당자"
                    : recurring && !materialPerDay(selectedDot.evidenceHint) ? "첫 협조 회차 담당자"
                    : targets[0].name} · {materialPerDay(selectedDot.evidenceHint) && recurring ? "해당 날짜" : "한 번"}</span>}
                </>}
            </section>}
            {targets.length !== selected.length && <p role="alert">직원 목록이 바뀌었습니다. 선택을 해제하고 다시 선택하세요.</p>}
            {tooLong && <p role="alert">‘{tooLong.stage.title}’의 점 업무 이름과 전달 메모가 2,000자를 넘습니다. 메모를 줄이거나 선택을 조정해 주세요.</p>}
            <div className="duty-share-actions">
              <span role="status">{hint || (scope === "stages" ? targets.length + "명 · 단계 " + parts.length + "개 · 점 업무 " + dotCount + "개" :
                scope === "dot" ? targets[0]?.name + (requestOnly ? " 님에게 자료 요청" : " 님에게 배정") : targets.length + "명에게 전체 공유")}</span>
              <button type="button" onClick={() => navigation.current?.(close)}>취소</button>
              <button type="submit" className="shared-duty-primary" disabled={!canSave}>
                {targets.length > 1 ? targets.length + "명에게 " + action : action}
              </button>
            </div>
          </form>}
      </>}
    </div>
  </CalendarDrawerShell>;
}
