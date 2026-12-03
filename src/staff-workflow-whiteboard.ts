import { opsDate, opsUUID } from "./operations-model";
import { dutyWeekRange } from "./staff-duty-progress";

export type WorkflowWhiteboardPosition = { nodeId: string; x: number; y: number };
export type WorkflowWhiteboardState = {
  rootDutyId: string; title: string | null; revision: number; canEdit: boolean; positions: WorkflowWhiteboardPosition[];
};
export type WorkflowWhiteboardPatch = {
  title?: string | null; positions?: readonly (WorkflowWhiteboardPosition & { dutyRevision?: number })[]; reset?: true;
};
export const workflowMapRegisterPeriods = { today: "오늘", week: "이번 주", month: "이번 달", year: "올해" } as const;
export type WorkflowMapRegisterPeriod = keyof typeof workflowMapRegisterPeriods;
export function mapRegistrationBounds(period: WorkflowMapRegisterPeriod, anchor: string) {
  if (!opsDate(anchor) || !Object.hasOwn(workflowMapRegisterPeriods, period)) return null;
  if (period === "today") return { from: anchor, to: anchor };
  if (period === "week") return dutyWeekRange(anchor);
  const year = Number(anchor.slice(0, 4));
  if (period === "year") return { from: year + "-01-01", to: year + "-12-31" };
  const month = Number(anchor.slice(5, 7));
  return { from: anchor.slice(0, 7) + "-01", to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
}
export type WorkflowMapRegistration = {
  startOn: string; dueOn: string; created: { nodeId: string; dutyId: string }[]; covered: { nodeId: string; byNodeId: string }[];
};
export type WorkflowRegistrationSource = { sourceDutyId: string; nodeId: string; period: WorkflowMapRegisterPeriod; anchorOn: string };

const key = "[A-Za-z0-9][A-Za-z0-9_-]{0,63}";
const nodeParts = new RegExp("^duty:([^/]+)(?:(?:/child:(?:0|[1-9][0-9]?))?(?:/date:([0-9-]+))?|/stage:" + key + "(?:/dot:" + key + ")?)$");

export function validWorkflowMapNodeId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = nodeParts.exec(value);
  return !!match && opsUUID(match[1]) && (!match[2] || opsDate(match[2]));
}

export function parseRegistrationSource(value: unknown, invalid: () => never): WorkflowRegistrationSource {
  const source = value as Partial<WorkflowRegistrationSource> | null;
  if (!source || !opsUUID(source.sourceDutyId) || !validWorkflowMapNodeId(source.nodeId) ||
      source.nodeId.split("/")[0] !== "duty:" + source.sourceDutyId || !opsDate(source.anchorOn) ||
      !source.period || !Object.hasOwn(workflowMapRegisterPeriods, source.period)) return invalid();
  return { sourceDutyId: source.sourceDutyId, nodeId: source.nodeId, period: source.period, anchorOn: source.anchorOn };
}
