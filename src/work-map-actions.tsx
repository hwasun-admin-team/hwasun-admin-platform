import { AttachUndoContext, UndoEmptyWorkflow } from "./staff-workflow-attach-undo";
import { useContext, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { WorkflowAttachPreview } from "./staff-workflow-attach-preview";
import { StatusToast } from "./status-toast-view";
import { presetSelectionLimit, registrationSelection, type WorkMapRegistrationItem } from "./staff-workflow-presets-api";
import { seoulToday } from "./directory-presentation";
import { opsDate } from "./operations-model";
import { SharedDutyError, structureLimits, type createSharedDutyApi, type SharedDuty, type SharedDutyChildKind, type SharedDutyScope } from "./shared-staff-duty-api";
import { reserveSharedDutyRequest } from "./shared-duty-request-key";
import { reserveStaffWorkflowRequest, type createStaffWorkflowApi } from "./staff-workflow-api";
import { startFromWorkflowProcedure, stepsFromWorkflowCase, workflowProcedures, workflowStageSubtaskLimit, workflowStepLimit,
  type WorkflowCommand, type WorkflowDetails, type WorkflowProcedureTemplate } from "./staff-workflow-model";
import { findMapWorkflowProcedure } from "./staff-workflow-procedures-api";
import { StaffWorkflowTimelineEditor, type TimelineEditChange } from "./staff-workflow-timeline-editor";
import type { WorkflowMapCase, WorkflowMapNode, WorkflowMapSnapshot } from "./staff-workflow-map";
import { mapRegistrationBounds, workflowMapRegisterPeriods, type WorkflowMapRegisterPeriod } from "./staff-workflow-whiteboard";
import "./work-map-actions.css";

type ActionProps = {
  api: ReturnType<typeof createStaffWorkflowApi>;
  locked?: boolean;
  onChanged: () => void;
  onPendingChange: (pending: boolean) => void;
};
type NodeProps = ActionProps & {
  scope: SharedDutyScope;
  dutyApi: ReturnType<typeof createSharedDutyApi>;
  canManage: boolean;
  tasks: readonly SharedDuty[];
  snapshot: WorkflowMapSnapshot;
  selected?: WorkflowMapNode | null;
  selectedSection?: string;
  selectedMiddle?: string;
  selectedBoardTaskId?: string;
  procedures?: readonly WorkflowProcedureTemplate[];
  previewProcedures: (task: SharedDuty) => readonly WorkflowProcedureTemplate[] | undefined;
  onCreated: (nodeId: string, dutyRevision?: number) => void;
};

type StageEditor = { details: WorkflowDetails; kind: "stage" | "dot"; stepKey: string };
type BandDraft = {
  title: string;
  section: string;
  middle?: string;
  boardTaskId?: string;
  procedure?: WorkflowProcedureTemplate;
  parent?: { caseId: string; stepKey: string };
  createdId?: string;
};

function linkableStages(entry?: WorkflowMapCase) {
  if (!entry?.canEdit || entry.status !== "open") return [];
  return entry.stages.filter(stage => stage.status !== "not_applicable" && stage.status !== "skipped")
    .sort((a, b) => a.position - b.position);
}

function useMapWrite(props: ActionProps) {
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function run(action: () => Promise<void>) {
    if (writing.current || props.locked) return;
    writing.current = true;
    setError("");
    setMessage("");
    setBusy(true);
    props.onPendingChange(true);
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "저장 결과를 확인할 수 없습니다. 다시 시도해 주세요."); }
    finally {
      writing.current = false;
      setBusy(false);
      props.onPendingChange(false);
    }
  }
  return { run, disabled: !!props.locked || busy, error, message, setError, setMessage };
}

export function WorkMapNodeActions(props: NodeProps) {
  const { api, scope, selected, snapshot, tasks, onChanged, onCreated } = props;
  const action = useMapWrite(props);
  const recentAttach = useContext(AttachUndoContext);
  const [previewSteps, setPreviewSteps] = useState(false);
  const [band, setBand] = useState<BandDraft | null>(null);
  const [editor, setEditor] = useState<StageEditor | null>(null);
  const [child, setChild] = useState<{ parent: SharedDuty; kind: SharedDutyChildKind; title: string }>();
  const currentCase = snapshot.cases.find(entry => entry.id === selected?.caseId);
  const parentCase = band?.parent && snapshot.cases.find(entry => entry.id === band.parent!.caseId);
  const parentStages = linkableStages(parentCase);
  const validParent = !band?.parent || parentStages.some(stage => stage.key === band.parent!.stepKey);
  const currentStage = currentCase?.stages.find(stage => stage.key === selected?.stepKey);
  const canEdit = !!currentCase?.canEdit && currentCase.status === "open";
  const usableStage = !!currentStage && currentStage.status !== "skipped" && currentStage.status !== "not_applicable";
  const caseId = currentCase?.id;
  const task = tasks.find(entry => entry.id === selected?.dutyId);
  const isDuty = selected?.id === "duty:" + selected?.dutyId;
  const isBand = selected?.kind === "band" || selected?.kind === "expense";
  const checklistParent = task && !task.completedAt && (task.assigneeId === scope.userId || props.canManage) &&
    ((isDuty && isBand) || selected?.childIndex != null && !selected.date) ? task : undefined;
  const atChecklistLimit = (checklistParent?.structure?.checklist.length ?? 0) >= structureLimits.checklist;
  const isStage = selected?.kind === "stage";
  const isStageDot = selected?.kind === "dot" && !!selected.dotKey;
  const canAttach = !currentCase && selected?.kind === "band" && selected.childIndex == null &&
    !!task && !task.completedAt && task.assigneeId === scope.userId;
  const stage = editor?.details.case.steps.find(item => item.key === editor.stepKey);
  const editorCase = editor ? snapshot.cases.find(item => item.id === editor.details.case.id) : undefined;
  const stale = !!editor && (!editorCase?.canEdit || editorCase.status !== "open" || editorCase.revision !== editor.details.case.revision);
  const editing = !!editor || !!band || !!child;

  function startChild(kind: SharedDutyChildKind) {
    if (!checklistParent || atChecklistLimit) return;
    action.setError("");
    action.setMessage("");
    setChild({ parent: checklistParent, title:"", kind });
  }

  function saveChild(event: FormEvent) {
    event.preventDefault();
    if (!child || !child.title.trim()) return;
    void action.run(async () => {
      const expectedRevision = child.parent.revision ?? 1;
      const value = { op:"addSubtask" as const, id:child.parent.id, title:child.title.trim(),
        workType:null, expectedRevision, childKind:child.kind };
      const request = await reserveSharedDutyRequest(scope, value);
      try { await props.dutyApi.command(value, request.id); }
      catch (cause) {
        if (cause instanceof SharedDutyError && cause.reason === "revision") {
          setChild(undefined);
          onChanged();
        }
        throw cause;
      }
      request.release();
      const parent = "duty:" + child.parent.id;
      const index = child.parent.structure?.checklist.length ?? 0;
      setChild(undefined);
      action.setMessage("체크 항목을 추가했습니다.");
      onChanged();
      onCreated(parent + "/child:" + index, expectedRevision + 1);
    });
  }

  async function command(value: WorkflowCommand) {
    const request = await reserveStaffWorkflowRequest(scope, value);
    const result = await api.command(value, request.id).catch(cause => {
      if (value.op === "attach" && cause instanceof SharedDutyError && cause.code === "invalid") {
        request.release();
        onChanged();
      }
      throw cause;
    });
    if (value.op === "attach" && "canUndoAttach" in result && result.canUndoAttach === true)
      recentAttach?.remember({ id: result.id, revision: result.revision, requestId: request.id });
    request.release();
    return result.id;
  }

  function openEditor(kind: "stage" | "dot") {
    if (!caseId || !canEdit || (kind === "dot" && !usableStage)) return;
    void action.run(async () => {
      const details = await api.get(caseId);
      if (details.case.status !== "open" || !(details.canEdit || props.canManage && details.canManage)) {
        throw new Error("이 업무의 타임라인을 편집할 권한이 없습니다.");
      }
      const key = kind === "stage" ? crypto.randomUUID() : currentStage!.key;
      if (details.case.revision !== currentCase.revision || (kind === "dot" && !details.case.steps.some(item => item.key === key))) {
        onChanged();
        throw new Error("단계가 변경되었습니다. 최신 지도에서 다시 선택해 주세요.");
      }
      setEditor({ kind, details, stepKey: key });
    });
  }

  function saveStep(change: TimelineEditChange) {
    if (!editor || stale || change.action === "remove") return;
    void action.run(async () => {
      const id = editor.details.case.id;
      try {
        await command({ op: "editTimeline", id, expectedRevision: editor.details.case.revision, stepKey: editor.stepKey, ...change });
      } catch (cause) {
        if (cause instanceof SharedDutyError && cause.code !== "unavailable") onChanged();
        throw cause;
      }
      const parent = "duty:" + id;
      const stageId = parent + "/stage:" + editor.stepKey;
      const newDot = editor.kind === "dot" ? change.subtasks.find(dot => !stage?.subtasks?.some(old => old.key === dot.key)) : undefined;
      setEditor(null);
      action.setMessage(newDot ? "단계에 점 업무를 추가했습니다." : "진행 단계를 추가했습니다.");
      onChanged();
      onCreated(newDot ? stageId + "/dot:" + newDot.key : stageId);
    });
  }

  function startBand(withParent = false) {
    action.setError("");
    action.setMessage("");
    const section = props.selectedSection || selected?.section || workflowProcedures.general.section;
    const middle = props.selectedMiddle;
    const boardTaskId = props.selectedBoardTaskId;
    const procedure = middle && findMapWorkflowProcedure(props.procedures ?? [], { section, middleTitle: middle, boardTaskId });
    const stages = withParent ? linkableStages(currentCase) : [];
    const target = stages.find(stage => stage.key === currentStage?.key) ?? stages.find(stage => stage.status !== "done") ?? stages[0];
    if (withParent && (!target || !caseId)) return;
    setBand({ title: "", section, middle, boardTaskId, procedure: procedure || undefined,
      ...(withParent && caseId && target && { parent: { caseId, stepKey:target.key } }) });
  }

  function saveBand(event: FormEvent) {
    event.preventDefault();
    if (!band || !band.title.trim() || !validParent) return;
    void action.run(async () => {
      const title = band.title.trim();
      const today = seoulToday();
      const plan = band.procedure ? startFromWorkflowProcedure(band.procedure, today) : {
        mode: "new" as const, category: "general" as const, year: Number(today.slice(0, 4)),
        basisVersion: workflowProcedures.general.version, sourceCaseId: null, steps: stepsFromWorkflowCase("general"),
      };
      const id = band.createdId ?? await command({ op: "create", ...plan,
        task: { op: "create", title, assigneeId: scope.userId, visibility: "private", dueOn: null,
          ...(band.boardTaskId && { boardSource: { taskId: band.boardTaskId, itemId: null } }),
          structure: { section: band.section, workType: null, checklist: [] },
          calendar: { startOn: null, importance: "high", recurring: false, color: null } } });
      if (band.parent) {
        setBand({ ...band, createdId: id });
        try {
          await api.flowCommand({ op: "link", caseId: band.parent.caseId, stepKey: band.parent.stepKey,
            dutyId: id, childIndex: null, occurrenceOn: null, wholeCase: true });
        } catch (cause) {
          onChanged();
          throw new Error("하위 띠 업무는 저장되었습니다. 단계 연결을 다시 시도해 주세요. " + (cause instanceof Error ? cause.message : ""));
        }
      }
      setBand(null);
      action.setMessage(band.parent ? "단계에 하위 띠 업무를 연결했습니다." : "띠 업무를 추가했습니다.");
      onChanged();
      onCreated("duty:" + id);
    });
  }

  return <section className="work-map-node-actions" aria-label="업무지도 편집">
    {!editing && <div className="work-map-action-buttons">
      <button type="button" disabled={action.disabled} onClick={() => startBand()}>띠 업무 추가</button>
      {isDuty && canEdit && <UndoEmptyWorkflow entry={currentCase} disabled={action.disabled} onDone={() => action.setMessage("")} />}
      {canAttach && <button type="button" disabled={action.disabled} aria-haspopup="dialog"
        onClick={() => setPreviewSteps(true)}>진행 타임라인 시작</button>}
      {previewSteps && canAttach && <WorkflowAttachPreview task={task} procedures={props.previewProcedures(task)}
        disabled={action.disabled} onClose={() => setPreviewSteps(false)} onConfirm={() => void action.run(async () => {
          const id = await command({ op: "attach", dutyId: task.id, category: "general", year: Number((task.dueOn ?? seoulToday()).slice(0, 4)) });
          onChanged(); onCreated("duty:" + id);
          action.setMessage("진행 타임라인을 시작했습니다.");
        })} />}
      {isDuty && isBand && canEdit && <button type="button" disabled={action.disabled || !linkableStages(currentCase).length}
        title="새 띠 업무를 만들고 이 업무의 진행 단계에 연결합니다" onClick={() => startBand(true)}>하위 띠 업무 추가</button>}
      {checklistParent && <>
        {(!isDuty || !canEdit) && <button type="button" disabled={action.disabled || atChecklistLimit} onClick={() => startChild("band")}>
          체크 항목 추가(띠)</button>}
        <button type="button" disabled={action.disabled || atChecklistLimit} onClick={() => startChild("dot")}>
          체크 항목 추가(점)</button>
      </>}
      {canEdit && (isDuty || isStage) && <button type="button" disabled={action.disabled || currentCase.stages.length >= workflowStepLimit} onClick={() => openEditor("stage")}>진행 단계 추가</button>}
      {canEdit && usableStage && (isStage || isStageDot) && <>
        <button type="button" disabled={action.disabled || currentStage.dots.length >= workflowStageSubtaskLimit} onClick={() => openEditor("dot")}>{isStageDot ? "같은 단계에 점 업무 추가" : "단계에 점 업무 추가"}</button>
        {isStage && <button type="button" disabled={action.disabled} onClick={() => startBand(true)}>이 단계에 하위 띠 업무 추가</button>}
      </>}
    </div>}
    {child && <form className="work-map-band-form" onSubmit={saveChild} aria-label={child.kind === "band" ? "체크 항목 추가(띠)" : "체크 항목 추가(점)"}>
      <p>업무 · {child.parent.title}</p>
      <p className="work-map-plan-help">이 업무 안에서 완료 여부를 체크합니다. 캘린더에는 {child.kind === "band" ? "띠로" : "점으로"} 표시합니다.</p>
      <label>체크 항목 이름
        <input autoFocus required maxLength={structureLimits.title} disabled={action.disabled} value={child.title}
          onChange={event => setChild({...child, title:event.currentTarget.value})} />
      </label>
      <div className="work-map-action-buttons">
        <button type="button" disabled={action.disabled} onClick={() => { setChild(undefined); action.setError(""); }}>취소</button>
        <button type="submit" disabled={action.disabled || !child.title.trim()}>체크 항목 저장</button>
      </div>
    </form>}
    {band && <form className="work-map-band-form" onSubmit={saveBand} aria-label={band.parent ? "하위 띠 업무 추가" : "띠 업무 추가"}>
      {band.parent && <>
        <p>상위 띠 업무 · {parentCase?.title ?? "선택한 업무"}</p>
        <p className="work-map-plan-help">별도 타임라인을 가진 새 띠 업무를 만들어 선택한 단계에 연결합니다.</p>
        <label>연결할 진행 단계<select disabled={action.disabled || !!band.createdId} value={band.parent.stepKey}
          onChange={event => setBand({...band, parent:{caseId:band.parent!.caseId, stepKey:event.currentTarget.value}})}>
          {!validParent && <option value={band.parent.stepKey}>연결할 단계를 다시 선택하세요</option>}
          {parentStages.map(stage => <option key={stage.key} value={stage.key}>{stage.position}. {stage.title}</option>)}
        </select></label>
      </>}
      <p>{band.section}{band.middle && " › " + band.middle}{band.procedure && " · 기본 절차 " + band.procedure.revision + "판"}</p>
      <label>{band.parent ? "하위 띠 업무 이름" : "띠 업무 이름"}<input autoFocus required maxLength={200} disabled={action.disabled || !!band.createdId} value={band.title}
        onChange={event => setBand({ ...band, title: event.currentTarget.value })} /></label>
      <div className="work-map-action-buttons">
        <button type="button" disabled={action.disabled} onClick={() => { setBand(null); action.setError(""); if (band.createdId) onCreated("duty:" + band.createdId); }}>{band.createdId ? "나중에 연결" : "취소"}</button>
        <button type="submit" disabled={action.disabled || !band.title.trim() || !validParent}>{band.createdId ? "단계 연결 다시 시도" : band.parent ? "하위 띠 업무 저장" : "띠 업무 저장"}</button>
      </div>
    </form>}
    {editor && (editor.kind === "stage" || stage) && <div className="work-map-stage-form"><p>{editor.details.case.title}{stage && " · " + stage.title}</p>
      <StaffWorkflowTimelineEditor intent={editor.kind === "stage" ? { kind: "addStep" } : { kind: "addDot", step: stage! }}
        stale={stale} locked={action.disabled} onCancel={() => { setEditor(null); action.setError(""); }} onSave={saveStep} /></div>}
    {action.error && <p role="alert" className="work-map-error">{action.error}</p>}
    {action.message && <StatusToast message={action.message} />}
  </section>;
}

export const workMapDragType = "application/x-work-map-nodes";

type RegisterProps = ActionProps & {
  onRegistered?: (result: import("./staff-workflow-whiteboard").WorkflowMapRegistration) => void;
  selectedNodes: readonly WorkMapRegistrationItem[];
  nodes: readonly WorkMapRegistrationItem[];
  onRemove?: (id: string) => void;
  initiallyOpen?: boolean;
  tasks: readonly SharedDuty[];
  today: string;
  onSelectDropped: (ids: string[]) => void;
  dropRequest?: number;
};

export function WorkMapCalendarRegister({ selectedNodes, nodes, tasks, today, onSelectDropped, onRemove, initiallyOpen, dropRequest = 0, ...props }: RegisterProps) {
  const action = useMapWrite(props);
  const panel = useRef<HTMLDetailsElement>(null);
  const heading = useRef<HTMLElement>(null);
  const lastDrop = useRef(dropRequest);
  const [period, setPeriod] = useState<WorkflowMapRegisterPeriod>("today");
  const [anchor, setAnchor] = useState(today);
  const [dragOver, setDragOver] = useState(false);
  const [registered,setRegistered] = useState<ReadonlyMap<string,ReadonlySet<string>>>(() => new Map());
  const bounds = mapRegistrationBounds(period, anchor);
  const periodKey = JSON.stringify([period,bounds?.from,bounds?.to]);
  const submitted = registered.get(periodKey);
  function alreadyRegistered(id: string) {
    for (let end = id.length; end > 0; end = id.lastIndexOf("/", end - 1)) {
      if (submitted?.has(id.slice(0,end))) return true;
    }
    return false;
  }
  const remaining = selectedNodes.filter(node => !alreadyRegistered(node.id));
  const { nodeIds, expectedDuties, stale: missingRevision } = registrationSelection(remaining,tasks);
  const ids = [...nodeIds].sort();
  const tooMany = ids.length > presetSelectionLimit;
  const sameSave = !!selectedNodes.length && !ids.length;
  const valid = !action.disabled && ids.length > 0 && !tooMany && !!bounds && opsDate(bounds.from) && opsDate(bounds.to);

  function openDrop() {
    setPeriod("today"); setAnchor(today);
    if (panel.current) panel.current.open = true;
    heading.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (dropRequest === lastDrop.current) return;
    lastDrop.current = dropRequest;
    openDrop();
  }, [dropRequest, today]);

  function drop(event: DragEvent) {
    if (!event.dataTransfer.types.includes(workMapDragType)) return;
    event.preventDefault();
    setDragOver(false);
    if (action.disabled) return;
    let payload: unknown;
    try { payload = JSON.parse(event.dataTransfer.getData(workMapDragType)); }
    catch { return; }
    if (!Array.isArray(payload) || !payload.length) return;
    const allowed = new Set(nodes.map(node => node.id));
    if (!payload.every(id => typeof id === "string" && allowed.has(id))) return;
    onSelectDropped([...new Set<string>(payload)]);
    openDrop();
  }

  function register(event: FormEvent) {
    event.preventDefault();
    if (!valid || missingRevision) return;
    void action.run(async () => {
      try {
        const result = await props.api.map.register(ids, period, anchor, expectedDuties);
        props.onRegistered?.(result);
        setRegistered(previous => {
          const next = new Map(previous);
          next.set(periodKey,new Set([...(previous.get(periodKey) ?? []), ...ids]));
          return next;
        });
        action.setMessage(result.startOn + (result.startOn === result.dueOn ? "" : " ~ " + result.dueOn) + "에 업무 " +
          result.created.length + "건을 등록했습니다." + (result.covered.length ? " 함께 선택한 하위 항목 " + result.covered.length + "건은 상위 업무에 포함됐습니다." : ""));
        props.onChanged();
      } catch (cause) {
        if (cause instanceof SharedDutyError && cause.code !== "unavailable") props.onChanged();
        throw cause;
      }
    });
  }

  return <details ref={panel} open={initiallyOpen || undefined} className="work-map-calendar-register" data-map-register-drop="" data-drag-over={dragOver || undefined}
    onDragOver={event => { if (!action.disabled && event.dataTransfer.types.includes(workMapDragType)) {
      event.preventDefault(); event.dataTransfer.dropEffect = "copy"; setDragOver(true);
    } }}
    onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragOver(false); }}
    onDrop={drop}>
    <summary ref={heading}>선택 업무 캘린더 등록{selectedNodes.length > 0 && " · " + selectedNodes.length + "개"}</summary>
    <form onSubmit={register} aria-label="캘린더 등록 기간">
      {selectedNodes.length ? <ul className="work-map-registration-selection" aria-label="등록할 항목">{selectedNodes.map(node =>
        <li key={node.id}>{node.title}{alreadyRegistered(node.id) && <span className="work-map-registered-mark">등록됨</span>}{onRemove && <button type="button" className="work-map-remove-item"
          aria-label={node.title + " 선택 해제"} disabled={action.disabled} onClick={() => onRemove(node.id)}>×</button>}</li>)}</ul> : <p>지도에서 항목을 선택하거나 이곳에 끌어 놓으세요.</p>}
      <fieldset disabled={action.disabled}>
        <legend>등록 기간</legend>
        <div className="work-map-action-buttons">{(Object.keys(workflowMapRegisterPeriods) as WorkflowMapRegisterPeriod[]).map(key =>
          <button key={key} type="button" aria-pressed={key === period} onClick={() => setPeriod(key)}>{workflowMapRegisterPeriods[key]}</button>)}</div>
        <label>기준일<input type="date" min="1900-01-01" max="2200-12-31" required value={anchor}
          onChange={event => setAnchor(event.currentTarget.value)} /></label>
        {bounds && <p className="work-map-date-preview" aria-live="polite">{bounds.from}{bounds.from !== bounds.to && " ~ " + bounds.to}</p>}
        {bounds && (!opsDate(bounds.from) || !opsDate(bounds.to)) && <p role="alert">등록 기간의 시작일과 마감일은 1900년부터 2200년 사이여야 합니다.</p>}
      </fieldset>
      <p className="work-map-plan-help">선택한 계획을 내 캘린더의 새 업무로 등록합니다. 상위 항목과 함께 선택한 하위 항목은 그 계획에 포함됩니다.</p>
      {tooMany && <p role="alert">한 번에 100개까지 선택할 수 있습니다.</p>}
      {missingRevision && <p role="alert">선택한 체크 항목이 변경되었습니다. 최신 캘린더에서 다시 선택해 주세요.</p>}
      <button type="submit" disabled={!valid || missingRevision}>{sameSave ? "등록 완료" : submitted?.size ? "추가 업무 등록" : "캘린더에 등록"}</button>
      {action.error && <p role="alert" className="work-map-error">{action.error}</p>}
      {action.message && <StatusToast message={action.message} />}
    </form>
  </details>;
}
