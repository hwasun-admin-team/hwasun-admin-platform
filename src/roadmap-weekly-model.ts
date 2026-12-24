import { opsDate } from "./operations-model";
import { dutyDateAdd, dutyWeekRange } from "./staff-duty-progress";

export type WeeklyTask = { title: string; startOn: string; dueOn: string };
export type RoadmapWeeklyInput = { goal: string; weeks: WeeklyTask[] };
export const maxWeeklyTasks = 8;
export const lastPlanDay = "2200-12-31";

const earlier = (a: string, b: string) => a < b ? a : b;
const later = (a: string, b: string) => a > b ? a : b;
const blank = (startOn: string, dueOn: string): WeeklyTask => ({ startOn, dueOn, title: "" });

// An assigned deadline takes precedence over the January example. Start in
// its fourth-to-last week and shorten the plan for an imminent deadline.
export function newWeeklyPlan(today: string, deadline: string): RoadmapWeeklyInput {
  let start = later(today, "2027-01-04");
  if (deadline) start = earlier(deadline, later(today, dutyDateAdd(dutyWeekRange(deadline).from, -21)));
  else if (new Date(start).getUTCDay() % 6 === 0) start = earlier(lastPlanDay, dutyDateAdd(dutyWeekRange(start).from, 7));
  const limit = deadline || lastPlanDay;
  const weeks: WeeklyTask[] = [];
  while (weeks.length < 4 && start <= limit) {
    const monday = dutyWeekRange(start).from;
    const last = deadline && dutyWeekRange(deadline).from === monday;
    const dueOn = last ? deadline : earlier(limit, later(start, dutyDateAdd(monday, 4)));
    weeks.push(blank(start, dueOn));
    if (last || dueOn === limit) break;
    start = dutyDateAdd(monday, 7);
  }
  return { goal: "", weeks };
}

export function appendWeek(after: string, deadline: string): WeeklyTask | null {
  const limit = deadline || lastPlanDay;
  if (!opsDate(after) || after >= limit) return null;
  const nextMonday = dutyDateAdd(dutyWeekRange(after).from, 7);
  const startOn = nextMonday <= limit ? nextMonday : dutyDateAdd(after, 1);
  return blank(startOn, earlier(limit, dutyDateAdd(startOn, 4)));
}

export function validWeeklyDraft(value: unknown): value is RoadmapWeeklyInput {
  const data = value as Partial<RoadmapWeeklyInput> | null;
  return !!data && typeof data.goal === "string" && data.goal.length <= 1000 &&
    Array.isArray(data.weeks) && data.weeks.length >= 1 && data.weeks.length <= maxWeeklyTasks &&
    data.weeks.every(w => w && typeof w.title === "string" && w.title.length <= 200 &&
      opsDate(w.startOn, true) && opsDate(w.dueOn, true));
}

export function weeklyIssue({ goal, weeks }: RoadmapWeeklyInput, limit: string) {
  if (!goal.trim()) return { field: "goal", message: "무엇을 확인하면 과제가 끝나는지 적어 주세요." };
  for (const [i, week] of weeks.entries()) {
    const issue = (field: keyof WeeklyTask, why: string) => ({ field: field + i, message: (i + 1) + "주차 " + why });
    if (!week.title.trim()) return issue("title", "할 일을 적어 주세요.");
    if (!opsDate(week.startOn)) return issue("startOn", "시작일을 확인해 주세요.");
    if (!opsDate(week.dueOn)) return issue("dueOn", "마감일을 확인해 주세요.");
    if (i && week.startOn <= weeks[i - 1].dueOn) return issue("startOn", "시작일은 앞 주차 마감일 다음 날부터 선택하세요.");
    if (week.dueOn < week.startOn) return issue("dueOn", "마감일이 시작일보다 빠릅니다.");
    if (week.dueOn > dutyDateAdd(week.startOn, 6)) return issue("dueOn", "기간은 시작일을 포함해 7일 이내로 정해 주세요.");
    if (limit && week.dueOn > limit) return issue("dueOn", "마감일은 과제 기한인 " + limit + "까지 선택하세요.");
  }
  return null;
}
