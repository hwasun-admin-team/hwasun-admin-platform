import { DUTY_TIP_MAX_LENGTH, validateDutyPlan, type DutyPlan, type DutyTip } from "./staff-duty-model";
import { seoulToday } from "./directory-presentation";

export { DUTY_TIP_MAX_LENGTH };
export type { DutyTip };

export function listDutyTips(plan: DutyPlan, taskId: string, itemId: string | null): DutyTip[] {
  return (plan.tips ?? []).filter(tip => tip.taskId === taskId && tip.itemId === itemId)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function canWriteDutyTip(plan: DutyPlan, taskId: string, itemId: string | null, actorRoleId: string, referenceDate = seoulToday()): boolean {
  const task = plan.tasks.find(task => task.id === taskId);
  if (!task || !plan.roles.some(role => role.id === actorRoleId) || (itemId !== null && !task.checklist.some(item => item.id === itemId))) return false;
  if (task.roleId === actorRoleId || listDutyTips(plan, taskId, itemId).some(tip => tip.authorRoleId === actorRoleId)) return true;
  return (plan.handoffs ?? []).some(row => row.taskId === taskId && row.itemId === itemId && row.deputyRoleId === actorRoleId
    && row.status === "approved" && !row.assignmentEnded && referenceDate >= row.startDate && referenceDate <= row.endDate);
}

export function saveDutyTip(plan: DutyPlan, taskId: string, itemId: string | null, actorRoleId: string, text: string, at: string, referenceDate?: string): DutyPlan {
  if (!canWriteDutyTip(plan, taskId, itemId, actorRoleId, referenceDate)) throw new Error("담당 업무에 본인 직책의 팁을 작성해 주세요.");
  const body = text.trim();
  if (!body || body.length > DUTY_TIP_MAX_LENGTH) throw new Error(`업무 팁은 1~${DUTY_TIP_MAX_LENGTH}자로 입력해 주세요.`);
  const existing = listDutyTips(plan, taskId, itemId).find(tip => tip.authorRoleId === actorRoleId);
  if (existing?.text === body) return plan;
  if (existing && Date.parse(at) < Date.parse(existing.updatedAt)) throw new Error("팁이 이미 변경되었습니다. 최신 내용을 확인해 주세요.");
  const tip: DutyTip = { taskId, itemId, authorRoleId: actorRoleId, authorRoleTitle: existing?.authorRoleTitle ?? plan.roles.find(role => role.id === actorRoleId)!.title,
    createdAt: existing?.createdAt ?? at, updatedAt: at, text: body };
  return validateDutyPlan({ ...plan, tips: existing ? plan.tips!.map(row => row === existing ? tip : row) : [...plan.tips ?? [], tip] });
}

export function deleteDutyTip(plan: DutyPlan, taskId: string, itemId: string | null, actorRoleId: string): DutyPlan {
  const tips = (plan.tips ?? []).filter(tip => tip.taskId !== taskId || tip.itemId !== itemId || tip.authorRoleId !== actorRoleId);
  return tips.length === (plan.tips?.length ?? 0) ? plan : validateDutyPlan({ ...plan, tips });
}
