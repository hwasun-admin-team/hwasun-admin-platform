import { WorkflowActionButton } from "./workflow-action-button";
import { useRef, useState, type DragEvent } from "react";
import { workflowStageSubtaskLimit, type WorkflowStep } from "./staff-workflow-model";

export type DotMoveControls = {
  source: WorkflowStep;
  steps: readonly WorkflowStep[];
  revision: number;
  canEdit: (step: WorkflowStep) => boolean;
  insertBefore?: string | null;
  start: (key: string, event: DragEvent<HTMLButtonElement>) => void;
  mark: (step: string | null, before: string | null) => void;
  end: () => void;
  move: (dotKey: string, target: string, position: number) => void;
};

export function WorkflowDotMove({ controls, dotKey, title, disabled }: {
  controls: DotMoveControls; dotKey: string; title: string; disabled: boolean;
}) {
  const { source, steps } = controls;
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState(source.key);
  const initialPosition = (source.subtasks ?? []).findIndex(dot => dot.key === dotKey) + 1;
  const [position, setPosition] = useState(initialPosition);
  const available = steps.filter(step => controls.canEdit(step) && (step.key === source.key || (step.subtasks?.length ?? 0) < workflowStageSubtaskLimit));
  const target = available.find(step => step.key === stage);
  const siblings = (target?.subtasks ?? []).filter(dot => stage !== source.key || dot.key !== dotKey);
  const touch = useRef<{ id: number; x: number; y: number; moving: boolean } | null>(null);
  const skipClick = useRef(false);

  function hit(button: HTMLButtonElement, x: number, y: number) {
    const element = button.ownerDocument.elementFromPoint(x,y);
    if (!element || !button.closest(".workflow-timeline")?.contains(element)) return;
    const stepKey = element.closest<HTMLElement>("[data-workflow-step]")?.dataset.workflowStep;
    const target = available.find(step => step.key === stepKey);
    if (!target) return;
    const before = element.closest<HTMLElement>("[data-workflow-subtask]")?.dataset.workflowSubtask ?? null;
    const siblings = (target.subtasks ?? []).filter(dot => target.key !== source.key || dot.key !== dotKey);
    const index = siblings.findIndex(dot => dot.key === before);
    const position = index < 0 ? siblings.length + 1 : index + 1;
    return { step: target.key, before, position: (target.key === source.key && before === dotKey) ? initialPosition : position };
  }
  return <>
    <WorkflowActionButton icon="move" draggable={!disabled} disabled={disabled} className="workflow-dot-move-handle"
      label={"점 업무 이동 · " + title} aria-expanded={open} tooltip="끌어서 이동 · 눌러서 위치 선택"
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      onKeyDown={event => {
        if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const to = initialPosition + (event.key === "ArrowUp" ? -1 : 1);
        if (!event.repeat && to >= 1 && to <= (source.subtasks?.length ?? 0)) controls.move(dotKey, source.key, to);
      }}
      onDragStart={event => {
        if (touch.current) { event.preventDefault(); return; }
        setOpen(false); controls.start(dotKey, event);
      }} onDragEnd={controls.end}
      onPointerDown={event => {
        skipClick.current = false;
        if (!event.isPrimary || event.button !== 0 || event.pointerType === "mouse") return;
        touch.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moving: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const contact = touch.current;
        if (!contact || contact.id !== event.pointerId) return;
        if (!contact.moving && Math.hypot(event.clientX-contact.x,event.clientY-contact.y) < 7) return;
        contact.moving = true;
        setOpen(false);
        const target = hit(event.currentTarget,event.clientX,event.clientY);
        controls.mark(target?.step ?? null,target?.before ?? null);
      }}
      onPointerUp={event => {
        const contact = touch.current;
        if (!contact || contact.id !== event.pointerId) return;
        touch.current = null;
        if (!contact.moving) return;
        skipClick.current = true;
        const target = hit(event.currentTarget,event.clientX,event.clientY);
        if (target) controls.move(dotKey,target.step,target.position);
        controls.end();
      }}
      onLostPointerCapture={() => { if (touch.current?.moving) controls.end(); touch.current = null; }}
      onClick={() => {
        if (skipClick.current) { skipClick.current = false; return; }
        setStage(source.key); setPosition(initialPosition); setOpen(!open); }} />
    {open && <fieldset className="workflow-dot-move-fields" disabled={disabled}>
      <label>이동할 단계<select aria-label="이동할 단계" value={stage} onChange={event => {
        const selected = available.find(step => step.key === event.target.value);
        if (!selected) return;
        setStage(selected.key);
        setPosition(selected.key === source.key ? initialPosition : (selected.subtasks?.length ?? 0) + 1);
      }}>{available.map(step => <option key={step.key} value={step.key}>{steps.indexOf(step) + 1}단계 · {step.title}</option>)}</select></label>
      <label>이동할 순서<select aria-label="이동할 순서" value={position} onChange={event => setPosition(Number(event.target.value))}>
        {siblings.map((dot, i) => <option key={dot.key} value={i + 1}>{i + 1}번째 · {dot.title} 앞</option>)}
        <option value={siblings.length + 1}>{siblings.length + 1}번째 · 마지막</option>
      </select></label>
      <button type="button" onClick={() => setOpen(false)}>취소</button>
      <button type="button" disabled={!target || stage === source.key && position === initialPosition}
        onClick={() => { setOpen(false); controls.move(dotKey, stage, position); }}>이동 적용</button>
    </fieldset>}
  </>;
}
