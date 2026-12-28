import { useId, useState, type ReactNode } from "react";
import { DutyRecurrenceFields } from "./shared-duty-calendar-settings";
import { repeatRuleError, repeatLabel } from "./shared-duty-repeat-rule";
import { DutyBudgetAmount } from "./shared-duty-budget-amount";
import { dutyBandPalette, dutyBandScopeForTeam } from "./shared-duty-calendar-colors";
import { SharedDutyDateFields } from "./shared-duty-date-picker";
import { DutyTimeFields, parseDutyTime } from "./shared-duty-time-entry";
import { dutyDateSummary } from "./shared-duty-editor";
import { withDutyExpenditure, type DutyMetadata } from "./shared-duty-metadata";
import { opsDate } from "./operations-model";
import { defaultDutyTimes, isDutyBandScope, validSharedDutyColor, type DutyBandScope, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";

type MetadataFieldProps = { value: DutyMetadata; onChange: (value: DutyMetadata) => void };
export function DutyExpenditureField({ value, onChange }: MetadataFieldProps) {
  const name = useId();
  return <>
    <fieldset className="duty-editor-choices">
      <legend>지출 여부</legend>
      <label><input type="radio" name={name} checked={value.expenditure === true}
        onChange={() => onChange(withDutyExpenditure(value, true))} />지출 있음</label>
      <label><input type="radio" name={name} checked={value.expenditure === false}
        onChange={() => onChange(withDutyExpenditure(value, false))} />지출 없음</label>
    </fieldset>
    {value.expenditure === true && <DutyBudgetAmount label="지출 예정 금액(원, 선택)" amount={value.amount}
      onChange={amount => onChange({ ...value, amount })} />}
  </>;
}

export function DutyBudgetFields({value,onChange,expenditureLocked = false}: MetadataFieldProps & { expenditureLocked?: boolean }) {
  const sourceHint = useId();
  return <>
    <label>지출 여부<select disabled={expenditureLocked} value={value.expenditure === null ? "" : String(value.expenditure)} onChange={event => {
      const expenditure = event.target.value === "" ? null : event.target.value === "true";
      onChange(withDutyExpenditure(value, expenditure));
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
  const standard = startTime === defaultDutyTimes.startTime && endTime === defaultDutyTimes.endTime;
  const times = startTime && endTime ? (standard ? "기본 시간 " : "") + startTime + "–" + endTime : startTime ? "시작 " + startTime
    : endTime ? (dueOn ? "마감 " : "종료 ") + endTime : "시간 없음";
  return [allowTimes && (calendar.startOn || dueOn) ? times : dutyDateSummary(calendar.startOn,dueOn),
    calendar.recurring ? calendar.repeat ? repeatLabel(calendar,dueOn ?? calendar.startOn) : "반복" : "반복 안 함"].filter(Boolean).join(" · ");
}
// A DOT's repeating schedule is anchored to its first occurrence. If the user
// selects a range, convert it into first date + inclusive cutoff, not an
// interval with only two endpoint DOTs followed by unlimited repeats.
export function repeatingDotDates<T extends {startOn:string|null; repeat?:string; repeatRule?:{until?:string}}>(
  calendar:T, dueOn:string|null, dot:boolean,
): [T, string|null] {
  if (!dot || !calendar.repeat || !calendar.startOn || !dueOn || calendar.startOn > dueOn) return [calendar,dueOn];
  return [{...calendar,startOn:null,...(calendar.startOn !== dueOn ?
    {repeatRule:{...calendar.repeatRule,until:dueOn}} : {})},calendar.startOn];
}
export function DutyScheduleFields({calendar,dueOn,singleDay,onChange,disabled,dueLabel,allowTimes=true,newDuty=false}: {
  calendar: SharedDutyCalendarSettings; dueOn:string|null; singleDay:boolean;
  onChange:(calendar:SharedDutyCalendarSettings,dueOn:string|null)=>void; disabled?:boolean; dueLabel?:string; allowTimes?:boolean; newDuty?:boolean;
}) {
  const dated=!!(calendar.startOn || dueOn);
  const period = calendar.startOn && dueOn && calendar.startOn < dueOn;
  return <>
    <SharedDutyDateFields acceptRange={newDuty && !singleDay} startOn={calendar.startOn} dueOn={dueOn} singleDay={singleDay} dueLabel={dueLabel} disabled={disabled}
      onChange={({startOn,dueOn:end}) => onChange(...repeatingDotDates({...calendar,startOn,
        ...(!startOn && !end ? {repeat:undefined,repeatRule:undefined,startTime:null,endTime:null} : !dated && singleDay
          ? {...(newDuty ? defaultDutyTimes : {}),...(calendar.recurring ? {repeat:"daily" as const} : {})} : {})},end,singleDay))} />
    {period && <small role="status">{calendar.startOn} – {dueOn} · 마감일 포함</small>}
    {dated && newDuty && allowTimes && <small className="duty-draft-time">
      {calendar.startTime === defaultDutyTimes.startTime && calendar.endTime === defaultDutyTimes.endTime
        ? "기본 업무 시간 09:00–17:00 · 날짜만 등록하려면 ‘시간 없음’을 선택하세요."
        : !calendar.startTime && !calendar.endTime ? "시간 미지정 · 날짜만 등록합니다. 기본 업무 시간은 09:00–17:00입니다." : "직접 정한 시간으로 등록합니다."}
    </small>}
    {dated && allowTimes && <DutyTimeFields calendar={calendar} dueOn={dueOn} disabled={disabled} onChange={onChange} />}
    <DutyRecurrenceFields value={calendar} dueOn={dueOn} singleDay={singleDay}
      onChange={next => onChange(...repeatingDotDates(next,dueOn,singleDay && !calendar.repeat))} />
    {singleDay && calendar.repeat && <small>독립 점 업무와 그 안의 체크리스트는 날짜별로 완료해요.</small>}
  </>;
}

export function calendarSettingsError(calendar: SharedDutyCalendarSettings, dueOn: string | null) {
  if (calendar.startOn && dueOn && calendar.startOn > dueOn) return "시작일은 마감일과 같거나 그보다 앞서야 합니다.";
  if (calendar.startTime != null && parseDutyTime(calendar.startTime) !== calendar.startTime)
    return "시작 시간을 00:00부터 23:59 사이로 입력해 주세요.";
  if (calendar.endTime != null && parseDutyTime(calendar.endTime) !== calendar.endTime)
    return "종료 시간을 00:00부터 23:59 사이로 입력해 주세요.";
  if (calendar.startTime && calendar.endTime && calendar.startTime > calendar.endTime && !(calendar.startOn && dueOn && calendar.startOn < dueOn)) return "종료 시간은 시작 시간과 같거나 늦어야 합니다.";
  if (calendar.repeat && (!calendar.recurring || !calendar.startOn && !dueOn)) return "반복 주기를 지정하려면 시작일이나 마감일을 입력해 주세요.";
  const ruleProblem=repeatRuleError(calendar.repeat,calendar.repeatRule,dueOn ?? calendar.startOn);
  if (ruleProblem) return ruleProblem;
  if (calendar.startOn && !opsDate(calendar.startOn) || calendar.color !== null && !validSharedDutyColor(calendar.color) ||
      calendar.defaultColor !== undefined && !validSharedDutyColor(calendar.defaultColor) ||
      calendar.bandScope != null && !isDutyBandScope(calendar.bandScope)) {
    return "시작일과 표시 색을 확인해 주세요.";
  }
  return "";
}
