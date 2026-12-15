import { useId, useState, type ReactNode } from "react";
import { DutyRecurrenceFields, dutyRepeatLabels } from "./shared-duty-calendar-settings";
import { DutyBudgetAmount } from "./shared-duty-budget-amount";
import { dutyBandPalette, dutyBandScopeForTeam } from "./shared-duty-calendar-colors";
import { SharedDutyDateFields } from "./shared-duty-date-picker";
import { dutyDateSummary } from "./shared-duty-editor";
import type { DutyMetadata } from "./shared-duty-metadata";
import { opsDate } from "./operations-model";
import { defaultDutyTimes, isDutyBandScope, validSharedDutyColor, type DutyBandScope, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";

type MetadataFieldProps = { value: DutyMetadata; onChange: (value: DutyMetadata) => void };
export function DutyExpenditureField({ value, onChange }: { value: boolean | null; onChange: (value: boolean) => void }) {
  const name = useId();
  return <fieldset className="duty-editor-choices">
    <legend>지출 여부</legend>
    <label><input type="radio" name={name} checked={value === true} onChange={() => onChange(true)} />지출 있음</label>
    <label><input type="radio" name={name} checked={value === false} onChange={() => onChange(false)} />지출 없음</label>
  </fieldset>;
}

export function DutyBudgetFields({value,onChange,expenditureLocked = false}: MetadataFieldProps & { expenditureLocked?: boolean }) {
  const sourceHint = useId();
  return <>
    <label>지출 여부<select disabled={expenditureLocked} value={value.expenditure === null ? "" : String(value.expenditure)} onChange={event => {
      const expenditure = event.target.value === "" ? null : event.target.value === "true";
      onChange(expenditure === true ? {...value,expenditure} : {...value,expenditure,budgetSource:null,paymentMethod:null,amount:null});
    }}><option value="">미입력</option><option value="false">무지출</option><option value="true">지출 있음</option></select></label>
    {expenditureLocked && <small>구매·지출 원장과 연결된 업무입니다. 계획 예산과 결제 방식은 수정할 수 있습니다.</small>}
    {value.expenditure === true && <>
      <label>예산 출처<select aria-describedby={sourceHint} value={value.budgetSource ?? ""} onChange={event => onChange({...value,budgetSource:(event.target.value || null) as DutyMetadata["budgetSource"]})}>
        <option value="">미정</option><option>교육청</option><option>지자체</option></select></label>
      <small id={sourceHint}>교육청 예산과 지자체 예산으로 따로 결제했다면 출처별로 점 업무(DOT)를 하나씩 두고 각 결제의 증빙을 연결하세요.</small>
      <label>결제 방식<select value={value.paymentMethod ?? ""} onChange={event => onChange({...value,paymentMethod:(event.target.value || null) as DutyMetadata["paymentMethod"]})}>
        <option value="">미정</option><option>카드</option><option>계좌이체</option></select></label>
      <DutyBudgetAmount amount={value.amount} onChange={amount => onChange({ ...value, amount })} />
    </>}
  </>;
}
export function DutyOwnerField({ value, team, onChange, preference }: {
  value?: DutyBandScope | null;
  team?: string | null;
  onChange: (value: DutyBandScope) => void;
  preference?: { initial: DutyBandScope; remember: boolean; onRemember: (remember: boolean) => void };
}) {
  const name = useId();
  const isTeam = !!value && value !== "personal";
  const [lastTeam, setLastTeam] = useState(isTeam ? value : dutyBandScopeForTeam(team) ?? "institution");
  return <div className="duty-owner">
    <fieldset className="duty-editor-choices duty-owner-mode" aria-describedby={name + "-hint"}>
      <legend>주관</legend>
      <label><input type="radio" name={name} checked={value === "personal"} onChange={() => onChange("personal")} />내 업무</label>
      <label><input type="radio" name={name} checked={isTeam} onChange={() => onChange(lastTeam)} />팀 업무</label>
    </fieldset>
    {isTeam && <fieldset className="duty-editor-choices duty-owner-team">
      <legend>주관 팀</legend>
      {(["administration", "education", "institution"] as const).map(scope => <label key={scope}>
        <input type="radio" name={name + "-team"} checked={value === scope}
          onClick={() => { if (value === scope) onChange(scope); }}
          onChange={() => { setLastTeam(scope); onChange(scope); }} />
        <span className="duty-owner-swatch" aria-hidden="true" style={{ backgroundColor: dutyBandPalette[scope].color }} />
        {dutyBandPalette[scope].label}
      </label>)}
    </fieldset>}
    <small id={name + "-hint"}>공유 범위는 ‘담당·협조·공유’에서 따로 정합니다.</small>
    {preference && (value === preference.initial
      ? <small>이 브라우저의 기본값 · {dutyBandPalette[preference.initial].label}</small>
      : <label className="duty-owner-remember"><input type="checkbox" checked={preference.remember}
          onChange={event => preference.onRemember(event.currentTarget.checked)} />
        이 브라우저에서 새 업무 기본값으로 사용</label>)}
  </div>;
}
export function DutyNotesField({value,onChange,children}: MetadataFieldProps & {children?:ReactNode}) {
  return <><label>업무 메모<textarea rows={4} maxLength={2000} value={value.memo}
    onChange={event => onChange({...value,memo:event.target.value})} /></label>{children}</>;
}
export function calendarSummary(calendar: SharedDutyCalendarSettings, dueOn: string | null, allowTimes = true) {
  const {startTime, endTime} = calendar;
  const times = startTime && endTime ? startTime + "–" + endTime : startTime ? "시작 " + startTime
    : endTime ? (dueOn ? "마감 " : "종료 ") + endTime : "시간 없음";
  return [allowTimes && (calendar.startOn || dueOn) ? times : dutyDateSummary(calendar.startOn,dueOn),
    calendar.recurring ? calendar.repeat ? dutyRepeatLabels[calendar.repeat] : "반복" : "반복 안 함"].filter(Boolean).join(" · ");
}
export function DutyScheduleFields({calendar,dueOn,singleDay,onChange,disabled,dueLabel,allowTimes=true,newDuty=false}: {
  calendar: SharedDutyCalendarSettings; dueOn:string|null; singleDay:boolean;
  onChange:(calendar:SharedDutyCalendarSettings,dueOn:string|null)=>void; disabled?:boolean; dueLabel?:string; allowTimes?:boolean; newDuty?:boolean;
}) {
  const dated=!!(calendar.startOn || dueOn);
  const { startTime, endTime } = calendar;
  function setTimes(startTime: string | null, endTime: string | null) {
    onChange({ ...calendar, startTime, endTime }, dueOn);
  }
  return <>
    <SharedDutyDateFields startOn={calendar.startOn} dueOn={dueOn} singleDay={singleDay} dueLabel={dueLabel} disabled={disabled}
      onChange={({startOn,dueOn:end}) => onChange({...calendar,startOn,
        ...(!startOn && !end ? {repeat:undefined,startTime:null,endTime:null} : newDuty && !dated ? defaultDutyTimes : {})},end)} />
    {dated && allowTimes && <fieldset className="duty-editor-times" disabled={disabled}>
      <legend>시간 <small>(선택)</small></legend>
      <label>시작 시간<input type="time" value={startTime ?? ""} onChange={e => setTimes(e.target.value || null, endTime ?? null)} /></label>
      <label>종료 시간<input type="time" value={endTime ?? ""} onChange={e => setTimes(startTime ?? null, e.target.value || null)} /></label>
      <div className="duty-time-presets">
        <button type="button" aria-pressed={startTime === defaultDutyTimes.startTime && endTime === defaultDutyTimes.endTime}
          onClick={() => setTimes(defaultDutyTimes.startTime, defaultDutyTimes.endTime)}>{defaultDutyTimes.startTime}–{defaultDutyTimes.endTime}</button>
        <button type="button" aria-pressed={!startTime && !!endTime}
          onClick={() => setTimes(null, endTime || defaultDutyTimes.endTime)}>{dueOn ? "마감만" : "종료만"}</button>
        <button type="button" aria-pressed={!startTime && !endTime} onClick={() => setTimes(null, null)}>시간 없음</button>
      </div>
      {calendar.startOn && dueOn && calendar.startOn < dueOn &&
        <small>종료 시간은 마감일({dutyDateSummary(null, dueOn)})에 적용됩니다.</small>}
    </fieldset>}
    <DutyRecurrenceFields value={calendar} dueOn={dueOn} onChange={next => onChange(next,dueOn)} />
  </>;
}

export function calendarSettingsError(calendar: SharedDutyCalendarSettings, dueOn: string | null) {
  if (calendar.startOn && dueOn && calendar.startOn > dueOn) return "시작일은 마감일과 같거나 그보다 앞서야 합니다.";
  if (calendar.startTime && calendar.endTime && calendar.startTime > calendar.endTime && !(calendar.startOn && dueOn && calendar.startOn < dueOn)) return "종료 시간은 시작 시간과 같거나 늦어야 합니다.";
  if (calendar.repeat && (!calendar.recurring || !calendar.startOn && !dueOn)) return "반복 주기를 지정하려면 시작일이나 마감일을 입력해 주세요.";
  if (calendar.startOn && !opsDate(calendar.startOn) || calendar.color !== null && !validSharedDutyColor(calendar.color) ||
      calendar.defaultColor !== undefined && !validSharedDutyColor(calendar.defaultColor) ||
      calendar.bandScope != null && !isDutyBandScope(calendar.bandScope)) {
    return "시작일과 표시 색을 확인해 주세요.";
  }
  return "";
}
