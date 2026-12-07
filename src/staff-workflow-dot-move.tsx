import { useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { workflowStageSubtaskLimit, type WorkflowStep } from "./staff-workflow-model";

export type DotMoveControls = {
  source: WorkflowStep;
  steps: readonly WorkflowStep[];
  revision: number;
  canEdit: (step: WorkflowStep) => boolean;
  insertBefore?: string | null;
  start: (key: string, event: DragEvent<HTMLElement>) => void;
  mark: (step: string | null, before: string | null) => void;
  end: () => void;
  move: (dotKey: string, target: string, position: number, restoreFocus?: boolean) => void;
};

function destinations(controls: DotMoveControls) {
  return controls.steps.filter(step => controls.canEdit(step) && (step.key === controls.source.key || (step.subtasks?.length ?? 0) < workflowStageSubtaskLimit));
}

export function WorkflowDotLabel({ controls, dotKey, title, disabled, children }: {
  controls?: DotMoveControls; dotKey: string; title: string; disabled: boolean; children: ReactNode;
}) {
  const touch = useRef<{ id: number; revision: number; x: number; y: number; moving: boolean } | null>(null);

  function hit(label: HTMLElement, x: number, y: number) {
    const element = label.ownerDocument.elementFromPoint(x, y);
    if (!controls || !element || !label.closest(".workflow-timeline")?.contains(element)) return;
    const stage = element.closest<HTMLElement>("[data-workflow-step]")?.dataset.workflowStep;
    const target = destinations(controls).find(step => step.key === stage);
    if (!target) return;
    const before = element.closest<HTMLElement>("[data-workflow-subtask]")?.dataset.workflowSubtask ?? null;
    const siblings = (target.subtasks ?? []).filter(dot => target.key !== controls.source.key || dot.key !== dotKey);
    const index = siblings.findIndex(dot => dot.key === before);
    const same = target.key === controls.source.key && before === dotKey;
    return { step: target.key, before, position: same ? null : (index < 0 ? siblings.length : index) + 1 };
  }

  return <div className="workflow-timeline-branch-label" title={title} draggable={!!controls && !disabled}
    onDragStart={event => {
      if (!controls || disabled || touch.current) { event.preventDefault(); return; }
      controls.start(dotKey, event);
    }} onDragEnd={() => controls?.end()}
    onPointerDown={event => {
      if (!controls || disabled || !event.isPrimary || event.button !== 0 || event.pointerType === "mouse") return;
      touch.current = { id: event.pointerId, revision: controls.revision, x: event.clientX, y: event.clientY, moving: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={event => {
      const contact = touch.current;
      if (!controls || !contact || contact.id !== event.pointerId) return;
      if (disabled || controls.revision !== contact.revision) {
        touch.current = null; controls.end(); return;
      }
      if (!contact.moving && Math.hypot(event.clientX - contact.x, event.clientY - contact.y) < 7) return;
      contact.moving = true;
      const target = hit(event.currentTarget, event.clientX, event.clientY);
      controls.mark(target?.step ?? null, target?.before ?? null);
    }} onPointerUp={event => {
      const contact = touch.current;
      if (!controls || !contact || contact.id !== event.pointerId) return;
      touch.current = null;
      if (!contact.moving) return;
      const target = hit(event.currentTarget, event.clientX, event.clientY);
      if (target?.position && !disabled && controls.revision === contact.revision) controls.move(dotKey, target.step, target.position);
      controls.end();
    }} onLostPointerCapture={() => {
      if (touch.current?.moving) controls?.end();
      touch.current = null;
    }}>{children}</div>;
}

export function WorkflowDotMove({ controls, dotKey, disabled, onClose }: {
  controls: DotMoveControls; dotKey: string; disabled: boolean; onClose: () => void;
}) {
  const { source, steps } = controls;
  const [stage, setStage] = useState(source.key);
  const initialPosition = (source.subtasks ?? []).findIndex(dot => dot.key === dotKey) + 1;
  const [position, setPosition] = useState(initialPosition);
  const available = destinations(controls);
  const target = available.find(step => step.key === stage);
  const siblings = (target?.subtasks ?? []).filter(dot => stage !== source.key || dot.key !== dotKey);
  const stageSelect = useRef<HTMLSelectElement>(null);
  useLayoutEffect(() => { stageSelect.current?.focus({ preventScroll: true }); }, []);

  return <fieldset className="workflow-dot-move-fields" aria-label="점 업무 위치 선택" disabled={disabled}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation(); onClose();
    }}>
    <label>이동할 단계<select ref={stageSelect} aria-label="이동할 단계" value={stage} onChange={event => {
      const selected = available.find(step => step.key === event.target.value);
      if (!selected) return;
      setStage(selected.key);
      setPosition(selected.key === source.key ? initialPosition : (selected.subtasks?.length ?? 0) + 1);
    }}>{available.map(step => <option key={step.key} value={step.key}>{steps.indexOf(step) + 1}단계 · {step.title}</option>)}</select></label>
    <label>이동할 순서<select aria-label="이동할 순서" value={position} onChange={event => setPosition(Number(event.target.value))}>
      {siblings.map((dot, i) => <option key={dot.key} value={i + 1}>{i + 1}번째 · {dot.title} 앞</option>)}
      <option value={siblings.length + 1}>{siblings.length + 1}번째 · 마지막</option>
    </select></label>
    <button type="button" onClick={onClose}>취소</button>
    <button type="button" disabled={!target || stage === source.key && position === initialPosition}
      onClick={() => { onClose(); controls.move(dotKey, stage, position, true); }}>이동 적용</button>
  </fieldset>;
}
