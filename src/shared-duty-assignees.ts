import { opsUUID } from "./operations-model";

export type DutyAssignee = { id: string; name: string };
export type DutyAssignment = {
  coAssignees?: DutyAssignee[];
  assignmentRole?: "primary" | "coassignee" | "viewer";
};
type AssignedDuty = DutyAssignment & { assigneeId: string; assigneeName: string };

export function dutyAssignees(duty: AssignedDuty): DutyAssignee[] {
  const primary = { id: duty.assigneeId, name: duty.assigneeName };
  const people = new Map([[primary.id, primary]]);
  for (const person of duty.coAssignees ?? []) if (!people.has(person.id)) people.set(person.id, person);
  return [...people.values()];
}

/** Used for display/filter membership. Edit, completion and forwarding still use the primary assignee and server permissions. */
export function isDutyAssignedTo(duty: AssignedDuty, id: string) {
  return duty.assigneeId === id || !!duty.coAssignees?.some(person => person.id === id);
}

export function dutyAssigneeLabel(duty: AssignedDuty) {
  return dutyAssignees(duty).map(person => person.name).join(", ");
}

export function parseDutyAssignment(row: Record<string, unknown>, invalid: () => never): DutyAssignment {
  const role = row.assignmentRole;
  if (role !== undefined && role !== "primary" && role !== "coassignee" && role !== "viewer") return invalid();
  const result: DutyAssignment = role === undefined ? {} : { assignmentRole: role };
  if (row.coAssignees === undefined) return result;
  if (!Array.isArray(row.coAssignees)) return invalid();
  const seen = new Set([row.assigneeId]);
  result.coAssignees = row.coAssignees.map(person => {
    if (!person || !opsUUID(person.id) || typeof person.name !== "string" || !person.name.trim() || seen.has(person.id)) return invalid();
    seen.add(person.id);
    return { id: person.id, name: person.name };
  });
  return result;
}

/** The selected people form a set; a different click order must replay the identical request. */
export function normalizeDutyAssignment<T extends { assigneeId: string; coAssigneeIds?: string[] }>(task: T): T {
  if (task.coAssigneeIds === undefined) return task;
  const { coAssigneeIds, ...rest } = task;
  const ids = [...new Set(coAssigneeIds.filter(id => id !== task.assigneeId))].sort();
  return (ids.length ? { ...rest, coAssigneeIds: ids } : rest) as T;
}

export const dutyAssignmentErrors: Record<string, string> = {
  staff_duty_coassignee_unavailable: "함께 담당할 수 있는 직원이 변경됐습니다. 담당자 목록에서 다시 선택해 주세요.",
  staff_duty_invalid_coassignees: "추가 담당자를 현재 기관의 직원 목록에서 다시 선택해 주세요.",
  staff_duty_coassignees_conflict: "해당 날짜에 담당자가 다른 업무가 이미 등록돼 있습니다. 기존 업무를 확인해 주세요.",
};
