import { expect, it } from "vitest";
import { dutyDefaultChanges, dutyDefaultKey } from "../src/staff-duty-default-changes";
import type { StaffDutyDefaultOverride } from "../src/staff-duty-defaults-api";
import { dutyFixture, weekly } from "./staff-duty-fixture";

it("marks only real field changes on the exact published card and checklist identity", () => {
  const checklistItem = { id: "child", title: "같은 하위업무 제목", workType: null, schedule: null };
  const plan = dutyFixture(
    { workType: "primary", checklist: [checklistItem], schedule: { ...weekly, weekdays: [...weekly.weekdays] } },
    { checklist: [checklistItem] },
  );
  const [task, sibling] = plan.tasks;
  const currentDomain = plan.domains[0], changedDomain = plan.domains[1];
  const actorId = "fbfc35db-45ea-48f7-8875-168b355bf72c";
  const rows: StaffDutyDefaultOverride[] = [
    { actorId, own: true, taskId: task.id, itemId: "child", title: "현장 하위업무명", domainId: changedDomain.id, domainLabel: "현장 분류", recurring: false },
    { actorId, own: true, taskId: task.id, itemId: null, title: task.title, domainLabel: currentDomain.title, recurring: true },
    { actorId, own: true, taskId: task.id, itemId: "removed-child", title: "삭제된 하위업무명" },
    { actorId, own: false, taskId: sibling.id, itemId: "child", workType: "secondary" },
  ];

  expect(dutyDefaultChanges(plan, rows)).toEqual(new Map([
    [dutyDefaultKey(task.id, "child"), ["내 설정 · 이름 현장 하위업무명 · 업무 분류 현장 분류 · 일반 업무"]],
    [dutyDefaultKey(sibling.id, "child"), ["실무자 설정 · 부업무"]],
  ]));
  expect(plan.tasks.map(entry => entry.checklist[0].title)).toEqual([checklistItem.title, checklistItem.title]);
});
