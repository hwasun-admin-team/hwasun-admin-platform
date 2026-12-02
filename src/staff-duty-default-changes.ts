import { effectiveDutyWorkType, type DutyPlan, type DutySchedule } from "./staff-duty-model";
import type { StaffDutyDefaultOverride } from "./staff-duty-defaults-api";

export function isRepeatingDuty(schedule: DutySchedule): boolean {
  return schedule.kind === "daily" || schedule.kind === "weekly" || schedule.kind === "monthly";
}

export function dutyDefaultKey(taskId: string, itemId: string | null): string {
  return JSON.stringify([taskId, itemId]);
}

const workTypeLabel = { primary: "주업무", secondary: "부업무" } as const;

export function dutyDefaultChanges(plan: DutyPlan, overrides: readonly StaffDutyDefaultOverride[]): Map<string, string[]> {
  const byKey = new Map<string, string[]>();
  const tasks = new Map(plan.tasks.map(task => [task.id, task]));
  const domains = new Map(plan.domains.map(domain => [domain.id, domain.title]));
  for (const row of overrides) {
    const task = tasks.get(row.taskId);
    const item = task?.checklist.find(candidate => candidate.id === row.itemId);
    if (!task || row.itemId !== null && !item) continue;

    const changes: string[] = [];
    if (row.title !== undefined && row.title !== (item?.title ?? task.title)) changes.push(`이름 ${row.title}`);
    const domainId = row.domainId === undefined ? task.domainId : row.domainId;
    const intendedDomainName = domainId ? domains.get(domainId) ?? "미지정" : "미지정";
    if (domainId !== task.domainId || row.domainLabel !== undefined && row.domainLabel !== intendedDomainName) {
      changes.push(`업무 분류 ${row.domainLabel ?? intendedDomainName}`);
    }
    if (row.workType !== undefined && row.workType !== effectiveDutyWorkType(task, item)) {
      changes.push(row.workType === null ? "주·부업무 미지정" : workTypeLabel[row.workType]);
    }
    if (row.recurring !== undefined && row.recurring !== isRepeatingDuty(item?.schedule ?? task.schedule)) {
      changes.push(row.recurring ? "반복 업무" : "일반 업무");
    }
    if (!changes.length) continue;

    const key = dutyDefaultKey(row.taskId, row.itemId);
    const labels = byKey.get(key) ?? [];
    labels.push(`${row.own ? "내 설정" : "실무자 설정"} · ${changes.join(" · ")}`);
    byKey.set(key, labels);
  }
  return byKey;
}
