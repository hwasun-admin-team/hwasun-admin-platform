import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { useCallback, useMemo, useState } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import {
  FileChoices, ReadState, SourceFiles, StageSelect, useRead, useWorkflowFlowActions, WorkflowFlowFeedback,
} from "./staff-workflow-flow-panel";
import type { WorkflowMapCase, WorkflowMapLink, WorkflowMapSnapshot } from "./staff-workflow-map";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import { workflowSourceKey, workflowSourceRecords, type WorkflowSourceRecord } from "./staff-workflow-source-records";

export type WorkflowMapFocus = {
  dutyId: string; caseId?: string; stepKey?: string; linkId?: string; childIndex?: number | null; occurrenceOn?: string | null;
};
type Props = {
  focus: WorkflowMapFocus;
  snapshot: WorkflowMapSnapshot;
  tasks: readonly SharedDuty[];
  cases: readonly WorkflowCaseSummary[];
  actorId: string;
  canManage: boolean;
  api: ReturnType<typeof createStaffWorkflowApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  locked?: boolean;
  onPendingChange?: (value: boolean) => void;
  onChanged: () => void;
};
type Mode = { kind: "addSource" | "addGoal" } | { kind: "move"; link: WorkflowMapLink } | { kind: "files"; link: WorkflowMapLink };
type Actions = ReturnType<typeof useWorkflowFlowActions>;

function descendants(links: WorkflowMapLink[], dutyId?: string) {
  const visited = new Set<string>();
  if (!dutyId) return visited;
  const children = new Map<string, string[]>();
  for (const link of links) {
    const items = children.get(link.caseId);
    if (items) items.push(link.dutyId); else children.set(link.caseId, [link.dutyId]);
  }
  const queue = [dutyId];
  visited.add(dutyId);
  for (const id of queue) for (const child of children.get(id) ?? []) {
    if (!visited.has(child)) { visited.add(child); queue.push(child); }
  }
  return visited;
}

function availableGoal(row: WorkflowMapCase) {
  return row.status === "open" && row.canEdit && row.stages.some(step => step.status !== "skipped" && step.status !== "not_applicable");
}

function matchingRecord(link: WorkflowMapLink, record: WorkflowSourceRecord) {
  return link.dutyId === record.task.id && link.childIndex === record.childIndex &&
    (record.wholeCase ? link.wholeCase : !link.wholeCase && link.occurrenceOn === record.occurrenceOn);
}

function EditRelation({ props, actions, mode, close }: {
  props: Props; actions: Actions; mode: Exclude<Mode, { kind: "files" }>; close: () => void;
}) {
  const { snapshot, focus, tasks, api, fileApi, cases, canManage, actorId } = props;
  const previous = "link" in mode ? mode.link : undefined;
  const fixedGoal = mode.kind === "addSource" ? focus.caseId : undefined;
  const fixedSource = mode.kind === "addGoal" ? focus.dutyId : undefined;
  const [day, setDay] = useState(fixedSource ? focus.occurrenceOn ?? "" : "");
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState("");
  const [target, setTarget] = useState(fixedGoal ?? previous?.caseId ?? "");
  const [stage, setStage] = useState(previous?.stepKey ?? (fixedGoal ? focus.stepKey ?? "" : ""));
  const [fileIds, setFileIds] = useState<string[]>([]);
  const caseIds = useMemo(() => new Set(snapshot.cases.map(row => row.id)), [snapshot.cases]);
  const records = useMemo(() => previous ? [] : workflowSourceRecords(
    fixedSource ? tasks.filter(row => row.id === fixedSource) : tasks, fixedGoal ?? "", day, "all", caseIds,
  ).filter(record => (!fixedSource || focus.childIndex === undefined || record.childIndex === focus.childIndex) &&
    (record.title + " " + record.task.title).normalize("NFKC").toLocaleLowerCase("ko").includes(query.trim().normalize("NFKC").toLocaleLowerCase("ko"))),
  [previous, fixedSource, tasks, fixedGoal, day, caseIds, focus.childIndex, query]);
  const wholeRecords = records.filter(record => record.wholeCase);
  const datedRecords = records.filter(record => !record.wholeCase);
  const focusedSource = day ? datedRecords.find(record => record.childIndex === (focus.childIndex ?? null)) :
    records.length === 1 && !records[0].wholeCase ? records[0] : undefined;
  const source = records.find(record => workflowSourceKey(record) === choice) ?? (fixedSource ? focusedSource : undefined);
  const sourceId = source?.task.id ?? previous?.dutyId;
  const excluded = useMemo(() => descendants(snapshot.links, sourceId), [snapshot.links, sourceId]);
  const goals = snapshot.cases.filter(row => availableGoal(row) && !excluded.has(row.id));
  const goal = goals.find(row => row.id === target);
  const validStage = goal?.stages.some(step => step.key === stage && step.status !== "skipped" && step.status !== "not_applicable");
  const existing = goal && snapshot.links.find(link => link.caseId === goal.id && link.id !== previous?.id &&
    (source ? matchingRecord(link, source) : previous && link.dutyId === previous.dutyId &&
      link.childIndex === previous.childIndex && link.wholeCase === previous.wholeCase &&
      (previous.wholeCase || link.occurrenceOn === previous.occurrenceOn)));
  const unchanged = previous?.caseId === target && previous?.stepKey === stage;
  const sourceCase = source && cases.find(item => item.dutyId === source.task.id);
  const canChooseFiles = source && (source.task.assigneeId === actorId || canManage);
  const valid = !!goal && !!validStage && !!sourceId && !existing && !unchanged && !actions.busy;
  return <form className="workflow-flow-form" onSubmit={async event => {
    event.preventDefault();
    if (!valid) return;
    if (previous) {
      const saved = await actions.perform(async () => { await api.map.move(previous, target, stage); }, "업무 연결을 변경했습니다.");
      if (saved) { close(); props.onChanged(); }
    } else if (source) {
      const saved = await actions.save({ op: "link", caseId: target, stepKey: stage, dutyId: source.task.id,
        childIndex: source.childIndex, occurrenceOn: source.occurrenceOn, wholeCase: !!source.wholeCase, sourceRevision: source.task.revision,
        ...(canChooseFiles && fileIds.length ? { fileIds } : {}) }, "업무를 단계에 연결했습니다.");
      if (saved) close();
    }
  }}><fieldset disabled={actions.busy}>
    {previous ? <p>{previous.title} · {previous.wholeCase ? "업무 전체" : previous.occurrenceOn ?? "날짜 미정"}{previous.materialCount > 0 && " · 연결된 증빙 " + previous.materialCount + "건 유지"}</p> : <>
      <div className="workflow-flow-pair">
        {!fixedSource && <label>업무 검색<input type="search" value={query} onChange={event => {
          setQuery(event.currentTarget.value); setChoice(""); setFileIds([]);
        }} /></label>}
        <label>수행 날짜<input type="date" value={day} onChange={event => {
          setDay(event.currentTarget.value); setChoice(""); setFileIds([]);
        }} /></label>
      </div>
      <label>연결할 업무<select required value={source ? workflowSourceKey(source) : ""} onChange={event => {
        setChoice(event.currentTarget.value); setFileIds([]);
      }}>
        <option value="">업무·회차 선택</option>
        {!!wholeRecords.length && <optgroup label="업무 전체">{wholeRecords.map(record =>
          <option key={workflowSourceKey(record)} value={workflowSourceKey(record)}>
            {record.title} · 업무 전체 · {dutyAssigneeLabel(record.task)}
          </option>)}</optgroup>}
        {!!datedRecords.length && <optgroup label="날짜·회차별 업무">{datedRecords.map(record =>
          <option key={workflowSourceKey(record)} value={workflowSourceKey(record)}>
            {record.childIndex !== null && record.task.title + " › "}{record.title} · {record.occurrenceOn ?? "날짜 미정"} · {dutyAssigneeLabel(record.task)}
          </option>)}</optgroup>}
      </select></label>
      {source?.wholeCase && <p className="workflow-subtle">이 업무와 연결된 하위업무의 증빙을 함께 취합합니다.</p>}
      {!!source?.occurrenceOn && <p className="workflow-subtle">{source.occurrenceOn} 회차에서 선택한 증빙을 연결합니다.</p>}
      {!records.length && <p>이 조건에 해당하는 캘린더 업무가 없습니다.</p>}
    </>}
    {fixedGoal ? <p><strong>목표 업무</strong> · {snapshot.cases.find(row => row.id === fixedGoal)?.title}</p> :
      <label>목표 업무<select required value={goal?.id ?? ""} onChange={event => { setTarget(event.currentTarget.value); setStage(""); }}>
        <option value="">목표 업무 선택</option>
        {goals.map(row => <option key={row.id} value={row.id}>{row.title} · {row.assigneeName} · {row.dueOn ?? "기한 미정"}</option>)}
      </select></label>}
    {goal && <StageSelect label="연결할 단계" stages={goal.stages} value={validStage ? stage : ""} onChange={setStage} />}
    {fixedGoal && excluded.has(fixedGoal) && <p role="status">이 업무를 선택하면 연결이 순환합니다. 다른 업무를 선택해 주세요.</p>}
    {existing && <p role="status">이미 이 목표에 연결된 업무입니다. 기존 연결에서 단계를 변경할 수 있습니다.</p>}
    {canChooseFiles && sourceCase && <SourceFiles key={sourceCase.id} fileApi={fileApi} caseId={sourceCase.id}
      selected={fileIds} onChange={setFileIds} label={source.wholeCase ? "이 단계에도 표시할 원본 증빙" : "함께 연결할 증빙 자료"} />}
    <div className="workflow-flow-tools"><button type="button" onClick={close}>취소</button>
      <button className="workflow-primary" disabled={!valid}>{previous ? "변경 저장" : "연결 저장"}</button></div>
  </fieldset></form>;
}

function EditFiles({ props, link, actions, close }: { props: Props; link: WorkflowMapLink; actions: Actions; close: () => void }) {
  const [retry, setRetry] = useState(0);
  const [chosen, setChosen] = useState<string[]>();
  const load = useCallback(async () => {
    const flow = await props.api.flow(link.caseId);
    const current = flow.links.find(item => item.id === link.id && item.stepKey === link.stepKey && item.dutyId === link.dutyId);
    if (!current?.sourceCaseId || !current.canShareFiles) throw new Error("이 연결의 원본 자료를 변경할 수 없습니다.");
    const files = (await props.fileApi.list(current.sourceCaseId)).filter(file => file.kind === "material" && !file.originalFileId);
    return { files, selected: current.files.map(file => file.id) };
  }, [props.api, props.fileApi, link]);
  const read = useRead(load, retry);
  if (!read?.value) return <div><ReadState error={read?.error} retry={() => setRetry(n => n + 1)} />
    <button type="button" onClick={close}>취소</button></div>;
  const { files, selected } = read.value;
  const ids = chosen ?? selected;
  return <form className="workflow-flow-form" onSubmit={async event => {
    event.preventDefault();
    if (actions.busy || !chosen) return;
    if (await actions.save({ op: "link", linkId: link.id, expectedLinkRevision: link.revision, caseId: link.caseId,
      dutyId: link.dutyId, childIndex: link.childIndex, occurrenceOn: link.occurrenceOn, stepKey: link.stepKey,
      sourceRevision: link.sourceRevision, fileIds: ids }, "연결할 증빙을 저장했습니다.")) close();
  }}><fieldset disabled={actions.busy}>
    <FileChoices files={files} selected={ids} onChange={setChosen} label="연결할 증빙 자료" />
    <div className="workflow-flow-tools"><button type="button" onClick={close}>취소</button>
      <button disabled={!chosen} className="workflow-primary">증빙 선택 저장</button></div>
  </fieldset></form>;
}

function RelationPanel(props: Props) {
  const { focus, snapshot, tasks } = props;
  const actions = useWorkflowFlowActions(props);
  const [mode, setMode] = useState<Mode>();
  const close = () => setMode(undefined);
  const goal = !focus.occurrenceOn && focus.childIndex == null ? snapshot.cases.find(row => row.id === focus.caseId) : undefined;
  const related = snapshot.links.filter(link => link.id === focus.linkId ||
    (link.caseId === goal?.id && (!focus.stepKey || link.stepKey === focus.stepKey)) ||
    (!focus.stepKey && link.dutyId === focus.dutyId && (focus.childIndex === undefined || link.childIndex === focus.childIndex) &&
      (!focus.occurrenceOn || !link.wholeCase && focus.occurrenceOn === link.occurrenceOn)));
  const editing = mode && "link" in mode ? mode.link : undefined;
  const stale = !!editing && !snapshot.links.some(row => row.id === editing.id && row.revision === editing.revision &&
    row.sourceRevision === editing.sourceRevision && row.canMove);
  return <section className="workflow-flow" aria-label="업무 연결 관리">
    <header><h3>업무 연결</h3></header>
    {related.length > 0 && <ul className="workflow-flow-rows">{related.map(link => {
      const parent = snapshot.cases.find(row => row.id === link.caseId);
      const canShare = props.canManage || tasks.some(task => task.id === link.dutyId && task.assigneeId === props.actorId);
      return <li key={link.id}>
        <strong>{link.title}{link.wholeCase ? " · 업무 전체" : link.occurrenceOn && " · " + link.occurrenceOn}</strong>
        <p>{parent?.title} › {parent?.stages.find(step => step.key === link.stepKey)?.title}</p>
        <p>연결된 증빙 {link.materialCount}건</p>
        {parent?.canEdit && parent.status === "open" && !mode && <div className="workflow-flow-tools">
          {link.canMove && <button type="button" disabled={actions.busy} onClick={() => setMode({ kind: "move", link })}>연결 변경</button>}
          {link.hasWorkflow && canShare && <button type="button" disabled={actions.busy}
            onClick={() => setMode({ kind: "files", link })}>증빙 선택</button>}
          <button type="button" disabled={actions.busy} onClick={() => void actions.save({ op: "unlink", caseId: link.caseId,
            linkId: link.id, expectedLinkRevision: link.revision }, "업무 연결을 해제했습니다.")}>연결 해제</button>
        </div>}
      </li>;
    })}</ul>}
    {!mode && <div className="workflow-flow-tools">
      {goal && availableGoal(goal) && <button type="button" disabled={actions.busy}
        onClick={() => setMode({ kind: "addSource" })}>{focus.stepKey ? "이 단계에 업무 연결" : "이 업무에 하위업무 연결"}</button>}
      {tasks.some(task => task.id === focus.dutyId) && !focus.stepKey &&
        snapshot.cases.some(row => row.id !== focus.dutyId && availableGoal(row)) &&
        <button type="button" disabled={actions.busy} onClick={() => setMode({ kind: "addGoal" })}>목표에 연결</button>}
    </div>}
    {stale ? <div><p role="alert">다른 직원이 연결을 변경했습니다. 최신 연결에서 다시 선택해 주세요.</p>
      <button type="button" onClick={close}>편집 닫기</button></div> :
      mode?.kind === "files" ? <EditFiles props={props} link={mode.link} actions={actions} close={close} /> :
        mode && <EditRelation props={props} mode={mode} actions={actions} close={close} />}
    {!related.length && !mode && <p className="workflow-subtle">이 업무에 등록된 연결이 없습니다.</p>}
    <WorkflowFlowFeedback actions={actions} />
    {actions.error && <button type="button" disabled={actions.busy} onClick={() => { close(); props.onChanged(); }}>최신 연결 다시 조회</button>}
  </section>;
}

export function WorkflowMapRelations(props: Props) {
  const { focus } = props;
  return <RelationPanel key={[focus.dutyId, focus.caseId, focus.stepKey, focus.linkId, focus.childIndex, focus.occurrenceOn].join("/")} {...props} />;
}
