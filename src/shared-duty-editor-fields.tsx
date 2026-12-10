import { useId, type ReactNode } from "react";
import { DutyRecurrenceFields, dutyRepeatLabels } from "./shared-duty-calendar-settings";
import { DutyBudgetAmount } from "./shared-duty-budget-amount";
import { dutyBandPalette } from "./shared-duty-calendar-colors";
import { SharedDutyDateFields } from "./shared-duty-date-picker";
import { dutyDateSummary } from "./shared-duty-editor";
import type { DutyMetadata } from "./shared-duty-metadata";
import { opsDate } from "./operations-model";
import { dutyBandScopes, isDutyBandScope, validSharedDutyColor, type DutyBandScope, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";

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
export function DutyOwnerField({ value, legacyScope, onChange }: {
  value?: DutyBandScope | null;
  legacyScope?: DutyBandScope;
  onChange: (value: DutyBandScope) => void;
}) {
  const name = useId();
  const selected = value ?? legacyScope;
  return <fieldset className="duty-editor-choices">
    <legend>주관</legend>
    {dutyBandScopes.map(scope => <label key={scope}>
      <input type="radio" name={name} checked={selected === scope}
        onChange={() => onChange(scope)} onClick={() => { if (selected === scope) onChange(scope); }} />
      <span className="duty-owner-swatch" aria-hidden="true" style={{ backgroundColor: dutyBandPalette[scope].color }} />
      {dutyBandPalette[scope].label}
    </label>)}
  </fieldset>;
}
export function DutyNotesField({value,onChange,children}: MetadataFieldProps & {children?:ReactNode}) {
  return <><label>업무 메모<textarea rows={4} maxLength={2000} value={value.memo}
    onChange={event => onChange({...value,memo:event.target.value})} /></label>{children}</>;
}
export function calendarSummary(calendar: SharedDutyCalendarSettings, dueOn: string | null) {
  return [dutyDateSummary(calendar.startOn,dueOn), [calendar.startTime, calendar.endTime].filter(Boolean).join("–"),
    calendar.recurring ? calendar.repeat ? dutyRepeatLabels[calendar.repeat] : "반복" : "반복 안 함"].filter(Boolean).join(" · ");
}
export function DutyScheduleFields({calendar,dueOn,singleDay,onChange,disabled,dueLabel,allowTimes=true}: {
  calendar: SharedDutyCalendarSettings; dueOn:string|null; singleDay:boolean;
  onChange:(calendar:SharedDutyCalendarSettings,dueOn:string|null)=>void; disabled?:boolean; dueLabel?:string; allowTimes?:boolean;
}) {
  const dated=!!(calendar.startOn || dueOn);
  return <>
    <SharedDutyDateFields startOn={calendar.startOn} dueOn={dueOn} singleDay={singleDay} dueLabel={dueLabel} disabled={disabled}
      onChange={({startOn,dueOn:end}) => onChange({...calendar,startOn,
        ...(!startOn && !end ? {repeat:undefined,startTime:null,endTime:null} : {})},end)} />
    {dated && allowTimes && <div className="duty-editor-times">
      <label>시작 시간<input type="time" value={calendar.startTime ?? ""} onChange={e => onChange({...calendar,startTime:e.target.value || null},dueOn)} /></label>
      <label>종료 시간<input type="time" value={calendar.endTime ?? ""} onChange={e => onChange({...calendar,endTime:e.target.value || null},dueOn)} /></label>
    </div>}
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
