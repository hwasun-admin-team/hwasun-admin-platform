import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";
import { WorkflowDotMove, type DotMoveControls } from "./staff-workflow-dot-move";
import type { WorkflowStageSubtask } from "./staff-workflow-model";

export function WorkflowDotActions({ dot, done, disabled, onEdit, onEditExpense, onRemove, onToggleDone, onPlan, onHelp, onInspect, inspected, materialsId, moveControls }: {
  dot: WorkflowStageSubtask;
  done: boolean;
  disabled: boolean;
  onEdit?: (dot: WorkflowStageSubtask) => void;
  onEditExpense?: (dot: WorkflowStageSubtask) => void;
  onRemove?: (dot: WorkflowStageSubtask) => void;
  onPlan?: (dot: WorkflowStageSubtask) => void;
  onHelp?: (dot: WorkflowStageSubtask) => void;
  onInspect?: (dot: WorkflowStageSubtask, opener: HTMLElement) => void;
  inspected?: boolean;
  materialsId?: string;
  onToggleDone?: (dot: WorkflowStageSubtask) => void;
  moveControls?: DotMoveControls;
}) {
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const completion = useRef<HTMLButtonElement>(null);
  const restoreCompletion = useRef(false);
  const [open, setOpen] = useState(false);
  const [choosingRevision, setChoosingRevision] = useState<number | null>(null);
  const more = !!(onEdit || onEditExpense || onRemove || moveControls || onPlan || onHelp || materialsId);

  function dismiss(restoreFocus: boolean) {
    menu.current?.hidePopover();
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }
  function place(panel: HTMLDivElement, button: HTMLButtonElement) {
    const rect = button.getBoundingClientRect();
    const margin = 6;
    const viewportWidth = Math.min(document.documentElement.clientWidth, window.innerWidth);
    const left = Math.max(margin, Math.min(rect.right - panel.offsetWidth, viewportWidth - panel.offsetWidth - margin));
    const top = rect.bottom + panel.offsetHeight + margin * 2 <= window.innerHeight
      ? rect.bottom + margin : Math.max(margin, rect.top - panel.offsetHeight - margin);
    panel.style.left = left + "px";
    panel.style.top = Math.max(margin, top) + "px";
  }
  useLayoutEffect(() => {
    if (!open) return;
    const panel = menu.current;
    const button = trigger.current;
    if (!panel || !button || !panel.matches(":popover-open")) return;
    if (disabled) { panel.hidePopover(); return; }
    const reposition = () => place(panel, button);
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && panel.matches(":popover-open")) panel.hidePopover();
    });
    visibility.observe(button);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      visibility.disconnect();
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, disabled]);

  useLayoutEffect(() => {
    if (disabled || !restoreCompletion.current) return;
    restoreCompletion.current = false;
    if (document.activeElement === document.body) completion.current?.focus({ preventScroll: true });
  }, [disabled, dot]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
      dismiss(true);
      return;
    }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const last = items.length - 1;
    let next;
    switch (event.key) {
      case "ArrowDown": next = index === last ? 0 : index + 1; break;
      case "ArrowUp": next = index <= 0 ? last : index - 1; break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      default: return;
    }
    event.preventDefault(); items[next]?.focus({ preventScroll: true });
  }

  if (!onToggleDone && !onInspect && !more) return null;
  return <>
    <div className="workflow-controls workflow-timeline-branch-actions">
      {onInspect && <WorkflowActionButton icon="checklist" disabled={disabled} aria-pressed={inspected}
        label={"점 업무 정보 · " + dot.title} tooltip="점 업무 정보" onClick={event => onInspect(dot, event.currentTarget)} />}
      {onToggleDone && <WorkflowActionButton ref={completion} icon="check" disabled={disabled} aria-pressed={done}
        label={(done ? "점 업무 완료 취소" : "점 업무 완료") + " · " + dot.title} tooltip={done ? "완료 취소" : "완료"}
        onClick={() => { restoreCompletion.current = true; onToggleDone(dot); }} />}
      {more && <>
        <WorkflowActionButton ref={trigger} icon="more" disabled={disabled}
          label={"점 업무 더보기 · " + dot.title} tooltip="점 업무 더보기" aria-haspopup="menu"
          aria-expanded={open} aria-controls={menuId} popoverTarget={menuId}
          aria-keyshortcuts={moveControls ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
          onKeyDown={event => {
            if (event.altKey && moveControls && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
              event.preventDefault();
              const dots = moveControls.source.subtasks ?? [];
              const position = dots.findIndex(item => item.key === dot.key) + 1 + (event.key === "ArrowUp" ? -1 : 1);
              if (!event.repeat && position >= 1 && position <= dots.length) moveControls.move(dot.key, moveControls.source.key, position, true);
            } else if (event.key === "ArrowDown") {
              event.preventDefault(); menu.current?.showPopover();
            }
          }} />
        <div id={menuId} ref={menu} popover="auto" role="menu" aria-label={"점 업무 도구 · " + dot.title}
          className="workflow-dot-menu" onBeforeToggle={event => { delete event.currentTarget.dataset.positioned; }}
          onToggle={event => {
            const shown = event.newState === "open";
            setOpen(shown);
            if (!shown || !trigger.current) return;
            place(event.currentTarget, trigger.current);
            event.currentTarget.dataset.positioned = "";
            event.currentTarget.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
          }}
          onKeyDown={navigate} onBlur={event => {
            if (event.relatedTarget && event.relatedTarget !== trigger.current && !event.currentTarget.contains(event.relatedTarget)) dismiss(false);
          }}>
          {onEdit && <button type="button" role="menuitem" tabIndex={-1} aria-label={"점 업무 수정 · " + dot.title}
            onClick={() => { dismiss(true); onEdit(dot); }}><WorkflowActionIcon icon="edit" />수정</button>}
          {moveControls && <button type="button" role="menuitem" tabIndex={-1} aria-label={"점 업무 이동 · " + dot.title}
            onClick={() => { dismiss(true); setChoosingRevision(moveControls.revision); }}><WorkflowActionIcon icon="move" />이동</button>}
          {onEditExpense && <button type="button" role="menuitem" tabIndex={-1} aria-label={"지출 방법 · " + dot.title}
            onClick={() => { dismiss(true); onEditExpense(dot); }}><WorkflowActionIcon icon="payment" />지출 방법</button>}
          {onPlan && <button type="button" role="menuitem" tabIndex={-1} aria-label={"점 업무 일정·협조 배정 · " + dot.title}
            onClick={() => { dismiss(true); onPlan(dot); }}><WorkflowActionIcon icon="calendar" />일정·협조 배정</button>}
          {onHelp && <button type="button" role="menuitem" tabIndex={-1} aria-label={"자료·도움 요청 · " + dot.title}
            onClick={() => { dismiss(true); onHelp(dot); }}><WorkflowActionIcon icon="help" />자료·도움 요청</button>}
          {materialsId && <button type="button" role="menuitem" tabIndex={-1} aria-controls={materialsId}
            aria-label={"점 업무 자료 열기 · " + dot.title} onClick={() => {
              dismiss(true);
              const materials = document.getElementById(materialsId);
              if (materials instanceof HTMLDetailsElement) {
                materials.open = true;
                materials.querySelector("summary")?.focus();
              }
            }}><WorkflowActionIcon icon="archive" />제출 자료</button>}
          {onRemove && <button type="button" role="menuitem" tabIndex={-1} data-destructive aria-label={"점 업무 삭제 · " + dot.title}
            onClick={() => { dismiss(true); onRemove(dot); }}><WorkflowActionIcon icon="remove" />삭제</button>}
        </div>
      </>}
    </div>
    {moveControls && choosingRevision === moveControls.revision && <WorkflowDotMove controls={moveControls}
      dotKey={dot.key} disabled={disabled} onClose={() => { setChoosingRevision(null); trigger.current?.focus({ preventScroll: true }); }} />}
  </>;
}
