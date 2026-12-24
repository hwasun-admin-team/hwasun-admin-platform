import { expect, test, type Locator } from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");
const labels = ["오늘 마감", "D-1", "D-2", "D-3"];

async function checkCountdowns(rows: Locator, titles: string[]) {
  for (const [index, label] of labels.entries()) {
    const badge = rows.filter({ hasText: titles[index] }).locator(".duty-due-badge");
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(label);
  }
  for (const title of titles.slice(labels.length)) {
    await expect(rows.filter({ hasText: title }).locator(".duty-due-badge")).toHaveCount(0);
  }
}

test("공동 담당과 받은 협조의 마감 3일 전부터 당일까지 캘린더와 오늘의 업무가 같은 표기를 쓴다", async ({ page }, info) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const today = "2026-12-15";
  const now = new Date(today + "T00:10:00+09:00"); // UTC is still the 14th.
  await page.clock.setFixedTime(now);
  const sharedTitles = ["정산서 검토", "일지 확인", "주간 회의", "보고서 제출", "공동 먼 일정", "공동 완료"];
  const duties = sharedTitles.map((title, i) => ({
    ...seedCase(i === 5), id: id(901 + i), dutyId: id(901 + i), title,
    dueOn: i === 5 ? today : "2026-12-" + (15 + i),
  }));
  const plans = ["간식 정산", "급식 점검", "서류 취합", "대여표 대조", "협조 먼 일정", "협조 완료건"].map((dotTitle, i) => ({
    id: id(911 + i), caseId: id(910), dutyId: id(910), caseTitle: "물품 대여", stepKey: seedStep.key, stepTitle: seedStep.title,
    dotKey: "check" + i, dotTitle, occurrenceOn: null, startOn: "2026-12-14", dueOn: duties[i].dueOn,
    requesterId: ids.staff, requesterName: staffName, assigneeId: ids.operator, assigneeName: managerName,
    done: i === 5, completedAt: i === 5 ? now.toISOString() : null, revision: 1, canManage: false, canWork: true,
    color: "#485ba3", metadata: emptyDutyMetadata, note: "수량 확인", response: "", files: [], sharedFiles: [],
  }));
  plans.push({ ...plans[0], id: id(917), dotKey: "mark", dotTitle: "표시일만 있는 협조", startOn: today });
  const dotTitles = plans.map(plan => plan.dotTitle);
  await page.route("**/rest/v1/rpc/portal_staff_duty_defaults_get_v1", route =>
    route.fulfill({ json: { role: "education", boardRoleId: "educator", overrides: [] } }));
  await page.route("**/rest/v1/rpc/portal_staff_duty_board_get_v1", route => route.fulfill({ json: { board: null } }));
  const { commands } = await scenario(page, "operator", duties, {
    calendarOverrides: new Map<string, Partial<SharedDuty>>(duties.map(task => [task.id, {
      visibility: "team", assignmentRole: "coassignee", coAssignees: [{ id: ids.operator, name: managerName }],
      calendar: { ...defaultSharedDutyCalendar, startOn: today, bandScope: "education" },
      ...(task.status === "closed" && { completedAt: now.toISOString() }),
    }])),
    dotPlanRpc: route => {
      const {p_mode, p_plan_id} = route.request().postDataJSON();
      return route.fulfill({json: {rows: p_mode === "one" ? plans.filter(plan => plan.id === p_plan_id) : plans}});
    },
  });

  const agenda = page.locator(".shared-duty-calendar-agenda .shared-duty-calendar-task");
  await expect(agenda.filter({ hasText: dotTitles[6] })).toBeVisible();
  await expect(agenda.filter({ hasText: sharedTitles[5] })).toBeVisible();
  await checkCountdowns(agenda, sharedTitles);
  await checkCountdowns(agenda, dotTitles);
  await checkCountdowns(page.locator(".calendar-shared-summary .shared-calendar-sidebar-list > li"), sharedTitles);
  const inbox = page.locator(".calendar-cooperation-inbox");
  await inbox.getByRole("button", { name: "요청 더 보기" }).click();
  await checkCountdowns(inbox.locator(".calendar-cooperation-row"), dotTitles);
  const dot = page.locator('[data-calendar-cell="2026-12-18"] .shared-duty-calendar-swatch');
  await expect(dot.locator('[data-deadline-state="soon"]')).toBeVisible();
  await expect(dot).toHaveAccessibleDescription(/D-3/);
  await expect(dot.locator(".shared-calendar-dot-bulb")).toHaveCSS("color", "rgb(72, 91, 163)");
  const band = page.locator(".shared-duty-calendar-segment").filter({ has: page.locator('[data-deadline-state="soon"]') }).first();
  await expect(band).toHaveAttribute("data-calendar-band-scope", "education");
  await expect(band.locator(".shared-duty-calendar-preview")).toHaveAccessibleDescription(/오늘 마감|D-[123]/);
  const grid = page.locator(".shared-duty-calendar-grid");
  const summary = page.locator(".calendar-due-today");
  await expect(summary.getByRole("button")).toHaveCount(2);
  for (const title of [sharedTitles[0], dotTitles[0]]) await expect(summary).toContainText(title);
  await expect(grid.locator(".calendar-dot-today .duty-today-mark")).toBeVisible();
  await expect(page.locator('[data-calendar-cell="2026-12-14"] .calendar-dot-today')).toHaveCount(0);
  await expect(grid.locator(".calendar-day-countdown")).toHaveText(labels.slice(1));
  await page.screenshot({ path: info.outputPath("due-calendar.png") });
  await page.setViewportSize({ width: 320, height: 840 });
  await expect(grid.locator(".calendar-day-countdown")).toHaveText(labels.slice(1));
  await grid.screenshot({path: info.outputPath("due-compact.png")});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1149, height: 909 });
  await summary.getByRole("button", {name: "협조 점 업무 열기 · " + dotTitles[0]}).click();
  await expect(page.getByRole("dialog", {name: "점 업무 상세"})).toContainText(dotTitles[0]);

  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  await checkCountdowns(page.locator(".today-columns .today-shared .today-entry"), sharedTitles);
  await checkCountdowns(page.locator(".today-columns .today-cooperation .today-entry"), dotTitles);
  await page.screenshot({ path: info.outputPath("due-today.png") });
  await page.setViewportSize({ width: 320, height: 840 });
  const rows = page.locator(".today-columns .today-entry");
  await expect(rows.locator(".duty-due-badge")).toHaveCount(8);
  expect(await rows.evaluateAll(entries => entries.some(el => el.scrollWidth > el.clientWidth + 1))).toBe(false);
  await page.setViewportSize({ width: 1149, height: 909 });
  await page.getByRole("button", { name: "협조 요청 보기", exact: true }).click();
  await checkCountdowns(page.locator(".tt-panel .tt-inbox > li"), dotTitles);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "공유 업무 보기", exact: true }).click();
  await checkCountdowns(page.locator(".tt-panel .tt-items > li"), sharedTitles);
  expect(commands).toEqual([]);
});

test("휴일에 마감하는 공유 업무는 좁은 월간·주간 달력에서도 휴일명과 마감 표시가 겹치지 않는다", async ({page},info) => {
  const day = "2026-12-25";
  await page.clock.setFixedTime(new Date(day + "T23:58:00+09:00"));
  await page.setViewportSize({ width: 320, height: 840 });
  const duty = { ...seedCase(false), title: "공유 장비 확인", dueOn: day };
  const {commands} = await scenario(page,"staff",[duty],{calendarOverrides:new Map([[duty.dutyId,
    { visibility:"team", calendar:{...defaultSharedDutyCalendar,importance:"high"} }]])});
  const cell = page.locator('[data-calendar-cell="' + day + '"]');
  for (const mode of ["월간","주간"]) {
    await page.getByRole("button",{name:mode,exact:true}).click();
    await expect(cell.locator(".calendar-day-countdown")).toHaveCount(0);
    const due = page.locator(".shared-duty-calendar-segment").filter({hasText:duty.title}).locator(".duty-today-mark");
    const holiday = cell.locator(".shared-duty-calendar-holiday");
    await expect(page.locator(".calendar-due-today button")).toHaveText(duty.title);
    await expect(due).toBeVisible();
    await expect(holiday).toBeVisible();
    const label = await due.boundingBox();
    const name = await holiday.boundingBox();
    expect(name!.y + name!.height).toBeLessThanOrEqual(label!.y);
    await page.locator(".shared-duty-calendar-grid").screenshot({path: info.outputPath("holiday-" + mode + ".png")});
  }
  expect(commands).toEqual([]);
});
