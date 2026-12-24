import { useEffect, useId, useRef, useState } from "react";
import { dutyLateDays } from "./shared-duty-calendar-signals";
import { DutyLateBadge, LateCategoryLabel, type LateCategory } from "./duty-late-badge";
import "./calendar-overdue-list.css";

export type CalendarOverdueRow = {
  id: string;
  title: string;
  dueOn: string;
  context: string;
  kind: "bar" | "dot";
  category?: LateCategory;
  joint?: boolean;
  color: string | null;
  locate: () => void;
  open: (button: HTMLButtonElement) => void;
};
type OverdueProps = { items: CalendarOverdueRow[]; scope?: string; today: string; busy: boolean };

export function overdueDays(dueOn: string, today: string) {
  const days = dutyLateDays(dueOn, today);
  return days && days < 14 ? days : null;
}

// The same duty can recur or be rescheduled. Hide only this due date, never the
// original duty or its other occurrences. Only IDs and dates belong in storage.
export function overdueKey(item: Pick<CalendarOverdueRow, "id" | "dueOn">) {
  return item.dueOn + ":" + item.id;
}
export function readDismissals(raw: string | null, today: string) {
  const hidden = new Set<string>();
  if (!raw) return hidden;
  try {
    const entries: unknown = JSON.parse(raw);
    if (Array.isArray(entries)) for (const key of entries) {
      if (typeof key === "string" && key.length > 11 && key[10] === ":" && overdueDays(key.slice(0, 10), today)) {
        hidden.add(key);
      }
    }
  } catch { /* A corrupt preference cannot hide the underlying work. */ }
  return hidden;
}

export function CalendarOverdueList(props: OverdueProps) {
  return <OverduePanel key={props.scope} {...props} />;
}

function OverduePanel({ items, scope, today, busy }: OverdueProps) {
  const storageKey = scope && scope + ":overdue-hidden";
  const [hidden, setHidden] = useState(() => {
    try { return readDismissals(storageKey ? localStorage.getItem(storageKey) : null, today); }
    catch { return new Set<string>(); }
  });
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const [last, setLast] = useState<string>();
  const undo = useRef<HTMLButtonElement>(null);
  const activeRow = useRef<HTMLButtonElement>(null);
  const detailsId = useId();
  useEffect(() => {
    if (!storageKey) return;
    function update(event: StorageEvent) {
      if (event.key !== storageKey && event.key !== null) return;
      setHidden(readDismissals(event.newValue, today));
      setFailed(false);
    }
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, [storageKey, today]);

  const rows = items.flatMap(item => {
    const days = overdueDays(item.dueOn, today);
    return days ? [{ item, days, key: overdueKey(item) }] : [];
  });
  const visible = rows.filter(row => !hidden.has(row.key));
  const removed = rows.find(row => row.key === last && hidden.has(row.key));
  const earlier = rows.filter(row => row.key !== last && hidden.has(row.key));
  if (!rows.length) return null;

  function dismiss(key: string, remove: boolean) {
    const next = new Set([...hidden].filter(value => overdueDays(value.slice(0, 10), today)));
    if (remove) next.add(key);
    else next.delete(key);
    setHidden(next);
    setLast(remove ? key : undefined);
    setExpanded(remove ? undefined : key);
    try {
      if (storageKey) localStorage.setItem(storageKey, JSON.stringify([...next]));
      setFailed(!storageKey);
    } catch { setFailed(true); }
    requestAnimationFrame(() => (remove ? undo : activeRow).current?.focus());
  }

  return <details className="shared-calendar-sidebar-card shared-calendar-overdue-list" open>
    <summary>기한 지난 업무 <span>{visible.length}<span className="visually-hidden">건</span></span></summary>
    {removed && <div className="calendar-overdue-undo">
      <p role="status" data-status-toast="inline">
        <strong>{removed.item.title}</strong>
        <time dateTime={removed.item.dueOn}>{removed.item.dueOn.slice(5).replace("-", ".")} 마감</time>
        {" 업무를 내 목록에서만 제외했습니다."}
      </p>
      <button type="button" ref={undo} onClick={() => dismiss(removed.key, false)}>제외 취소</button>
    </div>}
    {failed && <p role="alert">이 기기에 저장할 수 없어 현재 화면에만 반영했습니다.</p>}
    {visible.length > 0 && <ul className="calendar-overdue-items">
      {visible.map(({ item, days, key }) => {
        const active = expanded === key;
        const kind = item.category === "cooperation" ? "협조 점 업무"
          : (item.category === "shared" ? "공유 " : "") + (item.kind === "bar" ? "띠 업무" : "점 업무");
        const exclude = <button type="button" className="calendar-overdue-dismiss" disabled={busy}
          aria-label={`내 목록에서 제외 · ${item.title} · ${item.dueOn}`}
          aria-description="캘린더의 원본과 담당자, 완료 상태는 유지됩니다."
          title="기한 지난 업무에서만 제외합니다. 캘린더와 담당자는 그대로 유지됩니다."
          onClick={() => dismiss(key, true)}>{active ? "내 목록에서 제외" : "제외"}</button>;
        return <li key={key} data-overdue-key={key} data-expanded={active || undefined}
          onKeyDown={event => {
            if (!active || event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            activeRow.current?.focus();
            setExpanded(undefined);
          }}>
          <button type="button" className="calendar-overdue-row" data-shape={item.kind} aria-expanded={active} ref={active ? activeRow : undefined}
            aria-label={item.title} aria-description={`${kind} · 마감일 ${item.dueOn} · ${days}일 경과`}
            title={item.title + " · 마감일 " + item.dueOn}
            aria-controls={active ? detailsId : undefined} disabled={busy} onClick={() => {
              setExpanded(active ? undefined : key);
              if (!active) item.locate();
            }}>
            <span className="shared-calendar-quick-shape" aria-hidden="true" style={{ backgroundColor: item.color ?? undefined }} />
            <strong>{item.title}</strong>
            <span className="calendar-overdue-meta">
              <time dateTime={item.dueOn}>{active ? "마감일 " + item.dueOn : item.dueOn.slice(5).replace("-", ".")}</time>
              <LateCategoryLabel category={item.category} joint={item.joint} />
              <DutyLateBadge days={days} />
            </span>
          </button>
          {active ? <div id={detailsId} className="calendar-overdue-actions" role="group" aria-label={item.title + " 처리"}>
            {item.context && item.context !== item.title && <p>{item.context}</p>}
            <button type="button" disabled={busy} onClick={event => item.open(event.currentTarget)}>업무 처리하기</button>
            {exclude}
          </div> : exclude}
        </li>;
      })}
    </ul>}
    {earlier.length > 0 && <details className="calendar-overdue-excluded">
      <summary>{removed ? "이전 제외" : "제외한 업무"} {earlier.length}건</summary>
      <ul>{earlier.map(({ item, key }) => <li key={key}>
        <span>{item.title}<time dateTime={item.dueOn}>마감일 {item.dueOn}</time></span>
        <button type="button" aria-label={`내 목록에 복원 · ${item.title} · ${item.dueOn}`}
          onClick={() => dismiss(key, false)}>복원</button>
      </li>)}</ul>
    </details>}
  </details>;
}
