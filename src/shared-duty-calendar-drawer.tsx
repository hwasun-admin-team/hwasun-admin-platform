import { useCallback, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { SharedDuty } from "./shared-staff-duty-api";
import { StaffWorkflowCalendarPanel } from "./staff-workflow-workspace";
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
  blocked: boolean;
  saving: boolean;
  error?: string;
  canEdit: boolean;
  canComplete: boolean;
  canStartWorkflow: boolean;
  workflowStatus?: string;
  onClose: () => void;
  onRetry?: () => Promise<boolean>;
  onEdit: (changes: { title: string; dueOn: string | null }) => Promise<boolean>;
  onComplete: () => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onStartWorkflow: () => void;
  onOpenArchive?: () => void;
  workflow?: Omit<Parameters<typeof StaffWorkflowCalendarPanel>[0], "inputsLocked">;
};
type Action = "edit" | "complete" | "delete";
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });

export function SharedDutyCalendarDrawer({ task, childIndex, section, blocked, saving, error, canEdit,
  canComplete, canStartWorkflow, workflowStatus, onClose, onRetry, onEdit, onComplete, onDelete, onStartWorkflow, onOpenArchive, workflow }: DetailProps) {
  const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
  const completedAt = child ? task.completedSubtasks?.find(item => item.index === childIndex)?.completedAt : task.completedAt;
  const taskTitle = child?.title ?? task.title;
  const [action, setAction] = useState<Action | null>(null);
  const [title, setTitle] = useState(taskTitle);
  const [dueOn, setDueOn] = useState(task.dueOn ?? "");
  const [revision, setRevision] = useState(task.revision);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const focusAction = useRef<Action | null>(null);
  const workflowPending = workflow?.onPendingChange;
  const pendingChanged = useCallback((value: boolean) => {
    setWorkflowBusy(value);
    workflowPending?.(value);
  }, [workflowPending]);
  const permission = action === "complete" ? canComplete : canEdit;
  const stale = !!action && revision !== task.revision;

  useLayoutEffect(() => {
    if (action) {
      form.current?.querySelector<HTMLElement>("input, button")?.focus();
    } else if (focusAction.current) {
      const trigger = actions.current?.querySelector<HTMLButtonElement>(`button[data-drawer-action="${focusAction.current}"]`);
      (trigger ?? actions.current?.querySelector("button"))?.focus();
      focusAction.current = null;
    }
  }, [action]);

  function start(next: Action) {
    focusAction.current = next;
    setTitle(taskTitle);
    setDueOn(task.dueOn ?? "");
    setRevision(task.revision);
    setAction(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || workflowBusy || stale || !permission) return;
    const accepted = action === "edit" ? await onEdit({ title: title.trim(), dueOn: dueOn || null })
      : action === "complete" ? await onComplete() : action === "delete" ? await onDelete() : false;
    if (accepted) setAction(null);
  }

  return <CalendarDrawerShell title={taskTitle} onClose={onClose} blocked={saving || workflowBusy || !!action || !!onRetry}>
    <section className="shared-duty-drawer-summary" aria-label="업무 기본 정보">
      <div className="shared-duty-drawer-kicker">
        <span>{section}</span>
        <span data-completed={!!completedAt}>{completedAt ? "완료" : "진행 중"}</span>
      </div>
      <dl>
        {child && <div><dt>상위 업무</dt><dd>{task.title}</dd></div>}
        <div><dt>담당자</dt><dd>{task.assigneeName}</dd></div>
        <div><dt>마감일</dt><dd>{task.dueOn ? <time dateTime={task.dueOn}>{fullDate.format(new Date(task.dueOn))}</time> : "미정"}</dd></div>
      </dl>
      {!action && (canEdit || canComplete || onOpenArchive) && <div className="shared-duty-drawer-actions" ref={actions}>
        {canEdit && <button type="button" data-drawer-action="edit" disabled={blocked || workflowBusy}
          onClick={() => start("edit")}>기본 정보 변경</button>}
        {onOpenArchive && <button type="button" disabled={blocked || workflowBusy} onClick={onOpenArchive}>업무 보관함</button>}
        {(canComplete || canEdit) && <div className="shared-duty-drawer-end-actions">
          {canComplete && <button className="shared-duty-drawer-complete" type="button" data-drawer-action="complete"
            disabled={blocked || workflowBusy} onClick={() => start("complete")}>완료</button>}
          {canEdit && <button type="button" className="shared-duty-drawer-danger" data-drawer-action="delete"
            disabled={blocked || workflowBusy} onClick={() => start("delete")}>삭제</button>}
        </div>}
      </div>}
      {action && <form ref={form} className="shared-duty-drawer-form" onSubmit={event => void save(event)}>
        {action === "edit" ? <>
          <label>{child ? "하위업무 이름" : "업무명"}<input type="text" required value={title}
            maxLength={task.structure ? 1000 : 200} disabled={saving || !permission}
            onChange={event => setTitle(event.currentTarget.value)} /></label>
          {!child && <label>마감일<input type="date" min={task.calendar?.startOn ?? "1900-01-01"}
            max="2200-12-31" value={dueOn} disabled={saving || !permission} onChange={event => setDueOn(event.currentTarget.value)} /></label>}
        </> : <p>{action === "complete" ? "이 업무를 완료하시겠습니까?" : "이 업무를 삭제하시겠습니까?"}</p>}
        {stale && <p role="alert">업무가 변경되었습니다. 취소한 뒤 최신 내용으로 다시 열어 주세요.</p>}
        <div className="shared-duty-drawer-actions">
          <button type="button" disabled={saving || !!onRetry} onClick={() => setAction(null)}>{action === "delete" ? "X 취소" : "취소"}</button>
          <button type="submit" className={action === "delete" ? "shared-duty-drawer-danger" : "shared-duty-primary"}
            disabled={blocked || workflowBusy || stale || !permission || action === "edit" && !title.trim()}>
            {action === "edit" ? "수정 저장" : action === "complete" ? "완료 저장" : "O 삭제"}
          </button>
        </div>
      </form>}
      {error && <p className="shared-duty-drawer-error" role="alert">{error}</p>}
      {onRetry && <button type="button" onClick={() => { void onRetry().then(accepted => { if (accepted) setAction(null); }); }}>같은 요청 다시 보내기</button>}
    </section>
    {workflow ? <StaffWorkflowCalendarPanel {...workflow} onPendingChange={pendingChanged} inputsLocked={!!action || saving || !!onRetry} /> :
      <section className="shared-duty-drawer-summary" aria-label="진행 단계">
        <h3>진행 단계</h3>
        <p role={workflowStatus ? "status" : undefined}>{workflowStatus || "연결된 진행 단계가 없습니다."}</p>
        {canStartWorkflow && <button type="button" className="shared-duty-primary" disabled={blocked || !!action}
          onClick={onStartWorkflow}>진행 단계 연결</button>}
      </section>}
  </CalendarDrawerShell>;
}
