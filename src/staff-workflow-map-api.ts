import { createWorkMapPresetApi } from "./staff-workflow-presets-api";
import { parseDutyAssignment } from "./shared-duty-assignees";
import { createWorkflowWhiteboardApi, parseBoardHeader, parseRelatedBand, parseWhiteboardState } from "./staff-workflow-whiteboard-api";
import { validSharedDutyColor, type SharedDutyScope } from "./shared-staff-duty-api";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { array, bool, date, integer, malformed, member, record, string, timestamp, uuid } from "./staff-workflow-response";
import { workflowDotRecurrenceLabels, workflowStatusLabels } from "./staff-workflow-model";
import { parseStaffWorkflowFile, workflowMaterialPageSize } from "./staff-workflow-files-api";
import {
  workflowArchiveClassLabels, type WorkflowArchiveClass, type WorkflowMapCase, type WorkflowMapLink,
  type WorkflowMapSnapshot, type WorkflowMapStage, type WorkflowMapEvidencePage, type WorkflowMapDotReference,
} from "./staff-workflow-map";

const count = (input: unknown) => integer(input, 0, Number.MAX_SAFE_INTEGER);
const revision = (input: unknown) => integer(input, 1, Number.MAX_SAFE_INTEGER);
const nullableTimestamp = (input: unknown) => input === null ? null : timestamp(input);
const archiveClass = (input: unknown) => input === null ? null : member(input, workflowArchiveClassLabels);
const repeat = (input: unknown) => input == null ? undefined : member(input, { daily: true, weekly: true, monthly: true });
const nullableString = (input: unknown) => input === null ? null : string(input);

function mapStage(input: unknown): WorkflowMapStage {
  const s = record(input);
  return {
    key: string(s.key), title: string(s.title), status: member(s.status, workflowStatusLabels),
    position: integer(s.position, 1, 30), materialCount: count(s.materialCount),
    dots: array(s.dots).map(input => {
      const dot = record(input);
      if (dot.color != null && !validSharedDutyColor(dot.color)) return malformed();
      return { ...(dot.color && { color: dot.color }), ...(dot.recurrence != null && { recurrence: member(dot.recurrence, workflowDotRecurrenceLabels) }),
        key: string(dot.key), title: string(dot.title), done: bool(dot.done), important: bool(dot.important), materialCount: count(dot.materialCount) };
    }),
  };
}

function mapCase(input: unknown): WorkflowMapCase {
  const c = record(input);
  if (c.status !== "open" && c.status !== "closed") return malformed();
  return {
    ...parseDutyAssignment(c, malformed),
    id: uuid(c.id), title: string(c.title), section: string(c.section), assigneeId: uuid(c.assigneeId), assigneeName: string(c.assigneeName),
    startOn: date(c.startOn), dueOn: date(c.dueOn), status: c.status, revision: revision(c.revision), completedAt: nullableTimestamp(c.completedAt),
    ...(c.workCompletedAt !== undefined && { workCompletedAt: nullableTimestamp(c.workCompletedAt) }),
    ...(c.dutyRevision === undefined ? {} : { dutyRevision: revision(c.dutyRevision) }),
    archiveClass: archiveClass(c.archiveClass), expenditure: c.expenditure === null ? null : bool(c.expenditure),
    purchaseLinked: bool(c.purchaseLinked), recurring: bool(c.recurring), repeat: repeat(c.repeat), canEdit: bool(c.canEdit),
    materialCount: count(c.materialCount), rollupMaterialCount: count(c.rollupMaterialCount),
    stages: array(c.stages).map(mapStage),
  };
}

function mapLink(input: unknown): WorkflowMapLink {
  const l = record(input);
  return {
    id: uuid(l.id), caseId: uuid(l.caseId), stepKey: string(l.stepKey), dutyId: uuid(l.dutyId), title: string(l.title),
    childIndex: l.childIndex === null ? null : integer(l.childIndex, 0, 99), occurrenceOn: date(l.occurrenceOn),
    hasWorkflow: bool(l.hasWorkflow), wholeCase: bool(l.wholeCase),
    sourceRevision: revision(l.sourceRevision), revision: revision(l.revision), recurring: bool(l.recurring), repeat: repeat(l.repeat), canMove: bool(l.canMove),
    completedAt: nullableTimestamp(l.completedAt), startOn: date(l.startOn), dueOn: date(l.dueOn), materialCount: count(l.materialCount),
  };
}

function mapDotReference(value: unknown): WorkflowMapDotReference {
  const row = record(value);
  return {id:uuid(row.id), sourceCaseId:uuid(row.sourceCaseId), sourceStepKey:string(row.sourceStepKey), sourceDotKey:string(row.sourceDotKey),
    targetCaseId:uuid(row.targetCaseId), targetStepKey:string(row.targetStepKey), sourceCaseTitle:string(row.sourceCaseTitle),
    sourceStepTitle:string(row.sourceStepTitle), sourceDotTitle:string(row.sourceDotTitle), targetCaseTitle:string(row.targetCaseTitle),
    targetStepTitle:string(row.targetStepTitle), done:bool(row.done), canEdit:bool(row.canEdit)};
}

type Call = (rpc: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;

export function createStaffWorkflowMapApi(scope: SharedDutyScope, call: Call) {
  async function readMap(metadataOnly: boolean): Promise<WorkflowMapSnapshot> {
    const data = await call(metadataOnly ? "portal_staff_workflow_map_v2" : "portal_staff_workflow_map_v1");
    return { cases: array(data.cases).map(mapCase), links: array(data.links).map(mapLink),
      ...(data.whiteboards === undefined ? {} : { whiteboards: array(data.whiteboards).map(metadataOnly ? parseBoardHeader : parseWhiteboardState) }),
      ...(data.dotReferences === undefined ? {} : { dotReferences: array(data.dotReferences).map(mapDotReference) }),
      ...(data.relatedBands === undefined ? {} : { relatedBands: array(data.relatedBands).map(parseRelatedBand) }) };
  }
  return {
    ...createWorkflowWhiteboardApi(scope, call),
    presets: createWorkMapPresetApi(scope, call),
    read: () => readMap(false),
    overview: () => readMap(true),
    async calendarProgress(): Promise<import("./calendar-overdue-rules").CalendarProgress> {
      const data = await call("portal_staff_calendar_progress_v1");
      return {
        cases: array(data.cases).map(value => {
          const work = record(value);
          return {
            id: uuid(work.id), status: member(work.status, { open: true, closed: true }),
            workCompletedAt: work.workCompletedAt === undefined ? null : nullableTimestamp(work.workCompletedAt),
            stages: array(work.stages).map(value => {
              const stage = record(value);
              return {
                key: string(stage.key), status: member(stage.status, workflowStatusLabels),
                dots: array(stage.dots).map(value => {
                  const dot = record(value);
                  return { key: string(dot.key), done: bool(dot.done) };
                }),
              };
            }),
          };
        }),
        links: array(data.links).map(value => {
          const link = record(value);
          return { caseId: uuid(link.caseId), stepKey: string(link.stepKey),
            occurrenceOn: date(link.occurrenceOn), completedAt: nullableTimestamp(link.completedAt) };
        }),
      };
    },
    async dotReferences(caseId: string): Promise<WorkflowMapDotReference[]> {
      const result = await call("portal_staff_workflow_dot_references_v1", {p_case_id:uuid(caseId)});
      return array(result.items).map(mapDotReference);
    },
    async saveDotReference(source: WorkflowMapCase, stepKey: string, dotKey: string, target: WorkflowMapCase,
      targetStepKey: string, remove?: WorkflowMapDotReference) {
      const args = {p_source_case_id:source.id,p_source_step_key:stepKey,p_source_dot_key:dotKey,p_source_revision:source.revision,
        p_target_case_id:target.id,p_target_step_key:targetStepKey,p_target_revision:target.revision,
        p_remove:!!remove,p_reference_id:remove?.id ?? null};
      const pending = await reserveScopedDutyRequest(scope, "hwasun.staff-workflow-dot-ref.v1.", args);
      const result = await call("portal_staff_workflow_dot_reference_save_v1", {...args,p_request_id:pending.id});
      const id = uuid(result.id);
      if (remove && id !== remove.id) return malformed();
      pending.release();
      return id;
    },
    async evidence(caseId: string, offset = 0): Promise<WorkflowMapEvidencePage> {
      const data = await call("portal_staff_workflow_map_evidence_v1", { p_case_id: uuid(caseId), p_offset: count(offset) });
      const items = array(data.items).map(input => {
        const row = record(input);
        const file = parseStaffWorkflowFile(row.file, uuid(record(row.file).caseId));
        if (file.originalFileId) return malformed();
        const origins = array(row.origins).map(input => {
          const origin = record(input);
          return { caseId: uuid(origin.caseId), caseTitle: string(origin.caseTitle), stepKey: nullableString(origin.stepKey),
            stepTitle: nullableString(origin.stepTitle), dotKey: nullableString(origin.dotKey), dotTitle: nullableString(origin.dotTitle),
            kind: member(origin.kind, { submitted: true, reused: true, linked: true }), linkId: origin.linkId === null ? null : uuid(origin.linkId) };
        });
        return { file, originalCaseTitle: string(row.originalCaseTitle), direct: bool(row.direct), origins };
      });
      const total = count(data.total);
      if (items.length > workflowMaterialPageSize || items.length > total) return malformed();
      return { total, hasMore: bool(data.hasMore), items };
    },
    async move(link: WorkflowMapLink, targetCaseId: string, targetStepKey: string, requestId?: string) {
      const args = { p_link_id: uuid(link.id), p_from_case_id: uuid(link.caseId), p_from_step_key: string(link.stepKey),
        p_target_case_id: uuid(targetCaseId), p_target_step_key: string(targetStepKey), p_link_revision: revision(link.revision),
        p_source_revision: revision(link.sourceRevision) };
      const pending = await reserveScopedDutyRequest(scope, "hwasun.staff-workflow-map-move.v1.", args, requestId);
      const result = await call("portal_staff_workflow_map_move_v1", { ...args, p_request_id: pending.id });
      if (result.id !== link.id) return malformed();
      pending.release();
      return { id: link.id };
    },
    async classify(caseId: string, expectedRevision: number, disposition: WorkflowArchiveClass | null) {
      const result = await call("portal_staff_workflow_map_classify_v1", { p_case_id: uuid(caseId),
        p_expected_revision: revision(expectedRevision), p_archive_class: archiveClass(disposition) });
      if (result.id !== caseId || result.archiveClass !== disposition) return malformed();
      return { id: caseId, archiveClass: disposition, revision: revision(result.revision) };
    },
  };
}
