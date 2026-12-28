import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type TouchEvent } from "react";
import { seoulToday } from "./directory-presentation";
import { opsDate } from "./operations-model";
import { calendarWeekStart } from "./staff-duty-calendar-days";
import { dutyDateAdd } from "./staff-duty-progress";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./shared-duty-date-picker.css";

type Dates = { startOn: string | null; dueOn: string | null };
type DateFields = Dates & {
  singleDay: boolean;
  onChange: (dates: Dates) => void;
  acceptRange?: boolean;
  required?: boolean;
  dueLabel?: string;
  disabled?: boolean;
};

const minimum = "1900-01-01";
const maximum = "2200-12-31";
const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const dateText = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
const formatDay = (day: string) => dateText.format(new Date(day + "T00:00:00Z"));
const interval = (a: string, b: string): Dates => a <= b ? { startOn: a, dueOn: b } : { startOn: b, dueOn: a };

function shiftMonth(day: string, amount: number) {
  const month = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  month.setUTCMonth(month.getUTCMonth() + amount);
  const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
  month.setUTCDate(Math.min(last, Number(day.slice(8))));
  return month.toISOString().slice(0, 10);
}

export function SharedDutyDateFields({ startOn, dueOn, singleDay, acceptRange, required, dueLabel = "마감일", disabled, onChange }: DateFields) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = singleDay ? "날짜 선택" : "기간 선택";
  useLayoutEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return <div className="duty-date-fields">
    {(!singleDay || startOn) && <label>시작일<input type="date" min={minimum} max={dueOn || maximum}
      disabled={disabled} value={startOn ?? ""} onChange={event => onChange({ startOn: event.currentTarget.value || null, dueOn })} /></label>}
    <label className="duty-registration-due">{dueLabel}<input type="date" min={startOn || minimum} max={maximum}
      required={required} disabled={disabled} value={dueOn ?? ""}
      onChange={event => onChange({ startOn, dueOn: event.currentTarget.value || null })} /></label>
    <button type="button" ref={trigger} className="duty-date-picker-trigger" disabled={disabled}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><WorkflowActionIcon icon="calendar" />{title}</button>
    {open && !disabled && <DateCalendar acceptRange={acceptRange} startOn={startOn} dueOn={dueOn} singleDay={singleDay}
      onCancel={close} onApply={dates => { onChange(dates); close(); }} />}
  </div>;
}

export function DateCalendar({ startOn, dueOn, singleDay: dot, acceptRange = false, academic = false, startPeriod = false, onCancel, onApply }: Dates & {
  singleDay: boolean; acceptRange?: boolean; academic?: boolean; startPeriod?: boolean; onCancel: () => void; onApply: (dates: Dates) => void;
}) {
  const lastDay = academic ? "2100-12-31" : maximum;
  const today = academic ? seoulToday() : "";
  const firstAnchor = academic && startPeriod && startOn === dueOn ? startOn : null;
  const [dotMode, setDotMode] = useState<"day" | "period" | "undated">(firstAnchor || (startOn && dueOn && startOn !== dueOn) ? "period" : "day");
  const singleDay = dot && dotMode === "day";
  const [cursor, setCursor] = useState(() => {
    const initial = (!singleDay && startOn) || dueOn || startOn || seoulToday();
    return initial < minimum ? minimum : initial > lastDay ? lastDay : initial;
  });
  const month = cursor.slice(0, 7);
  const first = calendarWeekStart(month + "-01");
  const [draft, setDraft] = useState<Dates>({ startOn, dueOn });
  const [anchor, setAnchor] = useState<string | null>(firstAnchor);
  const [preview, setPreview] = useState<Dates | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; start: string; end: string } | null>(null);
  const footerTap = useRef<{ button: HTMLButtonElement; x: number; y: number } | null>(null);
  const focusDay = useRef(true);
  const instructions = useId();
  const title = dot ? "날짜 선택" : "기간 선택";
  const selected = preview ?? draft;
  useLayoutEffect(() => {
    if (!focusDay.current) return;
    const focus = () => {
      focusDay.current = false;
      grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus({ preventScroll: !academic });
    };
    // A keyboard month change can remove the focused day before the next keypress.
    if (academic) { focus(); return; }
    const frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [cursor, academic]);

  function move(day: string, focus: boolean) {
    if (!opsDate(day) || day > lastDay) return;
    focusDay.current = focus;
    setCursor(day);
    // Browsing another month moves focus only. Never imply a new end date.
    setPreview(null);
  }

  function chooseAcademicDay(day: string) {
    setDotMode("day");
    setDraft({ startOn: null, dueOn: day });
    setAnchor(null);
    focusDay.current = false;
    setCursor(day);
    setPreview(null);
  }

  function choose(day: string) {
    if (acceptRange && !dot && !academic && anchor) {
      onApply(interval(anchor, day));
      return;
    }
    if (singleDay) {
      setDraft({ startOn: null, dueOn: day });
    } else {
      setDraft(interval(anchor ?? day, day));
      setAnchor(anchor ? null : day);
    }
    setPreview(null);
    focusDay.current = true;
    setCursor(day);
  }

  function keyDay(event: KeyboardEvent<HTMLButtonElement>, day: string) {
    let next: string;
    switch (event.key) {
      case "ArrowLeft": next = dutyDateAdd(day, -1); break;
      case "ArrowRight": next = dutyDateAdd(day, 1); break;
      case "ArrowUp": next = dutyDateAdd(day, -7); break;
      case "ArrowDown": next = dutyDateAdd(day, 7); break;
      case "Home": next = calendarWeekStart(day); break;
      case "End": next = dutyDateAdd(calendarWeekStart(day), 6); break;
      case "PageUp": next = shiftMonth(day, event.shiftKey ? -12 : -1); break;
      case "PageDown": next = shiftMonth(day, event.shiftKey ? 12 : 1); break;
      default: return;
    }
    event.preventDefault();
    move(next < minimum ? minimum : next > lastDay ? lastDay : next, true);
  }

  function hitDay(element: Element | null) {
    const button = element?.closest<HTMLButtonElement>("button[data-picker-day]");
    return button && !button.disabled && grid.current?.contains(button) ? button.dataset.pickerDay : undefined;
  }
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    const day = hitDay(event.target as Element);
    if (!event.isPrimary || event.button !== 0 || !day) return;
    drag.current = { id: event.pointerId, start: day, end: day };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const day = hitDay(document.elementFromPoint(event.clientX, event.clientY));
    const current = drag.current;
    if (!day) return;
    if (current?.id === event.pointerId) {
      if (current.end === day) return;
      current.end = day;
      if (!singleDay || academic) setPreview(interval(current.start, day));
    } else if (anchor && !current) {
      setPreview(interval(anchor, day));
    }
  }
  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current?.id !== event.pointerId) return;
    const day = hitDay(document.elementFromPoint(event.clientX, event.clientY));
    drag.current = null;
    setPreview(null);
    if (!day) return;
    if ((singleDay && !academic) || current.start === day) { choose(day); return; }
    if (academic) setDotMode("period");
    setDraft(interval(current.start, day));
    setAnchor(null);
    focusDay.current = true;
    setCursor(day);
  }
  // Chromium can suppress the next synthesized click after a touch drag. Resolve a
  // stationary footer tap directly and suppress its compatibility click.
  function startFooterTap(event: TouchEvent<HTMLDivElement>) {
    const button = (event.target as HTMLElement).closest("button");
    const touch = event.touches[0];
    footerTap.current = event.touches.length === 1 && button && !button.disabled
      ? { button, x: touch.clientX, y: touch.clientY } : null;
  }
  function trackFooterTap(event: TouchEvent<HTMLDivElement>) {
    const tap = footerTap.current, touch = event.changedTouches[0];
    if (tap && Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y) > 12) footerTap.current = null;
  }
  function finishFooterTap(event: TouchEvent<HTMLDivElement>) {
    trackFooterTap(event);
    const tap = footerTap.current, touch = event.changedTouches[0];
    footerTap.current = null;
    if (!tap || event.touches.length || !tap.button.contains(document.elementFromPoint(touch.clientX, touch.clientY))) return;
    event.preventDefault();
    tap.button.click();
  }
  const needsEnd = academic && !singleDay && (!draft.startOn || draft.startOn === draft.dueOn);
  const canApply = !needsEnd
    && !!(draft.startOn || draft.dueOn) && (!draft.startOn || opsDate(draft.startOn))
    && (!draft.dueOn || opsDate(draft.dueOn)) && (!draft.startOn || !draft.dueOn || draft.startOn <= draft.dueOn);
  const summary = draft.startOn && draft.dueOn && draft.startOn !== draft.dueOn
    ? formatDay(draft.startOn) + " – " + formatDay(draft.dueOn) + (academic ? "" : " (마감일 포함)")
    : draft.dueOn || draft.startOn ? formatDay((draft.dueOn ?? draft.startOn)!) : "선택한 날짜 없음";
  return <CalendarDrawerShell centered title={title} onClose={onCancel}>
    <div className="duty-date-calendar" data-academic-picker={academic || undefined}>
      {academic && <div className="academic-picker-choices">
        <div role="group" aria-label="일정 길이">
          <button type="button" aria-pressed={singleDay} onClick={() => chooseAcademicDay(draft.startOn || draft.dueOn || cursor)}>하루</button>
          <button type="button" aria-pressed={!singleDay} onClick={() => setDotMode("period")}>기간</button>
        </div>
        <button type="button" onClick={() => chooseAcademicDay(today)}>오늘</button>
        <button type="button" onClick={() => chooseAcademicDay(dutyDateAdd(today, 1))}>내일</button>
      </div>}
      {dot && !academic && <label className="duty-date-mode">점 업무 일정<select value={dotMode}
        onChange={event => {
          const next = event.currentTarget.value as typeof dotMode;
          setDotMode(next); setAnchor(null); setPreview(null);
          if (next === "day" && (draft.dueOn || draft.startOn)) setDraft({ startOn: null, dueOn: draft.dueOn ?? draft.startOn });
        }}><option value="day">하루</option><option value="period">기간</option><option value="undated">날짜 미정</option></select></label>}
      {dotMode !== "undated" && <><p id={instructions}>{academic
        ? singleDay ? "하루를 누르거나 기간을 끌어 선택하세요." : anchor ? "마지막 날을 선택하세요." : "첫날과 끝날을 누르거나 끌어 선택하세요."
        : acceptRange && !dot ? anchor ? "마감일을 누르면 기간이 초안에 반영됩니다. 하루만 등록하려면 적용을 누르세요." : "시작일과 마감일을 누르면 초안에 반영됩니다. 끌어서 선택한 뒤 적용할 수도 있습니다."
        : singleDay ? "날짜를 선택하세요." : anchor ? "마감일을 선택하세요. 하루 일정은 바로 적용할 수 있습니다." : "시작일과 마감일을 차례로 누르거나 두 날짜 사이를 끌어 선택하세요."}</p>
      <div className="duty-date-month-nav">
        <button type="button" aria-label="이전 달" disabled={month <= minimum.slice(0, 7)} onClick={() => move(shiftMonth(cursor, -1), false)}>‹</button>
        <strong aria-live="polite">{Number(month.slice(0, 4))}년 {Number(month.slice(5))}월</strong>
        <button type="button" aria-label="다음 달" disabled={month >= lastDay.slice(0, 7)} onClick={() => move(shiftMonth(cursor, 1), false)}>›</button>
      </div>
      <div className="duty-date-weekdays" aria-hidden="true">{weekdays.map(label => <span key={label}>{label}</span>)}</div>
      <div ref={grid} role="group" aria-label="날짜" aria-describedby={instructions} className="duty-date-days"
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd}
        onPointerCancel={() => { drag.current = null; setPreview(null); }} onPointerLeave={() => { if (!drag.current) setPreview(null); }}>
        {Array.from({ length: 42 }, (_, index) => {
          const day = dutyDateAdd(first, index);
          const endpoint = day === selected.startOn || day === selected.dueOn;
          const inside = endpoint || !!(selected.startOn && selected.dueOn && day >= selected.startOn && day <= selected.dueOn);
          return <button key={day} type="button" data-picker-day={day} aria-label={formatDay(day) + " " + weekdays[index % 7] + "요일"} aria-pressed={inside}
            tabIndex={cursor === day ? 0 : -1} disabled={!opsDate(day) || day > lastDay} data-outside={day.slice(0, 7) !== month || undefined}
            aria-current={day === today ? "date" : undefined}
            data-endpoint={endpoint || undefined} onKeyDown={event => keyDay(event, day)}
            onClick={event => { if (!event.detail) choose(day); }}>{Number(day.slice(8))}</button>;
        })}
      </div>
      <p className="duty-date-summary" aria-live="polite">{needsEnd && !anchor ? "기간의 첫날을 선택하세요." : summary}</p></>}
      {!academic && <small className="duty-date-limits">선택 가능 범위 1900년 – 2200년</small>}
      <div className="duty-date-actions" onTouchStart={startFooterTap} onTouchMove={trackFooterTap} onTouchEnd={finishFooterTap}
        onTouchCancel={() => { footerTap.current = null; }}><button type="button" onClick={onCancel}>취소</button>
        <button type="button" className="shared-duty-primary" disabled={dotMode !== "undated" && !canApply}
          onClick={() => onApply(dotMode === "undated" ? { startOn: null, dueOn: null } : draft)}>적용</button></div>
    </div>
  </CalendarDrawerShell>;
}
