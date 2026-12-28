import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CalendarRelationProps } from "./calendar-workflow-relation-map";
import { seoulToday } from "./directory-presentation";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { staffWorkflowOriginalKey, type WorkflowMaterialItem } from "./staff-workflow-files-api";
import { ReadState, useRead, useWorkflowFlowActions, WorkflowFlowFeedback } from "./staff-workflow-flow-panel";
import type { WorkflowMapNode, WorkflowMapSnapshot } from "./staff-workflow-map";
import { WorkflowMaterialLibrary } from "./staff-workflow-material-library";
import { workflowStatusLabels } from "./staff-workflow-model";
import { WorkMapSelectionRelations } from "./work-map-selection-relations";
import { filterOriginals, sourceKinds, workflowOriginals, type OriginalScope, type OriginalSource } from "./workflow-originals";

export type OriginalFilters = {query:string; date:string; scope:OriginalScope; stageId:string; limit:number};
type Props = CalendarRelationProps & {
  destination: WorkflowMapNode; nodes: ReadonlyMap<string, WorkflowMapNode>; snapshot: WorkflowMapSnapshot;
  initialFilters?: OriginalFilters; onSaved: (message: string, filters?: OriginalFilters) => void;
};
const scopes = { all:"전체", ...sourceKinds, past:"지난 회차", file:"제출 자료" };
const pageSize = 12;
const scopeKeys = Object.keys(scopes) as OriginalScope[];
function caption(row: OriginalSource) {
  const status = row.node.stageStatus ? workflowStatusLabels[row.node.stageStatus] : row.node.done ? "완료" : "미완료";
  return [row.period, sourceKinds[row.kind], row.number && "같은 이름 " + row.number, row.date || "날짜 미정",
    row.node.assigneeName, status].filter(Boolean).join(" · ");
}

export function WorkflowOriginalSearch(props: Props) {
  const {destination, nodes, tasks, cases, snapshot, fileApi, onStep, onPair, locked} = props;
  const initial = props.initialFilters;
  const [query, setQuery] = useState(initial?.query ?? "");
  const [scope, setScope] = useState<OriginalScope>(initial?.scope ?? "all");
  const [date, setDate] = useState(initial?.date ?? "");
  const [limit, setLimit] = useState(initial?.limit ?? pageSize);
  const [stageId, setStageId] = useState(initial?.stageId ?? "");
  const [chosen, setChosen] = useState<{id:string; revision?:number}>();
  const [file, setFile] = useState<WorkflowMaterialItem>();
  const [access, setAccess] = useState(0);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const calendar = scope === "all" || scope === "calendar" || scope === "child";
  const day = calendar ? date : "";
  const candidates = useMemo(() => workflowOriginals({destination,nodes,tasks,cases,snapshot},day),
    [destination,nodes,tasks,cases,snapshot,day]);
  const stage = candidates.find(row => row.node.id === stageId);
  const showFiles = scope === "file" || scope === "all" && !!query.trim() && !stage;
  const rows = useMemo(() => filterOriginals(candidates,query,scope,stage?.node.id), [candidates,query,scope,stage]);
  const selected = chosen && rows.find(row => row.node.id === chosen.id && row.revision === chosen.revision);
  const preview = !!selected || !!file;
  const eligible = destination.stageStatus !== "skipped" && destination.stageStatus !== "not_applicable";
  useEffect(() => {
    onStep(eligible ? destination.stepKey ?? "" : "");
    onPair(preview);
    return () => { onStep(""); onPair(false); };
  }, [destination.stepKey,eligible,onStep,onPair,preview]);
  useEffect(() => {
    if (initial) input.current?.focus();
  }, [initial]);
  useEffect(() => fileApi.access.subscribe(() => {
    setFile(undefined);
    setQuery("");
    setStageId("");
    setAccess(value => value + 1);
  }), [fileApi]);
  useCalendarDrawerDraft({dirty:preview, busy, label:"원본 연결"});
  function saved(message: string) {
    props.onSaved(message, {query,scope,date,stageId,limit});
  }
  function pending(next:boolean) {
    setBusy(next);
    props.onPending(next);
  }
  function reset() {
    setChosen(undefined);
    setFile(undefined);
    requestAnimationFrame(() => input.current?.focus());
  }
  function choose(row: OriginalSource) {
    if (row.kind === "stage") {
      setStageId(row.node.id);
      setLimit(pageSize);
      requestAnimationFrame(() => back.current?.focus());
    } else {
      setChosen({id:row.node.id,revision:row.revision});
      requestAnimationFrame(() => change.current?.focus());
    }
  }

  if (preview) return <>
    <button type="button" className="dot-link-reselect" ref={change} disabled={locked || busy} onClick={reset}>다른 원본 선택</button>
    {selected && <>
      <p className="calendar-relation-hint">{caption(selected)}{selected.path && " · " + selected.path}</p>
      <WorkMapSelectionRelations {...props} fixedCalendarSource onPendingChange={pending} onSaved={saved}
        checked={new Set([destination.id,selected.node.id])} nodes={new Map([[destination.id,destination],[selected.node.id,selected.node]])} />
    </>}
    {file && <MaterialConfirmation {...props} item={file} onPending={pending} onSaved={saved} />}
  </>;
  return <>
    <div className="dot-link-picker">
      <div className="dot-link-destination">
        <strong>연결할 단계 · {destination.title}</strong>
        <p>원본과 대상을 확인한 뒤 저장하세요. 현재 업무 안의 단계 점은 이동하며, 다른 업무의 단계 점은 상태만 참조합니다.</p>
      </div>
      <label>원본 검색<input type="search" ref={input} disabled={locked} value={query} maxLength={200}
        placeholder="업무·단계·담당자·파일명" onChange={event => {
          setQuery(event.target.value); setLimit(pageSize); setStageId("");
        }} /></label>
      <div className="dot-link-filters">
        <label>원본 종류<select value={scope} disabled={locked} onChange={event => {
          setScope(event.target.value as OriginalScope); setLimit(pageSize); setStageId("");
        }}>{scopeKeys.map(key => <option key={key} value={key}>{scopes[key]}</option>)}</select></label>
        {calendar && <label>캘린더 실행일<input type="date" value={date} disabled={locked}
          onChange={event => { setDate(event.target.value); setLimit(pageSize); setStageId(""); }} /></label>}
      </div>
      {calendar && !date && <small>반복 점의 다른 날짜를 찾으려면 캘린더 실행일을 선택하세요.</small>}
      {stage && <button type="button" ref={back} disabled={locked} onClick={() => {
        setStageId(""); requestAnimationFrame(() => input.current?.focus());
      }}>{stage.path} › {stage.node.title} · 검색 결과로 돌아가기</button>}
      {chosen && !selected && <span role="status">원본 정보가 변경되었습니다. 다시 선택해 주세요.</span>}
      {scope !== "file" && <>
        <span role="status">{rows.length ? "업무·단계 " + rows.length + "건" + (rows[0].linked ? " · 연결된 원본 먼저" : "")
          : scope === "stage" ? "조건에 맞는 단계가 없습니다." : "조건에 맞는 점 업무가 없습니다."}</span>
        <ul aria-label="연결할 원본 후보">
          {rows.slice(0,limit).map(row => <li key={row.node.id}>
            <button type="button" disabled={locked} onClick={() => choose(row)}>
              <strong>{row.node.title}</strong>
              <small>{caption(row)}</small>
              {row.path && <small>{row.path}</small>}
              <b>{row.kind === "stage" ? "점 보기" : row.linked ? "연결됨" : row.period === "현재 업무" ? "이동 검토" : "선택"}</b>
            </button>
          </li>)}
        </ul>
        {rows.length > limit && <button type="button" disabled={locked} onClick={() => setLimit(value => value + pageSize)}>원본 더 보기</button>}
      </>}
    </div>
    {showFiles && <WorkflowMaterialLibrary fileApi={fileApi} disabled={locked} reloadToken={access}
      sourceSearch={{query,choose:item => { setFile(item); requestAnimationFrame(() => change.current?.focus()); }}} />}
  </>;
}

function MaterialConfirmation({destination, snapshot, scope, caseId, fileApi, api, locked, onPending, onSaved, onChanged, item}:
  Props & {item:WorkflowMaterialItem}) {
  const actions = useWorkflowFlowActions({api,fileApi,locked,onPendingChange:onPending,onChanged});
  const [retry, setRetry] = useState(0);
  const refs = useRead(useCallback(() => fileApi.stageReferences(caseId),[fileApi,caseId]),retry);
  const goal = snapshot.cases.find(row => row.id === caseId);
  const stepKey = destination.stepKey;
  const {file} = item;
  const linked = refs?.value?.items.some(row => row.stepKey === stepKey && staffWorkflowOriginalKey(row.file) === staffWorkflowOriginalKey(file));
  const editable = refs?.value?.canEdit && goal?.canEdit && goal.status === "open" && !goal.workCompletedAt &&
    destination.stageStatus !== "skipped" && destination.stageStatus !== "not_applicable";
  async function save() {
    if (!editable || linked || !stepKey) return;
    const ok = await actions.perform(async () => {
      const command = {op:"link" as const, files:[{stepKey, sourceCaseId:file.caseId, fileId:file.id}]};
      const request = await reserveScopedDutyRequest(scope, "hwasun.workflow-stage-reference.v1.", [caseId,command]);
      await fileApi.stageReferences(caseId,command,request.id);
      request.release();
    });
    if (ok) onSaved("‘" + file.name + "’ 원본을 단계 참고 자료로 연결했습니다.");
  }
  return <section className="work-map-selection-relations" aria-label="원본 자료 연결 확인">
    <div className="dot-link-path">
      <p><b>원본</b><span>{file.name} · {seoulToday(new Date(file.uploadedAt))}</span></p>
      <p><b>출처</b><span>{[item.caseTitle,item.stepTitle,item.dotTitle].filter(Boolean).join(" › ")}</span></p>
      {item.caseTitle !== item.originalCaseTitle && <p><b>최초 제출</b><span>{item.originalCaseTitle}</span></p>}
      <p><b>대상</b><span>{goal?.title} › {destination.title}</span></p>
    </div>
    <div className="dot-link-confirm">
      <p>단계 참고 자료로 연결합니다. 원본 파일과 열람 권한은 그대로입니다.</p>
      {!refs?.value ? <ReadState error={refs?.error} retry={() => setRetry(n => n + 1)} /> :
        linked ? <p>이미 이 단계에 연결된 원본입니다.</p> : !editable ? <p>이 단계에 자료를 연결할 수 없습니다.</p> :
        <button type="button" className="dot-link-submit" disabled={actions.busy} onClick={() => void save()}>단계 참고 자료로 연결</button>}
      <WorkflowFlowFeedback actions={actions} />
    </div>
  </section>;
}
