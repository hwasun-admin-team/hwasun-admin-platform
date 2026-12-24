import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, seedCase } from "./staff-workflow-fixture";

const christmas = "2026-12-25";
const temporary = "2026-12-23";
const draftOnly = "2026-12-22";
const holiday = {
  id: "synthetic-day-off", title: "임시공휴일", kind: "holiday", source: "academic",
  start: temporary, end: temporary, revision: 1,
};

function cell(page: Page, date: string) {
  return page.locator(`[data-calendar-cell="${date}"]`);
}

async function expectHoliday(page: Page, date: string, name: string) {
  const day = cell(page, date).locator("button.shared-duty-calendar-day[data-holiday]");
  await expect(day).toHaveAccessibleName(new RegExp(name));
  await expect(cell(page, date).locator(".shared-duty-calendar-holiday")).toBeVisible();
}

test("all scopes keep national and confirmed holidays in month, week and print without promoting draft days", async ({ page }, info) => {
  await page.clock.setFixedTime(new Date(christmas + "T03:00:00Z"));
  await page.setViewportSize({ width: 1149, height: 909 });
  await page.addInitScript(day => {
    localStorage.setItem("hwasun-academic-schedule-v1", JSON.stringify({
      schema: 1, revision: 1, notes: {}, teachingDays: {},
      events: [{ id: "tentative", text: "합성 임시휴일 초안", start: day, end: day, color: "#ffe1e1", category: "holiday", academic: true }],
    }));
  }, draftOnly);
  const duty = { ...seedCase(false), dueOn: christmas, title: "합성 휴일 근무" };
  const { commands } = await scenario(page, "staff", [duty], {
    institutionRpc: route => {
      expect(route.request().url()).toMatch(/_read_v1$/);
      return route.fulfill({ json: { projectId: ids.project, actorId: ids.staff, canManage: false, events: [holiday] } });
    },
  });
  const scopes = page.getByRole("group", { name: "업무 범위", exact: true });
  const modes = page.getByRole("group", { name: "캘린더 보기 단위", exact: true });
  const agenda = page.locator(".shared-duty-calendar-agenda");
  for (const mode of ["월간", "주간"]) {
    await modes.getByRole("button", { name: mode, exact: true }).click();
    for (const scope of ["내 업무", "공유 업무", "전체 업무"]) {
      await scopes.getByRole("button", { name: scope, exact: true }).click();
      await expectHoliday(page, christmas, "성탄절");
      await expectHoliday(page, temporary, holiday.title);
      await expect(cell(page, draftOnly).locator(".shared-duty-calendar-day[data-holiday]")).toHaveCount(0);
      await expect(agenda).toContainText("성탄절");
      if (scope === "내 업무") await expect(agenda).toContainText(duty.title);
    }
    const academic = page.getByLabel("학사·기관 일정", { exact: true });
    await academic.uncheck();
    await expectHoliday(page, temporary, holiday.title);
    await expectHoliday(page, christmas, "성탄절");
    if (mode === "월간") {
      await expect(cell(page, christmas).locator(".shared-duty-calendar-holiday")).toContainText("성탄절");
      await cell(page, christmas).scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("holiday-month.png") });
      await page.emulateMedia({ media: "print" });
      await expectHoliday(page, christmas, "성탄절");
      await expectHoliday(page, temporary, holiday.title);
      await page.screenshot({ path: info.outputPath("holiday-print.png"), fullPage: true });
      await page.emulateMedia({ media: "screen" });
    }
    await academic.check();
  }
  await page.setViewportSize({ width: 320, height: 812 });
  await expectHoliday(page, christmas, "성탄절");
  await expectHoliday(page, temporary, holiday.title);
  await cell(page, christmas).scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("holiday-week-320.png") });
  const dateButton = cell(page, temporary).locator("button.shared-duty-calendar-day");
  await dateButton.press("Enter");
  await expect(agenda).toContainText(holiday.title);
  await page.keyboard.press("Escape");
  await expect(dateButton).toBeFocused();
  await scopes.getByRole("button", { name: "내 업무", exact: true }).click();
  await dateButton.click();
  const menu = page.locator(".shared-calendar-date-picker");
  await expect(menu).toContainText(holiday.title);
  await menu.getByRole("button", { name: "점 일정 등록" }).click();
  const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
  await expect(editor).toContainText(holiday.title);
  await editor.locator(".duty-editor-date").click();
  await expect(editor.locator(".duty-editor-section")).toContainText(holiday.title);
  expect(await editor.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  expect(commands).toEqual([]);
});

test("a crowded Saturday holiday keeps dots, overflow, leave and ribbon in separate rows", async ({ page }, info) => {
  const day = "2027-12-25";
  await page.clock.setFixedTime(new Date(day + "T02:00:00Z"));
  const duties = Array.from({ length: 6 }, (_, i) => {
    const id = "98000000-0000-4000-8000-00000000010" + i;
    return { ...seedCase(false), id, dutyId: id, title: "합성 성탄절 업무 " + i, dueOn: day };
  });
  await scenario(page, "staff", duties, {
    calendarOverrides: new Map(duties.map(({ dutyId }, i) => [dutyId, {
      visibility: "private" as const, calendar: { startOn: null, recurring: false, importance: i ? "low" as const : "normal" as const, color: null },
    }])),
    institutionRpc: route => route.fulfill({ json: { projectId: ids.project, actorId: ids.staff, canManage: false, events: [
      { ...holiday, id: "leave", title: "합성 직원 · 연차", kind: "leave", source: "service", start: day, end: day },
    ] } }),
  });
  const host = cell(page, day);
  await expectHoliday(page, "2027-12-27", "성탄절 대체공휴일");
  await expect(host.locator(".shared-duty-calendar-swatch")).toHaveCount(4);
  await expect(host.locator(".institution-calendar-day-events")).toBeVisible();
  await expect(host.locator(".shared-duty-calendar-more")).toBeVisible();
  const week = host.locator("xpath=../..");
  await expect(week.locator(".shared-duty-calendar-segment").first()).toBeVisible();
  for (const width of [1149, 1440, 1600, 320, 760]) {
    if (width === 760) await page.emulateMedia({ media: "print" });
    await page.setViewportSize({ width, height: 909 });
    await host.scrollIntoViewIfNeeded();
    await week.screenshot({ path: info.outputPath("holiday-busy-" + width + ".png") });
    const gaps = await host.evaluate(el => {
      const region = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
      const label = region(".shared-duty-calendar-holiday");
      const controls = Array.from(el.querySelectorAll(".shared-duty-calendar-date-head button"), b => b.getBoundingClientRect());
      const bounds = el.getBoundingClientRect();
      const leave = region(".institution-calendar-day-events");
      const bar = el.closest(".shared-duty-calendar-week")!.querySelector(".shared-duty-calendar-segment")!.getBoundingClientRect();
      return [label.top - Math.max(...controls.map(c => c.bottom)), leave.top - label.bottom, bar.top - leave.bottom,
        bounds.right - Math.max(...controls.map(c => c.right)), Math.min(...controls.map(c => c.left)) - bounds.left];
    });
    expect.soft(Math.min(...gaps), width + "px gaps " + gaps).toBeGreaterThanOrEqual(-0.5);
  }
});

test("a manager can designate or correct a holiday with one synthetic institution event", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-21T03:00:00Z"));
  const published = new Map<string, typeof holiday>();
  const { commands } = await scenario(page, "operator", [seedCase(false)], {
    institutionRpc: async route => {
      const body = route.request().postDataJSON();
      if (route.request().url().endsWith("save_v1")) {
        const revision = body.p_expected_revision + 1;
        published.set(body.p_id, { ...body.p_event, id: body.p_id, source: "academic", revision });
        return route.fulfill({ json: { id: body.p_id, revision } });
      }
      return route.fulfill({ json: { projectId: ids.project, actorId: ids.operator, canManage: true, events: [...published.values()] } });
    },
  });
  const scopes = page.getByRole("group", { name: "업무 범위", exact: true });
  const choose = (name: string) => scopes.getByRole("button", { name, exact: true }).click();
  await choose("전체 업무");
  await page.getByRole("button", { name: "기관 확정 일정 등록" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("일정명", { exact: true }).fill("합성 임시공휴일");
  await dialog.getByRole("combobox", { name: "구분" }).selectOption("holiday");
  await dialog.getByLabel("시작일", { exact: true }).fill(temporary);
  await expect(dialog.getByLabel("종료일", { exact: true })).toHaveValue(temporary);
  await dialog.getByRole("button", { name: "확정 일정 저장" }).click();
  await expectHoliday(page, temporary, "합성 임시공휴일");
  await choose("내 업무");
  await expectHoliday(page, temporary, "합성 임시공휴일");
  await choose("전체 업무");
  await cell(page, temporary).locator("button.shared-duty-calendar-day").click();
  await page.keyboard.press("Escape");
  await page.locator(".institution-selected-events").getByRole("button", { name: /합성 임시공휴일/ }).click();
  await dialog.getByRole("combobox", { name: "구분" }).selectOption("event");
  await dialog.getByRole("button", { name: "확정 일정 저장" }).click();
  await expect(cell(page, temporary).locator("[data-holiday]")).toHaveCount(0);
  await choose("공유 업무");
  await expect(cell(page, temporary).locator("[data-holiday]")).toHaveCount(0);
  await expectHoliday(page, christmas, "성탄절");
  expect(published.size).toBe(1);
  expect(commands).toEqual([]);
});

test("national holidays and existing duties survive an institution outage and a retry restores the temporary date", async ({ page }) => {
  await page.clock.setFixedTime(new Date(christmas + "T03:00:00Z"));
  const duty = { ...seedCase(false), dueOn: christmas };
  let offline = true;
  await scenario(page, "staff", [duty], {
    institutionRpc: route => offline
      ? route.fulfill({ status: 503, json: { code: "unavailable" } })
      : route.fulfill({ json: { projectId: ids.project, actorId: ids.staff, canManage: false, events: [holiday] } }),
  });
  const retry = page.getByRole("button", { name: "연차 다시 확인" });
  await expect(retry).toBeVisible();
  await expectHoliday(page, christmas, "성탄절");
  await expect(page.locator(".shared-duty-calendar-agenda")).toContainText(duty.title);
  await expect(cell(page, temporary).locator(".shared-duty-calendar-day[data-holiday]")).toHaveCount(0);
  offline = false;
  await retry.click();
  await expectHoliday(page, temporary, holiday.title);
  await expectHoliday(page, christmas, "성탄절");
});
