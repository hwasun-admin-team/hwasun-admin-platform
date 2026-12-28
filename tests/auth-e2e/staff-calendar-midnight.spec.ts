import { expect, test, type Locator, type Page } from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const first = "2026-12-15", next = "2026-12-16";
const before = new Date(first + "T23:58:00+09:00");
const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");
const shared = ["공동 정산서 제출", "공동 수량 확인", "완료한 공동 검토"];
const cooperation = ["대여 내역 대조", "급식 자료 요청", "완료한 협조"];
const personal = ["개인 교재 정리", "개인 장비 확인"];

async function setup(page: Page) {
  await page.setViewportSize({width: 1440, height: 960});
  await page.clock.install({time: before});
  const duties = [...shared, ...personal].map((title, i) => ({
    ...seedCase(i === 2), id: id(701 + i), dutyId: id(701 + i), title,
    dueOn: i === 1 || i === 4 ? next : first,
    ...(i >= shared.length && {assigneeId: ids.operator, assigneeName: managerName}),
  }));
  const plans = cooperation.map((dotTitle, i) => ({
    id: id(711 + i), caseId: id(710), dutyId: id(710), caseTitle: "물품 대여",
    stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: "check" + i, dotTitle,
    occurrenceOn: null, startOn: "2026-12-14", dueOn: duties[i].dueOn,
    requesterId: ids.staff, requesterName: staffName, assigneeId: ids.operator, assigneeName: managerName,
    done: i === 2, completedAt: i === 2 ? before.toISOString() : null,
    revision: 1, canManage: false, canWork: true, color: "#485ba3", metadata: emptyDutyMetadata,
    note: "자료 확인", response: "", files: [], sharedFiles: [],
  }));
  await page.route("**/rest/v1/rpc/portal_staff_duty_defaults_get_v1", route =>
    route.fulfill({json: {role: "education", boardRoleId: "educator", overrides: []}}));
  await page.route("**/rest/v1/rpc/portal_staff_duty_board_get_v1", route => route.fulfill({json: {board: null}}));
  const overrides = new Map<string, Partial<SharedDuty>>();
  duties.forEach((task, i) => overrides.set(task.id, i < shared.length ? {
    visibility: "team", assignmentRole: "coassignee", coAssignees: [{id: ids.operator, name: managerName}],
    calendar: {...defaultSharedDutyCalendar, startOn: first, bandScope: "education"},
    ...(i === 2 && {completedAt: before.toISOString()}),
  } : {
    visibility: "private", assigneeName: managerName,
    calendar: {...defaultSharedDutyCalendar, importance: "low", startOn: null},
  }));
  return scenario(page, "operator", duties, {
    calendarOverrides: overrides,
    dotPlanRpc: route => route.fulfill({json: {rows: plans}}),
  });
}

async function advance(page: Page) {
  // UTC stays on the 15th throughout. No navigation, manual refresh or refocus.
  const loads: string[] = [];
  page.on("load", () => loads.push(page.url()));
  await page.clock.fastForward(125_000);
  return loads;
}

async function checkLate(rows: Locator) {
  await expect(rows).toHaveCount(3);
  for (const group of [shared, cooperation, personal]) {
    await expect(rows.filter({hasText: group[0]}).locator(".duty-late-badge")).toHaveText("1일 경과");
  }
}

test("열린 캘린더에서 서울 자정에 띠·점·협조 마감과 연체 목록이 함께 전환된다", async ({page}) => {
  const {commands} = await setup(page);
  const grid = page.locator(".shared-duty-calendar-grid");
  const current = grid.locator('.shared-duty-calendar-day[aria-current="date"]');
  const late = page.locator(".shared-calendar-overdue-list .calendar-overdue-row");
  const band = (i: number) => grid.locator(".shared-duty-calendar-preview").filter({hasText: shared[i]});
  const dot = (date: string, title: string) => grid.locator('[data-calendar-cell="' + date + '"]')
    .getByRole("button", {name: "업무 상세 보기 · " + title, exact: true});
  const at = (i: number) => [band(i), ...[cooperation, personal].map(group => dot(i ? next : first, group[i]))];
  await expect(current).toHaveAttribute("data-shared-calendar-date", first);
  // A click on today's cell stores an explicit selection. It must still follow midnight.
  await current.click();
  await page.keyboard.press("Escape");
  const due = page.locator(".calendar-due-today button");
  async function checkToday(i: number) {
    await expect(due).toHaveCount(3);
    for (const group of [shared, cooperation, personal]) {
      await expect(due.filter({hasText: group[i]})).toBeVisible();
    }
    for (const item of at(i)) {
      await expect(item).toHaveAccessibleDescription(/오늘 마감/);
      await expect(item.locator(".duty-today-mark")).toBeVisible();
    }
  }
  await checkToday(0);
  for (const item of at(1)) await expect(item).toHaveAccessibleDescription(/D-1/);
  await expect(late).toHaveCount(0);
  const loads = await advance(page);
  await expect(current).toHaveAttribute("data-shared-calendar-date", next);
  await checkToday(1);
  await expect(page.locator(".admin-topbar-actions > time")).toContainText("12월 16일");
  for (const item of at(0)) await expect(item).toHaveAccessibleDescription(/1일 경과/);
  for (const item of [band(2), dot(first, cooperation[2])]) {
    await expect(item).toBeVisible();
    await expect(item).not.toHaveAccessibleDescription(/오늘 마감|D-1|일 경과/);
  }
  await checkLate(late);
  await expect(current).toHaveAttribute("aria-pressed","true");
  expect(loads).toEqual([]);
  expect(commands).toEqual([]);
});

test("상시 열린 오늘의 업무에서 서울 자정에 D-1이 오늘 마감으로 바뀌고 미완료만 연체로 옮긴다", async ({page}) => {
  const {commands} = await setup(page);
  await page.goto("/?view=common-staff-duties&dutyWindow=today&calendarDate=" + first);
  const calendar = page.locator('a[title="캘린더를 새 창으로 열기"]');
  await expect(calendar).toHaveAttribute("href", /calendarDate=2026-12-15/);
  // 공동 담당 띠의 마감은 행에 남는다. 내 처리 건수에는 대표 담당 업무와 받은 협조만 센다.
  const tasks = page.locator(".today-columns .today-entry");
  const due = (title: string) => tasks.filter({hasText: title}).locator(".duty-due-badge");
  const late = page.locator(".today-late-preview .tt-late-list li");
  for (const group of [shared, cooperation, personal]) await expect(due(group[0])).toHaveText("오늘 마감");
  await expect(page.locator(".today-due-count")).toHaveText("오늘 마감 2건");
  for (const group of [shared, cooperation]) await expect(due(group[1])).toHaveText("D-1");
  await expect(late).toHaveCount(0);
  const loads = await advance(page);
  await expect(page.locator("time[datetime]").first()).toHaveAttribute("datetime", next);
  await expect(calendar).toHaveAttribute("href", /calendarDate=2026-12-16/);
  for (const group of [shared, cooperation, personal]) {
    await expect(due(group[1])).toHaveText("오늘 마감");
    await expect(tasks.filter({hasText: group[0]})).toHaveCount(0);
  }
  await expect(page.locator(".today-due-count")).toHaveText("오늘 마감 2건");
  await checkLate(late);
  expect(loads).toEqual([]);
  expect(commands).toEqual([]);
});

test("절전에서 복귀하면 날짜와 마감을 갱신하고 따로 살펴보던 날짜는 유지한다", async ({page}) => {
  const {commands} = await setup(page);
  const other = page.locator('[data-shared-calendar-date="2026-12-17"]');
  await other.click();
  await page.keyboard.press("Escape");
  await page.clock.setSystemTime(new Date(next+"T00:04:00+09:00"));
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.locator('.shared-duty-calendar-day[aria-current="date"]')).toHaveAttribute("data-shared-calendar-date", next);
  await expect(other).toHaveAttribute("aria-pressed", "true");
  await checkLate(page.locator(".shared-calendar-overdue-list .calendar-overdue-row"));
  expect(commands).toEqual([]);
});

test("고정 창만 활성화된 상태에서 날짜와 마감이 바뀌고 해제해도 동일하다", async ({page}) => {
  const {commands} = await setup(page);
  await page.goto("/?view=common-staff-duties&dutyWindow=today&calendarDate=2026-12-17");
  await page.evaluate(() => {
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true, value: {requestWindow: async () => window.open("about:blank", "_blank", "popup,width=320,height=660")},
    });
  });
  const opened = page.waitForEvent("popup");
  await page.getByRole("button", {name: "항상 위에 고정"}).click();
  const floating = await opened;
  await expect(floating.locator("time[datetime]").first()).toHaveAttribute("datetime", first);
  await page.clock.setSystemTime(new Date(next+"T00:04:00+09:00"));
  await floating.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(floating.locator("time[datetime]").first()).toHaveAttribute("datetime", next);
  for (const group of [shared, cooperation, personal]) {
    await expect(floating.locator(".today-columns .today-entry").filter({hasText: group[1]}).locator(".duty-due-badge")).toHaveText("오늘 마감");
  }
  const count = floating.locator(".today-due-count");
  await expect(count).toHaveText("오늘 마감 2건");
  expect(await count.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.right <= element.ownerDocument.documentElement.clientWidth;
  })).toBe(true);
  await checkLate(floating.locator(".today-late-preview .tt-late-list li"));
  await floating.getByRole("button", {name: "고정 해제", exact: true}).click();
  await expect(page.locator("time[datetime]").first()).toHaveAttribute("datetime", next);
  await expect(page.locator('a[title="캘린더를 새 창으로 열기"]')).toHaveAttribute("href", /calendarDate=2026-12-17/);
  expect(commands).toEqual([]);
});

test("연말 자정에 달이 바뀌어도 새해 첫날이 선택되고 오늘 마감 목록에서 키보드로 업무를 연다", async ({page}) => {
  await page.clock.install({time: new Date("2026-12-31T23:58:00+09:00")});
  await page.setViewportSize({width: 320, height: 840});
  const title = "교육원 새해 첫 운영일 프로그램별 준비물과 교실 배정 최종 확인";
  const duty = {...seedCase(false), title, dueOn: "2027-01-01"};
  const {commands} = await scenario(page, "staff", [duty], {calendarOverrides: new Map([[duty.dutyId, {
    calendar: {...defaultSharedDutyCalendar, startOn: "2026-12-23", importance: "high"},
  }]])});
  const current = page.locator('.shared-duty-calendar-day[aria-current="date"]');
  await expect(current).toHaveAttribute("data-shared-calendar-date", "2026-12-31");
  await current.click();
  await page.keyboard.press("Escape");
  const summary = page.locator(".calendar-due-today");
  await expect(summary).toHaveCount(0);
  const loads = await advance(page);
  await expect(current).toHaveAttribute("data-shared-calendar-date", "2027-01-01");
  await expect(current).toHaveAttribute("aria-pressed","true");
  const open = summary.getByRole("button", {name: "띠 업무 열기 · " + title});
  await expect(open).toBeVisible();
  expect(await open.evaluate(el=>el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(loads).toEqual([]);
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").filter({hasText: title})).toBeVisible();
  expect(commands).toEqual([]);
});
