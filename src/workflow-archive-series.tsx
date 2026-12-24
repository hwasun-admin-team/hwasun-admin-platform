import { useEffect, useMemo, useRef, useState } from "react";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { createDutySearch } from "./shared-duty-search";
import type { WorkflowMapSnapshot } from "./staff-workflow-map";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import { WorkflowActionIcon } from "./workflow-action-button";
import { workflowDotSeries, type SeriesEntry } from "./workflow-dot-series";
import "./workflow-archive-series.css";

type Props = {
  cases: readonly WorkflowCaseSummary[];
  load: () => Promise<WorkflowMapSnapshot>;
  loading: boolean;
  loadError?: string;
  reloadToken: number;
  refresh: () => void;
  onOpen: (entry: SeriesEntry, opener: HTMLButtonElement) => void;
};

const monthLabel = (month: string) => month ? month.slice(0, 4) + "년 " + Number(month.slice(5)) + "월" : "날짜 미정";

// The overview can contain items outside the archive. Apply both read scopes
// before grouping, so inaccessible titles never participate in search or counts.
async function readSeries(snapshot: WorkflowMapSnapshot, cases: Props["cases"]) {
  const visible = new Set(cases.map(row => row.id));
  const owners = new Map(snapshot.cases.filter(row => visible.has(row.id)).map(row => [row.id, row]));
  const links = new Map(snapshot.links.filter(row => owners.has(row.caseId)).map(row => [row.id, row]));
  const groups = await workflowDotSeries({ cases: [...owners.values()], links: [...links.values()] });
  return groups.map(group => {
    const entries = group.entries.flatMap(entry => {
      const owner = owners.get(entry.caseId);
      const stage = owner?.stages.find(step => step.key === entry.stepKey);
      if (!owner || !stage) return [];
      const link = entry.linkId ? links.get(entry.linkId) : undefined;
      const due = link ? link.dueOn : owner.dueOn;
      const date = link?.occurrenceOn || due || (link ? link.startOn : owner.startOn) || "";
      const kind = link?.occurrenceOn ? "일정" : due ? "마감" : "시작";
      return [{ ...entry, date, kind, month: date.slice(0, 7), duty: owner.title, stage: stage.title,
        assignee: dutyAssigneeLabel(owner) }];
    }).sort((a, b) => b.date.localeCompare(a.date) || Number(a.original) - Number(b.original));
    const original = entries.find(entry => entry.original);
    return { id: group.id, title: original?.title ?? entries[0]?.title, entries };
  }).filter(group => group.entries.length > 1).sort((a, b) => b.entries[0].date.localeCompare(a.entries[0].date));
}

type Groups = Awaited<ReturnType<typeof readSeries>>;

export function WorkflowArchiveSeries({ cases, load, loading, loadError, reloadToken, refresh, onOpen }: Props) {
  const [groups, setGroups] = useState<Groups>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("all");
  const [limit, setLimit] = useState(12);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let current = true;
    setGroups(undefined);
    setFailed(false);
    if (loading || loadError) return;
    void load().then(snapshot => readSeries(snapshot, cases)).then(result => {
      if (current) setGroups(result);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [load, cases, loading, loadError, reloadToken, retry]);

  const months = useMemo(() => [...new Set(groups?.flatMap(group => group.entries.map(row => row.month)))].sort().reverse(), [groups]);
  const selectedMonth = months.includes(month) ? month : "all";
  const results = useMemo(() => {
    const matches = createDutySearch(query);
    return (groups ?? []).flatMap(group => {
      if (matches && !group.entries.some(row => matches(row.title, row.duty, row.stage, row.assignee, row.date, monthLabel(row.month)))) return [];
      const entries = selectedMonth === "all" ? group.entries : group.entries.filter(row => row.month === selectedMonth);
      return entries.length ? [{ ...group, entries }] : [];
    });
  }, [groups, query, selectedMonth]);

  if (failed || loadError) return <div className="workflow-controls">
    <p role="alert" className="workflow-error">{loadError || "점 업무 묶음을 불러오지 못했습니다."}</p>
    <button type="button" disabled={loading} onClick={() => loadError ? refresh() : setRetry(value => value + 1)}>다시 조회</button>
  </div>;
  if (loading || !groups) return <p role="status" className="workflow-empty">점 업무 묶음을 확인하고 있습니다.</p>;
  if (!groups.length) return <p role="status" className="workflow-empty">
    아직 볼 수 있는 묶음이 없습니다. 진행 타임라인에서 기존 점 업무를 복사할 때 같은 묶음으로 저장하면 여기에 함께 표시됩니다.
  </p>;

  return <section className="workflow-series" aria-label="점 업무 묶음 목록">
    <div className="workflow-series-tools">
      <label>묶음 검색<input type="search" ref={search} placeholder="업무명·초성·단계·담당자" value={query}
        onChange={event => { setQuery(event.target.value); setLimit(12); }} /></label>
      <label>회차 월<select value={selectedMonth} onChange={event => { setMonth(event.target.value); setLimit(12); }}>
        <option value="all">전체 기간</option>
        {months.map(value => <option key={value} value={value}>{monthLabel(value)}</option>)}
      </select></label>
      {(query || selectedMonth !== "all") && <button type="button" onClick={() => {
        setQuery(""); setMonth("all"); setLimit(12); search.current?.focus();
      }}>초기화</button>}
    </div>
    <div className="workflow-archive-results">
      <strong role="status">묶음 {results.length}개 · 점 업무 {results.reduce((sum, group) => sum + group.entries.length, 0)}건</strong>
      <span>최근 일정순 · 완료는 회차별로 기록됩니다.</span>
    </div>
    {!results.length && <p className="workflow-empty">일치하는 묶음이 없습니다. 검색어나 기간을 바꿔 보세요.</p>}
    {results.slice(0, limit).map((group, index) => <details className="workflow-series-group" key={group.id} open={index === 0}>
      <summary>
        <strong>{group.title}</strong>
        <span>{group.entries.length}건 중 {group.entries.filter(row => row.done).length}건 완료</span>
      </summary>
      <ol>{group.entries.map(entry => <li key={JSON.stringify([entry.caseId, entry.stepKey, entry.linkId || entry.dotKey])}>
        <button type="button" onClick={event => onOpen(entry, event.currentTarget)}>
          <span className="workflow-series-meta">
            {entry.date ? <time dateTime={entry.date}>{entry.date.replaceAll("-", ".")} {entry.kind}</time> : "날짜 미정"}
            <span>{entry.linkId ? "연결한 점 업무" : entry.original ? "원본" : "복사본"}</span>
            <span data-done={entry.done}>{entry.done ? "완료" : "미완료"}</span>
          </span>
          <span className="workflow-series-name"><strong>{entry.title}</strong>
            <small>{entry.duty} › {entry.stage} · {entry.assignee}</small></span>
          <WorkflowActionIcon icon="expand" />
        </button>
      </li>)}</ol>
    </details>)}
    {results.length > limit && <button type="button" onClick={() => setLimit(count => count + 12)}>묶음 더 보기</button>}
  </section>;
}
