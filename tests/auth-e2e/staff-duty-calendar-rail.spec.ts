import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { earlierId, scenario, seedCase } from "./staff-workflow-fixture";

for (const width of [1149, 320]) test(`favorite and overdue rows share markers and keep dates and actions accessible at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 909 });
  const today = seoulToday();
  const band = { ...seedCase(false), title: "교육 프로그램 운영비 및 교재비 집행 내역 검토", dueOn: dutyDateAdd(today, -8) };
  const dot = { ...seedCase(false), id: earlierId, dutyId: earlierId, title: "합성 점검", dueOn: dutyDateAdd(today, -13) };
  const common = { assignedByMe: true, assignedAt: today + "T08:00:00+09:00" };
  await page.route("**/rest/v1/rpc/portal_staff_duty_defaults_get_v1", route =>
    route.fulfill({ json: { role: "education", boardRoleId: "educator", overrides: [] } }));
  await page.route("**/rest/v1/rpc/portal_staff_duty_board_get_v1", route => route.fulfill({ json: { board: null } }));
  const { commands } = await scenario(page, "staff", [band, dot], {
    browserContext: page.context(),
    calendarOverrides: new Map<string, Partial<SharedDuty>>([
      [band.dutyId, { ...common, calendar: { ...defaultSharedDutyCalendar, color: "#31578f" } }],
      [dot.dutyId, { ...common, calendar: { ...defaultSharedDutyCalendar, importance: "low", color: "#853975" } }],
    ]),
  });
  const overdue = page.locator(".shared-calendar-overdue-list");
  const favorites = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  if (width < 720) await favorites.getByRole("button", { name: "자주 쓰는 업무", exact: true }).click();
  await expect(favorites.getByText("직급 배정과 기본값을 불러오지 못했습니다.", { exact: false })).toHaveCount(0);
  for (const [task, type, name, days] of [[band, "bar", "띠 업무", 8], [dot, "dot", "점 업무", 13]] as const) {
    const row = overdue.getByRole("button", { name: task.title, exact: true });
    await expect(row).toHaveAccessibleDescription(`공유 ${name} · 마감일 ${task.dueOn} · ${days}일 경과`);
    await expect(row).not.toContainText(name);
    await expect(row.locator(".duty-late-badge")).toHaveText(`${days}일 경과`);
    await expect(row.locator("time")).toHaveAttribute("datetime", task.dueOn);
    await expect(row.locator("time")).toHaveText(task.dueOn.slice(5).replace("-", "."));
    const marker = row.locator(".shared-calendar-quick-shape");
    const favorite = favorites.locator('.shared-calendar-quick-item[data-shape="' + type + '"]')
      .filter({ hasText: task.title }).locator(".shared-calendar-quick-shape");
    await expect(favorite).toBeVisible();
    await expect(marker).toBeVisible();
    const style = (el: Element) => {
      const { width, height, borderRadius, backgroundColor } = getComputedStyle(el);
      return { width, height, borderRadius, backgroundColor };
    };
    expect(await marker.evaluate(style)).toEqual(await favorite.evaluate(style));
  }
  const rail = page.locator(".shared-calendar-left-rail");
  await page.evaluate(() => document.fonts.ready);
  await rail.screenshot({ path: info.outputPath("left-rail.png") });
  expect(await favorites.getByRole("tab", { name: "공유 업무", exact: true }).evaluate(tab => {
    const range = document.createRange();
    range.selectNodeContents(tab);
    return range.getClientRects().length;
  })).toBe(1);
  const overflow = () => rail.locator(".shared-calendar-quick-groups, .calendar-overdue-items, .shared-calendar-quick-body")
    .evaluateAll(nodes => nodes.some(node => node.scrollWidth > node.clientWidth + 1));
  expect(await overflow()).toBe(false);
  const more = favorites.getByRole("button", { name: new RegExp("^업무 도구 · " + band.title) });
  await more.press("Enter");
  const actions = favorites.locator(".shared-calendar-quick-tools:visible");
  await expect(actions).toBeVisible();
  expect(await overflow()).toBe(false);
  await actions.getByRole("button").first().press("Escape");
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const overdueRow = overdue.getByRole("button", { name: band.title, exact: true });
  await overdueRow.press("Enter");
  await expect(overdueRow.locator("time")).toHaveText("마감일 " + band.dueOn);
  expect(await overflow()).toBe(false);
  await overdue.getByRole("button", { name: "업무 처리하기", exact: true }).press("Escape");
  await expect(overdueRow).toBeFocused();
  await expect(overdueRow).toHaveAttribute("aria-expanded", "false");
  await expect(overdue).not.toContainText("마감 14일 후");
  const recurring = page.getByRole("complementary", { name: "반복 업무", exact: true });
  await expect(recurring.getByRole("button", { name: "반복 업무 추가" })).toBeVisible();
  await expect(recurring).not.toContainText("기존 업무를 반복 업무로 지정하세요");
  expect(commands).toEqual([]);
});
