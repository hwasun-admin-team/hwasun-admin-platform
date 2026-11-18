import { seoulToday } from "./directory-presentation";
import { dutyCycleTiming } from "./staff-duty-card-timing";
import { isDutyHandoffManager, validateDutyPlan, type DutyHandoff, type DutyPlan } from "./staff-duty-model";
import { currentHandoffLeaf, dutyDateAdd, dutyHandoffLeaf, listDutyOccurrences, matchesDutyHandoffDates } from "./staff-duty-progress";

export { isDutyHandoffManager } from "./staff-duty-model";
export type { DutyHandoff } from "./staff-duty-model";
export { toggleDutyHandoffCompletion } from "./staff-duty-progress";

export type DutyHandoffCandidate = Pick<DutyHandoff, "occurrenceKey" | "taskId" | "itemId" | "taskTitle" | "itemTitle" | "workDates" | "dueDate">;
export type DutyHandoffProposal = Pick<DutyHandoff, "ownerRoleId" | "deputyRoleId" | "occurrenceKey" | "itemId" | "startDate" | "endDate" | "instructions"> & { id?: string };

function assertPeriod(plan: DutyPlan, start: string, end: string) {
  dutyDateAdd(start, 0);
  dutyDateAdd(end, 0);
  if (start > end || start.slice(0, 4) !== String(plan.year) || end.slice(0, 4) !== String(plan.year)) {
    throw new Error("계획 연도 안에서 휴가 시작일과 종료일을 확인해 주세요.");
  }
}

function activeBeforeEnd(end: string, at: string, referenceDate?: string) {
  const date = referenceDate ?? seoulToday(new Date(at));
  if (dutyDateAdd(date, 0) > end) throw new Error("휴가 기간이 끝난 인계입니다.");
}

function currentLeaf(plan: DutyPlan, row: DutyHandoff) {
  const occurrence = listDutyOccurrences(plan, row.startDate, row.endDate).find(item => item.key === row.occurrenceKey);
  return currentHandoffLeaf(plan, row, occurrence);
}

export function listDutyHandoffCandidates(input: DutyPlan, ownerRoleId: string, startDate: string, endDate: string): DutyHandoffCandidate[] {
  const plan = validateDutyPlan(input);
  assertPeriod(plan, startDate, endDate);
  const tasks = new Map(plan.tasks.map(task => [task.id, task]));
  const result: DutyHandoffCandidate[] = [];
  for (const occurrence of listDutyOccurrences(plan, startDate, endDate)) {
    if (occurrence.roleId !== ownerRoleId) continue;
    const ids = occurrence.checklist.length ? occurrence.checklist.map(item => item.id) : [null];
    for (const itemId of ids) {
      const unit = dutyHandoffLeaf(occurrence, itemId, startDate, endDate);
      if (!unit || unit.done) continue;
      const timing = dutyCycleTiming(tasks.get(occurrence.taskId)!, itemId, unit.workDates, unit.dueDate);
      result.push({ occurrenceKey: occurrence.key, taskId: occurrence.taskId, taskTitle: occurrence.taskTitle,
        itemId, itemTitle: "title" in unit ? unit.title : null, workDates: [...unit.workDates], dueDate: timing?.dueDate ?? null });
    }
  }
  return result;
}

function sameProposal(row: DutyHandoff, proposal: DutyHandoffProposal): boolean {
  return row.occurrenceKey === proposal.occurrenceKey && row.itemId === proposal.itemId &&
    row.ownerRoleId === proposal.ownerRoleId && row.deputyRoleId === proposal.deputyRoleId && row.startDate === proposal.startDate &&
    row.endDate === proposal.endDate && row.instructions === proposal.instructions.trim();
}

export function proposeDutyHandoff(input: DutyPlan, proposal: DutyHandoffProposal, at: string, referenceDate?: string): DutyPlan {
  const plan = validateDutyPlan(input);
  if (typeof proposal.instructions !== "string" || !proposal.instructions.trim() || proposal.instructions.trim().length > 3000) throw new Error("대체자가 수행할 내용을 1~3000자로 입력해 주세요.");
  assertPeriod(plan, proposal.startDate, proposal.endDate);
  const owner = plan.roles.find(role => role.id === proposal.ownerRoleId), deputy = plan.roles.find(role => role.id === proposal.deputyRoleId);
  if (!owner || !deputy || owner.id === deputy.id) throw new Error("원 담당과 서로 다른 대체 직책을 선택해 주세요.");
  const requests = plan.handoffs ?? [];
  const replay = proposal.id ? requests.find(row => row.id === proposal.id) : undefined;
  if (replay) {
    if (!sameProposal(replay, proposal)) throw new Error("같은 인계 요청 번호에 다른 내용이 있습니다.");
    return plan;
  }
  const candidate = listDutyHandoffCandidates(plan, owner.id, proposal.startDate, proposal.endDate)
    .find(unit => unit.occurrenceKey === proposal.occurrenceKey && unit.itemId === proposal.itemId);
  if (candidate) {
    // Changes to days within a recurring cycle retain its key. Retire only old
    // snapshots of this leaf so the owner can propose the updated dates.
    for (const row of requests) {
      if (row.status !== "rejected" && row.occurrenceKey === candidate.occurrenceKey && row.itemId === candidate.itemId &&
        !matchesDutyHandoffDates(row, candidate.workDates, candidate.dueDate)) row.assignmentEnded = true;
    }
  }
  if (requests.some(row => !row.assignmentEnded && row.status !== "rejected" && sameProposal(row, proposal))) return plan;
  activeBeforeEnd(proposal.endDate, at, referenceDate);
  if (!candidate) throw new Error("휴가 기간과 겹치는 원 담당의 미완료 세부업무나 상시 업무를 선택해 주세요.");
  if (requests.some(row => !row.assignmentEnded && row.status === "approved" && row.occurrenceKey === candidate.occurrenceKey && row.itemId === candidate.itemId &&
    row.startDate <= proposal.endDate && row.endDate >= proposal.startDate)) throw new Error("같은 업무와 기간에 이미 승인된 인계가 있습니다.");
  const row: DutyHandoff = { ...candidate, id: proposal.id ?? crypto.randomUUID(), ownerRoleId: owner.id, ownerRoleTitle: owner.title,
    deputyRoleId: deputy.id, deputyRoleTitle: deputy.title, startDate: proposal.startDate, endDate: proposal.endDate,
    instructions: proposal.instructions.trim(), proposedAt: at, status: "pending", reviewedAt: null, reviewedByRoleId: null, acknowledgedAt: null };
  return validateDutyPlan({ ...plan, handoffs: [...requests, row] });
}

export function reviewDutyHandoff(input: DutyPlan, id: string, managerRoleId: string, decision: "approved" | "rejected", at: string, referenceDate?: string): DutyPlan {
  const plan = validateDutyPlan(input), row = plan.handoffs?.find(entry => entry.id === id);
  if (!row || !isDutyHandoffManager(managerRoleId) || !plan.roles.some(role => role.id === managerRoleId)) throw new Error("계획 관리자 직책만 인계 제안을 검토할 수 있습니다.");
  if (decision !== "approved" && decision !== "rejected") throw new Error("승인 또는 반려를 선택해 주세요.");
  if (row.status === decision && row.reviewedByRoleId === managerRoleId) return plan;
  if (row.status !== "pending") throw new Error("이미 검토가 끝난 인계 제안입니다.");
  if (decision === "approved") {
    activeBeforeEnd(row.endDate, at, referenceDate);
    if (!plan.roles.some(role => role.id === row.deputyRoleId)) throw new Error("현재 업무분장표의 대체 직책을 확인해 주세요.");
    if (currentLeaf(plan, row).done) throw new Error("이미 완료한 업무는 인계를 승인할 수 없습니다.");
  }
  row.reviewedByRoleId = managerRoleId;
  row.reviewedAt = at;
  row.status = decision;
  return validateDutyPlan(plan);
}

export function acknowledgeDutyHandoff(input: DutyPlan, id: string, deputyRoleId: string, at: string, referenceDate?: string): DutyPlan {
  const plan = validateDutyPlan(input), row = plan.handoffs?.find(entry => entry.id === id);
  if (!row || row.status !== "approved" || row.deputyRoleId !== deputyRoleId || !plan.roles.some(role => role.id === deputyRoleId)) throw new Error("승인된 인계의 대체 직책만 수신을 확인할 수 있습니다.");
  if (row.acknowledgedAt) return plan;
  activeBeforeEnd(row.endDate, at, referenceDate);
  currentLeaf(plan, row);
  row.acknowledgedAt = at;
  return validateDutyPlan(plan);
}
