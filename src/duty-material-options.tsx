import { useId } from "react";
import type { MaterialOptions } from "./duty-material-reminder";
import "./duty-material-options.css";

type Props = MaterialOptions & {
  label: string;
  locked: boolean;
  daily?: boolean;
  onChange: (value: Partial<MaterialOptions>) => void;
};

export function DutyMaterialOptions({label, locked, daily, perDay, byOwner, onChange}: Props) {
  const id = useId();
  return <div className="duty-material-options" role="group" aria-label={label+" 자료 등록 설정"}>
    <label>등록 횟수
      <select disabled={locked} aria-label="등록 횟수" aria-describedby={id+"-period"} value={perDay ? "date" : "once"}
        onChange={event => onChange({perDay:event.currentTarget.value==="date"})}>
        <option value="once">업무당 한 번</option>
        <option value="date">날짜별로 한 번씩</option>
      </select>
      <small id={id+"-period"}>{!perDay ? "반복해도 한 번만 등록해요."
        : daily ? "매일 해당 날짜의 자료를 따로 등록해요."
        : "‘일정·매일 반복’에서 날짜를 정하면 날짜별로 등록해요. 그전에는 한 번만 등록해요."}</small>
    </label>
    <label>등록 담당 · 알림
      <select disabled={locked} aria-label="등록 담당 · 알림" aria-describedby={id+"-owner"} value={byOwner ? "owner" : "assignee"}
        onChange={event => onChange({byOwner:event.currentTarget.value==="owner"})}>
        <option value="assignee">협조 담당자</option>
        <option value="owner">업무 담당자</option>
      </select>
      <small id={id+"-owner"}>{byOwner ? "협조를 맡겨도 업무 담당자가 등록해요." : "협조 배정 전에는 업무 담당자가 등록해요."}</small>
    </label>
  </div>;
}
