import { expect, test, type Locator, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, seedCase } from "./staff-workflow-fixture";

const day = "2026-12-25";
const schoolTitle = "크리스마스";
const localTitle = "기독탄신일";
const eventTitle = "성탄절 발표회";
const leaveTitle = "합성 직원 · 반차";

async function mixedDates(page: Page) {
  await page.clock.setFixedTime(new Date(day + "T03:00:00Z"));
  await page.addInitScript(({ day, localTitle }) => {
    const key = "hwasun-academic-schedule-v1";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      schema: 1, revision: 2, notes: {}, teachingDays: {},
      events: [{ id: "local-holiday", category: "holiday", start: day, end: day, text: localTitle, academic: true, color: "#b91c1c" }],
    }));
  }, { day, localTitle });
  const dates = { start: day, end: day };
  const events = [
    { ...dates, source: "academic", id: "school-holiday", kind: "holiday", title: schoolTitle, revision: 4 },
    { ...dates, source: "academic", id: "school-event", kind: "event", title: eventTitle, revision: 1 },
    { ...dates, source: "service", id: "school-leave", kind: "leave", title: leaveTitle, revision: 1 },
  ];
  const writes: unknown[] = [];
  const { commands } = await scenario(page, "operator", [seedCase(false)], {
    institutionRpc: async route => {
      const body = route.request().postDataJSON();
      expect(body.p_project_id).toBe(ids.project);
      expect(body.p_expected_actor_id).toBe(ids.operator);
      if (route.request().url().endsWith("_save_v1")) {
        writes.push(body);
        const row = events.find(e => e.id === body.p_id);
        if (!row || row.revision !== body.p_expected_revision) {
          return route.fulfill({ status: 409, json: { code: "40001" } });
        }
        Object.assign(row, body.p_event, { revision: row.revision + 1 });
        return route.fulfill({ json: { id: row.id, revision: row.revision } });
      }
      return route.fulfill({ json: { projectId: ids.project, actorId: ids.operator, canManage: true, events } });
    },
  });
  return { writes, commands };
}

async function expectAgenda(month: Locator) {
  const rows = month.locator(".schedule-month-events .schedule-entry:visible");
  await expect(rows.filter({ hasText: eventTitle })).toHaveCount(1);
  await expect(rows.filter({ hasText: leaveTitle })).toHaveCount(1);
  await expect(rows.getByText("성탄절", { exact: true })).toHaveCount(1);
  await expect(rows).toHaveCount(3);
  await expect(month.locator('button.schedule-entry[data-source="service"]')).toHaveCount(0);
}

test("work, home and academic views show one Christmas and retain the event and leave", async ({ page }, info) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const { writes, commands } = await mixedDates(page);
  await page.getByRole("group", { name: "업무 범위", exact: true }).getByRole("button", { name: "전체 업무" }).click();
  const agenda = page.locator(".shared-duty-calendar-agenda");
  const entries = agenda.locator(".institution-selected-events");
  await expect(entries).toContainText(leaveTitle);
  await expect(entries).toContainText(eventTitle);
  const name = agenda.locator(".shared-calendar-holiday-name");
  await expect(name).toHaveText(/성탄절/);
  await expect(name).not.toHaveText(/기독탄신일|크리스마스/);
  await expect(entries.getByText(schoolTitle, { exact: true })).toHaveCount(0);
  await expect(entries.getByText(localTitle, { exact: true })).toHaveCount(0);
  const sources = agenda.locator("details.calendar-sources");
  await sources.locator("summary").press("Enter");
  await expect(sources).toContainText(schoolTitle);
  await expect(sources).toContainText(localTitle);
  await sources.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("work-holiday-sources.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation", { name: "빠른 업무 메뉴" }).getByText("업무 홈", { exact: true }).click();
  const preview = page.locator("[data-academic-month]");
  const cell = preview.locator('.admin-mini-month [data-academic-date="' + day + '"]');
  await expect(cell).toHaveAccessibleName(/성탄절 발표회/);
  await expect(cell).toHaveAccessibleName(/합성 직원 · 반차/);
  const label = (await cell.getAttribute("aria-label"))!;
  // The event also contains the word 성탄절. Check the holiday independently.
  expect(label.replace(eventTitle, "").match(/성탄절/g)).toHaveLength(1);
  expect(label).not.toMatch(/기독탄신일|크리스마스/);
  await expect(preview.locator(".admin-mini-events li")).toHaveCount(3);
  await cell.click();
  await expect(page).toHaveURL(new RegExp("view=academic-schedule&date=" + day));
  const schedule = page.locator("#academic-schedule");
  await expectAgenda(schedule.locator(".planner-month"));
  await page.setViewportSize({ width: 1149, height: 909 });
  const chips = schedule.locator('[data-date="' + day + '"] .schedule-chip');
  await expect(chips.filter({ hasText: /^성탄절$/ })).toHaveCount(1);
  await chips.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("academic-unified-month.png") });
  await schedule.locator('[data-action="year"]').click();
  await expectAgenda(schedule.locator('.annual-month[aria-label="2026년 12월"]'));
  expect(writes).toEqual([]);
  expect(commands).toEqual([]);
});

test("legacy monthly planner keeps both editable originals and corrects only the selected record", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const { writes, commands } = await mixedDates(page);
  await page.goto("/?view=monthly-planner&date=" + day);
  await expect(page).toHaveURL(new RegExp("view=academic-schedule&date=" + day));
  const month = page.locator("#academic-schedule .planner-month");
  await expectAgenda(month);
  const sources = month.locator("details.calendar-sources");
  await sources.locator("summary").click();
  const local = sources.locator('[data-event="draft:local-holiday"]');
  const shared = sources.locator('[data-event="school-holiday"]');
  await expect(local).toBeVisible();
  await expect(shared).toBeVisible();
  await sources.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("academic-holiday-sources-320.png") });
  await shared.click();
  const editor = page.locator(".schedule-dialog");
  await expect(editor.getByLabel("일정명")).toHaveValue(schoolTitle);
  await expect(editor.locator(".schedule-filter-hint")).toContainText("한 번만 표시");
  await editor.locator('[name="kind"]').selectOption("event");
  await expect(editor.locator(".schedule-filter-hint")).toContainText("이름이 같습니다");
  await editor.getByLabel("일정명").fill("성탄절 당직 안내");
  await expect(editor.locator(".schedule-filter-hint")).toBeHidden();
  await editor.getByRole("button", { name: "교육원에 공유", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(month.locator(".schedule-entry:visible").filter({ hasText: "성탄절 당직 안내" })).toHaveCount(1);
  await expect(month.locator(".schedule-entry:visible").getByText("성탄절", { exact: true })).toHaveCount(1);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    p_id: "school-holiday", p_expected_revision: 4,
    p_event: { title: "성탄절 당직 안내", kind: "event", start: day, end: day },
  });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("hwasun-academic-schedule-v1")!).events))
    .toMatchObject([{ id: "local-holiday", text: localTitle, category: "holiday" }]);
  expect(commands).toEqual([]);
});
