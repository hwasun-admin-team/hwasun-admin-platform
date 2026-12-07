import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type createSharedDutyApi, type SharedDuty, type SharedDutyScope } from "./shared-staff-duty-api";
import { reserveStaffWorkflowRequest, type createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowMapNode, WorkflowMapSnapshot } from "./staff-workflow-map";
import { workflowStepTitleLimit, type WorkflowCommand, type WorkflowDotSettings, type WorkflowRequirement } from "./staff-workflow-model";

export type MapPlanEdit =
  | {kind: "stage"; estimatedMinutes: number | null; requirement: WorkflowRequirement}
  | (WorkflowDotSettings & {kind: "dot"; important: boolean; evidenceHint: string});

type Options = {
  api: Pick<ReturnType<typeof createStaffWorkflowApi>, "get" | "command">;
  dutyApi: Pick<ReturnType<typeof createSharedDutyApi>, "command">;
  scope: SharedDutyScope;
  canManage: boolean;
  tasks: readonly SharedDuty[];
  snapshot: WorkflowMapSnapshot;
};

const denied = () => new SharedDutyError("access", "이 업무의 이름을 수정할 권한이 없습니다.");
const changed = () => new SharedDutyError("invalid", "다른 창에서 업무가 변경되었습니다. 최신 카드에서 이름을 다시 수정해 주세요.", "revision");

/** Bound to the map snapshot at the moment the card name editor opens. */
export function createMapRenamer({ api, dutyApi, scope, canManage, tasks, snapshot }: Options) {
  const duties = new Map(tasks.map(task => [task.id, task]));
  const cases = new Map(snapshot.cases.map(entry => [entry.id, entry]));
  const linkedRevisions = new Map(snapshot.links.map(link => [link.dutyId, link.sourceRevision]));

  function titleLimit(node: WorkflowMapNode) {
    if (node.stepKey) return workflowStepTitleLimit;
    return duties.get(node.dutyId)?.structure || node.childIndex != null ? 1000 : 200;
  }

  function canRename(node: WorkflowMapNode) {
    const entry = cases.get(node.dutyId);
    if (node.stepKey) {
      if (!entry?.canEdit || entry.status !== "open") return false;
      const stage = entry.stages.find(item => item.key === node.stepKey);
      return !!stage && (!node.dotKey || stage.dots.some(dot => dot.key === node.dotKey));
    }
    const duty = duties.get(node.dutyId);
    if (!duty && !entry) return false;
    if (!canManage && (duty?.assigneeId ?? entry?.assigneeId) !== scope.userId) return false;
    if (node.childIndex != null && !duty?.structure?.checklist[node.childIndex]) return false;
    return !!(duty?.revision ?? entry?.dutyRevision);
  }

  async function rename(node: WorkflowMapNode, input: string, plan?: MapPlanEdit): Promise<void> {
    if (!canRename(node)) throw denied();
    const title = input.trim();
    if (!title || [...title].length > titleLimit(node) || /[\u0000-\u001f\u007f]/u.test(title)) {
      throw new SharedDutyError("invalid", "업무 이름을 " + titleLimit(node) + "자 이내로 입력해 주세요.");
    }
    if (plan && (!node.stepKey || (plan.kind === "dot") !== !!node.dotKey)) throw changed();
    if (title === node.title && !plan) return;
    const entry = cases.get(node.dutyId);
    if (!node.stepKey) {
      const dutyRevision = duties.get(node.dutyId)?.revision;
      const mapRevision = entry?.dutyRevision ?? linkedRevisions.get(node.dutyId);
      if (mapRevision && dutyRevision && dutyRevision !== mapRevision) throw changed();
      const expectedRevision = dutyRevision ?? mapRevision;
      if (!expectedRevision) throw changed();
      const command = { op: "editDetails" as const, id: node.dutyId, childIndex: node.childIndex ?? null, expectedRevision, title };
      const request = await reserveScopedDutyRequest(scope, "hwasun.work-map-rename.v1.", command);
      await dutyApi.command(command, request.id);
      request.release();
      return;
    }

    // The map contains summaries, while the timeline command takes the full stage plan.
    // Read the authoritative plan before touching a single title or a DOT's evidence hint.
    const details = await api.get(node.dutyId);
    if (details.case.status !== "open" || !(details.canEdit || canManage && details.canManage)) throw denied();
    const stage = details.case.steps.find(item => item.key === node.stepKey);
    const dot = node.dotKey ? stage?.subtasks?.find(item => item.key === node.dotKey) : undefined;
    if (!stage || (node.dotKey && !dot)) throw changed();
    if (stage.status === "skipped" && stage.requirement === "required") {
      throw new SharedDutyError("invalid", "생략이 승인된 필수 단계는 기존 계획과 승인 기록을 유지합니다.");
    }
    const currentTitle = dot?.title ?? stage.title;
    if (currentTitle === title && !plan) return;
    if (details.case.revision !== entry?.revision || currentTitle !== node.title) throw changed();

    const subtasks = stage.subtasks ?? [];
    const command: WorkflowCommand = {
      op: "editTimeline", action: "update", id: node.dutyId,
      expectedRevision: entry.revision, stepKey: stage.key, title: dot ? stage.title : title,
      estimatedMinutes: plan?.kind === "stage" ? plan.estimatedMinutes : stage.estimatedMinutes ?? null,
      ...(plan?.kind === "stage" && plan.requirement !== stage.requirement && { requirement: plan.requirement }),
      subtasks: dot ? subtasks.map(item => item.key === dot.key ? {
        ...item, title, ...(plan?.kind === "dot" && { important: plan.important, evidenceHint: plan.evidenceHint.trim(),
          ...(plan.color && { color: plan.color }), ...(plan.recurrence && { recurrence: plan.recurrence }) }),
      } : item) : subtasks,
    };
    const request = await reserveStaffWorkflowRequest(scope, command);
    await api.command(command, request.id);
    request.release();
  }
  return { canRename, titleLimit, rename };
}
