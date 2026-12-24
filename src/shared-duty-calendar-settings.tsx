import { useId, useRef } from "react";
import { dutyPriority } from "./shared-duty-calendar-layout";
import { RepeatOptions } from "./shared-duty-repeat-options";
import type { DutyRepeatRule } from "./shared-duty-repeat-rule";
import { validSharedDutyColor, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";
import { dutyDefaultColor, nextDutyDefaultColor, normalizeRecentDutyColors } from "./shared-duty-calendar-colors";
import "./shared-duty-calendar-settings.css";

const presets = [
  ["빨강", "#be4545"], ["주황", "#bc691a"], ["초록", "#27745d"], ["파랑", "#3f67ab"],
] as const;
export function dutyColorLabel(settings: SharedDutyCalendarSettings) {
  const color = settings.color || settings.defaultColor;
  return color ? presets.find(([,hex]) => hex === color.toLowerCase())?.[0] ?? color : "기본색";
}
export const dutyRepeatLabels = { daily: "매일", weekly: "매주", monthly: "매월" } as const;

export function DutyRepeatField({ value, rule, anchor, onChange }: {
  value: SharedDutyCalendarSettings["repeat"];
  anchor: string;
  rule?: DutyRepeatRule;
  onChange: (next: SharedDutyCalendarSettings["repeat"], rule?:DutyRepeatRule) => void;
}) {
  const hintId = useId();
  return <div className="shared-calendar-repeat-field">
    <label>반복 주기<select value={value ?? ""} aria-describedby={hintId}
      onChange={event => {
        const next=(event.currentTarget.value || undefined) as SharedDutyCalendarSettings["repeat"];
        onChange(next,next && rule?.until ? {until:rule.until} : undefined);
      }}>
      <option value="">반복 표시만</option>
      {Object.entries(dutyRepeatLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <small id={hintId}>{value ? "마감일을 기준으로 하며, 마감일이 없으면 시작일을 사용합니다." : "필요한 날에 직접 추가하거나 자동 반복 주기를 선택하세요."}
      {value === "monthly" && " 같은 날짜가 없는 달은 월말에 표시합니다."}</small>
    {value && <RepeatOptions anchor={anchor} repeat={value} rule={rule} onChange={rule=>onChange(value,rule)}/>}
  </div>;
}

type CalendarFields = {
  value: SharedDutyCalendarSettings;
  onChange: (next: SharedDutyCalendarSettings) => void;
  dueOn?: string | null;
};

export function DutyRecurrenceFields({ value, onChange, dueOn, showSchedule = true, singleDay = false }: CalendarFields & { showSchedule?: boolean; singleDay?: boolean }) {
  const repeatHelp = useId();
  const dated = !!(dueOn || value.startOn);
  const needsDate = showSchedule && value.recurring && !dated;
  return <>
    <label className="shared-calendar-repeat">
      <strong>반복 업무</strong>
      <span className="shared-calendar-switch-state">
        <input type="checkbox" role="switch" aria-label="반복 업무로 표시" aria-describedby={needsDate ? repeatHelp : undefined} checked={value.recurring}
          onChange={event => {
            const recurring = event.currentTarget.checked;
            onChange({ ...value, recurring, repeat: recurring ? value.repeat ?? (singleDay && dated && showSchedule ? "daily" : undefined) : undefined, repeatRule: recurring ? value.repeatRule : undefined });
          }} />
        <small aria-hidden="true">{value.recurring ? "ON" : "OFF"}</small>
      </span>
    </label>
    {needsDate && <small id={repeatHelp} className="shared-calendar-repeat-hint">시작일이나 마감일을 입력하면 반복 주기를 정할 수 있습니다.</small>}
    {showSchedule && value.recurring && dated &&
      <DutyRepeatField value={value.repeat} rule={value.repeatRule} anchor={dueOn || value.startOn || ""}
        onChange={(repeat,repeatRule) => onChange({ ...value, repeat, repeatRule })} />}
  </>;
}

export function SharedDutyCalendarFields({ value, onChange, dueOn, disabled = false, dutyId, recentColors = [], showRecurrence = true, showStart = true }: CalendarFields & {
  disabled?: boolean;
  dutyId?: string;
  recentColors?: readonly string[];
  showRecurrence?: boolean;
  showStart?: boolean;
}) {
  const priorityId = useId();
  const colorHeading = useId();
  const hexHelp = useId();
  const nativePicker = useRef<HTMLInputElement>(null);
  const color = value.color?.toLowerCase() ?? "";
  const base = validSharedDutyColor(value.defaultColor) ? value.defaultColor.toLowerCase() : dutyId ? dutyDefaultColor(dutyId) : null;
  const custom = validSharedDutyColor(color);
  const recent = normalizeRecentDutyColors(recentColors);

  function choose(hex: string) {
    onChange({ ...value, color: hex.toLowerCase() });
  }

  function changeBase() {
    // A new duty has no server ID until save. An explicit choice is stored on the draft.
    const seed = dutyId ?? String(crypto.getRandomValues(new Uint32Array(1))[0]);
    const previous = base ?? dutyDefaultColor(seed);
    onChange({ ...value, defaultColor: nextDutyDefaultColor(seed, previous), color: null });
  }

  function swatch(hex: string, name: string) {
    return <button key={hex} type="button" className="shared-calendar-swatch" aria-label={name} title={name}
      aria-pressed={color === hex} onClick={() => choose(hex)}>
      <span aria-hidden="true" style={{ backgroundColor: hex }} />
    </button>;
  }

  return <fieldset className="shared-calendar-settings" disabled={disabled}>
    <legend>캘린더 표시 설정</legend>
    <div className="shared-calendar-settings-row">
      {showStart && <label>시작일<input type="date" min="1900-01-01" max={dueOn || "2200-12-31"} value={value.startOn ?? ""}
        onChange={event => {
          const startOn = event.currentTarget.value || null;
          onChange({ ...value, startOn, ...(!startOn && !dueOn ? { repeat:undefined, repeatRule:undefined } : {}) });
        }} /></label>}
      <fieldset className="duty-priority-field" aria-describedby={priorityId + "-help"}>
        <legend>중요도</legend>
        <div>{([["high","높음"],["normal","보통"],["low","낮음"]] as const).map(([priority, name]) =>
          <label key={priority}>
            <input type="radio" name={priorityId} value={priority} checked={dutyPriority(value) === priority}
              onChange={() => onChange({...value, priority})} />
            {priority === "high" && <span aria-hidden="true">★</span>}{name}
          </label>)}
        </div>
        <small id={priorityId + "-help"}>높음으로 설정하면 업무 상세에서 대분류 옆에 ‘중요’가 표시됩니다.</small>
      </fieldset>
    </div>
    {showRecurrence && <DutyRecurrenceFields value={value} onChange={onChange} dueOn={dueOn} showSchedule={!dutyId} />}
    <div className="shared-calendar-colors" role="group" aria-labelledby={colorHeading}>
      <strong id={colorHeading}>업무 색상</strong>
      <small>주관 팀을 선택하면 띠와 점에 팀 대표색이 적용됩니다.</small>
      <div className="shared-calendar-defaults">
        <button type="button" className="shared-calendar-default-color" aria-pressed={!color} aria-label="업무 기본색"
          onClick={() => onChange({ ...value, color: null })}>
          <span className="shared-calendar-base-sample" aria-hidden="true" style={base ? { backgroundColor: base } : undefined} />
          업무 기본색
        </button>
        <small className="shared-calendar-base-value">{base ?? "저장 시 자동 배정"}</small>
        <button type="button" className="shared-calendar-change-base" onClick={changeBase}>기본색 변경</button>
      </div>
      <div className="shared-calendar-presets" role="group" aria-label="색상 선택">
        {presets.map(([name, hex]) => swatch(hex, name + " 색상"))}
        <button type="button" className="shared-calendar-swatch shared-calendar-rainbow"
          aria-label="색상 팔레트 열기" title="색상 팔레트 열기" onClick={() => nativePicker.current?.click()}>
          <span aria-hidden="true" />
        </button>
        <input ref={nativePicker} type="color" className="shared-calendar-native-color" aria-label="직접 색상 선택" tabIndex={-1}
          value={custom ? color : base ?? presets[2][1]} onChange={event => choose(event.currentTarget.value)} />
      </div>
      <div className="shared-calendar-code-row">
        <label>색상 코드{custom && <span className="shared-calendar-base-sample" aria-hidden="true" style={{ backgroundColor: color, display: "inline-block", marginLeft: 6 }} />}<input type="text" placeholder={base ?? "#RRGGBB"} autoCapitalize="off" autoComplete="off" spellCheck={false}
          maxLength={7} pattern="#[0-9A-Fa-f]{6}" aria-invalid={!!color && !custom || undefined}
          aria-describedby={color && !custom ? hexHelp : undefined}
          value={color} onChange={event => onChange({ ...value, color: event.currentTarget.value.toLowerCase() || null })} /></label>
        {custom && color !== base && <button type="button" className="shared-calendar-use-base"
          onClick={() => onChange({ ...value, defaultColor: color, color: null })}>선택한 색을 기본색으로</button>}
      </div>
      {!!color && !custom && <small id={hexHelp} className="shared-calendar-color-error"># 뒤에 0–9 또는 A–F 여섯 자리를 입력하세요.</small>}
      {!!recent.length && <div className="shared-calendar-recent" role="group" aria-label="최근 사용한 색">
        <span>최근 사용한 색</span>
        <div>{recent.map(hex => swatch(hex, "최근 색 " + hex))}</div>
      </div>}
    </div>
  </fieldset>;
}
