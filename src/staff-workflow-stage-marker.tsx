import { WorkflowActionIcon } from "./workflow-action-button";
import { useRef, useState, type DragEvent, type PointerEvent } from "react";
import type { WorkflowStep } from "./staff-workflow-model";

export function WorkflowStageMarker({ steps, position, canMove, locked, onMove, onPointerDown, onDragStart, onDragEnd }: {
  steps: WorkflowStep[];
  position: number;
  canMove: boolean;
  locked: boolean;
  onMove: (target: number) => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const step = steps[position - 1];
  const marker = <><span className="workflow-marker-number">{position}</span>{step.status === "done" && <span className="workflow-marker-check" aria-hidden="true">✓</span>}</>;
  if (!canMove || steps.length === 1) return <span className="workflow-stage-marker" aria-label={position + "단계"}>{marker}</span>;

  function close() {
    setChoosing(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return <div className="workflow-stage-mover" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setChoosing(false);
  }} onKeyDown={event => {
    if (choosing && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }}>
    <button ref={trigger} type="button" className="workflow-stage-marker" disabled={locked}
      draggable={!locked} aria-label={position + "단계 순서 변경 · " + step.title}
      title="끌어서 순서 변경 · 눌러서 단계 번호 선택" aria-expanded={choosing}
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      onClick={() => setChoosing(open => !open)}
      onPointerDown={onPointerDown}
      onDragStart={event => { setChoosing(false); onDragStart(event); }}
      onDragEnd={onDragEnd} onKeyDown={event => {
        if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const target = position + (event.key === "ArrowUp" ? -1 : 1);
        if (target >= 1 && target <= steps.length && !event.repeat) onMove(target);
      }}>{marker}<WorkflowActionIcon icon="move" /></button>
    {choosing && !locked && <label className="workflow-stage-destination">이동할 단계 번호
      <select value={position} ref={node => { node?.focus({ preventScroll: true }); }}
        onChange={event => { close(); onMove(Number(event.currentTarget.value)); }}>
        {steps.map((item, index) => <option key={item.key} value={index + 1}>{index + 1}단계 · {item.title}</option>)}
      </select>
    </label>}
  </div>;
}
