import { workflowIdLabel } from "./workflow-id-label";
import { useMemo, useState } from "react";
import type { SharedDuty, SharedDutyScope } from "./shared-staff-duty-api";
import { reserveStaffWorkflowRequest, type createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { SourceFiles, StageSelect, useWorkflowFlowActions, WorkflowFlowFeedback } from "./staff-workflow-flow-panel";
import type { WorkflowMapCase, WorkflowMapNode, WorkflowMapSnapshot, WorkflowMapStage } from "./staff-workflow-map";
import { mapDescendants } from "./staff-workflow-map-relations";
import { workflowStageSubtaskLimit } from "./staff-workflow-model";
import { workflowSourceRecords } from "./staff-workflow-source-records";
import "./workflow-dot-connection.css";

type Props = {
  checked: ReadonlySet<string>; nodes: ReadonlyMap<string,WorkflowMapNode>; snapshot: WorkflowMapSnapshot;
  scope: SharedDutyScope; tasks: readonly SharedDuty[]; api: ReturnType<typeof createStaffWorkflowApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>; canManage: boolean; locked: boolean;
  onPendingChange: (pending: boolean) => void; onChanged: () => void; onSaved: (message:string) => void;
  onBands?: (source:WorkflowMapNode,target:WorkflowMapNode) => void;
  fixedCalendarSource?: boolean;
};
type Action = ReturnType<typeof useWorkflowFlowActions>;
const band = (node: WorkflowMapNode) => (node.kind === "band" || node.kind === "expense") && node.id === "duty:" + node.dutyId;
const nativeStage = (node:WorkflowMapNode) => !!node.stepKey && !node.dotKey && node.kind === "stage";

export function WorkMapSelectionRelations(props: Props) {
  if (props.checked.size < 2) return null;
  const selected = [...props.checked].map(id => props.nodes.get(id));
  let body;
  if (selected.length > 2) body = <p>두 카드의 관계를 설정하려면 연결할 두 개만 선택하세요.</p>;
  else if (!selected[0] || !selected[1]) body = <p>두 카드가 함께 표시되는 업무 범위와 회차를 선택하세요.</p>;
  else body = <SelectionPair key={JSON.stringify(selected.map(node => node!.id))} first={selected[0]} second={selected[1]} {...props} />;
  return <section className="work-map-selection-relations" aria-label="선택한 카드 연결">
    <h3>선택한 카드 연결</h3>{body}
  </section>;
}

function SelectionPair({first,second,...props}: Props & {first:WorkflowMapNode; second:WorkflowMapNode}) {
  const actions = useWorkflowFlowActions(props);
  const [stageKey,setStageKey] = useState("");
  const {snapshot} = props;
  let target = nativeStage(first) ? first : nativeStage(second) ? second : undefined;
  let source = target === first ? second : first;
  const findCase = (id: string) => snapshot.cases.find(row => row.id === id);
  const firstCase = findCase(first.dutyId), secondCase = findCase(second.dutyId);
  if (!target && band(first) && band(second) && firstCase && secondCase && props.onBands) {
    const swap = (!secondCase.canEdit || secondCase.status !== "open") && firstCase.canEdit && firstCase.status === "open";
    return <div className="work-map-pair-prompt"><span>{first.title} · {second.title}</span>
      <button type="button" disabled={actions.busy} onClick={() => props.onBands?.(swap ? second : first,swap ? first : second)}>띠 업무 관계 설정</button></div>;
  }
  // A band (including a calendar-only band) can feed a stage of a recorded case.
  if (!target && (band(first) && firstCase || band(second) && secondCase)) {
    target = band(first) && firstCase ? first : second;
    source = target === first ? second : first;
  }
  if (!target || source.kind === "stage") return <p>진행 단계와 연결할 업무를 함께 선택하거나, 띠 업무 두 개를 선택하세요.</p>;
  const goal = findCase(target.dutyId);
  if (!goal) return <p>대상 띠 업무에서 진행 타임라인을 먼저 설정하세요.</p>;
  const stage = goal.stages.find(row => row.key === (target.stepKey ?? stageKey));
  const sourceCase = findCase(source.dutyId);
  const standaloneStage = !target.stepKey;
  return <>
    <div className="dot-link-path">
      <p><b>원본</b><span title={source.id}>{source.title} · {workflowIdLabel(source.dutyId)}
        {source.dotKey && " / " + workflowIdLabel(source.dotKey)}{source.childIndex!=null && " / 항목 " + (source.childIndex+1)}
        {source.date && " · " + source.date}</span></p>
      <p><b>대상</b><span title={target.id}>{goal.title}{stage ? " › " + stage.title : ""} · {workflowIdLabel(goal.id)}</span></p>
    </div>
    {standaloneStage && <StageSelect stages={goal.stages} value={stageKey} onChange={setStageKey} label="대상 진행 단계" />}
    {stage && (!goal.canEdit || goal.status !== "open" ? <p>이 단계의 연결은 진행 중인 업무의 편집 권한으로 변경할 수 있습니다.</p> :
      source.dotKey && source.stepKey && sourceCase ?
        <TimelineDotRelation {...props} actions={actions} source={source} owner={sourceCase} goal={goal} stage={stage} /> :
        <CalendarRelation key={stage.key} {...props} actions={actions} source={source} owner={sourceCase} goal={goal} stage={stage} />)}
    <WorkflowFlowFeedback actions={actions} />
    {actions.error && <button type="button" disabled={actions.busy} onClick={props.onChanged}>최신 관계 다시 조회</button>}
  </>;
}

type PairActionProps = Props & {actions:Action; source:WorkflowMapNode; goal:WorkflowMapCase; stage:WorkflowMapStage};

function TimelineDotRelation({source,owner,goal,stage,actions,api,scope,snapshot,onSaved}: PairActionProps & {owner:WorkflowMapCase}) {
  const from = owner.stages.find(item => item.key === source.stepKey);
  const dot = from?.dots.find(item => item.key === source.dotKey);
  if (!from || !dot) return <p>점 업무의 최신 소속 단계를 다시 확인하세요.</p>;
  if (owner.id !== goal.id) {
    const ref = snapshot.dotReferences?.find(row => row.sourceCaseId === owner.id && row.sourceStepKey === from.key &&
      row.sourceDotKey === dot.key && row.targetCaseId === goal.id && row.targetStepKey === stage.key);
    if (!ref && (stage.status === "skipped" || stage.status === "not_applicable")) return <p>이 단계는 점 업무 연결을 받지 않습니다.</p>;
    return <div className="dot-link-confirm">
      <small>원본 위치 · {owner.title} › {from.title} · {dot.done ? "완료" : "미완료"}</small>
      <p>{ref ? "연결을 해제해도 원본 점 업무와 제출 자료는 유지됩니다."
        : "이 단계에서 원본의 완료 상태를 확인합니다. 새 할 일은 생기지 않고 제출 자료와 열람 권한도 그대로입니다."}</p>
      {ref && !ref.canEdit ? <p>이 연결을 변경할 권한이 없습니다.</p> :
      <button type="button" className={ref ? "dot-link-remove" : "dot-link-submit"} disabled={actions.busy} onClick={async () => {
        const ok = await actions.perform(async () => { await api.map.saveDotReference(owner,from.key,dot.key,goal,stage.key,ref); });
        if (ok) onSaved(ref ? "‘" + dot.title + "’의 연결만 해제했습니다." : "‘" + dot.title + "’ 원본을 ‘" + stage.title + "’ 단계에 연결했습니다.");
      }}>{ref ? "원본 연결 해제" : "이 단계에 원본 연결"}</button>}
    </div>;
  }
  if (from.key === stage.key) return <p>이미 이 단계에 속한 점 업무입니다.</p>;
  if (stage.dots.length >= workflowStageSubtaskLimit) return <p>대상 단계의 점 업무가 가득 찼습니다.</p>;
  return <div className="work-map-pair-prompt"><span>같은 업무 안에서는 점 업무와 제출 자료가 ‘{from.title}’에서 ‘{stage.title}’으로 이동합니다. 기존 단계에서는 사라집니다.</span>
    <button type="button" disabled={actions.busy} onClick={async () => {
      const ok = await actions.perform(async () => {
        const cmd = {op:"editTimeline" as const, action:"moveDot" as const,id:owner.id,expectedRevision:owner.revision,
          stepKey:from.key,dotKey:dot.key,toStepKey:stage.key,position:stage.dots.length+1};
        const pending = await reserveStaffWorkflowRequest(scope, cmd);
        await api.command(cmd,pending.id);
        pending.release();
      });
      if (ok) onSaved("점 업무와 제출 자료를 선택한 단계로 이동했습니다.");
    }}>이 단계로 점 업무 이동</button></div>;
}

type SourceChoice = {key:string;day:string|null;whole:boolean};
const calendarChoice = (day:string|null,whole:boolean):SourceChoice => ({key:whole?"whole":day ?? "undated",day,whole});
function CalendarRelation({fixedCalendarSource,source,owner,goal,stage,actions,api,fileApi,tasks,snapshot,scope,canManage,onSaved}: PairActionProps & {owner?:WorkflowMapCase}) {
  const [choice,setChoice] = useState("");
  const [showFiles,setShowFiles] = useState(false);
  const [files,setFiles] = useState<string[]>([]);
  const task = tasks.find(row => row.id === source.dutyId);
  const index = source.childIndex ?? null;
  const sameDuty = goal.id === source.dutyId;
  const options = useMemo(() => {
    if (sameDuty && index === null && !source.date) return [];
    if (fixedCalendarSource || sameDuty && index !== null && !source.date) return [calendarChoice(source.date ?? null,false)];
    if (source.date) return [calendarChoice(source.date,false)];
    if (band(source) && owner) return [calendarChoice(null,true)];
    if (!task) return [];
    const records = workflowSourceRecords([task],"","","all", new Set(owner ? [owner.id] : []));
    return records.filter(row => row.childIndex === index && (!row.wholeCase || !sameDuty)).map(row => calendarChoice(row.occurrenceOn,!!row.wholeCase));
  }, [source,owner,task,index,sameDuty,fixedCalendarSource]);
  const option = options.find(row => row.key === choice) ?? (options.length === 1 ? options[0] : undefined);
  const prior = option && snapshot.links.find(row => row.caseId === goal.id && row.dutyId === source.dutyId &&
    row.childIndex === index && row.wholeCase === option.whole && (row.wholeCase || row.occurrenceOn === option.day));
  const cycle = !sameDuty && mapDescendants(snapshot.links,source.dutyId).has(goal.id);
  const revision = task?.revision ?? owner?.dutyRevision ?? prior?.sourceRevision;
  const restricted = stage.status === "skipped" || stage.status === "not_applicable";
  const canFiles = !!owner && (owner.assigneeId === scope.userId || canManage);
  const changed = prior?.stepKey !== stage.key;
  const valid = !!option && !!revision && !cycle && !restricted && changed && (!prior || prior.canMove);
  async function save() {
    if (!valid || !option) return;
    const ok = await actions.perform(async () => {
      if (prior) await api.map.move(prior,goal.id,stage.key);
      else await api.flowCommand({op:"link",caseId:goal.id,stepKey:stage.key,dutyId:source.dutyId,childIndex:index,
        occurrenceOn:option.day,wholeCase:option.whole,sourceRevision:revision,...(showFiles && canFiles && files.length ? {fileIds:files} : {})});
    });
    if (ok) onSaved(prior ? "기존 증빙을 유지하고 단계 연결을 이동했습니다." : "캘린더 업무를 단계에 연결했습니다.");
  }
  if (!options.length) return <p>{sameDuty && index === null && !source.date ? "이 띠 업무의 체크 항목이나 날짜별 회차를 선택하세요." : "연결할 캘린더의 업무·회차를 다시 선택하세요."}</p>;
  const label = (row:SourceChoice) => row.whole ? "업무 전체" : row.day ? row.day + " 회차" : index !== null ? "체크 항목" : "날짜 미정 업무";
  return <>
    {options.length > 1 ? <label>연결 범위<select value={option?.key ?? ""} onChange={e => {
      setChoice(e.target.value); setShowFiles(false); setFiles([]);
    }}><option value="">회차 선택</option>{options.map(row => <option key={row.key} value={row.key}>{label(row)}</option>)}</select></label> :
      <span className="workflow-subtle">{label(options[0])}</span>}
    {restricted || cycle || !changed || prior && !prior.canMove || !revision ? <p>{restricted ? "이 단계는 업무 연결을 받지 않습니다." :
      cycle ? "이미 반대 방향으로 연결된 업무입니다." : !changed ? "이미 이 단계에 연결된 업무입니다." :
      !revision ? "원래 업무의 최신 정보를 다시 확인하세요." : "이 연결을 이동할 권한이 없습니다."}</p> : <>
      {prior && <p>기존 연결 · {goal.stages.find(row => row.key === prior.stepKey)?.title}</p>}
      {option && !option.whole && !prior && canFiles && <details open={showFiles} onToggle={event => setShowFiles(event.currentTarget.open)}>
        <summary>함께 연결할 증빙 선택</summary>{showFiles && <SourceFiles fileApi={fileApi} caseId={owner!.id} selected={files} onChange={setFiles} />}
      </details>}
      <button type="button" disabled={!valid || actions.busy} onClick={() => void save()}>{prior ? "이 단계로 연결 이동" : "이 단계에 업무 연결"}</button>
    </>}
  </>;
}
