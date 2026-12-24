import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { openCalendarRecord, openCalendarTool, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

for (const width of [1149, 360, 320]) {
  test(`the duty schedule keeps its summary and checkbox labels together at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 1149 ? 909 : 760 });
    const task = seedCase(false);
    task.title = "월별 운영비 집행 내역 확인";
    task.dueOn = seoulToday();
    task.steps = [
      { ...seedStep, key: "check", title: "증빙 확인", status: "done" },
      { ...seedStep, title: "지출 내역 검토", status: "active" },
    ];
    await scenario(page, "staff", [task], {
      calendarOverrides: new Map([[task.dutyId, {
        visibility: "private", structure: { section: "예산·회계", workType: "primary", checklist: [] },
        calendar: { startOn: task.dueOn, startTime: "09:00", endTime: "17:00", importance: "high", color: null, recurring: false },
        metadata: { leadTeam: "행정팀", expenditure: true, paymentMethod: "카드", budgetSource: "교육청", amount: 256000, memo: "" },
      }]]),
    });
    const commands: unknown[] = [];
    await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
      commands.push(route.request().postDataJSON().p_command);
      return route.fulfill({ json: { id: task.dutyId, revision: 2 } });
    });
    const drawer = await openCalendarRecord(page, task.title);
    const info = drawer.getByRole("region", { name: "업무 기본 정보" });
    const edit = info.getByRole("button", { name: "일정 설정", exact: true });
    await expect(info.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    await edit.click();
    const schedule = info.getByRole("group", { name: "업무 일정", exact: true });
    const undated = schedule.getByRole("checkbox", { name: "날짜 미정" });
    const repeat = schedule.getByRole("checkbox", { name: "반복 업무로 표시" });
    const save = info.getByRole("button", { name: "일정 저장" });
    await expect(undated).toBeFocused();
    await drawer.screenshot({ path: testInfo.outputPath(`schedule-${width}.png`) });

    const overview = info.locator(".duty-detail-overview");
    const top = (await info.boundingBox())!.y;
    const status = (await info.locator(".shared-duty-status-button").boundingBox())!;
    expect(status.y - top).toBeLessThan(24);
    expect((await overview.boundingBox())!.y - status.y - status.height).toBeLessThan(20);
    for (const checkbox of [undated, repeat]) {
      const row = (await checkbox.locator("..").boundingBox())!;
      const box = (await checkbox.boundingBox())!;
      expect(row.height).toBeGreaterThanOrEqual(44);
      expect(box.x - row.x).toBeLessThan(20);
      expect(Math.abs(box.y + box.height / 2 - row.y - row.height / 2)).toBeLessThan(2);
    }
    await expect(save).toBeInViewport({ ratio: 1 });
    expect(await info.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await undated.press("Space");
    await expect(schedule.getByLabel("시작일")).toBeDisabled();
    await expect(schedule.getByLabel("마감일")).toBeDisabled();
    await undated.press("Tab");
    await expect(repeat).toBeFocused();
    await expect(repeat.locator("..")).toHaveCSS("outline-style", "solid");
    await repeat.press("Space");
    await expect(schedule).toContainText("반복 업무에 보관");
    await info.getByRole("button", { name: "취소", exact: true }).click();
    await expect(edit).toBeFocused();
    expect(commands).toHaveLength(0);
    await edit.click();
    await expect(undated).not.toBeChecked();
    await expect(repeat).not.toBeChecked();
    await schedule.getByText("반복 업무로 표시", { exact: true }).click();
    await schedule.getByLabel("반복 주기").selectOption("weekly");
    await drawer.screenshot({ path: testInfo.outputPath(`weekly-${width}.png`) });
    if (width === 1149) {
      await page.emulateMedia({ forcedColors: "active" });
      await expect(repeat).toHaveCSS("appearance", "auto");
      await expect(repeat).toBeChecked();
      await drawer.screenshot({ path: testInfo.outputPath("contrast-1149.png") });
      await page.emulateMedia({ forcedColors: "none" });
    }
    await save.click();
    await expect(schedule).toHaveCount(0);
    expect(commands).toMatchObject([{ op: "setSchedule", id: task.dutyId, schedule: {
      startOn: task.dueOn, dueOn: task.dueOn, recurring: true, repeat: "weekly",
    } }]);
  });
}

test("the mobile child list retains completion and date labels when task names wrap", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const task = seedCase(false);
  task.dueOn = seoulToday();
  const child = "월별 운영비 집행 내역 중 추가 증빙이 필요한 항목 검토";
  await scenario(page, "staff", [task], {
    calendarOverrides: new Map([[task.dutyId, {
      structure: { section: "예산·회계", workType: "primary", checklist: [
        { title: "내역서 제출", workType: "secondary" },
        { title: child, workType: "primary" },
      ] },
      completedSubtasks: [{ index: 0, completedAt: recordedAt, completedByName: staffName }],
    }]]),
  });
  await page.getByRole("button", { name: "목록·완료 체크", exact: true }).click();
  await page.getByRole("button", { name: "업무 상세 보기 · " + task.title, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: task.title, exact: true });
  const list = drawer.locator(".shared-duty-drawer-children");
  await openCalendarTool(drawer, "체크 항목");
  await expect(list).toHaveJSProperty("open", true);
  const rows = list.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("완료 · " + task.dueOn);
  await expect(rows.last()).toContainText(child);
  await expect(rows.last()).toContainText(task.dueOn);
  expect(await list.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await list.screenshot({ path: testInfo.outputPath("children-360.png") });
  await rows.last().getByRole("button").click();
  await expect(page.getByRole("dialog", { name: child })).toBeVisible();
});
