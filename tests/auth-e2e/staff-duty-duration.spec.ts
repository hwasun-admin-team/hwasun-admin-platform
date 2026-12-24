import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";
import { activeTitle, openCalendarRecord, scenario, seedCase } from "./staff-workflow-fixture";

for (const width of [320, 1149]) {
  test("시각 선택과 소요 시간으로 종료를 계산하고 자정이 지나면 날짜 변경을 확인한다 · " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    const today = seoulToday();
    await scenario(page, "staff", []);
    const writes: unknown[] = [];
    await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
      writes.push(route.request().postDataJSON().p_command);
      return route.fulfill({ json: { id: "98000000-0000-4000-8000-000000000346" } });
    });
    await page.locator('[data-shared-calendar-date="' + today + '"]').click();
    await page.getByRole("button", { name: "점 일정 등록", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "새 업무", exact: true });
    await dialog.getByLabel("업무 명", { exact: true }).fill("방학 교구 반출 시간 점검");
    await enterSetting(dialog, "schedule");
    const times = dialog.locator(".duty-editor-times");
    const start = times.getByLabel("시작 시간", { exact: true });
    const end = times.getByLabel("종료 시간", { exact: true });
    const due = dialog.getByLabel("마감일", { exact: true });
    const button = (name: string) => times.getByRole("button", { name, exact: true });
    const select = (label: string) => times.getByRole("combobox", { name: label, exact: true });

    await button("시간 없음").click();
    await expect(button("30분")).toBeDisabled();
    await start.press("Alt+ArrowDown");
    await expect(select("시작 시")).toBeFocused();
    await select("시작 시").selectOption("09");
    await select("시작 분").selectOption("30");
    await expect(start).toHaveValue("09:30");
    await button("시작 5분 늦추기").click();
    await expect(start).toHaveValue("09:35");
    await button("시작 5분 앞당기기").click();
    await select("시작 분").press("Escape");
    await expect(button("시작 시각 선택")).toBeFocused();
    await button("1시간").click();
    await expect(end).toHaveValue("10:30");
    await expect(button("1시간")).toHaveAttribute("aria-pressed", "true");
    await button("종료 시각 선택").click();
    await select("종료 시").selectOption("11");
    await select("종료 분").selectOption("45");
    await expect(end).toHaveValue("11:45");
    expect(await times.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await times.screenshot({ path: info.outputPath("duration-picker-" + width + ".png") });
    await button("종료 시각 선택 닫기").click();
    await button("마감만").click();
    await expect(start).toHaveValue("");
    await expect(end).toHaveValue("11:45");
    await start.fill("2360");
    await expect(button("30분")).toBeDisabled();
    await expect(dialog.getByRole("alert")).toContainText("시작 시간");
    await start.fill("2350");
    await button("30분").click();
    await expect(due).toHaveValue(today);
    await expect(end).toHaveValue("11:45");
    await button("기존 시간 유지").click();
    await expect(due).toHaveValue(today);
    await button("30분").click();
    await button("다음 날 00:20 종료").click();
    await expect(dialog.getByLabel("시작일", { exact: true })).toHaveValue(today);
    await expect(due).toHaveValue(dutyDateAdd(today, 1));
    await expect(start).toHaveValue("23:50");
    await expect(end).toHaveValue("00:20");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await applySetting(dialog);
    await expect(dialog.locator("[data-editor-row=schedule]")).toContainText("23:50–00:20");
    expect(writes).toHaveLength(0);
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(writes).toMatchObject([{ op: "create", dueOn: dutyDateAdd(today, 1),
      calendar: { startOn: today, startTime: "23:50", endTime: "00:20" } }]);
  });
}

test("수정 시 임의 분을 유지하고 설정을 취소하면 원래 값으로 돌아온다", async ({ page }) => {
  const task = { ...seedCase(false), dueOn: seoulToday() };
  const { commands } = await scenario(page, "staff", [task], { calendarOverrides: new Map([[task.id, {
    calendar: { startOn: null, importance: "normal", color: null, recurring: false, startTime: "09:07", endTime: "11:25" },
  }]]) });
  const details = await openCalendarRecord(page, activeTitle);
  await details.getByRole("button", { name: "기본 정보 변경", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "업무 수정", exact: true });
  await enterSetting(dialog, "schedule");
  const times = dialog.locator(".duty-editor-times");
  await times.getByRole("button", { name: "시작 시각 선택", exact: true }).click();
  await expect(times.getByRole("combobox", { name: "시작 분" })).toHaveValue("07");
  await times.getByRole("combobox", { name: "시작 시", exact: true }).selectOption("10");
  await times.getByRole("button", { name: "90분" }).click();
  await expect(times.getByLabel("종료 시간", { exact: true })).toHaveValue("11:37");
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  await expect(dialog.locator("[data-editor-row=schedule]")).toContainText("09:07–11:25");
  expect(commands).toHaveLength(0);
});
