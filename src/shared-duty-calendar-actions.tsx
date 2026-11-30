import { useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { SharedDuty, SharedDutyStructure } from "./shared-staff-duty-api";

export type CalendarTaskAction = "complete" | "edit" | "add";
export type CalendarTaskChanges = { title: string; dueOn: string | null };
export type CalendarSubtask = { title: string; workType: SharedDutyStructure["workType"] };
const actions = [
  { key: "complete", label: "완료" },
  { key: "edit", label: "수정" },
  { key: "add", label: "추가" },
] as const;
const dialogTitles = { complete: "업무 완료", edit: "업무 수정", add: "세부업무 추가" } as const;
const submitLabels = { complete: "완료 저장", edit: "수정 저장", add: "세부업무 추가 저장" } as const;

export function CalendarTaskMenu({ id, task, anchor, busy, allowed, onChoose, onDismiss, onOpenWorkflow }: {
  id: string;
  task: SharedDuty;
  anchor: HTMLButtonElement;
  busy: boolean;
  allowed: Record<CalendarTaskAction, boolean>;
  onChoose: (action: CalendarTaskAction) => void;
  onDismiss: (restoreFocus: boolean) => void;
  onOpenWorkflow?: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useLayoutEffect(() => {
    const panel = menu.current;
    if (!panel) return;
    const place = () => {
      const trigger = anchor.getBoundingClientRect();
      if (!anchor.isConnected || trigger.bottom < 0 || trigger.top > window.innerHeight) {
        dismiss.current(false);
        return;
      }
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const left = Math.max(8, Math.min(trigger.left, window.innerWidth - width - 8));
      const below = trigger.bottom + 6;
      const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, trigger.top - height - 6);
      panel.style.left = left + "px";
      panel.style.top = top + "px";
    };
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
    <header><strong>{task.title}</strong>
      <button type="button" className="shared-calendar-action-close" aria-label="업무 작업 선택 닫기" onClick={() => onDismiss(true)}>×</button>
    </header>
    <div className="shared-calendar-action-options">
      {actions.map(({ key, label }) => <button type="button" key={key} aria-haspopup="dialog"
        disabled={busy || !allowed[key]} onClick={() => onChoose(key)}>{label}</button>)}
    </div>
    {onOpenWorkflow && <button type="button" className="shared-calendar-action-archive" disabled={busy}
      onClick={onOpenWorkflow}>업무 보관함</button>}
  </div>, document.body);
}

type ActionHandlers = {
  complete: () => Promise<boolean | void> | void;
  edit: (changes: CalendarTaskChanges) => Promise<boolean> | undefined;
  add: (item: CalendarSubtask) => Promise<boolean> | undefined;
};

export function CalendarTaskDialog({ task, action, busy, saving: parentSaving, actionError, allowed, stale, handlers, onClose }: {
  task: SharedDuty;
  action: CalendarTaskAction;
  busy: boolean;
  saving: boolean;
  actionError?: string;
  allowed: boolean;
  stale: boolean;
  handlers: ActionHandlers;
  onClose: () => void;
}) {
  const headingId = useId();
  const detailsId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const savingNow = useRef(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState(action === "edit" ? task.title : "");
  const [dueOn, setDueOn] = useState(task.dueOn ?? "");
  const [workType, setWorkType] = useState<CalendarSubtask["workType"]>(null);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const trimmedTitle = title.trim();
  const locked = busy || saving;
  const canDismiss = !parentSaving && !saving;
  const unchanged = action === "edit" && trimmedTitle === task.title && (dueOn || null) === task.dueOn;
  const canSubmit = allowed && !stale && !locked && !unchanged && (action === "complete" || !!trimmedTitle);
  const titleLimit = action === "add" || task.structure ? 1000 : 200;

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    node.querySelector<HTMLElement>("[data-task-dialog-initial]")?.focus();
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
        : action === "edit" ? await handlers.edit({ title: trimmedTitle, dueOn: dueOn || null })
        : await handlers.add({ title: trimmedTitle, workType });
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
      <strong>{task.title}</strong>
      <span>담당 {task.assigneeName} · {task.dueOn ? "마감 " + task.dueOn : "마감 미정"}</span>
    </div>
    <form onSubmit={event => void submit(event)}>
      {action === "complete" && <p>이 업무의 완료 기록을 저장할까요?</p>}
      {action !== "complete" && <label>{action === "edit" ? "업무명" : "세부업무명"}
        <textarea data-task-dialog-initial rows={2} required maxLength={titleLimit} value={title} disabled={locked || !allowed}
          onChange={event => setTitle(event.currentTarget.value)} />
      </label>}
      {action === "edit" && <label>마감일<input type="date" value={dueOn} min="1900-01-01" max="2200-12-31"
        disabled={locked || !allowed} onChange={event => setDueOn(event.currentTarget.value)} /></label>}
      {action === "add" && <label>주·부 구분<select value={workType ?? ""} disabled={locked || !allowed}
        onChange={event => {
          const value = event.currentTarget.value;
          setWorkType(value === "primary" || value === "secondary" ? value : null);
        }}>
        <option value="">구분 미지정</option><option value="primary">주업무</option><option value="secondary">부업무</option>
      </select></label>}
      {!allowed && <p className="shared-calendar-dialog-error" role="alert">현재 이 업무를 변경할 수 없습니다.</p>}
      {(submitted && (actionError || error) || stale) && <p className="shared-calendar-dialog-error" role="alert">
        {submitted && (actionError || error) || "업무가 변경됐습니다. 팝업을 닫고 최신 내용을 다시 확인해 주세요."}
      </p>}
      <footer>
        <button type="button" disabled={!canDismiss} data-task-dialog-initial={action === "complete" ? "" : undefined} onClick={onClose}>취소</button>
        <button type="submit" className="shared-calendar-action-primary" disabled={!canSubmit}>{submitLabels[action]}</button>
      </footer>
    </form>
  </dialog>, document.body);
}
