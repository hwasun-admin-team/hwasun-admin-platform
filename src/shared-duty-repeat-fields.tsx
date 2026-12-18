import { dateForSlot, projectRepeatText, type CopyText, type RepeatDatePlan } from "./shared-duty-repeat-dates";
import "./shared-duty-repeat-dates.css";

export function RepeatDateFields({ value, plan, date, onChange }: {
  value:CopyText; plan:RepeatDatePlan; date:string; onChange:(plan:RepeatDatePlan) => void;
}) {
  const before = projectRepeatText(plan);
  const preview = projectRepeatText({...plan, appliedOn:date});
  const manual = (field:keyof CopyText) => before?.[field] !== value[field];
  const selected = plan.slots.filter(slot => plan.selected.includes(slot.id) && !manual(slot.field));
  const hasManual = plan.slots.some(slot => manual(slot.field));
  const needsStart = selected.some(slot => slot.basis === "start") && (!plan.startOn || plan.startOn > date);
  function update(keys:string[], appliedOn?:string) {
    const saved = plan.preference;
    const preference = saved?.remembered ? {...saved,remembered:!!appliedOn,modified:true} : saved;
    onChange({...plan,selected:keys,appliedOn,preference});
  }
  return <section className="duty-repeat-dates" aria-label="사본 날짜 맞추기">
    <div>
      <strong>{plan.appliedOn && selected.length ? "사본 날짜를 맞췄어요" : "제목·메모의 날짜"}</strong>
      <button type="button" disabled={!plan.appliedOn && (!preview || !selected.length || !date)}
        onClick={() => update(plan.selected,plan.appliedOn ? undefined : date)}>
        {plan.appliedOn ? "날짜 되돌리기" : "선택일로 바꾸기"}
      </button>
    </div>
    <details>
      <summary>바꿀 곳 선택 · {selected.length}곳{date && " · " + date}</summary>
      {plan.slots.map(slot => {
        const source = plan.original[slot.field];
        const end = slot.offset + slot.literal.length;
        const after = source.slice(end).split(/[\n·]/u)[0].trim();
        const keys = plan.selected.includes(slot.id) ? plan.selected.filter(id => id !== slot.id) : [...plan.selected,slot.id];
        return <label key={slot.id}>
          <input type="checkbox" checked={plan.selected.includes(slot.id) && !manual(slot.field)}
            disabled={manual(slot.field)} onChange={() => update(keys, keys.length ? plan.appliedOn : undefined)} />
          <span>{slot.field === "title" ? "업무명" : "메모"} · {slot.basis === "start" ? "시작일" : "마감일"}<br />
            <strong>{slot.literal} → {slot.basis === "start" && !plan.startOn ? "시작일 미정" :
              dateForSlot(slot,slot.basis === "start" ? plan.startOn! : date)}</strong>
            <small>{slot.offset > 10 && "…"}{source.slice(Math.max(0,slot.offset-10),end)} {after.slice(0,24)}{after.length > 24 && "…"}</small></span>
        </label>;
      })}
      <small>업무명과 메모의 글자만 바뀝니다. 첨부파일과 이전 증빙은 옮기지 않습니다.</small>
    </details>
    {plan.appliedOn && plan.preference && <label>
      <input type="checkbox" checked={plan.preference.remembered} onChange={event =>
        onChange({...plan,preference:{...plan.preference!,remembered:event.currentTarget.checked,modified:true}})} />
      <span>저장 후 이 기기에서 같은 원본을 다시 쓸 때 자동 적용</span>
    </label>}
    {hasManual && <small role="status">직접 수정한 칸은 유지합니다.</small>}
    {!date ? <small>마감일을 선택하면 사본 날짜를 맞출 수 있어요.</small> :
      needsStart ? <small role="alert">시작일을 확인하거나 시작일 항목을 빼 주세요.</small> :
      !preview && <small role="alert">입력 길이를 넘습니다. 바꿀 곳을 줄여 주세요.</small>}
    {plan.appliedOn && !hasManual && value.memo && <p>메모 · {value.memo}</p>}
  </section>;
}
