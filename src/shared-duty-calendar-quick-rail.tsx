import { useId, useRef, useState, type PointerEvent } from "react";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";

export const calendarTemplateDragType = "application/x-hwasun-calendar-template";

type Props = {
  categories: readonly CalendarQuickCategory[];
  selectedDate: string;
  busy: boolean;
  onChoose: (task: CalendarQuickTask, opener: HTMLButtonElement) => void;
  onDrag: (id: string | null) => void;
  onDragPoint: (x: number, y: number, drop: boolean) => void;
};

export function CalendarQuickRail({ categories, selectedDate, busy, onChoose, onDrag, onDragPoint }: Props) {
  const [shape, setShape] = useState<"all" | "bar" | "dot">("all");
  const hintId = useId();
  const finger = useRef<{ x: number; y: number; id: string; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const groups = categories.map(group => ({
    ...group, tasks: group.tasks.filter(task => shape === "all" || task.shape === shape),
  })).filter(group => group.tasks.length);

  function touchMove(event: PointerEvent<HTMLSpanElement>) {
    const contact = finger.current;
    if (!contact || busy) return;
    if (!contact.moved && Math.hypot(event.clientX - contact.x, event.clientY - contact.y) < 6) return;
    if (!contact.moved) {
      contact.moved = true;
      skipClick.current = true;
      onDrag(contact.id);
    }
    onDragPoint(event.clientX, event.clientY, false);
  }

  return <aside className="shared-calendar-quick-rail" aria-label="자주 쓰는 업무">
    <details open>
      <summary>자주 쓰는 업무</summary>
      <p id={hintId}>날짜에 끌어 놓거나 선택한 날짜에 추가하세요.</p>
      <div className="shared-calendar-quick-filters" role="group" aria-label="자주 쓰는 업무 유형">
        {(["all", "bar", "dot"] as const).map((value, i) => <button type="button" key={value}
          aria-pressed={value === shape} onClick={() => setShape(value)}>{["전체", "띠", "점"][i]}</button>)}
      </div>
      <div className="shared-calendar-quick-groups">
        {groups.map(group => <section key={group.key}>
          <h4>{group.category}</h4>
          <ul>{group.tasks.map(task => <li key={task.id}>
            <button type="button" className="shared-calendar-quick-item" draggable={!busy} disabled={busy}
              data-calendar-quick-task={task.id} data-shape={task.shape}
              aria-label={task.title + " · " + (task.shape === "bar" ? "띠" : "점") + " 일정 · " + selectedDate + "에 추가"}
              aria-describedby={hintId}
              onPointerDownCapture={() => { skipClick.current = false; }}
              onKeyDownCapture={() => { skipClick.current = false; }}
              onClick={event => {
                if (!skipClick.current) onChoose(task, event.currentTarget);
                skipClick.current = false;
              }}
              onDragStart={event => {
                if (busy) { event.preventDefault(); return; }
                event.dataTransfer.setData(calendarTemplateDragType, task.id);
                event.dataTransfer.effectAllowed = "copy";
                onDrag(task.id);
              }} onDragEnd={() => onDrag(null)}>
              <span className="shared-calendar-quick-shape" aria-hidden="true" />
              <span className="shared-calendar-quick-title">{task.title}</span>
              <span className="shared-calendar-quick-grip" aria-hidden="true"
                onPointerDown={event => {
                  if (event.pointerType === "mouse" || busy) return;
                  finger.current = { x: event.clientX, y: event.clientY, id: task.id, moved: false };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={touchMove}
                onPointerUp={event => {
                  if (finger.current?.moved) onDragPoint(event.clientX, event.clientY, true);
                  finger.current = null;
                }}
                onPointerCancel={() => { finger.current = null; skipClick.current = false; onDrag(null); }} />
            </button>
          </li>)}</ul>
        </section>)}
        {!groups.length && <p>표시할 업무가 없습니다.</p>}
      </div>
    </details>
  </aside>;
}
