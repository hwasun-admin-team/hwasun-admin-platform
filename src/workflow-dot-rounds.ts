import { opsDate } from "./operations-model";
import type { WorkflowDotPlanDraft } from "./staff-workflow-dot-plans-api";
import {
  workflowStageSubtaskLimit, workflowStepTitleLimit,
  type WorkflowStageSubtask, type WorkflowStepDefinition,
} from "./staff-workflow-model";

export type DotPeriod = { startOn?: string | null; dueOn?: string | null };
// A day-only calendar bar stores its day as dueOn. An absent parent record
// (e.g. in an archive opened without the calendar) has an unknown lower bound.
export function firstDotDay(period?: DotPeriod) {
  return period?.startOn === null ? period.dueOn : period?.startOn;
}

export function dailyDotRange({startOn, dueOn}: DotPeriod, period?: DotPeriod) {
  if (!opsDate(startOn) || !opsDate(dueOn)) return { error:"매일 반복할 시작일과 종료일을 지정하세요.", count:0 };
  if (startOn > dueOn) return { error:"종료일이 시작일보다 빠릅니다.", count:0 };
  const first = firstDotDay(period);
  if ((first && startOn < first) || (period?.dueOn && dueOn > period.dueOn))
    return { error:"띠 업무 기간 안의 날짜를 선택하세요.", count:0 };
  const count = (Date.parse(dueOn) - Date.parse(startOn)) / 86400000 + 1;
  if (count > 366) return { error:"한 번에 최대 366일을 지정할 수 있습니다.", count:0 };
  return { error:"", count };
}

// Each round is a real timeline dot. Keep the group ID in the existing stable key,
// independent of a later title edit or a change in display order.
export function roundGroup(key: string) {
  return /^(round-[a-f0-9-]{36})-\d+$/.exec(key)?.[1];
}

export function invalidDotPeriod(plans?: readonly WorkflowDotPlanDraft[], period?: DotPeriod) {
  const rounds = new Map<string, WorkflowDotPlanDraft[]>();
  const first = firstDotDay(period);
  for (const plan of plans ?? []) {
    if (plan.daily) {
      if (dailyDotRange(plan,period).error) return true;
      continue;
    }
    const { startOn, dueOn } = plan;
    if (startOn == null && dueOn == null) continue;
    if (!opsDate(startOn) || !opsDate(dueOn) || startOn > dueOn) return true;
    const group = roundGroup(plan.dotKey);
    if (!group && !plan.dotKey.startsWith("batch-")) continue;
    if ((first && startOn < first) || (period?.dueOn && dueOn > period.dueOn)) return true;
    if (!group) continue;
    const series = plan.stepKey + "/" + group;
    const members = rounds.get(series) ?? [];
    members.push(plan);
    rounds.set(series, members);
  }
  for (const members of rounds.values()) {
    members.sort((a,b) => a.dotKey.localeCompare(b.dotKey, "en", { numeric: true }));
    if (members.some((plan,i) => i > 0 && members[i - 1].startOn! > plan.startOn!)) return true;
  }
  return false;
}

export function dotBatch(step: Pick<WorkflowStepDefinition, "key" | "subtasks">, titles: string[],
  rounds: number, days: string[], period: DotPeriod | undefined, groupId: string) {
  const rows = rounds ? Array.from({ length: rounds }, (_,i) => titles[0]?.trim() ? titles[0].trim() + " · " + (i+1) + "차" : "")
    : titles.map(title => title.trim());
  const left = workflowStageSubtaskLimit - (step.subtasks?.length ?? 0);
  if (!rows.length || rows.some(title => !title)) return { error: "점 업무명을 입력해 주세요." } as const;
  if (rows.length > left) return { error: "이 단계에는 점 업무를 " + left + "개까지 더 넣을 수 있어요." } as const;
  if (rows.some(title => [...title].length > workflowStepTitleLimit))
    return { error: "회차를 포함한 점 업무명은 " + workflowStepTitleLimit + "자 이내로 줄여 주세요." } as const;
  const dots: WorkflowStageSubtask[] = rows.map((title,i) => ({
    key: (rounds ? "round-" : "batch-") + groupId + "-" + (i+1), title, done: false, important: false,
  }));
  const plans: WorkflowDotPlanDraft[] = dots.flatMap((dot,i) => days[i] ? [{
    stepKey: step.key, dotKey: dot.key, occurrenceOn: null, startOn: days[i], dueOn: days[i], assigneeId: null, note: "",
  }] : []);
  if (invalidDotPeriod(plans, period)) return { error: rounds ? "띠 기간 안에서 회차 순서대로 날짜를 지정해 주세요." : "띠 기간 안의 날짜를 지정해 주세요." } as const;
  return { dots, plans };
}
