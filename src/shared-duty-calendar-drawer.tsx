import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DutyDetailsChanges, DutyDetailsHistoryEntry, DutyDetailsHistoryValues, SharedDuty } from "./shared-staff-duty-api";
import { StaffWorkflowCalendarPanel } from "./staff-workflow-workspace";
import { CalendarShareMark } from "./shared-duty-calendar-share-mark";
import "./shared-duty-calendar-drawer.css";

type ShellProps = { title: string; onClose: () => void; blocked?: boolean; children: ReactNode };

export function CalendarDrawerShell({ title, onClose, blocked = false, children }: ShellProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    heading.current?.focus();
    return () => { if (node.open) node.close(); };
  }, []);

  return createPortal(<dialog ref={dialog} className="shared-duty-calendar-drawer" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!blocked) onClose(); }}>
    <header className="shared-duty-calendar-drawer-heading">
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      <button type="button" disabled={blocked} onClick={onClose}>닫기</button>
    </header>
    <div className="shared-duty-workspace shared-duty-calendar-drawer-body">{children}</div>
  </dialog>, document.body);
}

type DetailProps = {
  task: SharedDuty;
  childIndex?: number;
  section: string;
  sections: readonly string[];
  shareTeam?: string | null;
  initialAction?: "edit";
  blocked: boolean;
  saving: boolean;
  error?: string;
  canEdit: boolean;
  canComplete: boolean;
  canStartWorkflow: boolean;
  workflowStatus?: string;
  onClose: () => void;
  onRetry?: () => Promise<boolean>;
  onEdit: (changes: DutyDetailsChanges) => Promise<boolean>;
  onEditParent?: () => void;
  onComplete: () => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onStartWorkflow: () => void;
  onOpenArchive?: () => void;
  loadDetailsHistory?: () => Promise<DutyDetailsHistoryEntry[]>;
  workflow?: Omit<Parameters<typeof StaffWorkflowCalendarPanel>[0], "inputsLocked">;
};
type Action = "edit" | "complete" | "delete";
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
const historyDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const workTypeLabels = { primary: "주업무", secondary: "부업무" } as const;
const historyLabels = { title: "업무명", section: "업무 분류", workType: "업무 구분", dueOn: "마감일", sharedTeam: "공유 범위" } as const;
type HistoryField = keyof typeof historyLabels;
type HistoryResult = { status: "loading" | "error" } | { status: "ready"; entries: DutyDetailsHistoryEntry[] };

function formatHistoryValue(values: DutyDetailsHistoryValues, field: HistoryField) {
  switch (field) {
    case "title": return values.title ?? "미기록";
    case "section": return values.section ?? (values.childIndex === null ? "기본 분류" : "상위 업무 카테고리 사용");
    case "workType": return values.workType ? workTypeLabels[values.workType] : "지정 안 함";
    case "dueOn": return values.dueOn ? fullDate.format(new Date(values.dueOn)) : "미정";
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

  return <details className="shared-duty-drawer-history" onToggle={event => setOpen(event.currentTarget.open)}>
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

export function SharedDutyCalendarDrawer({ task, childIndex, section, sections, shareTeam, initialAction, blocked, saving, error, canEdit,
  canComplete, canStartWorkflow, workflowStatus, onClose, onRetry, onEdit, onEditParent, onComplete, onDelete, onStartWorkflow, onOpenArchive,
  loadDetailsHistory, workflow }: DetailProps) {
  const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
  const completedAt = task.completedAt ?? (child ? task.completedSubtasks?.find(item => item.index === childIndex)?.completedAt : null);
  const taskTitle = child?.title ?? task.title;
  const current: DutyDetailsChanges = {
    title: taskTitle,
    dueOn: task.dueOn,
    workType: child ? child.workType : task.structure?.workType ?? null,
    section: child ? child.section ?? null : task.structure?.section || section,
    visibility: task.visibility,
  };
  const [action, setAction] = useState<Action | null>(canEdit && initialAction === "edit" ? "edit" : null);
  const [draft, setDraft] = useState(current);
  const [revision, setRevision] = useState(task.revision ?? 1);
  const [confirmSharing, setConfirmSharing] = useState(false);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const directEdit = useRef(action === "edit");
  const shareSelect = useRef<HTMLSelectElement>(null);
  const cancelConfirmation = useRef<HTMLButtonElement>(null);
  const focusAction = useRef<Action | null>(action);
  const confirmHeading = useId();
  const workflowPending = workflow?.onPendingChange;
  const pendingChanged = useCallback((value: boolean) => {
    setWorkflowBusy(value);
    workflowPending?.(value);
  }, [workflowPending]);
  const canDelete = canEdit && !completedAt;
  const permission = action === "complete" ? canComplete : action === "delete" ? canDelete : canEdit;
  const stale = !!action && revision !== (task.revision ?? 1);
  const canChangeSchedule = !child && !completedAt;
  const sharingChanged = canChangeSchedule && draft.visibility !== current.visibility;
  const scopeTeam = shareTeam?.trim();
  const sharingTeam = scopeTeam || (current.visibility === "team" ? "기존 공유 팀" : "담당 팀");
  const childCount = task.structure?.checklist.length ?? 0;
  const sharingTarget = childCount ? `이 업무와 하위 업무 ${childCount}건` : "이 업무";
  const sectionOptions = [...new Set([...sections, current.section].filter((value): value is string => !!value))];
  const locked = blocked || workflowBusy || stale || !permission;

  useLayoutEffect(() => {
    if (action) {
      form.current?.querySelector<HTMLElement>("input, button")?.focus();
    } else if (focusAction.current) {
      const trigger = actions.current?.querySelector<HTMLButtonElement>(`button[data-drawer-action="${focusAction.current}"]`);
      (trigger ?? actions.current?.querySelector("button"))?.focus();
      focusAction.current = null;
    }
  }, [action]);

  useLayoutEffect(() => {
    if (confirmSharing) cancelConfirmation.current?.focus();
  }, [confirmSharing]);

  function start(next: Action) {
    focusAction.current = next;
    setDraft(current);
    setRevision(task.revision ?? 1);
    setConfirmSharing(false);
    setAction(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    if (action === "edit" && sharingChanged && !confirmSharing) {
      setConfirmSharing(true);
      return;
    }
    const accepted = action === "edit" ? await onEdit({ ...draft, title: draft.title.trim() })
      : action === "complete" ? await onComplete() : action === "delete" ? await onDelete() : false;
    if (accepted) endAction();
  }

  function endAction() {
    if (directEdit.current) {
      directEdit.current = false;
      onClose();
      return;
    }
    setConfirmSharing(false);
    setAction(null);
  }

  return <CalendarDrawerShell title={taskTitle} onClose={onClose} blocked={saving || workflowBusy || !!action || !!onRetry}>
    <section className="shared-duty-drawer-summary" aria-label="업무 기본 정보" data-team-shared={task.visibility === "team" || undefined}>
      <div className="shared-duty-drawer-kicker">
        <span>{section}</span>
        <span data-completed={!!completedAt}>{completedAt ? "완료" : "진행 중"}</span>
        {task.visibility === "team" && <CalendarShareMark place="drawer" />}
      </div>
      <dl>
        {child && <div><dt>상위 업무</dt><dd>{task.title}</dd></div>}
        <div><dt>업무 구분</dt><dd>{current.workType ? workTypeLabels[current.workType] : "지정 안 함"}</dd></div>
        <div><dt>담당자</dt><dd>{task.assigneeName}</dd></div>
        <div><dt>마감일</dt><dd>{task.dueOn ? <time dateTime={task.dueOn}>{fullDate.format(new Date(task.dueOn))}</time> : "미정"}</dd></div>
      </dl>
      {!action && (canEdit || canComplete || onOpenArchive || onEditParent) && <div className="shared-duty-drawer-actions" ref={actions}>
        {canEdit && <button type="button" data-drawer-action="edit" disabled={blocked || workflowBusy}
          onClick={() => start("edit")}>기본 정보 변경</button>}
        {onEditParent && <button type="button" disabled={blocked || workflowBusy}
          onClick={onEditParent}>상위 업무 기본 정보 변경</button>}
        {onOpenArchive && <button type="button" disabled={blocked || workflowBusy} onClick={onOpenArchive}>업무 보관함</button>}
        {(canComplete || canDelete) && <div className="shared-duty-drawer-end-actions">
          {canComplete && <button className="shared-duty-drawer-complete" type="button" data-drawer-action="complete"
            disabled={blocked || workflowBusy} onClick={() => start("complete")}>완료</button>}
          {canDelete && <button type="button" className="shared-duty-drawer-danger" data-drawer-action="delete"
            disabled={blocked || workflowBusy} onClick={() => start("delete")}>삭제</button>}
        </div>}
      </div>}
      {action && <form ref={form} className="shared-duty-drawer-form" onSubmit={event => void save(event)}>
        {action === "edit" ? <fieldset className="shared-duty-drawer-fields" disabled={locked || confirmSharing}>
          <legend>{child ? "하위 업무 기본 정보" : "업무 기본 정보"}</legend>
          <label className="shared-duty-drawer-field-wide">{child ? "하위업무 이름" : "업무명"}
            <input type="text" required value={draft.title} maxLength={task.structure ? 1000 : 200}
              onChange={event => setDraft({ ...draft, title: event.currentTarget.value })} />
          </label>
          <label>업무 분류
            <select value={draft.section ?? ""} onChange={event => setDraft({ ...draft, section: event.currentTarget.value || null })}>
              {child && <option value="">상위 업무 카테고리 사용</option>}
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
          {child && <p className="shared-duty-drawer-field-wide shared-duty-drawer-inherited">마감일과 공유 범위는 상위 업무를 따릅니다.</p>}
          {canChangeSchedule && <>
            <label>마감일<input type="date" min={task.calendar?.startOn ?? "1900-01-01"}
              max="2200-12-31" value={draft.dueOn ?? ""} onChange={event => setDraft({ ...draft, dueOn: event.currentTarget.value || null })} /></label>
            <label>공유 범위
              <select ref={shareSelect} value={draft.visibility} onChange={event => setDraft({ ...draft, visibility: event.currentTarget.value === "team" ? "team" : "private" })}>
                <option value="private">비공개</option>
                <option value="team" disabled={!scopeTeam && current.visibility !== "team"}>{sharingTeam}에 공유</option>
              </select>
            </label>
          </>}
        </fieldset> : <p>{action === "complete" ? "이 업무를 완료하시겠습니까?" : "이 업무를 삭제하시겠습니까?"}</p>}
        {stale && <p role="alert">업무가 변경되었습니다. 취소한 뒤 최신 내용으로 다시 열어 주세요.</p>}
        {confirmSharing ? <section className="shared-duty-drawer-sharing-confirm" aria-labelledby={confirmHeading}>
          <h3 id={confirmHeading}>공유 범위 변경 확인</h3>
          <p>{draft.visibility === "team"
            ? `${sharingTeam}에 공유합니다. 공유 대상은 ${sharingTarget}입니다. 팀원은 진행 단계와 열람 권한이 있는 자료를 볼 수 있습니다. 확정 결과는 담당자와 관리자가 확인합니다.`
            : `${sharingTarget}의 팀 공유를 해제합니다. 공유받던 팀원의 업무 및 자료 열람 권한이 해제됩니다. 담당자와 관리자는 계속 확인할 수 있습니다.`}</p>
          <div className="shared-duty-drawer-actions">
            <button ref={cancelConfirmation} type="button" disabled={saving || !!onRetry} onClick={() => {
              setConfirmSharing(false);
              requestAnimationFrame(() => shareSelect.current?.focus());
            }}>계속 수정</button>
            <button type="submit" className="shared-duty-primary" disabled={locked}>
              {draft.visibility === "team" ? "팀 공유하고 저장" : "공유 해제하고 저장"}
            </button>
          </div>
        </section> : <div className="shared-duty-drawer-actions">
          <button type="button" disabled={saving || !!onRetry} onClick={endAction}>{action === "delete" ? "X 취소" : "취소"}</button>
          <button type="submit" className={action === "delete" ? "shared-duty-drawer-danger" : "shared-duty-primary"}
            disabled={locked || action === "edit" && !draft.title.trim()}>
            {action === "edit" ? "수정 저장" : action === "complete" ? "완료 저장" : "O 삭제"}
          </button>
        </div>}
      </form>}
      {error && <p className="shared-duty-drawer-error" role="alert">{error}</p>}
      {onRetry && <button type="button" onClick={() => { void onRetry().then(accepted => { if (accepted) endAction(); }); }}>같은 요청 다시 보내기</button>}
    </section>
    {!action && loadDetailsHistory && <DutyDetailsHistory load={loadDetailsHistory} revision={task.revision ?? 1} hasChildren={childCount > 0} />}
    {workflow ? <StaffWorkflowCalendarPanel {...workflow} onPendingChange={pendingChanged} inputsLocked={!!action || saving || !!onRetry} /> :
      <section className="shared-duty-drawer-summary" aria-label="진행 단계">
        <h3>진행 단계</h3>
        <p role={workflowStatus ? "status" : undefined}>{workflowStatus || "연결된 진행 단계가 없습니다."}</p>
        {canStartWorkflow && <button type="button" className="shared-duty-primary" disabled={blocked || !!action}
          onClick={onStartWorkflow}>진행 단계 연결</button>}
      </section>}
  </CalendarDrawerShell>;
}
