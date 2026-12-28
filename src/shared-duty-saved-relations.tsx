import { useCallback, useRef, useState, type ComponentProps } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { WorkflowAttachPreview } from "./staff-workflow-attach-preview";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { dutyDatePlan } from "./shared-duty-calendar-layout";
import type { SharedDuty, SharedDutyScope } from "./shared-staff-duty-api";
import { WorkflowMapBandPairEditor, WorkflowMapRelations } from "./staff-workflow-map-relations";
import { ReadState, useRead } from "./staff-workflow-flow-panel";
import { StaffWorkflowCaseDialog } from "./staff-workflow-workspace";
import { DutySavedReferenceFiles } from "./shared-duty-add-references";
import { DutyRelationHistory } from "./duty-relation-history";
import { WorkMapEvidence } from "./staff-workflow-map-evidence";
import { isWorkflowCalendarBand, type WorkflowSourceRecord } from "./staff-workflow-source-records";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./shared-duty-saved-relations.css";

type RelationProps = ComponentProps<typeof WorkflowMapRelations>;
type Props = Pick<RelationProps, "tasks" | "cases" | "api" | "fileApi" | "canManage" | "onChanged" | "onPendingChange"> & {
  task: SharedDuty;
  childIndex?: number;
  occurrenceOn?: string;
  caseId?: string;
  client: SupabaseClient;
  scope: SharedDutyScope;
  active: () => boolean;
  reloadToken: number;
  locked: boolean;
  procedures?: ComponentProps<typeof WorkflowAttachPreview>["procedures"];
  canStartArchive: boolean;
  onStartArchive: () => void;
  error?: string;
  retrySave?: () => Promise<boolean>;
  onClose: () => void;
};

export function SharedDutySavedRelations(props: Props) {
  const { task, childIndex, caseId, api, fileApi, scope, locked, reloadToken, onChanged } = props;
  const [retry, setRetry] = useState(0);
  const load = useCallback(() => api.map.overview(), [api]);
  const map = useRead(load, reloadToken + retry);
  const [stage, setStage] = useState("");
  const [calendarScope, setCalendarScope] = useState<"whole" | "occurrence">("whole");
  const [pair, setPair] = useState<string | null>(null);
  const [archive, setArchive] = useState<{ id: string; mode: "archive" | "evidence" }>();
  const [previewSteps, setPreviewSteps] = useState(false);
  const [wantEvidence, setWantEvidence] = useState(false);
  const [pending, setPending] = useState(false);
  const changesPending = useCallback((busy: boolean) => {
    setPending(busy);
    props.onPendingChange?.(busy);
  }, [props.onPendingChange]);
  const opener = useRef<HTMLButtonElement | null>(null);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const plan = dutyDatePlan(task, childIndex);
  const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
  const isBand = isWorkflowCalendarBand(task, childIndex);
  const wholeBandAvailable = isBand && childIndex === undefined;
  const calendarDay = props.occurrenceOn ?? plan.dueOn ?? plan.startOn;
  const snapshot = map?.value;
  const hasUndatedOccurrence = !calendarDay && snapshot?.links.some(link =>
    link.dutyId === task.id && link.childIndex === null && link.occurrenceOn === null && !link.wholeCase);
  const canChooseOccurrence = wholeBandAvailable && (!!calendarDay || hasUndatedOccurrence);
  const wholeCase = wholeBandAvailable && (calendarScope === "whole" || !canChooseOccurrence);
  const source: WorkflowSourceRecord = {
    task, title: child?.title ?? task.title, childIndex: childIndex ?? null,
    occurrenceOn: wholeCase ? null : calendarDay,
    done: !!task.completedAt || !!task.completedSubtasks?.some(item => item.index === childIndex),
    ...(wholeCase ? { wholeCase: true } : {}),
  };
  const currentCase = snapshot?.cases.find(row => row.id === caseId);
  const selectedStage = wholeCase ? currentCase?.stages.find(item => item.key === stage)?.key : undefined;
  const peers = wholeCase && snapshot ? snapshot.relatedBands?.filter(row => row.sourceCaseId === caseId || row.targetCaseId === caseId) ?? [] : [];
  const mayAddPeer = wholeCase && snapshot?.cases.some(row => row.id !== caseId && row.canEdit && row.status === "open");
  const common = { api, fileApi, actorId: scope.userId, canManage: props.canManage, locked,
    onChanged, onPendingChange: changesPending };
  const archiveTarget = archive ?? (wantEvidence && caseId ? { id: caseId, mode: "evidence" as const } : undefined);
  function showLinkedArchive(id: string) {
    opener.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setArchive({ id, mode: "archive" });
  }
  function openArchive(button: HTMLButtonElement, mode: "archive" | "evidence", id?: string) {
    opener.current = button;
    if (id) setArchive({ id, mode });
    else setPreviewSteps(true);
  }
  function closeArchive() {
    setArchive(undefined);
    setWantEvidence(false);
    requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : archiveButton.current)?.focus({ preventScroll: true }));
  }

  return <CalendarDrawerShell taskDetail title="상세정보 연동" blocked={pending || locked && !props.retrySave} onClose={props.onClose}>
    <div className="shared-duty-saved-relations">
      <section className="shared-duty-drawer-summary" aria-label="연동할 업무">
        <h3>{source.title}</h3>
        {!canChooseOccurrence && <p>{isBand ? "띠업무" : "점업무"} · {source.wholeCase ? "업무 전체" : source.occurrenceOn ?? "날짜 미정"}</p>}
        {(canChooseOccurrence || wholeCase && currentCase) && <div className="duty-relation-filters">
          {canChooseOccurrence && <label>연동 범위
            <select value={calendarScope} disabled={locked || pending} onChange={e => {
              setCalendarScope(e.currentTarget.value === "whole" ? "whole" : "occurrence");
              setStage("");
              setPair(null);
            }}>
              <option value="whole">띠업무 전체</option>
              <option value="occurrence">{calendarDay ?? "날짜 미정"} 회차</option>
            </select>
          </label>}
          {wholeCase && currentCase && <label>진행 단계
            <select value={selectedStage ?? ""} disabled={locked || pending} onChange={event => setStage(event.currentTarget.value)}>
              <option value="">전체 단계</option>
              {currentCase.stages.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
            </select>
          </label>}
        </div>}
      </section>
      {snapshot ? <>
        <WorkflowMapRelations {...common} cases={props.cases} tasks={props.tasks} snapshot={snapshot} calendarRecord={source}
          focus={{ dutyId: task.id, caseId: wholeCase ? caseId : undefined, stepKey: selectedStage,
            childIndex: source.childIndex, occurrenceOn: source.occurrenceOn }}
          onOpenLinkedCase={showLinkedArchive} />
        {currentCase && (mayAddPeer || peers.length > 0) && <section className="shared-duty-drawer-summary" aria-label="관련 띠업무">
          <h3>관련 띠업무</h3>
          {peers.map(link => {
            const other = snapshot.cases.find(row => row.id === (link.sourceCaseId === caseId ? link.targetCaseId : link.sourceCaseId));
            return other && <div key={link.id} className="duty-relation-peer"><span>{other.title}</span>
              {link.canEdit && <button type="button" className="duty-relation-action" disabled={locked || pending} onClick={() => setPair(link.id)}>
                <WorkflowActionIcon icon="edit" />연결 편집</button>}
            </div>;
          })}
          {pair !== null ? <WorkflowMapBandPairEditor {...common} snapshot={snapshot} anchorCaseId={currentCase.id}
            sourceCaseId={peers.find(link => link.id === pair)?.sourceCaseId ?? currentCase.id}
            targetCaseId={peers.find(link => link.id === pair)?.targetCaseId}
            onClose={() => setPair(null)} /> :
            mayAddPeer &&
            <button type="button" className="duty-relation-action" disabled={locked || pending} onClick={() => setPair("")}>
              <WorkflowActionIcon icon="add" />띠업무 연결</button>}
        </section>}
      </> : <ReadState error={map?.error} retry={() => setRetry(value => value + 1)} />}
      <section className="shared-duty-drawer-summary" aria-label="업무 자료">
        <h3>{child ? "등록 업무의 자료" : "업무 자료"}</h3>
        {currentCase && !child && <WorkMapEvidence node={{ caseId: currentCase.id, materialCount: currentCase.materialCount,
          rollupMaterialCount: currentCase.rollupMaterialCount }} api={api} fileApi={fileApi} active={props.active}
          reloadToken={reloadToken} onOpenCase={showLinkedArchive} />}
        <DutySavedReferenceFiles key={task.id} dutyId={task.id} fileApi={fileApi} sources={snapshot?.cases ?? []}
          canAdd={!!snapshot && !source.done && !snapshot.cases.some(row => row.id === task.id && row.status === "closed") &&
            (props.canManage || task.assigneeId === scope.userId)}
          locked={locked || pending} refresh={reloadToken} active={props.active} onChanged={onChanged} onPending={changesPending} />
        {caseId ? <div className="shared-duty-drawer-actions">
          <button type="button" className="duty-relation-action" ref={archiveButton} aria-haspopup="dialog"
            disabled={locked || pending} onClick={e => openArchive(e.currentTarget, "archive", caseId)}>
            <WorkflowActionIcon icon="archive" />{child ? "등록 업무 보관함 열기" : "업무 보관함 열기"}</button>
          {!child && currentCase?.canEdit && currentCase.status === "open" && <button type="button" className="duty-relation-action"
            aria-haspopup="dialog" disabled={locked || pending} onClick={e => openArchive(e.currentTarget, "evidence", caseId)}>
            <WorkflowActionIcon icon="attach" />제출 자료 추가</button>}
        </div> : childIndex === undefined && props.canStartArchive && <button type="button" className="duty-relation-action" aria-haspopup="dialog"
          disabled={locked || pending} onClick={e => openArchive(e.currentTarget, "evidence")}>
          <WorkflowActionIcon icon="attach" />업무 보관함 만들고 자료 추가</button>}
      </section>
      <DutyRelationHistory api={api.relationHistory} dutyId={task.id} childIndex={wholeCase ? undefined : source.childIndex}
        occurrenceOn={wholeCase ? undefined : source.occurrenceOn} revisionKey={reloadToken} />
      {props.error && <p role="alert">{props.error}</p>}
      {props.retrySave && <button type="button" className="duty-relation-action" onClick={() => void props.retrySave?.()}>
        <WorkflowActionIcon icon="refresh" />저장 다시 시도</button>}
    </div>
    {previewSteps && !caseId && <WorkflowAttachPreview task={task} procedures={props.procedures}
      disabled={locked || pending || !props.canStartArchive} onClose={() => setPreviewSteps(false)}
      onConfirm={() => { setWantEvidence(true); props.onStartArchive(); }} />}
    {archiveTarget && <StaffWorkflowCaseDialog {...archiveTarget} client={props.client} scope={scope} active={props.active}
      canManage={props.canManage} cases={[...props.cases]} tasks={props.tasks} reloadToken={reloadToken}
      onChanged={onChanged} onPendingChange={changesPending} onClose={closeArchive} />}
  </CalendarDrawerShell>;
}
