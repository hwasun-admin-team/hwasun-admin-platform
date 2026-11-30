import { useId } from "react";
import { validSharedDutyColor, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";
import "./shared-duty-calendar-settings.css";

const colors = [
  ["빨강", "#be4545"], ["주황", "#bc691a"], ["초록", "#27745d"],
  ["청록", "#267c8a"], ["파랑", "#3f67ab"], ["보라", "#7956a0"],
] as const;

export function SharedDutyCalendarFields({ value, onChange, dueOn, disabled = false }: {
  value: SharedDutyCalendarSettings;
  onChange: (next: SharedDutyCalendarSettings) => void;
  dueOn?: string | null;
  disabled?: boolean;
}) {
  const colorHeading = useId();
  const color = value.color?.toLowerCase() ?? "";
  return <fieldset className="shared-calendar-settings" disabled={disabled}>
    <legend>캘린더 표시 설정</legend>
    <div className="shared-calendar-settings-row">
      <label>시작일<input type="date" min="1900-01-01" max={dueOn || "2200-12-31"} value={value.startOn ?? ""}
        onChange={event => onChange({ ...value, startOn: event.currentTarget.value || null })} /></label>
      <label>중요도<select aria-label="중요도" value={value.importance}
        onChange={event => onChange({ ...value, importance: event.currentTarget.value as SharedDutyCalendarSettings["importance"] })}>
        <option value="high">높음</option><option value="normal">보통</option><option value="low">낮음</option>
      </select></label>
    </div>
    <label className="shared-calendar-repeat"><input type="checkbox" checked={value.recurring}
      onChange={event => onChange({ ...value, recurring: event.currentTarget.checked })} />반복 업무로 표시</label>
    <div className="shared-calendar-colors" role="group" aria-labelledby={colorHeading}>
      <strong id={colorHeading}>업무 색상</strong>
      <div className="shared-calendar-presets">
        <button type="button" className="shared-calendar-default-color" aria-pressed={!color}
          onClick={() => onChange({ ...value, color: null })}>기본색</button>
        {colors.map(([name, hex]) => <button key={hex} type="button" className="shared-calendar-swatch"
          aria-label={name + " 색상"} title={name} aria-pressed={color === hex}
          onClick={() => onChange({ ...value, color: hex })}>
          <span aria-hidden="true" style={{ backgroundColor: hex }}>{color === hex ? "✓" : ""}</span>
        </button>)}
      </div>
      <div className="shared-calendar-custom-colors">
        <label>직접 색상 선택<input type="color" aria-label="직접 색상 선택" value={validSharedDutyColor(color) ? color : "#27745d"}
          onChange={event => onChange({ ...value, color: event.currentTarget.value.toLowerCase() })} /></label>
        <label>색상 코드<input type="text" placeholder="#27745d" autoCapitalize="off" autoComplete="off" spellCheck={false}
          maxLength={7} pattern="#[0-9A-Fa-f]{6}" title="# 뒤에 0–9, A–F 여섯 자리를 입력하세요."
          value={color} onChange={event => onChange({ ...value, color: event.currentTarget.value.toLowerCase() || null })} /></label>
      </div>
    </div>
  </fieldset>;
}
