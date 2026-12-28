import { directShareMatches } from "./share-directory-search";
import { useEffect, useState } from "react";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import { workflowCaseSection, workflowStatusLabels, type WorkflowCaseSummary, type WorkflowDetails } from "./staff-workflow-model";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";

export type WorkflowHelpExampleApi = Pick<ReturnType<typeof createStaffWorkflowApi>, "list" | "get">;

const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium" });

function PastCase({ detail }: { detail: WorkflowDetails }) {
  const [stageKey, setStageKey] = useState("");
  const [dotKey, setDotKey] = useState("");
  const stages = detail.case.steps;
  const stage = stages.find(item => item.key === stageKey);
  const dots = stage?.subtasks ?? [];
  const dot = dots.find(item => item.key === dotKey);
  const completed = dot?.done && [...detail.history].reverse().find(event =>
    event.stepKey === stageKey && event.completedDots?.includes(dot.key));
  const transitions = stage && !dot ? detail.history.filter(event => event.stepKey === stage.key &&
    event.resultingStatus && event.resultingStatus !== event.previousStatus) : [];
  return <>
    <label>진행 단계<select value={stageKey} onChange={event => {
      setStageKey(event.currentTarget.value);
      setDotKey("");
    }}>
      <option value="">전체 단계</option>
      {stages.map(item => <option value={item.key} key={item.key}>{item.title}</option>)}
    </select></label>
    {!stage ? <>
      {detail.case.outcome && <p><strong>처리 결과</strong> {detail.case.outcome}</p>}
      <ol className="workflow-help-case-steps" aria-label="업무 진행 순서">
        {stages.map(item => <li key={item.key}>{item.title} <span>{workflowStatusLabels[item.status]}</span></li>)}
      </ol>
    </> : <>
      <p><strong>{stage.title}</strong> · {workflowStatusLabels[stage.status]}</p>
      {dots.length > 0 && <label>점 업무<select value={dotKey} onChange={event => setDotKey(event.currentTarget.value)}>
        <option value="">단계 전체</option>
        {dots.map(item => <option value={item.key} key={item.key}>{item.title}</option>)}
      </select></label>}
      {dot ? <>
        <p><strong>{dot.title}</strong> · {dot.done ? "완료" : "미완료"}
          {completed && <> · <time dateTime={completed.recordedAt}>{date.format(new Date(completed.recordedAt))}</time></>}</p>
        {dot.evidenceHint && <p><strong>준비할 자료</strong> {dot.evidenceHint}</p>}
      </> : <>
        {stage.hint && <p><strong>단계 안내</strong> {stage.hint}</p>}
        {stage.note && <p><strong>처리 내용</strong> {stage.note}</p>}
        {!!dots.length && <p>점 업무 {dots.filter(item => item.done).length}/{dots.length}개 완료</p>}
        {transitions.length > 0 && <ol className="workflow-help-case-steps" aria-label="단계 처리 이력">
          {transitions.map((entry, i) => <li key={entry.recordedAt + i}>
            <time dateTime={entry.recordedAt}>{date.format(new Date(entry.recordedAt))}</time>
            <span>{workflowStatusLabels[entry.resultingStatus!]}</span>
          </li>)}
        </ol>}
      </>}
    </>}
  </>;
}

function CaseSelection({ workflow, row, cases }: {
  workflow: WorkflowHelpExampleApi; row: StageHelpRequest; cases: WorkflowCaseSummary[];
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ id: string; row: StageHelpRequest; detail?: WorkflowDetails; error?: string }>();
  const matches = directShareMatches(cases, query, item => [item.title, String(item.year), workflowCaseSection(item)]);
  const id = matches.some(item => item.id === selected) ? selected : "";
  useEffect(() => {
    if (!id) return;
    let active = true;
    void workflow.get(id).then(detail => {
      if (active) setResult({ id, row, detail });
    }).catch(() => {
      if (active) setResult({ id, row, error: "업무 조회 권한이나 연결 상태를 확인해 주세요." });
    });
    return () => { active = false; };
  }, [workflow, row, id, retry]);
  const current = id && result?.id === id && result.row === row ? result : undefined;
  if (!cases.length) return <p>열람할 수 있는 지난 업무가 없습니다.</p>;
  return <>
    <label>업무명·분류 검색<input type="search" value={query} onChange={event => {
      setQuery(event.currentTarget.value);
      setSelected("");
      setResult(undefined);
    }} /></label>
    {!!query && <span role="status">검색 결과 {matches.length}건 <button type="button"
      onClick={()=>{setQuery("");setSelected("");setResult(undefined);}}>검색어 지우기</button></span>}
    <label>지난 업무<select value={id} onChange={event => {
      setSelected(event.currentTarget.value);
      setResult(undefined);
    }}>
      <option value="">{matches.length ? "업무 선택" : "검색 결과 없음"}</option>
      {matches.map(item => <option key={item.id} value={item.id}>
        {item.title} · {item.year}년 · 회차 {item.id.slice(-8)} · {item.status === "closed" ? "완료" : "진행 중"}
      </option>)}
    </select></label>
    {id && (!current ? <p role="status">업무를 확인하고 있습니다.</p> : current.error ?
      <p role="alert">{current.error} <button type="button" onClick={() => {
        setResult(undefined); setRetry(value => value + 1);
      }}>다시 조회</button></p> : current.detail && <PastCase key={id} detail={current.detail} />)}
  </>;
}

export function WorkflowHelpExamples({ workflow, row }: { workflow: WorkflowHelpExampleApi; row: StageHelpRequest }) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    workflow: WorkflowHelpExampleApi; row: StageHelpRequest; cases?: WorkflowCaseSummary[]; error?: string;
  }>();
  useEffect(() => {
    let active = true;
    void workflow.list().then(list => {
      if (active) setResult({ workflow, row, cases: list.filter(item => item.id !== row.caseId) });
    }).catch(() => {
      if (active) setResult({ workflow, row, error: "지난 업무 목록을 확인하지 못했습니다." });
    });
    return () => { active = false; };
  }, [workflow, row, retry]);
  const current = result?.workflow === workflow && result.row === row ? result : undefined;
  return <section className="workflow-help-past-case" aria-label="지난 업무 처리 사례">
    {!current ? <p role="status">지난 업무를 조회하고 있습니다.</p> : current.error ?
      <p role="alert">{current.error} <button type="button" onClick={() => {
        setResult(undefined); setRetry(n => n + 1);
      }}>다시 조회</button></p> : current.cases && <CaseSelection workflow={workflow} row={row} cases={current.cases} />}
  </section>;
}
