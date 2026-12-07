import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { DutyDetailsChanges, DutyDetailsHistoryEntry, DutyDetailsHistoryValues, SharedDuty, SharedDutyDatePlan, SharedDutyStructure } from "./shared-staff-duty-api";
import { StaffWorkflowCalendarPanel } from "./staff-workflow-workspace";
import { CalendarShareMark } from "./shared-duty-calendar-share-mark";
import { dutyCalendarInterval, dutyChecklistShape, dutyDatePlan } from "./shared-duty-calendar-layout";
import { SharedDutyDateFields } from "./shared-duty-date-picker";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { WorkflowActionButton } from "./workflow-action-button";
import { recordedDutyTitles } from "./shared-duty-board-defaults";
import { DutyRepeatField, dutyRepeatLabels } from "./shared-duty-calendar-settings";
import { dutyDateAdd } from "./staff-duty-progress";
import { opsDate } from "./operations-model";
import "./shared-duty-disclosure.css";
import "./shared-duty-calendar-drawer.css";

import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { SharedDutySavedRelations } from "./shared-duty-saved-relations";
export { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";

type DetailProps = {
  task: SharedDuty;
  childIndex?: number;
  section: string;
  middle?: string;
  sections: readonly string[];
  shareTeam?: string | null;
  initialAction?: "edit" | "schedule";
  initialDate?: string;
  returnFocus?: number | "edit-parent";
  blocked: boolean;
  saving: boolean;
  error?: string;
  canEdit: boolean;
  canComplete: boolean;
  canReopen: boolean;
  canStartWorkflow: boolean;
  workflowStatus?: string;
  onClose: () => void;
  onRetry?: () => Promise<boolean>;
  onEdit: (changes: DutyDetailsChanges) => Promise<boolean>;
  onEditParent?: () => void;
  onSchedule?: (plan: SharedDutyDatePlan) => Promise<boolean>;
  onAddChild?: (title: string, workType: SharedDutyStructure["workType"]) => Promise<boolean>;
  onSelectChild?: (index: number, opener: HTMLElement) => void;
  onComplete: () => Promise<boolean>;
  onReopen: () => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onStartWorkflow: () => void;
  onOpenArchive?: () => void;
  onOpenMap?: () => void;
  loadDetailsHistory?: () => Promise<DutyDetailsHistoryEntry[]>;
  connections?: ReactNode;
  savedRelations?: Omit<Parameters<typeof SharedDutySavedRelations>[0], "onClose">;
  workflow?: Omit<Parameters<typeof StaffWorkflowCalendarPanel>[0], "inputsLocked">;
};
type Action = "edit" | "schedule" | "add-child" | "complete" | "reopen" | "delete";
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
const historyDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const workTypeLabels = { primary: "주업무", secondary: "부업무" } as const;
const historyLabels = { title: "업무명", section: "대분류", workType: "업무 구분", dueOn: "마감일", sharedTeam: "공유 범위", completedAt: "수행 상태" } as const;
type HistoryField = keyof typeof historyLabels;
type HistoryResult = { status: "loading" | "error" } | { status: "ready"; entries: DutyDetailsHistoryEntry[] };

function placementPlan(plan: SharedDutyDatePlan, date: string): SharedDutyDatePlan {
  if (!plan.dueOn && plan.startOn) return { ...plan, startOn: date };
  const span = plan.startOn && plan.dueOn ? Math.round((Date.parse(plan.dueOn) - Date.parse(plan.startOn)) / 86_400_000) : 0;
  const startOn = plan.startOn ? dutyDateAdd(date, -span) : null;
  return { ...plan, startOn: startOn && startOn < "1900-01-01" ? "1900-01-01" : startOn, dueOn: date };
}

function formatHistoryValue(values: DutyDetailsHistoryValues, field: HistoryField) {
  switch (field) {
    case "title": return values.title ?? "미기록";
    case "section": return values.section ?? (values.childIndex === null ? "기본 분류" : "등록 업무의 대분류 사용");
    case "workType": return values.workType ? workTypeLabels[values.workType] : "지정 안 함";
    case "dueOn": return values.dueOn ? fullDate.format(new Date(values.dueOn)) : "미정";
    case "completedAt": return values.completedAt === undefined ? "미기록" : values.completedAt
      ? "완료 · " + historyDate.format(new Date(values.completedAt)) : "진행 중";
    case "sharedTeam": return values.sharedTeam ? values.sharedTeam + "에 공유" : "비공개";
  }
}

function DutyDetailsHistory({ load, revision, hasChildren }: {
  load: () => Promise<DutyDetailsHistoryEntry[]>;
  revision: number;
  hasChildren: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<HistoryResult>({ status: "loading" });

  useEffect(() => {
    if (!open) return;
    let current = true;
    setResult({ status: "loading" });
    void (async () => {
      try {
        const entries = await load();
        if (current) setResult({ status: "ready", entries });
      } catch {
        if (current) setResult({ status: "error" });
      }
    })();
    return () => { current = false; };
  }, [open, load, revision, retry]);

  const rows = result.status === "ready" ? result.entries.flatMap(entry => {
    const changes = (Object.keys(historyLabels) as HistoryField[]).flatMap(field => {
      const from = formatHistoryValue(entry.before, field);
      const to = formatHistoryValue(entry.after, field);
      return from === to ? [] : [{ field, from, to }];
    });
    return changes.length ? [{ entry, changes }] : [];
  }) : [];

  return <details className="shared-duty-drawer-history duty-disclosure" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>변경 이력</summary>
    {open && <div aria-busy={result.status === "loading"}>
      {result.status === "loading" && <p role="status">변경 이력을 불러오는 중입니다.</p>}
      {result.status === "error" && <>
        <p role="alert">변경 이력을 불러오지 못했습니다.</p>
        <button type="button" onClick={() => setRetry(current => current + 1)}>변경 이력 다시 조회</button>
      </>}
      {result.status === "ready" && (rows.length ? <ol>
        {rows.map(({ entry, changes }) => <li key={entry.revision}>
          <strong>{entry.after.childIndex === null ? (hasChildren ? "상위 업무" : "업무")
            : "하위 업무 · " + (entry.after.title ?? entry.before.title ?? "이름 미기록")}</strong>
          <p>{entry.actorName} · <time dateTime={entry.recordedAt}>{historyDate.format(new Date(entry.recordedAt))}</time></p>
          <dl>{changes.map(({ field, from, to }) => <div key={field}>
            <dt>{historyLabels[field]}</dt><dd>{from} → {to}</dd>
          </div>)}</dl>
        </li>)}
      </ol> : <p>저장된 변경 이력이 없습니다.</p>)}
    </div>}
  </details>;
}

export function SharedDutyCalendarDrawer({ task, childIndex, section, middle, sections, shareTeam, initialAction, initialDate, returnFocus, blocked, saving, error, canEdit,
  canComplete, canReopen, canStartWorkflow, workflowStatus, onClose, onRetry, onEdit, onEditParent, onComplete, onReopen, onDelete, onStartWorkflow, onOpenArchive, onOpenMap,
  onSchedule, onAddChild, onSelectChild, loadDetailsHistory, workflow, connections, savedRelations }: DetailProps) {
  const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
  const completedAt = task.completedAt ?? (child ? task.completedSubtasks?.find(item => item.index === childIndex)?.completedAt : null);
  const taskTitle = child?.title ?? task.title;
  const subtaskTitles = recordedDutyTitles(task, childIndex);
  const schedule = dutyDatePlan(task, childIndex);
  const current: DutyDetailsChanges = {
    title: taskTitle,
    dueOn: schedule.dueOn,
    workType: child ? child.workType : task.structure?.workType ?? null,
    section: child ? child.section ?? null : task.structure?.section || section,
    visibility: task.visibility,
  };
  const canSchedule = !!onSchedule && !completedAt;
  const canAddChild = !!onAddChild && !child && !completedAt;
  const [action, setAction] = useState<Action | null>(
    canEdit && initialAction === "edit" ? "edit" : canSchedule && initialAction === "schedule" ? "schedule" : null,
  );
  const [draft, setDraft] = useState(current);
  const [scheduleDraft, setScheduleDraft] = useState(() => initialDate ? placementPlan(schedule, initialDate) : schedule);
  const [unknownDate, setUnknownDate] = useState(!scheduleDraft.startOn && !scheduleDraft.dueOn);
  const [childDraft, setChildDraft] = useState<{ title: string; workType: SharedDutyStructure["workType"] }>({ title: "", workType: null });
  const [childrenOpen, setChildrenOpen] = useState(typeof returnFocus === "number");
  const [revision, setRevision] = useState(task.revision ?? 1);
  const [confirmSharing, setConfirmSharing] = useState(false);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [relationsOpen, setRelationsOpen] = useState(false);
  const relationsTrigger = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const statusBadge = useRef<HTMLButtonElement>(null);
  const returnToBadge = useRef(false);
  const actions = useRef<HTMLDivElement>(null);
  const childrenPanel = useRef<HTMLDetailsElement>(null);
  const directAction = useRef(!!action);
  const shareSelect = useRef<HTMLSelectElement>(null);
  const cancelConfirmation = useRef<HTMLButtonElement>(null);
  const focusAction = useRef<Action | null>(action);
  const returnTo = useRef(returnFocus);
  const confirmHeading = useId();
  const workflowPending = workflow?.onPendingChange;
  const pendingChanged = useCallback((value: boolean) => {
    setWorkflowBusy(value);
    workflowPending?.(value);
  }, [workflowPending]);
  const canDelete = canEdit && !completedAt;
  const permission = action === "complete" ? canComplete : action === "reopen" ? canReopen : action === "delete" ? canDelete
    : action === "schedule" ? canSchedule : action === "add-child" ? canAddChild : canEdit;
  const stale = !!action && revision !== (task.revision ?? 1);
  const canChangeSharing = !child && !completedAt;
  const sharingChanged = canChangeSharing && draft.visibility !== current.visibility;
  const scopeTeam = shareTeam?.trim();
  const sharingTeam = scopeTeam || (current.visibility === "team" ? "기존 공유 팀" : "담당 팀");
  const childCount = task.structure?.checklist.length ?? 0;
  const completedChildren = new Set(task.completedSubtasks?.map(item => item.index));
  const sharingTarget = childCount ? `이 업무와 하위 업무 ${childCount}건` : "이 업무";
  const sectionOptions = [...new Set([...sections, current.section].filter((value): value is string => !!value))];
  const locked = blocked || workflowBusy || stale || !permission;
  const validSchedule = unknownDate || (!!scheduleDraft.startOn || !!scheduleDraft.dueOn)
    && (!scheduleDraft.startOn || opsDate(scheduleDraft.startOn))
    && (!scheduleDraft.dueOn || opsDate(scheduleDraft.dueOn))
    && (!scheduleDraft.startOn || !scheduleDraft.dueOn || scheduleDraft.startOn <= scheduleDraft.dueOn);
  const canSubmit = !locked && (action === "edit" ? !!draft.title.trim() : action === "schedule" ? validSchedule
    : action === "add-child" ? !!childDraft.title.trim() : true);

  useLayoutEffect(() => {
    if (action) form.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [action]);

  useLayoutEffect(() => {
    if (action || blocked || workflowBusy) return;
    if (focusAction.current) {
      const from = focusAction.current;
      const selector = from === "complete" || from === "reopen" ? "[data-drawer-completion]" : `button[data-drawer-action="${from}"]`;
      const trigger = returnToBadge.current ? statusBadge.current
        : actions.current?.querySelector<HTMLButtonElement>(selector) ?? childrenPanel.current?.querySelector<HTMLButtonElement>(selector);
      (trigger ?? actions.current?.querySelector("button"))?.focus({ preventScroll: true });
      focusAction.current = null;
      returnToBadge.current = false;
    } else if (returnTo.current !== undefined) {
      const target = returnTo.current === "edit-parent"
        ? actions.current?.querySelector<HTMLButtonElement>('[data-drawer-action="edit-parent"]')
        : childrenPanel.current?.querySelector<HTMLButtonElement>(`[data-drawer-child="${returnTo.current}"]`);
      target?.focus();
      returnTo.current = undefined;
    }
  }, [action, blocked, workflowBusy]);

  useLayoutEffect(() => {
    if (confirmSharing) cancelConfirmation.current?.focus();
  }, [confirmSharing]);

  function start(next: Action) {
    focusAction.current = next;
    setDraft(current);
    if (next === "schedule") {
      setScheduleDraft(schedule);
      setUnknownDate(!schedule.startOn && !schedule.dueOn);
    }
    if (next === "add-child") setChildDraft({ title: "", workType: null });
    setRevision(task.revision ?? 1);
    setConfirmSharing(false);
    setAction(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    if (action === "edit" && sharingChanged && !confirmSharing) {
      setConfirmSharing(true);
      return;
    }
    const plan = unknownDate ? { startOn: null, dueOn: null, recurring: false } : scheduleDraft;
    const accepted = action === "edit" ? await onEdit({ ...draft, title: draft.title.trim() })
      : action === "schedule" ? await onSchedule?.(plan)
        : action === "add-child" ? await onAddChild?.(childDraft.title.trim(), childDraft.workType)
          : action === "complete" ? await onComplete() : action === "reopen" ? await onReopen() : action === "delete" ? await onDelete() : false;
    if (accepted) endAction();
  }

  function endAction() {
    if (directAction.current) {
      directAction.current = false;
      onClose();
      return;
    }
    setConfirmSharing(false);
    setAction(null);
  }

  function cancelSharing() {
    setConfirmSharing(false);
    requestAnimationFrame(() => shareSelect.current?.focus());
  }

  const relatedDuties = <>
    {!action && !child && (childCount > 0 || canAddChild) && <details ref={childrenPanel} className="shared-duty-drawer-children duty-disclosure duty-disclosure-count"
      open={childrenOpen} onToggle={event => setChildrenOpen(event.currentTarget.open)}>
      <summary><span>하위업무</span> <small>{childCount}건</small></summary>
      {!!childCount && <ul>{task.structure?.checklist.map((item, index) => {
        const plan = dutyDatePlan(task, index);
        const done = !!task.completedAt || completedChildren.has(index);
        const label = <><span>{item.title}</span><small>{done ? "완료 · " : ""}{plan.dueOn ?? plan.startOn ?? "날짜 미정"}</small>
          {item.workType && <span className="shared-duty-work-type" data-work-type={item.workType}>{workTypeLabels[item.workType]}</span>}</>;
        return <li key={index}>{onSelectChild ? <button type="button" data-drawer-child={index} disabled={blocked || workflowBusy}
          onClick={event => onSelectChild(index, event.currentTarget)}>{label}</button> : <div>{label}</div>}</li>;
      })}</ul>}
      {canAddChild && <button type="button" data-drawer-action="add-child" disabled={blocked || workflowBusy || childCount >= 100}
        onClick={() => start("add-child")}>하위업무 추가</button>}
    </details>}
    {!action && connections}
  </>;

  return <CalendarDrawerShell taskDetail title={taskTitle} onClose={onClose} blocked={saving || workflowBusy || !!action || !!onRetry}
    onEscape={action && !saving && !workflowBusy && !onRetry ? confirmSharing ? cancelSharing : endAction : undefined}>
    <section className="shared-duty-drawer-summary" aria-label="업무 기본 정보" data-team-shared={task.visibility === "team" || undefined}>
      <div className="shared-duty-drawer-kicker">
        <strong>대분류</strong>
        <span>{section}</span>
        {canComplete || canReopen ? <button type="button" ref={statusBadge} className="shared-duty-status-button"
          data-completed={!!completedAt} aria-label={completedAt ? "업무 상태 · 완료" : "업무 상태 · 진행 중"}
          title={completedAt ? "완료 되돌리기" : "업무 완료"} disabled={blocked || workflowBusy || !!action}
          onClick={() => { returnToBadge.current = true; start(completedAt ? "reopen" : "complete"); }}>
          {completedAt ? "완료" : "진행 중"}
        </button> : <span data-completed={!!completedAt}>{completedAt ? "완료" : "진행 중"}</span>}
        {task.visibility === "team" && <CalendarShareMark place="drawer" />}
      </div>
      <dl className="shared-duty-summary-primary">
        <div><dt>담당자</dt><dd>{dutyAssigneeLabel(task)}</dd></div>
        <div><dt>마감일</dt><dd>{schedule.dueOn ? <time dateTime={schedule.dueOn}>{fullDate.format(new Date(schedule.dueOn))}</time> : "미정"}</dd></div>
      </dl>
      <dl className="shared-duty-summary-facts">
        {middle && <div className="shared-duty-fact-wide"><dt>중분류</dt><dd>{middle}</dd></div>}
        {!!subtaskTitles.length && <div className="shared-duty-fact-wide"><dt>하위업무</dt><dd>{subtaskTitles.length > 1
          ? <details className="shared-duty-fact-list"><summary>{subtaskTitles.length}건</summary>
            <ul>{subtaskTitles.map((title, index) => <li key={index}>{title}</li>)}</ul></details>
          : subtaskTitles[0]}</dd></div>}
        <div><dt>업무 구분</dt><dd>{current.workType
          ? <span className="shared-duty-work-type" data-work-type={current.workType}>{workTypeLabels[current.workType]}</span> : "지정 안 함"}</dd></div>
        {schedule.startOn && <div><dt>시작일</dt><dd><time dateTime={schedule.startOn}>{fullDate.format(new Date(schedule.startOn))}</time></dd></div>}
        {schedule.recurring && <div><dt>반복</dt><dd>{schedule.repeat ? dutyRepeatLabels[schedule.repeat] : "반복 표시만"}</dd></div>}
      </dl>
      {!action && (canEdit || canSchedule || canComplete || canReopen || onOpenArchive || onOpenMap || onEditParent || savedRelations) && <div className="shared-duty-drawer-actions shared-duty-summary-tools" role="group" aria-label="업무 도구" ref={actions}>
        {canEdit && <WorkflowActionButton icon="edit" label="기본 정보 변경" data-drawer-action="edit"
          disabled={blocked || workflowBusy} onClick={() => start("edit")} />}
        {canSchedule && <WorkflowActionButton icon="calendar" label="일정 설정" data-drawer-action="schedule"
          disabled={blocked || workflowBusy} onClick={() => start("schedule")} />}
        {savedRelations && <button type="button" className="shared-duty-saved-relations-trigger" ref={relationsTrigger}
          aria-haspopup="dialog" disabled={blocked || workflowBusy} onClick={() => setRelationsOpen(true)}>상세정보 연동</button>}
        {onEditParent && <WorkflowActionButton icon="parent" label={task.boardSource || !middle ? "등록 업무 기본 정보 변경" : "중분류 기본 정보 변경"}
          data-drawer-action="edit-parent" disabled={blocked || workflowBusy} onClick={onEditParent} />}
        {onOpenMap && <WorkflowActionButton icon="map" label="지도에서 보기" disabled={blocked || workflowBusy} onClick={onOpenMap} />}
        {onOpenArchive && <WorkflowActionButton icon="archive" label="업무 보관함" disabled={blocked || workflowBusy} onClick={onOpenArchive} />}
        {(canComplete || canReopen || canDelete) && <div className="shared-duty-drawer-end-actions">
          {(canComplete || canReopen) && <WorkflowActionButton icon={completedAt ? "undo" : "check"}
            label={completedAt ? "완료 되돌리기" : "완료"} className="shared-duty-drawer-complete" data-drawer-completion
            data-drawer-action={completedAt ? "reopen" : "complete"} disabled={blocked || workflowBusy}
            onClick={() => start(completedAt ? "reopen" : "complete")} />}
          {canDelete && <WorkflowActionButton icon="remove" label="삭제" className="shared-duty-drawer-danger"
            data-drawer-action="delete" disabled={blocked || workflowBusy} onClick={() => start("delete")} />}
        </div>}
      </div>}
      {action && <form ref={form} className="shared-duty-drawer-form" onSubmit={event => void save(event)}>
        {action === "edit" ? <fieldset className="shared-duty-drawer-fields" disabled={locked || confirmSharing}>
          <legend>{child ? "하위 업무 기본 정보" : "업무 기본 정보"}</legend>
          <label className="shared-duty-drawer-field-wide">{child ? "하위업무 이름" : "업무명"}
            <input type="text" required value={draft.title} maxLength={task.structure ? 1000 : 200}
              onChange={event => setDraft({ ...draft, title: event.currentTarget.value })} />
          </label>
          <label>대분류
            <select value={draft.section ?? ""} onChange={event => setDraft({ ...draft, section: event.currentTarget.value || null })}>
              {child && <option value="">등록 업무의 대분류 사용</option>}
              {sectionOptions.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label>업무 구분
            <select value={draft.workType ?? ""} onChange={event => {
              const workType = event.currentTarget.value;
              setDraft({ ...draft, workType: workType === "primary" || workType === "secondary" ? workType : null });
            }}>
              <option value="">지정 안 함</option>
              <option value="primary">주업무</option>
              <option value="secondary">부업무</option>
            </select>
          </label>
          {child && <p className="shared-duty-drawer-field-wide shared-duty-drawer-inherited">공유 범위는 상위 업무를 따릅니다.</p>}
          {canChangeSharing && <>
            {!onSchedule && <label>마감일<input type="date" min={task.calendar?.startOn ?? "1900-01-01"}
              max="2200-12-31" value={draft.dueOn ?? ""} onChange={event => setDraft({ ...draft, dueOn: event.currentTarget.value || null })} /></label>}
            <label>공유 범위
              <select ref={shareSelect} value={draft.visibility} onChange={event => setDraft({ ...draft, visibility: event.currentTarget.value === "team" ? "team" : "private" })}>
                <option value="private">비공개</option>
                <option value="team" disabled={!scopeTeam && current.visibility !== "team"}>{sharingTeam}에 공유</option>
              </select>
            </label>
          </>}
        </fieldset> : action === "schedule" ? <fieldset className="shared-duty-drawer-fields" disabled={locked}>
          <legend>{child ? "하위업무 일정" : "업무 일정"}</legend>
          {child && !child.schedule && <p className="shared-duty-drawer-field-wide shared-duty-drawer-inherited">현재 상위 업무 일정을 사용합니다.</p>}
          <label className="shared-duty-drawer-toggle shared-duty-drawer-field-wide">
            <input type="checkbox" checked={unknownDate} onChange={event => {
              const unknown = event.currentTarget.checked;
              setUnknownDate(unknown);
              if (unknown) setScheduleDraft({ ...scheduleDraft, recurring: false, repeat: undefined });
            }} />날짜 미정
          </label>
          <SharedDutyDateFields startOn={unknownDate ? null : scheduleDraft.startOn} dueOn={unknownDate ? null : scheduleDraft.dueOn}
            singleDay={(dutyChecklistShape(task, childIndex) ?? dutyCalendarInterval(task, childIndex)?.shape
              ?? (task.visibility !== "team" && task.calendar?.importance === "low" ? "dot" : "bar")) === "dot"}
            disabled={unknownDate || locked} onChange={dates => setScheduleDraft(current => ({ ...current, ...dates }))} />
          <label className="shared-duty-drawer-toggle shared-duty-drawer-field-wide">
            <input type="checkbox" disabled={unknownDate} checked={!unknownDate && scheduleDraft.recurring}
              onChange={event => {
                const recurring = event.currentTarget.checked;
                setScheduleDraft({ ...scheduleDraft, recurring, repeat: recurring ? scheduleDraft.repeat : undefined });
              }} />반복 업무로 표시
          </label>
          {!unknownDate && scheduleDraft.recurring && (scheduleDraft.startOn || scheduleDraft.dueOn) &&
            <div className="shared-duty-drawer-field-wide">
              <DutyRepeatField value={scheduleDraft.repeat} onChange={repeat => setScheduleDraft({ ...scheduleDraft, repeat })} />
            </div>}
          {!validSchedule && <p className="shared-duty-drawer-field-wide shared-duty-drawer-inherited">
            시작일이나 마감일을 입력해 주세요. 시작일은 마감일보다 늦을 수 없습니다.
          </p>}
        </fieldset> : action === "add-child" ? <fieldset className="shared-duty-drawer-fields" disabled={locked}>
          <legend>하위업무 추가</legend>
          <label className="shared-duty-drawer-field-wide">하위업무 이름<input type="text" required maxLength={1000}
            value={childDraft.title} onChange={event => setChildDraft({ ...childDraft, title: event.currentTarget.value })} /></label>
          <label>업무 구분<select value={childDraft.workType ?? ""} onChange={event => {
            const value = event.currentTarget.value;
            setChildDraft({ ...childDraft, workType: value === "primary" || value === "secondary" ? value : null });
          }}>
            <option value="">지정 안 함</option>
            <option value="primary">주업무</option>
            <option value="secondary">부업무</option>
          </select></label>
        </fieldset> : action === "reopen" ? <div>
          <p>{child && task.completedAt ? "이 하위업무와 상위 업무를 진행 중으로 되돌릴까요?" : "이 업무를 진행 중으로 되돌릴까요?"}</p>
          {workflow && <p className="workflow-subtle">기존 증빙과 보관함 마감 기록은 유지됩니다.</p>}
        </div> : <p>{action === "complete" ? "이 업무를 완료하시겠습니까?" : "이 업무를 삭제하시겠습니까?"}</p>}
        {stale && <p role="alert">업무가 변경되었습니다. 취소한 뒤 최신 내용으로 다시 열어 주세요.</p>}
        {confirmSharing ? <section className="shared-duty-drawer-sharing-confirm" aria-labelledby={confirmHeading}>
          <h3 id={confirmHeading}>공유 범위 변경 확인</h3>
          <p>{draft.visibility === "team"
            ? `${sharingTeam}에 공유합니다. 공유 대상은 ${sharingTarget}입니다. 팀원은 진행 단계와 열람 권한이 있는 자료를 볼 수 있습니다. 확정 결과는 담당자와 관리자가 확인합니다.`
            : `${sharingTarget}의 팀 공유를 해제합니다. 공유받던 팀원의 업무 및 자료 열람 권한이 해제됩니다. 담당자와 관리자는 계속 확인할 수 있습니다.`}</p>
          <div className="shared-duty-drawer-actions">
            <button ref={cancelConfirmation} type="button" disabled={saving || !!onRetry} onClick={cancelSharing}>계속 수정</button>
            <button type="submit" className="shared-duty-primary" disabled={locked}>
              {draft.visibility === "team" ? "팀 공유하고 저장" : "공유 해제하고 저장"}
            </button>
          </div>
        </section> : <div className="shared-duty-drawer-actions">
          <button type="button" disabled={saving || !!onRetry} onClick={endAction}>{action === "delete" ? "X 취소" : "취소"}</button>
          <button type="submit" className={action === "delete" ? "shared-duty-drawer-danger" : "shared-duty-primary"}
            disabled={!canSubmit}>
            {action === "edit" ? "수정 저장" : action === "schedule" ? "일정 저장" : action === "add-child" ? "하위업무 저장"
              : action === "complete" ? "완료 저장" : action === "reopen" ? "진행 중으로 되돌리기" : "O 삭제"}
          </button>
        </div>}
      </form>}
      {error && <p className="shared-duty-drawer-error" role="alert">{error}</p>}
      {onRetry && <button type="button" onClick={() => { void onRetry().then(accepted => { if (accepted) endAction(); }); }}>같은 요청 다시 보내기</button>}
    </section>
    <div hidden={!!action}>{workflow ? <StaffWorkflowCalendarPanel {...workflow} onPendingChange={pendingChanged} inputsLocked={!!action || saving || !!onRetry} relatedDuties={relatedDuties} /> : <>
      <section className="shared-duty-drawer-summary" aria-label="진행 단계">
        <h3>진행 단계</h3>
        <p role={workflowStatus ? "status" : undefined}>{workflowStatus || "연결된 진행 단계가 없습니다."}</p>
        {canStartWorkflow && <button type="button" className="shared-duty-primary" disabled={blocked || !!action}
          onClick={onStartWorkflow}>진행 단계 연결</button>}
      </section>{relatedDuties}</>}</div>
    {!action && loadDetailsHistory && <DutyDetailsHistory load={loadDetailsHistory} revision={task.revision ?? 1} hasChildren={childCount > 0} />}
    {relationsOpen && savedRelations && <SharedDutySavedRelations {...savedRelations} onClose={() => {
      setRelationsOpen(false);
      requestAnimationFrame(() => relationsTrigger.current?.focus({ preventScroll: true }));
    }} />}
  </CalendarDrawerShell>;
}
