import { expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import { calendarFavoriteGroups, calendarQuickCategories } from "../src/shared-duty-calendar-suggestions";
import { railTrashEntries } from "../src/shared-duty-personal-categories";

const today = "2026-12-15";
function duty(id: string, overrides: Partial<SharedDuty> = {}): SharedDuty {
  return {
    id, title: id, assigneeId: "me", assigneeName: "나", assignedByName: "나",
    assignedAt: "2026-12-08T08:00:00Z", dueOn: "2026-12-11", visibility: "private",
    completedAt: null, completedByName: null, structure: { section: "교육운영", workType: null, checklist: [] },
    ...overrides,
  };
}
function favorites(tasks: SharedDuty[]) {
  const sources = calendarQuickCategories([], tasks, undefined, today, () => false, "me", "나");
  const groups = calendarFavoriteGroups(sources, today, () => true);
  return {
    sources,
    mine: groups.find(group => group.key === "history")?.tasks ?? [],
    shared: groups.find(group => group.key === "shared")?.tasks ?? [],
  };
}

it("keeps coassignments, team work, and duties assigned by others out of my default list", () => {
  const other = { assigneeId: "other", assigneeName: "동료", assignedByName: "동료" };
  const { mine, shared, sources } = favorites([
    duty("내가 등록한 팀 업무", { visibility: "team" }),
    duty("이름이 바뀐 계정", { assignedByName: "옛 이름", assignedByMe: true }),
    duty("같은 이름의 다른 계정", { assignedByMe: false }),
    duty("받은 배정", { assignedByName: "동료" }),
    duty("공동 담당", { ...other, coAssignees: [{ id: "me", name: "나" }] }),
    duty("팀 공유", { ...other, visibility: "team" }),
    duty("단계 협조", { ...other, sharedByStageHelp: true }),
    duty("관리자에게만 보임", other),
  ]);
  expect(mine.map(task => task.title).sort()).toEqual(["내가 등록한 팀 업무", "이름이 바뀐 계정"].sort());
  expect(shared.map(task => task.title).sort()).toEqual(["같은 이름의 다른 계정", "받은 배정", "공동 담당", "팀 공유", "단계 협조"].sort());
  expect(shared.every(task => task.recentCount === 0 && !task.canPlace)).toBe(true);
  expect(railTrashEntries(sources, new Set(["task:팀 공유", "task:관리자에게만 보임"])).map(task => task.id))
    .toEqual(["task:팀 공유"]);
});

it("sorts both tabs by my calendar uses and keeps same-name source and copy independent", () => {
  const title = "법정의무교육 이수";
  const old = { assignedAt: "2026-10-01T08:00:00Z", dueOn: "2026-10-01" };
  const sharedByOther = { assignedByName: "동료", assigneeId: "other", visibility: "team" as const };
  const { mine, shared } = favorites([
    duty("original", { ...sharedByOther, title }),
    duty("a", { ...old, title }),
    duty("b", { ...old, assignedAt: "2026-10-02T08:00:00Z", title }),
    duty("오늘 한 번", { assignedAt: "2026-12-15T03:00:00Z", dueOn: today }),
    ...Array.from({ length: 5 }, (_, index) => duty("theirs-" + index, { ...sharedByOther, title: "동료가 자주 쓴 일" })),
  ]);
  expect(mine.map(task => [task.parentId, task.recentCount])).toEqual([["b", 2], ["오늘 한 번", 1]]);
  expect(shared.map(task => [task.title, task.recentCount])).toEqual([[title, 2], ["동료가 자주 쓴 일", 0]]);
  expect(shared[0]).toMatchObject({ parentId: "original", favoriteSource: "shared" });
  expect(mine[0]).toMatchObject({ parentId: "b", favoriteSource: "mine" });
});

it("counts one registration per ribbon and one per explicit extra day, not the automatic repeat days", () => {
  const { mine } = favorites([
    duty("기간", {
      assignedAt: "2026-08-01T02:00:00Z",
      calendar: { startOn: "2026-11-25", recurring: false, importance: "high", color: null },
      datePresence: [
        { date: "2026-11-25", visible: true, childIndex: null },
        { date: "2026-11-26", visible: false, childIndex: null },
        { date: "2026-12-12", visible: true, childIndex: null },
        { date: "2026-12-12", visible: true, childIndex: null },
        { date: "2026-12-13", visible: true, childIndex: 0 },
        { date: "2026-12-16", visible: true, childIndex: null },
      ],
    }),
    duty("반복", { calendar: { startOn: null, recurring: true, repeat: "daily", importance: "low", color: null } }),
    duty("숨김", { datePresence: [{ date: "2026-12-11", visible: false, childIndex: null }] }),
  ]);
  expect(mine.map(task => [task.title, task.recentCount, task.shape])).toEqual([
    ["기간", 2, "bar"], ["반복", 1, "dot"], ["숨김", 0, "bar"],
  ]);
});

it("counts separately placed days in a DOT range, even when both original endpoints are hidden", () => {
  const { mine } = favorites([duty("별도 배치", {
    calendar: { startOn: "2026-12-08", recurring: false, importance: "low", color: null },
    datePresence: [
      { date: "2026-12-08", visible: false, childIndex: null },
      { date: "2026-12-09", visible: true, childIndex: null },
      { date: "2026-12-10", visible: true, childIndex: null },
      { date: "2026-12-11", visible: false, childIndex: null },
    ],
  })]);
  expect(mine[0]).toMatchObject({ recentCount: 2, lastUsedOn: "2026-12-10" });
});
