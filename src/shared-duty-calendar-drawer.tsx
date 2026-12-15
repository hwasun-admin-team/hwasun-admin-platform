import { dutyTrashRetention } from "./shared-duty-trash-api";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { dutyCollaborationDeleteWarning, SharedDutyError, type DutyDetailsChanges, type DutyDetailsHistoryEntry, type DutyDetailsHistoryValues, type SharedDuty, type SharedDutyDatePlan, type SharedDutyStructure } from "./shared-staff-duty-api";
import { StaffWorkflowCalendarPanel } from "./staff-workflow-workspace";
import { CalendarShareMark } from "./shared-duty-calendar-share-mark";
import { dutyCalendarInterval, dutyChecklistShape, dutyDatePlan } from "./shared-duty-calendar-layout";
import { SharedDutyDateFields } from "./shared-duty-date-picker";
import { DutyDetailOverview, type DutyStageSnapshot, type DutyStageTarget } from "./shared-duty-detail-overview";
import { WorkflowActionButton } from "./workflow-action-button";
import { DutyRepeatField, dutyRepeatLabels } from "./shared-duty-calendar-settings";
import { dutyBudgetSummary } from "./shared-duty-metadata";
import { dutyOwnerLabel } from "./shared-duty-calendar-colors";
import { dutyDateSummary } from "./shared-duty-editor";
import { dutyDateAdd } from "./staff-duty-progress";
import { opsDate } from "./operations-model";
import "./shared-duty-disclosure.css";
import "./shared-duty-calendar-drawer.css";

import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { SharedDutySavedRelations } from "./shared-duty-saved-relations";
import type { CalendarTimelineSelection } from "./calendar-timeline-companion";
export { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";

type DetailProps = {
  task: SharedDuty;
  childIndex?: number;
  section: string;
  middle?: string;
  sections: readonly string[];
  shareTeam?: string | null;
  shareAction?: ReactNode;
  repeatAction?: { selected: boolean; toggle: () => void };
  initialAction?: "edit" | "schedule" | "delete" | "stage";
  initialDate?: string;
  returnFocus?: number | "edit-parent";
  blocked: boolean;
  saving: boolean;
  error?: string;
  canEdit: boolean;
  canDeleteTask?:boolean;
  trashAvailable?: boolean;
  canComplete: boolean;
  canReopen: boolean;
  canStartWorkflow: boolean;
  workflowStatus?: string;
  navigation: RefObject<DrawerNavigation | null>;
  onClose: () => void;
  onRetry?: () => Promise<boolean>;
  renderEditor: (close: () => void, relations: (opener: HTMLButtonElement) => void,
    stage?: DutyStageSnapshot, initialSection?: "budget" | "classification") => ReactNode;
  budgetEditable?: boolean;
  middleSettings?: ReactNode;
  onEditParent?: () => void;
  onSchedule?: (plan: SharedDutyDatePlan) => Promise<boolean>;
  onAddChild?: (title: string, workType: SharedDutyStructure["workType"]) => Promise<boolean>;
  onSelectChild?: (index: number, opener: HTMLElement) => void;
  onComplete: () => Promise<boolean>;
  onReopen: () => Promise<boolean>;
  checkDeleteCollaboration?: (id: string, revision: number) => Promise<boolean>;
  confirmCollaborationDelete?: boolean;
  deleteProtected?: boolean;
  onDelete: (unlinkCollaboration?: true) => Promise<boolean>;
  onHideDate?: () => Promise<boolean>;
  onStartWorkflow: () => void;
  onOpenArchive?: () => void;
  onOpenMap?: () => void;
  loadDetailsHistory?: () => Promise<DutyDetailsHistoryEntry[]>;
  connections?: ReactNode;
  savedRelations?: Omit<Parameters<typeof SharedDutySavedRelations>[0], "onClose">;
  workflow?: Omit<Parameters<typeof StaffWorkflowCalendarPanel>[0], "inputsLocked">;
};
type Action = "edit" | "edit-budget" | "edit-color" | "schedule" | "add-child" | "complete" | "reopen" | "delete";
type Companion = { kind: "records" } | { kind: "timeline"; selection: CalendarTimelineSelection };
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
const historyDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const workTypeLabels = { primary: "주업무", secondary: "부업무" } as const;
const historyLabels = {
  title: "업무명", section: "대분류", workType: "업무 구분", leadTeam: "주관", budget: "지출·예산", memo: "업무 메모",
  startOn: "시작일", dueOn: "마감일", startTime: "시작 시간", endTime: "종료 시간", recurrence: "반복",
  importance: "중요도", color: "업무 색상", schedule: "하위 업무 일정", sharedTeam: "공유 범위", completedAt: "수행 상태",
} as const;
type HistoryField = keyof typeof historyLabels;
type HistoryResult = { status: "loading" | "error" } | { status: "ready"; entries: DutyDetailsHistoryEntry[] };

function placementPlan(plan: SharedDutyDatePlan, date: string): SharedDutyDatePlan {
  if (!plan.dueOn && plan.startOn) return { ...plan, startOn: date };
  const span = plan.startOn && plan.dueOn ? Math.round((Date.parse(plan.dueOn) - Date.parse(plan.startOn)) / 86_400_000) : 0;
  const startOn = plan.startOn ? dutyDateAdd(date, -span) : null;
  return { ...plan, startOn: startOn && startOn < "1900-01-01" ? "1900-01-01" : startOn, dueOn: date };
}

function formatHistoryValue(values: DutyDetailsHistoryValues, field: HistoryField) {
  const calendar = values.calendar;
  switch (field) {
    case "title": return values.title ?? "미기록";
    case "section": return values.section ?? (values.childIndex === null ? "기본 분류" : "등록 업무의 대분류 사용");
    case "workType": return values.workType ? workTypeLabels[values.workType] : "지정 안 함";
    case "dueOn": return values.dueOn ? fullDate.format(new Date(values.dueOn)) : "미정";
    case "completedAt": return values.completedAt === undefined ? "미기록" : values.completedAt
      ? "완료 · " + historyDate.format(new Date(values.completedAt)) : "진행 중";
    case "sharedTeam": return values.sharedTeam ? values.sharedTeam + "에 공유" : "비공개";
    case "leadTeam": return dutyOwnerLabel({ calendar: calendar ?? undefined, metadata: values.metadata }) ?? "미지정";
    case "budget": return dutyBudgetSummary(values.metadata);
    case "memo": return values.metadata?.memo || "없음";
    case "startOn": return calendar?.startOn ? fullDate.format(new Date(calendar.startOn)) : "미정";
    case "startTime": return calendar?.startTime ?? "미정";
    case "endTime": return calendar?.endTime ?? "미정";
    case "recurrence": return calendar?.repeat ? dutyRepeatLabels[calendar.repeat] : calendar?.recurring ? "반복" : "반복 안 함";
    case "importance": return calendar?.importance === "high" ? "높음" : calendar?.importance === "low" ? "낮음" : "보통";
    case "color": return calendar?.color ?? calendar?.defaultColor ?? "업무 기본색";
    case "schedule": {
      const plan = values.schedule;
      if (!plan) return "상위 업무 일정 사용";
      return [dutyDateSummary(plan.startOn, plan.dueOn),
        plan.repeat ? dutyRepeatLabels[plan.repeat] : plan.recurring ? "반복" : "반복 안 함"].join(" · ");
    }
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

export function SharedDutyCalendarDrawer({ task, childIndex, section, middle, sections, shareTeam, shareAction, repeatAction, initialAction, initialDate, returnFocus, blocked, saving, error, canEdit, canDeleteTask,
  canComplete, canReopen, canStartWorkflow, workflowStatus, trashAvailable, budgetEditable = true, onClose, onRetry, renderEditor, onEditParent, onComplete, onReopen,
  checkDeleteCollaboration, confirmCollaborationDelete, deleteProtected, onDelete, onHideDate, onStartWorkflow, onOpenArchive, onOpenMap, navigation,
  onSchedule, onAddChild, onSelectChild, loadDetailsHistory, workflow, connections, middleSettings, savedRelations }: DetailProps) {
  const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
  const completedAt = task.completedAt ?? (child ? task.completedSubtasks?.find(item => item.index === childIndex)?.completedAt : null);
  const taskTitle = child?.title ?? task.title;
  const middleLabel = middle?.trim() !== taskTitle.trim() ? middle : undefined;
  const schedule = dutyDatePlan(task, childIndex);
  const current: DutyDetailsChanges = {
    title: taskTitle,
    dueOn: schedule.dueOn,
    workType: child ? child.workType : task.structure?.workType ?? null,
    section: child ? child.section ?? null : task.structure?.section || section,
    visibility: task.visibility,
  };
  const canSchedule = !!onSchedule && !completedAt;
  const [stopRepeatAt, setStopRepeatAt] = useState<number>();
  const confirmStop = !!schedule.repeat && stopRepeatAt === (task.revision ?? 1);
  const repeatButton = useRef<HTMLButtonElement>(null);
  const canAddChild = !!onAddChild && !child && !completedAt;
  const canDelete = canDeleteTask ?? (canEdit && !completedAt);
  const [action, setAction] = useState<Action | null>(
    canEdit && initialAction === "edit" ? "edit" : canSchedule && initialAction === "schedule" ? "schedule"
      : canDelete && initialAction === "delete" ? "delete" : null,
  );
  const [scheduleDraft, setScheduleDraft] = useState(() => initialDate ? placementPlan(schedule, initialDate) : schedule);
  const [unknownDate, setUnknownDate] = useState(!scheduleDraft.startOn && !scheduleDraft.dueOn);
  const [childDraft, setChildDraft] = useState<{ title: string; workType: SharedDutyStructure["workType"] }>({ title: "", workType: null });
  const [childrenOpen, setChildrenOpen] = useState(typeof returnFocus === "number");
  const [revision, setRevision] = useState(task.revision ?? 1);
  const [deleteCheck, setDeleteCheck] = useState<{ hasCollaboration: boolean; error?: string } | null>(null);
  const [stageSummary, setStageSummary] = useState<DutyStageSnapshot>();
  const stageJump = useRef<((target: DutyStageTarget) => void) | null>(null);
  const jumpRequested = useRef(initialAction === "stage");
  useEffect(() => {
    if (!jumpRequested.current || !workflow || !stageJump.current || stageSummary?.state !== "ready" ||
      stageSummary.id !== workflow.id || stageSummary.dutyId !== task.id || stageSummary.dotDate !== (workflow.dotOccurrenceOn ?? undefined) ||
      !stageSummary.unitProgress || blocked || action) return;
    // Use the authorized, occurrence-specific projection. Do not jump again after a save.
    jumpRequested.current = false;
    if (stageSummary.currentKey) stageJump.current({ stepKey: stageSummary.currentKey });
  }, [stageSummary, workflow, task.id, blocked, action]);
  const [companion, setCompanion] = useState<Companion | null>(null);
  const [companionTarget, setCompanionTarget] = useState<HTMLDivElement | null>(null);
  const [progressTarget, setProgressTarget] = useState<HTMLDivElement | null>(null);
  const companionHeading = useRef<HTMLHeadingElement>(null);
  const companionOpener = useRef<HTMLElement | null>(null);
  const keepCompanionFocus = useRef(false);
  const companionFallback = useRef<HTMLButtonElement>(null);
  const progressHeading = useRef<HTMLHeadingElement>(null);
  const progressTitleId = useId();
  const progressBodyId = useId();
  const [progressCollapsed, setProgressCollapsed] = useState(false);
  const companionTitleId = useId();
  const companionId = useId();
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [relationsOpen, setRelationsOpen] = useState(false);
  const relationsTrigger = useRef<HTMLButtonElement>(null);
  const relationOffset = useRef<number | null>(null);
  useLayoutEffect(() => {
    const offset = relationOffset.current;
    if (relationsOpen || offset == null) return;
    relationOffset.current = null;
    const trigger = relationsTrigger.current;
    const body = trigger?.closest<HTMLElement>(".shared-duty-calendar-drawer-body");
    if (!trigger || !body) return;
    // The extra stages may change the height above the opener. Restore the
    // visible anchor, not the old document coordinate or an inner dialog.
    const target = Math.max(0, Math.min(offset, body.clientHeight - trigger.offsetHeight));
    body.scrollTop += trigger.getBoundingClientRect().top - body.getBoundingClientRect().top - target;
    trigger.focus({ preventScroll: true });
  }, [relationsOpen]);
  const [middleOpen, setMiddleOpen] = useState(false);
  const middleTrigger = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const hideDateButton = useRef<HTMLButtonElement>(null);
  const hideDateHelpId = useId();
  const deleteWarningId = useId();
  const cancelAction = useRef<HTMLButtonElement>(null);
  const statusBadge = useRef<HTMLButtonElement>(null);
  const returnToBadge = useRef(false);
  const primaryActions = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const childrenPanel = useRef<HTMLDetailsElement>(null);
  const directAction = useRef(!!action);
  const focusAction = useRef<Action | null>(action);
  const returnTo = useRef(returnFocus);
  const workflowPending = workflow?.onPendingChange;
  const pendingChanged = useCallback((value: boolean) => {
    setWorkflowBusy(value);
    workflowPending?.(value);
  }, [workflowPending]);
  const permission = action === "complete" ? canComplete : action === "reopen" ? canReopen : action === "delete" ? canDelete
    : action === "schedule" ? canSchedule : action === "add-child" ? canAddChild : canEdit;
  const stale = !!action && revision !== (task.revision ?? 1);
  const childCount = task.structure?.checklist.length ?? 0;
  const completedChildren = new Set(task.completedSubtasks?.map(item => item.index));
  const locked = blocked || workflowBusy || stale || !permission;
  const hideDate = action === "delete" ? onHideDate : undefined;
  const collaborationDelete = action === "delete" && !!(confirmCollaborationDelete || deleteCheck?.hasCollaboration) && !deleteProtected;
  const checkingCollaboration = action === "delete" && !!checkDeleteCollaboration && !deleteCheck &&
    !confirmCollaborationDelete && !deleteProtected && !stale;
  const deleteCheckError = action === "delete" && !hideDate ? deleteCheck?.error : undefined;
  const canHideDate = !!hideDate && !locked && !saving && !onRetry;
  const validSchedule = unknownDate || (!!scheduleDraft.startOn || !!scheduleDraft.dueOn)
    && (!scheduleDraft.startOn || opsDate(scheduleDraft.startOn))
    && (!scheduleDraft.dueOn || opsDate(scheduleDraft.dueOn))
    && (!scheduleDraft.startOn || !scheduleDraft.dueOn || scheduleDraft.startOn <= scheduleDraft.dueOn);
  const canSubmit = !locked && !hideDate && !checkingCollaboration && !deleteCheckError && (action === "schedule" ? validSchedule
    : action === "add-child" ? !!childDraft.title.trim() : true);

  useLayoutEffect(() => {
    if (action) form.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [action]);

  useLayoutEffect(() => {
    if (canHideDate) hideDateButton.current?.focus({ preventScroll: true });
  }, [canHideDate]);

  useLayoutEffect(() => {
    if (companion && !action && !keepCompanionFocus.current) companionHeading.current?.focus();
  }, [companion, action]);

  useLayoutEffect(() => {
    if (collaborationDelete && canSubmit) cancelAction.current?.focus({ preventScroll: true });
  }, [collaborationDelete, canSubmit]);

  useEffect(() => {
    if (!checkingCollaboration || !checkDeleteCollaboration) return;
    let current = true;
    void checkDeleteCollaboration(task.id, revision).then(hasCollaboration => {
      if (current) setDeleteCheck({ hasCollaboration });
    }).catch(error => {
      if (!current) return;
      const message = error instanceof SharedDutyError && (error.code === "access" || error.reason === "revision") ? error.message : undefined;
      // Deployments without the preflight still require the server's delete-time confirmation.
      setDeleteCheck({ hasCollaboration: false, error: message });
    });
    return () => { current = false; };
  }, [checkingCollaboration, checkDeleteCollaboration, task.id, revision]);

  useLayoutEffect(() => {
    if (action || blocked || workflowBusy) return;
    if (focusAction.current) {
      const from = focusAction.current;
      const selector = from === "complete" || from === "reopen" ? "[data-drawer-completion]" : `button[data-drawer-action="${from}"]`;
      const trigger = returnToBadge.current ? statusBadge.current
        : primaryActions.current?.querySelector<HTMLButtonElement>(selector)
          ?? actions.current?.querySelector<HTMLButtonElement>(selector) ?? childrenPanel.current?.querySelector<HTMLButtonElement>(selector);
      (trigger ?? primaryActions.current?.querySelector("button") ?? actions.current?.querySelector("button"))?.focus({ preventScroll: from === "edit" || from === "schedule" || returnToBadge.current });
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

  function start(next: Action) {
    focusAction.current = next;
    if (next === "schedule") {
      setScheduleDraft(schedule);
      setUnknownDate(!schedule.startOn && !schedule.dueOn);
    }
    if (next === "add-child") setChildDraft({ title: "", workType: null });
    if (next === "delete") setDeleteCheck(null);
    setRevision(task.revision ?? 1);
    setAction(next);
  }

  async function save() {
    if (!canSubmit) return false;
    const plan = unknownDate ? { startOn: null, dueOn: null, recurring: scheduleDraft.recurring } : scheduleDraft;
    const accepted = action === "schedule" ? await onSchedule?.(plan)
        : action === "add-child" ? await onAddChild?.(childDraft.title.trim(), childDraft.workType)
          : action === "complete" ? await onComplete() : action === "reopen" ? await onReopen()
            : action === "delete" ? await onDelete(collaborationDelete ? true : undefined) : false;
    return !!accepted;
  }

  function endAction() {
    if (directAction.current) {
      directAction.current = false;
      onClose();
      return;
    }
    setAction(null);
  }

  function showCompanion(next: Companion, opener: HTMLElement, keepFocus = false) {
    companionOpener.current = opener;
    keepCompanionFocus.current = keepFocus;
    setCompanion(next);
  }

  function closeCompanion() {
    const opener = companionOpener.current;
    companionOpener.current = null;
    setCompanion(null);
    requestAnimationFrame(() => (opener?.isConnected ? opener : progressHeading.current ?? companionFallback.current)?.focus({ preventScroll: true }));
  }

  function dismissCompanionStep(stepKey: string) {
    if (companion?.kind !== "timeline" || companion.selection.stepKey !== stepKey) return;
    companionOpener.current = null;
    setCompanion(null);
  }

  function openStageItem(target: DutyStageTarget) {
    navigation.current?.(() => {
      setCompanion(null);
      companionOpener.current = null;
      stageJump.current?.(target);
    });
  }

  const checklist = !action && !child && (childCount > 0 || canAddChild) && <details ref={childrenPanel} className="shared-duty-drawer-children duty-disclosure duty-disclosure-count"
      open={childrenOpen} onToggle={event => setChildrenOpen(event.currentTarget.open)}>
      <summary><span>하위업무</span> <small>{childCount}건</small></summary>
      {!!childCount && <ul>{task.structure?.checklist.map((item, index) => {
        const plan = dutyDatePlan(task, index);
        const done = !!task.completedAt || completedChildren.has(index);
        const label = <><span>{item.title}</span><small>{done ? "완료 · " : ""}{plan.dueOn ?? plan.startOn ?? "날짜 미정"}</small>
          {item.workType && <span className="shared-duty-work-type" data-work-type={item.workType}>{workTypeLabels[item.workType]}</span>}</>;
        return <li key={index}>{onSelectChild ? <button type="button" data-drawer-child={index} disabled={blocked || workflowBusy}
          onClick={event => { const opener = event.currentTarget; navigation.current?.(() => onSelectChild(index, opener)); }}>{label}</button> : <div>{label}</div>}</li>;
      })}</ul>}
      {canAddChild && <button type="button" data-drawer-action="add-child" disabled={blocked || workflowBusy || childCount >= 100}
        onClick={() => navigation.current?.(() => start("add-child"))}>하위업무 추가</button>}
    </details>;
  const relatedDuties = <>
    {!childCount && checklist}
    {!action && companion?.kind !== "records" && connections}
  </>;

  const relationsPanel = relationsOpen && savedRelations && <SharedDutySavedRelations {...savedRelations} onClose={() => {
    setRelationsOpen(false);
    requestAnimationFrame(() => relationsTrigger.current?.focus({ preventScroll: true }));
  }} />;
  if (action === "edit" || action === "edit-budget" || action === "edit-color") return <>{renderEditor(endAction, opener => {
    relationsTrigger.current = opener;
    setRelationsOpen(true);
  }, stageSummary, action === "edit-budget" ? "budget" : action === "edit-color" ? "classification" : undefined)}{relationsPanel}</>;

  const dirty = action === "schedule" ? unknownDate !== (!schedule.startOn && !schedule.dueOn)
    || JSON.stringify(scheduleDraft) !== JSON.stringify(schedule)
    : action === "add-child" && (!!childDraft.title || childDraft.workType !== null);
  const showingProgress = !action && !child && workflow;
  const showingCompanion = action ? null : companion;
  return <CalendarDrawerShell taskDetail stableBody title={taskTitle} onClose={onClose} navigation={navigation}
    blocked={saving || !!onRetry} protectPending={workflowBusy} onEscape={action && !dirty ? endAction : showingCompanion ? closeCompanion : undefined}
    companion={(showingProgress || showingCompanion) && <>
      {showingCompanion && <aside id={companionId} className="shared-duty-companion" aria-labelledby={companionTitleId}>
        <header><h3 id={companionTitleId} ref={companionHeading} tabIndex={-1}>{showingCompanion.kind === "records" ? "업무 자료"
          : showingCompanion.selection.dotKey ? "점 업무 정보" : "단계 정보"}</h3>
          <WorkflowActionButton icon="close" label="보조 정보 닫기" disabled={blocked || workflowBusy} onClick={closeCompanion} />
        </header>
        {showingCompanion.kind === "records" ? connections : <div ref={setCompanionTarget} />}
      </aside>}
      {showingProgress && <aside className="shared-duty-companion shared-duty-companion-progress" aria-labelledby={progressTitleId}>
        <header>
          <h3 id={progressTitleId} ref={progressHeading} tabIndex={-1}>진행 요약도</h3>
          <button type="button" className="duty-progress-toggle" aria-controls={progressBodyId}
            aria-expanded={!progressCollapsed} aria-label={progressCollapsed ? "업무 요약 펼치기" : "업무 요약 접기"}
            onClick={() => setProgressCollapsed(value => !value)}>
            {progressCollapsed ? "업무 요약 펼치기" : "접기"}
          </button>
        </header>
        <div id={progressBodyId} ref={setProgressTarget} />
      </aside>}
    </>}
    draft={{dirty, label: "저장하고 닫기", canSave: canSubmit, save}}>
    <section className="shared-duty-drawer-summary" aria-label="업무 기본 정보" data-team-shared={task.visibility === "team" || undefined}>
      <div className="shared-duty-drawer-kicker">
        <dl className="shared-duty-drawer-category">
          <dt>대분류</dt>
          <dd data-common={section === "공통 업무" || undefined}>{section}</dd>
        </dl>
        <div className="shared-duty-drawer-statuses">
          {!action && shareAction}
          {task.visibility === "team" && <CalendarShareMark place="drawer" showLabel />}
          {canComplete || canReopen ? <button type="button" ref={statusBadge} className="shared-duty-status-button"
            data-completed={!!completedAt} aria-label={completedAt ? "업무 상태 · 완료" : "업무 상태 · 진행 중"}
            title={completedAt ? "완료 되돌리기" : "업무 완료"} disabled={blocked || workflowBusy || !!action}
            onClick={() => navigation.current?.(() => { returnToBadge.current = true; start(completedAt ? "reopen" : "complete"); })}>
            {completedAt ? "완료" : "진행 중"}
          </button> : <span data-completed={!!completedAt}>{completedAt ? "완료" : "진행 중"}</span>}
        </div>
      </div>
      <DutyDetailOverview task={task} completed={!!completedAt} schedule={schedule}
        onGoToStep={showingProgress && !completedAt ? openStageItem : undefined} locked={blocked || workflowBusy}
        startTime={!child ? task.calendar?.startTime : undefined} endTime={!child ? task.calendar?.endTime : undefined}
        caseId={!child ? workflow?.id : undefined} stage={stageSummary} workflowStatus={!child ? workflowStatus : undefined} />
      {(middleLabel || current.workType || (repeatAction?.selected ?? schedule.recurring)) && <dl className="shared-duty-summary-facts">
        {middleLabel && <div className="shared-duty-fact-wide"><dt>중분류</dt><dd>{middleLabel}</dd></div>}
        {current.workType && <div><dt>업무 구분</dt><dd><span className="shared-duty-work-type" data-work-type={current.workType}>{workTypeLabels[current.workType]}</span></dd></div>}
        {(repeatAction?.selected ?? schedule.recurring) && <div><dt>반복</dt><dd>{schedule.repeat ? dutyRepeatLabels[schedule.repeat] : "필요한 날에 사용"}</dd></div>}
      </dl>}
      {!child && !action && task.metadata?.memo.trim() && <dl className="shared-duty-summary-facts">
        <div className="shared-duty-fact-wide"><dt>업무 메모</dt>
          <dd style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{task.metadata.memo}</dd></div>
      </dl>}
      {!action && !workflow && connections && <div className="shared-duty-overview-actions">
        <button type="button" ref={companionFallback} aria-expanded={showingCompanion?.kind === "records"}
          aria-controls={showingCompanion ? companionId : undefined} disabled={blocked || workflowBusy}
          onClick={event => showingCompanion?.kind === "records" ? closeCompanion()
            : showCompanion({ kind: "records" }, event.currentTarget)}>업무 자료</button>
      </div>}
      {!action && (canEdit || canSchedule) && <div className="shared-duty-drawer-actions duty-primary-tools" ref={primaryActions} role="group" aria-label="정보 수정">
        {canEdit && <WorkflowActionButton icon="edit" label="기본 정보 변경" caption="수정" data-drawer-action="edit"
          disabled={blocked || workflowBusy} onClick={() => navigation.current?.(() => start("edit"))} />}
        {canSchedule && <WorkflowActionButton icon="calendar" label="일정 설정" caption="일정" data-drawer-action="schedule"
          disabled={blocked || workflowBusy} onClick={() => navigation.current?.(() => start("schedule"))} />}
        {canSchedule && repeatAction && <WorkflowActionButton icon="refresh" ref={repeatButton}
          label={repeatAction.selected ? "반복 업무 해제" : "반복 업무로 지정"} caption={repeatAction.selected ? "반복 해제" : "반복 지정"}
          tooltip={repeatAction.selected ? "반복 업무 목록에서 해제" : "반복 업무 목록에 보관하고 필요한 날마다 사용"}
          data-drawer-action="repeat" aria-pressed={repeatAction.selected} disabled={blocked || workflowBusy}
          onClick={() => navigation.current?.(() => {
            if (schedule.repeat) setStopRepeatAt(confirmStop ? undefined : task.revision ?? 1);
            else repeatAction.toggle();
          })} />}
      </div>}
      {!action && repeatAction && canSchedule && confirmStop && <div role="group" aria-label="자동 반복 해제 확인" className="duty-stop-repeat">
        <p>{dutyRepeatLabels[schedule.repeat!]} 자동 반복을 중단하고 반복 업무 목록에서 해제할까요? 원래 일정과 직접 추가한 날짜는 유지됩니다.</p>
        <button type="button" disabled={blocked || workflowBusy} onClick={() => {
          setStopRepeatAt(undefined);
          repeatButton.current?.focus();
        }}>유지</button>
        <button type="button" disabled={blocked || workflowBusy} onClick={() => navigation.current?.(() => {
          setStopRepeatAt(undefined);
          repeatAction.toggle();
        })}>자동 반복 해제</button>
      </div>}
      {action && <form ref={form} className="shared-duty-drawer-form" onSubmit={event => { event.preventDefault(); void save().then(ok => { if (ok) endAction(); }); }}>
        {action === "schedule" ? <fieldset className="shared-duty-drawer-fields" disabled={locked}>
          <legend>{child ? "하위업무 일정" : "업무 일정"}</legend>
          {child && !child.schedule && <p className="shared-duty-drawer-field-wide shared-duty-drawer-inherited">현재 상위 업무 일정을 사용합니다.</p>}
          <label className="shared-duty-drawer-toggle shared-duty-drawer-field-wide">
            <input type="checkbox" checked={unknownDate} onChange={event => {
              const unknown = event.currentTarget.checked;
              setUnknownDate(unknown);
              if (unknown) setScheduleDraft({ ...scheduleDraft, repeat: undefined });
            }} />날짜 미정
          </label>
          <SharedDutyDateFields startOn={unknownDate ? null : scheduleDraft.startOn} dueOn={unknownDate ? null : scheduleDraft.dueOn}
            singleDay={(dutyChecklistShape(task, childIndex) ?? dutyCalendarInterval(task, childIndex)?.shape
              ?? (task.visibility !== "team" && task.calendar?.importance === "low" ? "dot" : "bar")) === "dot"}
            disabled={unknownDate || locked} onChange={dates => {
              if (!dates.startOn && !dates.dueOn) setUnknownDate(true);
              setScheduleDraft(current => ({ ...current, ...dates, ...(!dates.startOn && !dates.dueOn ? { repeat: undefined } : {}) }));
            }} />
          <label className="shared-duty-drawer-toggle shared-duty-drawer-field-wide">
            <input type="checkbox" checked={scheduleDraft.recurring}
              onChange={event => {
                const recurring = event.currentTarget.checked;
                setScheduleDraft({ ...scheduleDraft, recurring, repeat: recurring ? scheduleDraft.repeat : undefined });
              }} />반복 업무로 표시
          </label>
          {unknownDate && scheduleDraft.recurring && <p className="shared-duty-drawer-field-wide shared-duty-drawer-inherited">
            반복 업무에 보관한 뒤 필요한 날짜에 추가할 수 있습니다.
          </p>}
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
        </div> : hideDate ? <p id={hideDateHelpId} className="shared-duty-drawer-inherited">
          이 날짜의 캘린더 표시를 숨길 수 있습니다. 업무, 진행 단계와 연결 기록은 유지됩니다.
        </p> : checkingCollaboration ? <p role="status">연결된 협조 이력을 확인하는 중입니다.</p>
          : deleteCheckError ? <p role="alert" className="shared-duty-drawer-error">{deleteCheckError}</p>
          : collaborationDelete ? <p id={deleteWarningId} role="alert">{dutyCollaborationDeleteWarning}</p>
          : <p>{action === "complete" ? "이 업무를 완료하시겠습니까?" : "이 업무를 삭제하시겠습니까?"}</p>}
        {action === "delete" && trashAvailable && !hideDate && <p>{dutyTrashRetention}</p>}
        {stale && <p role="alert">업무가 변경되었습니다. 취소한 뒤 최신 내용으로 다시 열어 주세요.</p>}
        <div className="shared-duty-drawer-actions">
          <button ref={cancelAction} type="button" disabled={saving || !!onRetry} onClick={endAction}>{action === "delete" ? "X 취소" : "취소"}</button>
          {hideDate ? <button ref={hideDateButton} type="button" className="shared-duty-primary"
            aria-describedby={hideDateHelpId} disabled={!canHideDate} onClick={() => { if (canHideDate) void hideDate(); }}>
            이 날짜에서만 숨기기
          </button> : <button type="submit" className={action === "delete" ? "shared-duty-drawer-danger" : "shared-duty-primary"}
            disabled={!canSubmit} aria-describedby={collaborationDelete ? deleteWarningId : undefined}>
            {action === "schedule" ? "일정 저장" : action === "add-child" ? "하위업무 저장"
              : action === "complete" ? "완료 저장" : action === "reopen" ? "진행 중으로 되돌리기"
                : collaborationDelete ? "협조 연결 해제 후 삭제" : trashAvailable ? "휴지통으로 이동" : "O 삭제"}
          </button>}
        </div>
      </form>}
      {error && <p className="shared-duty-drawer-error" role="alert">{error}</p>}
      {onRetry && <button type="button" onClick={() => { void onRetry().then(accepted => { if (accepted) endAction(); }); }}>같은 요청 다시 보내기</button>}
    </section>
    {childCount > 0 && checklist}
    <div hidden={!!action}>{workflow ? <StaffWorkflowCalendarPanel {...workflow} onStageSummary={setStageSummary} stageJump={stageJump}
      progressSummary={{ target: showingProgress ? progressTarget : null, taskId: task.id, onOpenItem: blocked || workflowBusy ? undefined : openStageItem }}
      companion={{ target: showingCompanion?.kind === "timeline" ? companionTarget : null,
        selection: showingCompanion?.kind === "timeline" ? showingCompanion.selection : undefined,
        select: (selection, opener, keepFocus) => showCompanion({ kind: "timeline", selection }, opener, keepFocus),
        dismissStep: dismissCompanionStep }}
      onPendingChange={pendingChanged} inputsLocked={!!action || saving || !!onRetry} relatedDuties={relatedDuties} /> : <>
      <section className="shared-duty-drawer-summary" aria-label="진행 단계">
        <h3>진행 단계</h3>
        <p role={workflowStatus ? "status" : undefined}>{workflowStatus || "연결된 진행 단계가 없습니다."}</p>
        {canStartWorkflow && <button type="button" className="shared-duty-primary" disabled={blocked || !!action}
          onClick={() => navigation.current?.(onStartWorkflow)}>진행 단계 연결</button>}
      </section>{relatedDuties}</>}</div>
    {!action && loadDetailsHistory && <DutyDetailsHistory load={loadDetailsHistory} revision={task.revision ?? 1} hasChildren={childCount > 0} />}
    {!action && (canEdit && !child && !completedAt || canComplete || canReopen || canDelete || onOpenArchive || onOpenMap || onEditParent || middleSettings || savedRelations) && <div className="shared-duty-drawer-actions shared-duty-summary-tools" role="group" aria-label="업무 도구" ref={actions}>
      <h3>추가 도구</h3>
      {canEdit && !child && !completedAt && <>
        <WorkflowActionButton icon="palette" label="색상 변경" caption="색상" data-drawer-action="edit-color"
          disabled={blocked || workflowBusy} onClick={() => navigation.current?.(() => start("edit-color"))} />
        {budgetEditable && <WorkflowActionButton icon="payment" label="지출·예산 변경" caption="지출·예산" data-drawer-action="edit-budget"
          disabled={blocked || workflowBusy} onClick={() => navigation.current?.(() => start("edit-budget"))} />}
      </>}
      {middleSettings && <WorkflowActionButton icon="settings" label="중분류 설정" caption="중분류" ref={middleTrigger}
        data-drawer-action="middle" aria-haspopup="dialog" disabled={blocked || workflowBusy}
        onClick={() => navigation.current?.(() => setMiddleOpen(true))} />}
      {savedRelations && <WorkflowActionButton icon="link" label="상세정보 연동" caption="연동" ref={relationsTrigger}
        data-drawer-action="relations" aria-haspopup="dialog" disabled={blocked || workflowBusy}
        onClick={event => {
          const button = event.currentTarget, body = button.closest(".shared-duty-calendar-drawer-body");
          relationOffset.current = body ? button.getBoundingClientRect().top - body.getBoundingClientRect().top : null;
          setRelationsOpen(true);
        }} />}
      {onEditParent && <WorkflowActionButton icon="parent" label="등록 업무 기본 정보 변경" caption="상위 수정"
        data-drawer-action="edit-parent" disabled={blocked || workflowBusy} onClick={() => navigation.current?.(onEditParent)} />}
      {onOpenMap && <WorkflowActionButton icon="map" label="지도에서 보기" caption="지도" disabled={blocked || workflowBusy} onClick={() => navigation.current?.(onOpenMap)} />}
      {onOpenArchive && <WorkflowActionButton icon="archive" label="업무 보관함" caption="보관함" disabled={blocked || workflowBusy} onClick={() => navigation.current?.(onOpenArchive)} />}
      {(canComplete || canReopen || canDelete) && <div className="shared-duty-drawer-end-actions">
        {(canComplete || canReopen) && <WorkflowActionButton icon={completedAt ? "undo" : "check"}
          label={completedAt ? "완료 되돌리기" : "완료"} caption={completedAt ? "완료 해제" : "완료"} className="shared-duty-drawer-complete" data-drawer-completion
          data-drawer-action={completedAt ? "reopen" : "complete"} disabled={blocked || workflowBusy}
          onClick={() => navigation.current?.(() => start(completedAt ? "reopen" : "complete"))} />}
        {canDelete && <WorkflowActionButton icon="trash" label="삭제" caption="삭제" className="shared-duty-drawer-danger"
          data-drawer-action="delete" disabled={blocked || workflowBusy} onClick={() => navigation.current?.(() => start("delete"))} />}
      </div>}
    </div>}
    {relationsPanel}
    {middleOpen && middleSettings && <CalendarDrawerShell taskDetail title="중분류 설정" blocked={blocked || workflowBusy} onClose={() => {
      setMiddleOpen(false);
      requestAnimationFrame(() => middleTrigger.current?.focus({ preventScroll: true }));
    }}>{middleSettings}</CalendarDrawerShell>}
  </CalendarDrawerShell>;
}
