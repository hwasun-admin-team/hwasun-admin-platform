import { dutyPriority } from "./shared-duty-calendar-layout";
import { dutyTrashRetention } from "./shared-duty-trash-api";
import { calendarPortalHost } from "./shared-duty-calendar-portal";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { defaultSharedDutyCalendar, validSharedDutyColor, type SharedDuty, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";
import { remainingKoreanBusinessDays, type InstitutionHolidays } from "./shared-duty-business-days";
import { SharedDutyCalendarFields } from "./shared-duty-calendar-settings";
import { CalendarTimelinePreview, type CalendarTimelineSource } from "./shared-duty-calendar-timeline";
import { CalendarMemoPreview } from "./staff-stage-memo-previews";
import type { StageMemoPreview } from "./staff-workflow-stage-memos-api";

export type CalendarTaskAction = "complete" | "delete" | "settings";
export type CalendarHistoryItem = { id: string; title: string; completedOn: string; completedAt: string };
const dialogTitles = { complete: "업무 완료", delete: "이 업무를 삭제하시겠습니까?", settings: "업무 색·표시 설정" } as const;
const submitLabels = { complete: "완료 저장", delete: "O 삭제", settings: "표시 설정 저장" } as const;

export function placeCalendarPanel(panel: HTMLDivElement, anchor: HTMLButtonElement, fitTimeline = false) {
  const trigger = anchor.getBoundingClientRect();
  if (!anchor.isConnected || !anchor.getClientRects().length || trigger.bottom < 0 || trigger.top > window.innerHeight) return false;
  const left = Math.max(8, Math.min(trigger.left, window.innerWidth - panel.offsetWidth - 8));
  const below = trigger.bottom + 6;
  const roomBelow = window.innerHeight - 8 - below;
  const roomAbove = trigger.top - 14;
  const placeBelow = fitTimeline ? roomBelow >= panel.scrollHeight + 2 || roomBelow >= roomAbove : panel.offsetHeight <= roomBelow;
  if (fitTimeline) panel.style.maxHeight = Math.max(0, Math.min(window.innerHeight * .72, placeBelow ? roomBelow : roomAbove)) + "px";
  const top = placeBelow ? below : Math.max(8, trigger.top - panel.offsetHeight - 6);
  panel.style.left = left + "px";
  panel.style.top = top + "px";
  return true;
}

function shortCalendarDate(date: string): string {
  return `${date.slice(2).replaceAll("-", ".")}.`;
}

function calendarDeadline(task: SharedDuty, today: string, personalDone = false, holidays?: InstitutionHolidays): string {
  const start = task.calendar?.startOn;
  const due = task.dueOn;
  if (!due) return start ? `${shortCalendarDate(start)}부터 (마감 미정)` : "미정";
  const period = start && start !== due ? `${shortCalendarDate(start)}~${shortCalendarDate(due)}` : shortCalendarDate(due);
  if (personalDone) return period;
  if (due < today) return `${period} (기한 지남)`;
  if (due === today) return `${period} (오늘 마감)`;
  const days = remainingKoreanBusinessDays(today, due, holidays);
  const partial = !holidays || holidays.start > today || holidays.end < due;
  if (days === null) return `${period} (공휴일 자료 확인 필요)`;
  return `${period} (근무일 ${days}일 남음${partial ? " · 기관 휴일 일부 미확인" : ""})`;
}

export function CalendarTaskContext({ holidays, id, task, personalDone, entryTitle, category, middle, anchor, history, today, timeline, memos, dotExpenseSummary, onPointerEnter, onPointerLeave, onDismiss }: {
  holidays?: InstitutionHolidays;
  memos?: StageMemoPreview[];
  id: string;
  task: SharedDuty;
  personalDone?: boolean;
  entryTitle: string;
  category?: string;
  middle?: string;
  anchor: HTMLButtonElement;
  history: readonly CalendarHistoryItem[];
  today: string;
  timeline?: CalendarTimelineSource;
  dotExpenseSummary?: string;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onDismiss: () => void;
}) {
  const hint = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const isTimeline = !!timeline;
  const completed = history.filter(item => item.id !== task.id && item.completedOn <= today)
    .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt)).slice(0, 4);

  useLayoutEffect(() => {
    const panel = hint.current;
    if (!panel) return;
    const place = () => {
      panel.hidden = false;
      panel.hidden = !placeCalendarPanel(panel, anchor, isTimeline);
    };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") dismiss.current(); };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, isTimeline]);

  return createPortal(<div id={id} ref={hint} className="shared-calendar-task-context" role="tooltip"
    data-timeline-preview={isTimeline || undefined} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
    <header className="shared-calendar-context-title">
      <strong>{entryTitle}</strong>
      {task.calendar?.recurring && <span role="img" aria-label="반복 업무">∞</span>}
    </header>
    {personalDone && <dl><div><dt>상태</dt><dd>내 담당 완료 · 전체 업무 진행 중</dd></div></dl>}
    <CalendarMemoPreview rows={memos} />
    {dotExpenseSummary && <dl><div><dt>점 업무 지출</dt><dd>{dotExpenseSummary}</dd></div></dl>}
    {timeline ? <CalendarTimelinePreview key={task.id} source={timeline} dutyId={task.id} /> : <dl>
      {category && <div><dt>대분류</dt><dd>{category}</dd></div>}
      {middle && <div><dt>중분류</dt><dd>{middle}</dd></div>}
      <div><dt>담당자</dt><dd>{dutyAssigneeLabel(task)}</dd></div>
      <div><dt>기한</dt><dd>{calendarDeadline(task, today, personalDone, holidays)}</dd></div>
      {task.visibility === "team" && <div><dt>표시 우선순위</dt><dd>팀 공유 우선</dd></div>}
      {dutyPriority(task.calendar) !== "normal" &&
        <div><dt>중요도</dt><dd>{dutyPriority(task.calendar) === "high" ? "높음" : "낮음"}</dd></div>}
    </dl>}
    {!timeline && category && <section aria-label="같은 분류의 최근 업무">
      <strong>같은 분류의 최근 업무</strong>
      {completed.length ? <ul>{completed.map(item => {
        const days = Math.floor((Date.parse(today) - Date.parse(item.completedOn)) / 86_400_000);
        return <li key={item.id}><span>{item.title}</span><time dateTime={item.completedOn}>{days}일 전</time></li>;
      })}</ul> : <p>지난 업무 기록이 없습니다.</p>}
    </section>}
  </div>, calendarPortalHost(anchor));
}

export function CalendarTaskMenu({ id, title, anchor, busy, allowed, onChoose, onDismiss, onChangeOrAdd, onOpenArchive, endsSeries }: {
  endsSeries?:boolean;
  id: string;
  title: string;
  anchor: HTMLButtonElement;
  busy: boolean;
  allowed: Record<CalendarTaskAction, boolean>;
  onChoose: (action: CalendarTaskAction) => void;
  onDismiss: (restoreFocus: boolean) => void;
  onChangeOrAdd?: () => void;
  onOpenArchive?: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useLayoutEffect(() => {
    const panel = menu.current;
    if (!panel) return;
    const place = () => { if (!placeCalendarPanel(panel, anchor)) dismiss.current(false); };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target) && !anchor.contains(event.target)) dismiss.current(false);
    };
    place();
    (panel.querySelector<HTMLButtonElement>(".shared-calendar-action-options button:not(:disabled)")
      ?? panel.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? panel).focus();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, [anchor]);

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      onDismiss(true);
      return;
    }
    const options = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const current = options.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Tab" && (event.shiftKey ? current <= 0 : current >= options.length - 1)) {
      event.preventDefault();
      onDismiss(true);
      return;
    }
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) && options.length) {
      event.preventDefault();
      const offset = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      options[(current + offset + options.length) % options.length]?.focus();
    }
  }

  return createPortal(<div ref={menu} id={id} className="shared-calendar-action-menu" role="group"
    aria-label="업무 작업 선택" tabIndex={-1} onKeyDown={handleKey} onBlur={event => {
      if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) onDismiss(false);
    }}>
    <header><strong>{title}</strong>
      <button type="button" className="shared-calendar-action-close" aria-label="업무 작업 선택 닫기" onClick={() => onDismiss(true)}>×</button>
    </header>
    <div className="shared-calendar-action-options">
      <button type="button" aria-haspopup="dialog" disabled={busy || !onChangeOrAdd} onClick={onChangeOrAdd}>변경/추가</button>
      <button type="button" className="shared-calendar-action-complete" aria-haspopup="dialog"
        disabled={busy || !allowed.complete} onClick={() => onChoose("complete")}>{endsSeries ? "반복 종료" : "완료"}</button>
      <button type="button" className="shared-calendar-action-danger" aria-haspopup="dialog" disabled={busy || !allowed.delete}
        onClick={() => onChoose("delete")}>삭제</button>
    </div>
    {allowed.settings && <button type="button" className="shared-calendar-menu-settings" disabled={busy}
      aria-haspopup="dialog" onClick={() => onChoose("settings")}>색·표시</button>}
    {onOpenArchive && <button type="button" className="shared-calendar-action-archive" disabled={busy} aria-haspopup="dialog"
      onClick={onOpenArchive}>업무 보관함</button>}
  </div>, calendarPortalHost(anchor));
}

type ActionHandlers = {
  complete: () => Promise<boolean | void> | void;
  delete: () => Promise<boolean> | undefined;
  settings?: (value: SharedDutyCalendarSettings) => Promise<boolean> | undefined;
};

export function CalendarTaskDialog({ task, targetTitle, middle, child, action, trashAvailable, busy, saving: parentSaving, actionError, allowed, stale, handlers, onClose, recentColors }: {
  task: SharedDuty;
  targetTitle: string;
  middle?: string;
  child: boolean;
  action: CalendarTaskAction;
  trashAvailable?: boolean;
  busy: boolean;
  saving: boolean;
  actionError?: string;
  allowed: boolean;
  stale: boolean;
  handlers: ActionHandlers;
  onClose: () => void;
  recentColors?: readonly string[];
}) {
  const headingId = useId();
  const detailsId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const savingNow = useRef(false);
  const [saving, setSaving] = useState(false);
  const original = task.calendar ?? defaultSharedDutyCalendar;
  const [calendar, setCalendar] = useState<SharedDutyCalendarSettings>(original);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const locked = busy || saving;
  const canDismiss = !parentSaving && !saving;
  const settingsChanged = calendar.startOn !== original.startOn || calendar.recurring !== original.recurring
    || dutyPriority(calendar) !== dutyPriority(original) || calendar.importance !== original.importance || calendar.color?.toLowerCase() !== original.color?.toLowerCase()
    || calendar.defaultColor?.toLowerCase() !== original.defaultColor?.toLowerCase();
  const settingsValid = (!calendar.color || validSharedDutyColor(calendar.color))
    && (calendar.defaultColor == null || validSharedDutyColor(calendar.defaultColor))
    && (!calendar.startOn || !task.dueOn || calendar.startOn <= task.dueOn);
  const canSubmit = allowed && !stale && !locked && (action !== "settings" || !!handlers.settings && settingsChanged && settingsValid);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    const initial = node.querySelector<HTMLElement>("[data-task-dialog-initial]") ?? node.querySelector<HTMLElement>(".shared-calendar-settings select");
    initial?.focus();
    return () => { if (node.open) node.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingNow.current || !canSubmit) return;
    savingNow.current = true;
    setSaving(true);
    setSubmitted(true);
    setError("");
    try {
      const result = action === "complete" ? await handlers.complete()
        : action === "settings" ? await handlers.settings?.(calendar) : await handlers.delete();
      if (result === false) setError("저장 결과를 확인해 주세요. 내용을 확인한 뒤 다시 시도할 수 있습니다.");
      else onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
  }

  return createPortal(<dialog ref={dialog} className="shared-calendar-task-dialog"
    aria-labelledby={headingId} aria-describedby={detailsId} aria-modal="true" onCancel={event => {
      event.preventDefault();
      if (canDismiss) onClose();
    }}>
    <header><h2 id={headingId}>{dialogTitles[action]}</h2>
      <button type="button" className="shared-calendar-action-close" aria-label="업무 작업 닫기" disabled={!canDismiss}
        onClick={onClose}>×</button></header>
    <div id={detailsId} className="shared-calendar-dialog-context">
      <strong>{targetTitle}</strong>
      {middle && <span>중분류 {middle}</span>}
      <span>담당 {dutyAssigneeLabel(task)} · {task.dueOn ? "마감 " + task.dueOn : "마감 미정"}</span>
    </div>
    <form onSubmit={event => void submit(event)}>
      {action === "complete" && <p>이 업무의 완료 기록을 저장할까요?</p>}
      {action === "complete" && task.calendar?.repeat &&
        <p>최종 완료하면 이 업무의 이후 반복 일정도 끝납니다.</p>}
      {action === "delete" && trashAvailable && <p>{dutyTrashRetention}</p>}
      {action === "settings" && <>
        {child && <p>체크 항목은 등록 업무와 같은 표시 설정을 사용합니다.</p>}
        <SharedDutyCalendarFields value={calendar} onChange={setCalendar} dutyId={task.id} recentColors={recentColors}
          dueOn={task.dueOn} disabled={locked || !allowed || stale} />
      </>}
      {!allowed && <p className="shared-calendar-dialog-error" role="alert">현재 이 업무를 변경할 수 없습니다.</p>}
      {(submitted && (actionError || error) || stale) && <p className="shared-calendar-dialog-error" role="alert">
        {submitted && (actionError || error) || "업무가 변경됐습니다. 팝업을 닫고 최신 내용을 다시 확인해 주세요."}
      </p>}
      <footer>
        <button type="button" disabled={!canDismiss} data-task-dialog-initial={action === "complete" || action === "delete" ? "" : undefined}
          onClick={onClose}>{action === "delete" ? "X 취소" : "취소"}</button>
        <button type="submit" className={action === "delete" ? "shared-calendar-action-danger" : "shared-calendar-action-primary"}
          disabled={!canSubmit}>{action === "delete" && trashAvailable ? "휴지통으로 이동" :
            action === "complete" && task.calendar?.repeat ? "반복 종료 및 완료" : submitLabels[action]}</button>
      </footer>
    </form>
  </dialog>, document.body);
}
