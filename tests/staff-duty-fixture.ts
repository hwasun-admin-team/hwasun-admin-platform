import { createEmptyDutyPlan, defaultDutySchedule, type DutyPlan, type DutyTask } from "../src/staff-duty-model";
export function dutyFixture(...tasks: Partial<DutyTask>[]): DutyPlan {
  const plan = { ...createEmptyDutyPlan(), year: 2027 };
  plan.tasks = (tasks.length ? tasks : [{}]).map((task, index) => ({
    id: `synthetic-task-${index}`, title: `합성 업무 ${index}`, domainId: plan.domains[0].id, roleId: plan.roles[0].id,
    origin: { kind: "manual", title: `합성 원문 ${index}`, role: "합성 원문 직책" },
    workType: null, schedule: defaultDutySchedule(), scheduleVersion: 0, checklist: [], ...task,
  }));
  return plan;
}
export const weekly = { kind: "weekly", startDate: "2027-01-01", endDate: null, weekdays: [1, 2, 4] } as const;
