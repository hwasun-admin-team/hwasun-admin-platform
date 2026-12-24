import { useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { seoulToday } from "./directory-presentation";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { createDutySearch } from "./shared-duty-search";
import type { completedDutyRecords } from "./shared-duty-completion-record";
import { WorkflowActionIcon } from "./workflow-action-button";

type Row = ReturnType<typeof completedDutyRecords>[number];
type Props = {
  records: readonly Row[];
  panel: RefObject<HTMLDetailsElement | null>;
  sectionByDuty: ReadonlyMap<string, string>;
  pendingCount: number;
  jumpToPending: () => void;
  renderRecord: (record: Row) => ReactNode;
};

const pageSize = 8;
const monthLabel = (month: string) => month.slice(0, 4) + "년 " + Number(month.slice(5)) + "월";

export function DutyCompletionList({ records, panel, sectionByDuty, pendingCount, jumpToPending, renderRecord }: Props) {
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("");
  const [kind, setKind] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const index = useMemo(() => records.map(record => {
    const { task, childIndex, completedBy, completedAt } = record;
    const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
    const date = seoulToday(new Date(completedAt));
    // A completed parent contains its children's history. Partial rows only match their own child.
    const nested = child ? [child.title] : task.structure?.checklist.flatMap(item => [item.title, item.section]) ?? [];
    return { record, month: date.slice(0, 7), kind: child ? "child" : "task",
      fields: [task.title, ...nested, child?.section, sectionByDuty.get(task.id), task.structure?.section,
        dutyAssigneeLabel(task), completedBy, date] };
  }), [records, sectionByDuty]);
  const months = useMemo(() => Array.from(new Set(index.map(row => row.month))), [index]);
  const matches = useMemo(() => {
    const searchFor = createDutySearch(query);
    return index.filter(row => (!month || row.month === month) && (!kind || row.kind === kind)
      && (!searchFor || searchFor(...row.fields)));
  }, [index, query, month, kind]);
  const filtered = !!(month || kind || query.trim());
  function reset() {
    setQuery(""); setMonth(""); setKind(""); setLimit(pageSize);
    search.current?.focus();
  }
  function showMore() {
    const firstNew = limit;
    setLimit(limit + pageSize);
    requestAnimationFrame(() => list.current?.children[firstNew]?.querySelector("summary")?.focus());
  }
  return <div className="duty-log">
    <details ref={panel} className="shared-duty-group duty-log-panel" open>
      <summary>
        <WorkflowActionIcon icon="archive" />
        <strong>완료한 업무</strong>
        <b>{records.length}건</b>
      </summary>
      {records.length > 0 || filtered ? <>
        <div className="duty-log-filters" role="search" aria-label="완료 기록 찾기">
          <label>기록 검색
            <input ref={search} type="search" maxLength={160} value={query} placeholder="업무명·초성, 담당자"
              aria-controls={listId} onChange={e => { setQuery(e.currentTarget.value); setLimit(pageSize); }} />
          </label>
          <label>완료 월
            <select value={month} aria-controls={listId} onChange={e => { setMonth(e.currentTarget.value); setLimit(pageSize); }}>
              <option value="">전체 기간</option>
              {month && !months.includes(month) && <option value={month}>{monthLabel(month)}</option>}
              {months.map(value => <option key={value} value={value}>{monthLabel(value)}</option>)}
            </select>
          </label>
          <label>기록 유형
            <select value={kind} aria-controls={listId} onChange={e => { setKind(e.currentTarget.value); setLimit(pageSize); }}>
              <option value="">전체 유형</option><option value="task">업무 전체 완료</option><option value="child">체크 항목 완료</option>
            </select>
          </label>
          <button type="button" onClick={reset} disabled={!filtered && !query} aria-label="완료 기록 검색 초기화">초기화</button>
        </div>
        <div className="duty-log-info">
          <span role="status">{filtered ? `검색 결과 ${matches.length}건` : "최근 완료순"}</span>
          {filtered && <span>최근 완료순</span>}
        </div>
        <ul className="shared-duty-list" ref={list} id={listId} aria-label="완료 업무 목록">
          {matches.slice(0, limit).map(row => renderRecord(row.record))}
        </ul>
        {!matches.length && <p className="shared-duty-empty">조건에 맞는 완료 기록이 없습니다.</p>}
        {matches.length > limit && <button type="button" className="duty-log-more" onClick={showMore} aria-controls={listId}>
          완료 기록 더 보기 · {limit}/{matches.length}건
        </button>}
      </> : <p className="shared-duty-empty">아직 완료한 업무가 없습니다.</p>}
    </details>
    {!!pendingCount && <button type="button" className="duty-log-jump" onClick={jumpToPending}>
      <WorkflowActionIcon icon="checklist" /> 진행 중 {pendingCount}건
    </button>}
  </div>;
}
