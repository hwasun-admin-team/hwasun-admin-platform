import { opsDate } from "./operations-model";
import { seoulToday } from "./directory-presentation";

type Terms = { format: string; dueOn: string };
export function helpTermsError({ format, dueOn }: Terms) {
  if (dueOn && (!opsDate(dueOn) || dueOn < seoulToday())) return "제출 기한을 오늘 이후 날짜로 선택해 주세요.";
  if (format && (!format.trim() || format.length > 80 || /[\u0000-\u001f\u007f]/u.test(format))) return "제출 형식을 80자 이내로 확인해 주세요.";
}

export function HelpTerms({ value, change }: {value: Terms; change: (next: Terms) => void}) {
  const error = helpTermsError(value);
  return <div className="help-request-terms">
    <label>제출 형식 (선택)
      <input value={value.format} maxLength={80} placeholder="예: 서명한 PDF"
        onChange={event=>change({...value, format:event.currentTarget.value})} />
    </label>
    <label>제출 기한 (선택)
      <input type="date" min={seoulToday()} max="2200-12-31" value={value.dueOn}
        onChange={event=>change({...value, dueOn:event.currentTarget.value})} />
    </label>
    {error && <p role="alert">{error}</p>}
  </div>;
}
