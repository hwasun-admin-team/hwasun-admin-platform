import { useLayoutEffect, useRef } from "react";
import { structureLimits } from "./shared-staff-duty-api";
import type { RailBoardTemplate } from "./shared-duty-board-defaults";
import {
  availableEntrySuggestions, importEntrySuggestions, type DutyHierarchyDraft, type EntryChild,
} from "./shared-duty-entry-hierarchy";

type Props = {
  draft: DutyHierarchyDraft;
  middle?: RailBoardTemplate;
  update: (items: EntryChild[]) => void;
};

// The first nonempty row is the saved duty name. Do not create extra fields for a one-off entry.
export function RegistrationChildren({ draft, middle, update }: Props) {
  const rows = draft.checklist;
  const section = useRef<HTMLDivElement>(null);
  const focus = useRef<number | "add" | null>(null);
  const canImport = middle && availableEntrySuggestions(draft,middle).length > 0;
  const expanded = rows.length > 1 || rows[0]?.seededTitle !== undefined;
  useLayoutEffect(() => {
    if (focus.current === null) return;
    const target = focus.current !== "add" && section.current?.querySelectorAll("textarea")[focus.current];
    (target || section.current?.querySelector<HTMLButtonElement>("[data-add-child]"))?.focus();
    focus.current = null;
  },[rows]);
  function add() {
    const previous = rows.length ? rows : [{key:"first",title:draft.middleTitle,workType:null}];
    focus.current = previous[0].title.trim() ? previous.length : 0;
    update([...previous,{key:crypto.randomUUID(),title:"",workType:null}]);
  }
  function remove(index:number) {
    focus.current = rows.length <= 2 ? "add" : Math.min(rows.length - 2,index);
    update(rows.filter((_,i) => i !== index));
  }
  function fromBoard() {
    if (!middle) return;
    const next = importEntrySuggestions(draft,middle,structureLimits.checklist);
    focus.current = Math.max(0,next.findIndex(row => !rows.some(item => item.key === row.key)));
    update(next);
  }
  return <div ref={section} className="shared-duty-form-children duty-registration-children">
    <div className="duty-child-intro">
      <div>
        <strong>하나씩 완료할 세부 할 일</strong>
        <p>예약 확인과 명단 전달을 따로 끝낼 때 써요. 업무명이 첫 할 일이 돼요.</p>
      </div>
      <button type="button" data-add-child disabled={rows.length >= structureLimits.checklist} onClick={add}>세부 할 일 추가</button>
    </div>
    {expanded && <ol>{rows.map((item,index) => <li key={item.key}>
      <label>{index ? "세부 할 일 " + (index + 1) : "첫 할 일 (업무명)"}
        <textarea rows={1} maxLength={structureLimits.title} value={item.title}
          onChange={event => update(rows.map((row,i) => i === index ? {...row,title:event.currentTarget.value} : row))} />
      </label>
      {index > 0 && <button type="button" aria-label={`세부 할 일 ${index + 1} 제거`} onClick={() => remove(index)}>제거</button>}
    </li>)}</ol>}
    {canImport && <button type="button" disabled={rows.filter(row => row.title.trim()).length >= structureLimits.checklist}
      onClick={fromBoard}>분장표 하위업무 불러오기</button>}
  </div>;
}
