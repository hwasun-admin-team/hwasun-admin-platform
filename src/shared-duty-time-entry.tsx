import { useId, useLayoutEffect, useRef, useState } from "react";
import { opsDate } from "./operations-model";
import { dutyDateAdd } from "./staff-duty-progress";
import { defaultDutyTimes, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";
import "./shared-duty-time-entry.css";

/** Accept HMM, HHMM, H:MM or HH:MM. The stored time is always 24-hour HH:MM. */
export function parseDutyTime(text: string) {
  const parts = /^([01]?\d|2[0-3]):?([0-5]\d)$/.exec(text);
  return parts ? parts[1].padStart(2, "0") + ":" + parts[2] : null;
}

function draftTime(text: string) {
  return text === "" ? null : parseDutyTime(text) ?? text;
}

const digits = (n: number) => String(n).padStart(2, "0");
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const clock = (n: number) => digits(Math.floor(n / 60)) + ":" + digits(n % 60);

export function stepDutyTime(text: string, direction: 1 | -1) {
  const time = parseDutyTime(text);
  if (!time) return null;
  const next = minutes(time) + direction * 5;
  // Never move across midnight or round an existing off-grid time.
  return next < 0 || next >= 1440 ? time : clock(next);
}

export function dutyDurationEnd(start: string | null | undefined, duration: number) {
  const time = parseDutyTime(start ?? "");
  if (!time || !Number.isInteger(duration) || duration <= 0 || duration >= 1440) return null;
  const total = minutes(time) + duration;
  return { end: clock(total % 1440), tomorrow: total >= 1440 };
}

type Props = {
  label: string;
  hint: string;
  value?: string | null;
  onChange: (time: string | null) => void;
  openPicker: () => void;
};

export function DutyTimeInput({ label, hint, value, onChange, openPicker }: Props) {
  // Keep the digits under the caret until blur. In particular "133" can still
  // become "1330". Invalid text stays in the draft and blocks Apply and Save.
  const [typing, setTyping] = useState<string>();
  const current = typing !== undefined && draftTime(typing) === value ? typing : value ?? "";
  return <label>{label}
    <input type="text" inputMode="numeric" autoComplete="off" placeholder="시:분"
      aria-describedby={hint} aria-keyshortcuts="ArrowUp ArrowDown Alt+ArrowDown"
      aria-invalid={current !== "" && !parseDutyTime(current) || undefined}
      value={current} onFocus={event => event.currentTarget.select()} onBlur={() => setTyping(undefined)}
      onChange={event => {
        const text = event.currentTarget.value;
        setTyping(text);
        onChange(draftTime(text));
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.altKey) {
          if (event.key === "ArrowDown") { event.preventDefault(); openPicker(); }
          return;
        }
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        const next = stepDutyTime(current, event.key === "ArrowUp" ? 1 : -1);
        if (!next) return;
        event.preventDefault();
        setTyping(undefined);
        onChange(next);
      }} />
  </label>;
}

const hours = Array.from({length: 24}, (_, i) => digits(i));
const durations = [[30, "30분"], [60, "1시간"], [90, "90분"], [120, "2시간"]] as const;
const labels = { start: "시작", end: "종료" };
type Side = keyof typeof labels;

function TimePicker({ side, id, value, change, close }: {
  side: Side; id: string; value?: string | null;
  change: (time: string) => void; close: () => void;
}) {
  const first = useRef<HTMLSelectElement>(null);
  useLayoutEffect(() => { first.current?.focus(); }, [side]);
  const label = labels[side];
  const time = parseDutyTime(value ?? "");
  const hour = time?.slice(0, 2), minute = time?.slice(3);
  const options = Array.from({ length: 12 }, (_, i) => digits(5 * i));
  if (minute && !options.includes(minute)) options.push(minute);
  const before = time && stepDutyTime(time, -1), after = time && stepDutyTime(time, 1);
  return <div id={id} className="duty-time-picker" role="group" aria-label={label + " 시각 조정"}
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    }}>
    <div><strong>{label} 시각</strong>
      <button type="button" onClick={close} aria-label={label + " 시각 선택 닫기"}>닫기</button>
    </div>
    <div>
      <button type="button" aria-label={label + " 5분 앞당기기"} disabled={!before || before === time}
        onClick={() => before && change(before)}>−5분</button>
      <select ref={first} aria-label={label + " 시"} value={hour ?? ""}
        onChange={event => change(event.currentTarget.value + ":" + (minute ?? "00"))}>
        {!hour && <option value="" disabled>시</option>}
        {hours.map(h => <option key={h} value={h}>{h}시</option>)}
      </select>
      <select aria-label={label + " 분"} value={minute ?? ""} disabled={!hour}
        onChange={event => change(hour + ":" + event.currentTarget.value)}>
        {!minute && <option value="" disabled>분</option>}
        {options.sort().map(m => <option key={m} value={m}>{m}분</option>)}
      </select>
      <button type="button" aria-label={label + " 5분 늦추기"} disabled={!after || after === time}
        onClick={() => after && change(after)}>+5분</button>
    </div>
  </div>;
}

type TimeFieldsProps = {
  calendar: SharedDutyCalendarSettings;
  dueOn: string | null;
  disabled?: boolean;
  onChange: (calendar: SharedDutyCalendarSettings, dueOn: string | null) => void;
};

export function DutyTimeFields({ calendar, dueOn, disabled, onChange }: TimeFieldsProps) {
  const hint = useId(), pickerId = useId();
  const { startTime, endTime, startOn } = calendar;
  const date = startOn || dueOn;
  const acrossDays = !!(startOn && dueOn && startOn !== dueOn);
  const [picker, setPicker] = useState<Side>();
  const [overnight, setOvernight] = useState<string>();
  const startButton = useRef<HTMLButtonElement>(null), endButton = useRef<HTMLButtonElement>(null);
  const button = (side: Side) => side === "start" ? startButton : endButton;
  useLayoutEffect(() => {
    setOvernight(undefined);
    setPicker(undefined);
  }, [startOn, dueOn, calendar.recurring]);
  function setTimes(startTime: string | null, endTime: string | null, keepPicker = false) {
    if (!keepPicker) setPicker(undefined);
    setOvernight(undefined);
    onChange({ ...calendar, startTime, endTime }, dueOn);
  }
  function change(side: Side, time: string | null) {
    if (side === "start") setTimes(time, endTime ?? null, true);
    else setTimes(startTime ?? null, time, true);
  }
  function close() {
    if (picker) button(picker).current?.focus({ preventScroll: true });
    setPicker(undefined);
  }
  const nextDay = overnight && date && opsDate(date) && date < "2200-12-31" && !calendar.recurring
    ? dutyDateAdd(date, 1) : null;
  return <fieldset className="duty-editor-times" disabled={disabled}
    onFocus={event => { if (event.target.tagName === "INPUT") setPicker(undefined); }}>
    <legend>시간 <small>(선택)</small></legend>
    {(["start", "end"] as const).map(side => <DutyTimeInput key={side} label={labels[side] + " 시간"} hint={hint}
      value={side === "start" ? startTime : endTime} onChange={time => change(side, time)} openPicker={() => setPicker(side)} />)}
    {(["start", "end"] as const).map(side =>
      <button key={side + "-clock"} ref={button(side)} type="button" className="duty-time-clock" data-side={side}
        aria-label={labels[side] + " 시각 선택"} aria-expanded={picker === side} aria-controls={picker === side ? pickerId : undefined}
        title={labels[side] + " 시각 선택"} onClick={() => setPicker(picker === side ? undefined : side)}>
        <svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="10" cy="10" r="8"/><path d="M10 5.5V10l3.5 2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>)}
    {picker && <TimePicker side={picker} id={pickerId} value={picker === "start" ? startTime : endTime}
      change={time => change(picker, time)} close={close} />}
    <small id={hint} className="duty-time-hint">
      <span>930 → 09:30</span><span className="duty-time-arrows">↑ ↓ 5분씩 조정</span>
    </small>
    {!acrossDays && <div className="duty-time-length" role="group" aria-label="소요 시간">
      <span>소요 시간</span>
      {durations.map(([duration, label]) => {
        const result = dutyDurationEnd(startTime, duration);
        return <button key={duration} type="button" disabled={!result}
          aria-description={result ? (result.tomorrow ? "다음 날 " : "") + result.end + " 종료" : "시작 시간을 먼저 설정하세요."}
          aria-pressed={!!result && !result.tomorrow && result.end === endTime}
          onClick={() => {
            if (!result || !startTime) return;
            if (result.tomorrow) {
              setPicker(undefined);
              setOvernight(result.end);
            } else setTimes(startTime, result.end);
          }}>{label}</button>;
      })}
    </div>}
    {overnight && !acrossDays && <div className="duty-time-overnight">
      <span role="status" data-status-toast="inline">다음 날 {overnight}에 끝납니다. {nextDay ? "마감일도 변경할까요?" : "날짜와 종료 시간을 직접 지정해 주세요."}</span>
      {nextDay && <button type="button" onClick={() => {
        endButton.current?.focus({ preventScroll: true });
        setOvernight(undefined);
        onChange({ ...calendar, startOn: date, endTime: overnight }, nextDay);
      }}>다음 날 {overnight} 종료</button>}
      <button type="button" onClick={() => { setOvernight(undefined); startButton.current?.focus(); }}>기존 시간 유지</button>
    </div>}
    <div className="duty-time-presets">
      <button type="button" aria-pressed={startTime === defaultDutyTimes.startTime && endTime === defaultDutyTimes.endTime}
        onClick={() => setTimes(defaultDutyTimes.startTime, defaultDutyTimes.endTime)}>{defaultDutyTimes.startTime}–{defaultDutyTimes.endTime}</button>
      <button type="button" aria-pressed={!startTime && !!endTime}
        onClick={() => setTimes(null, endTime || defaultDutyTimes.endTime)}>{dueOn ? "마감만" : "종료만"}</button>
      <button type="button" aria-pressed={!startTime && !endTime} onClick={() => setTimes(null, null)}>시간 없음</button>
    </div>
    {acrossDays && <small>종료 시간은 마감일({dueOn})에 적용됩니다.</small>}
  </fieldset>;
}
