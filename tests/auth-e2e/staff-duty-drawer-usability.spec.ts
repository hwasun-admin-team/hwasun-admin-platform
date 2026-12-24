import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { activeTitle, openCalendarRecord, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

test("the overdue list opens an unfinished duty with the same deadline and a text warning", async ({ page }) => {
  const work = seedCase(false);
  work.dueOn = dutyDateAdd(seoulToday(), -1);
  const { commands } = await scenario(page, "staff", [work]);
  const list = page.locator(".shared-calendar-overdue-list");
  await list.getByRole("button", { name: activeTitle, exact: true }).press("Enter");
  await list.getByRole("button", { name: "업무 처리하기" }).click();
  const dates = page.getByRole("dialog", { name: activeTitle, exact: true }).locator(".duty-detail-dates");
  await expect(dates).toContainText("기한 지남");
  await expect(dates.locator("time")).toHaveAttribute("datetime", work.dueOn);
  expect(commands).toEqual([]);
});

test("an extra calendar date has no old deadline and skipped dots do not count toward progress", async ({ page }) => {
  const work = seedCase(false);
  const today = seoulToday();
  work.dueOn = dutyDateAdd(today, -1);
  work.steps = [seedStep, { ...seedStep, key: "skip", title: "생략한 단계", requirement: "optional",
    status: "skipped", subtasks: [{ key: "past", title: "지난 회차 자료", done: false, important: false }] }];
  const { commands } = await scenario(page, "staff", [work], { calendarOverrides: new Map([
    [work.dutyId, { datePresence: [{ date: today, childIndex: null, visible: true }] }],
  ]) });
  const drawer = await openCalendarRecord(page, activeTitle);
  const dates = drawer.locator(".duty-detail-dates");
  await expect(dates.locator("time")).toHaveAttribute("datetime", today);
  await expect(dates).not.toContainText("기한 지남");
  const progress = drawer.getByRole("group", {name: "업무 진행 상황"});
  await expect(progress).toContainText("0/1개 완료");
  await expect(progress).not.toContainText("점 업무 포함");
  expect(commands).toEqual([]);
});

test("long Korean stage titles, keyboard actions and an unsaved edit survive phone rotation", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const title = "각 부서에서 제출한 연말 강사비 지급 명세와 증빙 자료를 한 번 더 확인하기";
  work.steps = [seedStep, { ...seedStep, key: "verify", title }];
  const { commands } = await scenario(page, "staff", [work]);
  const drawer = await openCalendarRecord(page, activeTitle);
  await expect(drawer.locator(".duty-detail-dates")).not.toContainText("기한 지남");
  const stage = drawer.locator('[data-workflow-step="verify"]');
  const toggle = stage.locator(".workflow-stage-toggle");
  const heading = stage.getByRole("heading", { name: title, exact: true });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(heading).toBeVisible();
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(heading).toBeVisible();
  await page.setViewportSize({ width: 568, height: 320 });
  const more = stage.getByRole("button", { name: title + " 단계 더보기", exact: true });
  await more.scrollIntoViewIfNeeded();
  await more.press("ArrowDown");
  const menu = stage.locator(".workflow-stage-popover");
  await expect(menu.locator("strong")).toHaveText(title);
  await expect(menu).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("End");
  const last = menu.getByRole("button").last();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await expect(menu).toBeHidden();
  await more.press("ArrowUp");
  await expect(last).toBeFocused();
  await page.keyboard.press("Home");
  await expect(menu.getByRole("button").first()).toBeFocused();
  // A rapid reopen can coalesce two native popover toggles into a single event.
  await menu.evaluate(element => {
    if (!(element instanceof HTMLElement)) throw new Error("Stage tools must be an HTML popover");
    element.hidePopover();
    element.showPopover();
  });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();

  await stage.getByRole("button", { name: title + " 단계 제목 수정" }).press("F2");
  const field = stage.getByRole("textbox", { name: "단계 제목" });
  await field.fill("합성 증빙 확인 초안");
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(drawer.getByRole("button", { name: "업무 도구", exact: true })).toBeDisabled();
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  const guard = drawer.getByRole("alertdialog", { name: "작성 중인 변경" });
  await guard.getByRole("button", { name: "계속 작성" }).press("Enter");
  await expect(field).toHaveValue("합성 증빙 확인 초안");
  expect(commands).toEqual([]);
});
