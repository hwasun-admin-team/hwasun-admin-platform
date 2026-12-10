import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { calendarWeekStart } from "../../src/staff-duty-calendar-days";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { WorkflowDotExpense } from "../../src/staff-workflow-dot-expense";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

test("calendar lists distinct DOT expense pairs including undated work and shows a scheduled DOT's own pair", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const midMonth = seoulToday().slice(0, 7) + "-15";
  const start = calendarWeekStart(midMonth);
  const date = dutyDateAdd(start, 3);
  const dueOn = dutyDateAdd(start, 6);
  const scheduledExpense = { budgetSource: "교육청", paymentMethod: "카드" } satisfies WorkflowDotExpense;
  const undatedExpense = { budgetSource: "지자체", paymentMethod: "계좌이체" } satisfies WorkflowDotExpense;
  const plannedTitle = "합성 일정의 점 지출";
  const subtask = { title: plannedTitle, key: "scheduled", expense: scheduledExpense, important: false, done: false };
  const undated = { ...subtask, key: "undated", title: "합성 날짜 없는 점 지출", expense: undatedExpense };
  const work = { ...seedCase(false), dueOn, steps: [{ ...seedStep, subtasks: [subtask, undated] }] };
  const dotId = "98000000-0000-4000-8000-000000000096";
  const plan = {
    id: dotId, caseId: activeId, dutyId: activeId, caseTitle: work.title, stepKey: seedStep.key, stepTitle: seedStep.title,
    dotKey: subtask.key, dotTitle: subtask.title, occurrenceOn: null, startOn: date, dueOn: date,
    requesterId: ids.staff, requesterName: staffName, assigneeId: ids.staff, assigneeName: staffName,
    note: "", response: "", done: false, revision: 1, canManage: true, canWork: true,
    metadata: emptyDutyMetadata, expense: scheduledExpense, files: [], sharedFiles: [],
  };
  await scenario(page, "staff", [work], {
    calendarOverrides: new Map([[activeId, {
      calendar: { importance: "normal", startOn: start, recurring: false, color: null },
      dotExpenses: [scheduledExpense, undatedExpense, scheduledExpense],
    }]]),
    dotPlanRpc: async (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      await route.fulfill({ json: { rows: [plan] } });
    },
  });

  const ribbon = page.locator(".shared-duty-calendar-segment").getByRole("button", { name: "업무 상세 보기 · " + work.title, exact: true });
  await expect(ribbon).toHaveAccessibleDescription(/점 업무 지출 교육청·카드, 지자체·계좌이체/);
  const badges = ribbon.locator(".shared-calendar-expense-full");
  await expect(badges).toHaveText(["교육청·카드", "지자체·계좌이체"]);
  await expect(badges.first()).toBeVisible();
  const dot = page.locator(`.shared-duty-calendar-swatch[data-inbox-identity="dot:${dotId}"]`);
  await expect(dot).toHaveAccessibleDescription(/점 업무 지출 교육청·카드/);
  await expect(dot).not.toHaveAccessibleDescription(/지자체/);
  const dotPreview = page.locator(`.shared-duty-calendar-preview[data-inbox-identity="dot:${dotId}"]`);
  await expect(dotPreview.locator(".shared-calendar-expense-short")).toHaveText("교·카드");
  await expect(dotPreview.locator(".shared-calendar-expense-short")).toBeVisible();
  await ribbon.hover();
  const hint = page.getByRole("tooltip");
  await expect(hint.getByText("교육청·카드, 지자체·계좌이체", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(`[data-shared-calendar-date="${date}"]`).click();
  await page.getByRole("button", { name: "주간", exact: true }).click();
  const agenda = page.locator(".shared-duty-calendar-agenda");
  await expect(agenda.locator(`[data-agenda-task="${activeId}"]`)).toContainText("교육청·카드, 지자체·계좌이체");
  const planned = agenda.locator(`[data-agenda-task="${dotId}"]`);
  await expect(planned).toContainText("교육청·카드");
  await expect(planned).not.toContainText("지자체");
  await expect(dotPreview.locator(".shared-calendar-expense-count")).toHaveText("지출");
  await expect(dotPreview.locator(".shared-calendar-expense-count")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
