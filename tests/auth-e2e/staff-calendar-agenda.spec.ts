import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, seedCase } from "./staff-workflow-fixture";

for (const width of [598, 360]) {
  test(`the selected day's agenda remains readable and opens the right work at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 681 });
    const today = seoulToday();
    const date = dutyDateAdd(today, 1);
    const noAgenda = dutyDateAdd(today, 2);
    const work = { ...seedCase(false), title: "기관 행사 준비를 위한 직원별 담당 업무와 교육실 점검 일정", dueOn: date };
    const overrides = new Map<string, Partial<SharedDuty>>([[work.dutyId, {
      calendar: { startOn: date, recurring: false, importance: "normal", color: "#486ab0" },
    }]]);
    const cooperation = {
      id: "98000000-0000-4000-8000-000000000095", caseId: "98000000-0000-4000-8000-000000000093",
      dutyId: "98000000-0000-4000-8000-000000000093", caseTitle: "교육 프로그램 운영", stepKey: "prepare", stepTitle: "수업 준비",
      dotKey: "supplies", dotTitle: "교구 수량 확인", occurrenceOn: null, startOn: date, dueOn: date, done: false,
      revision: 1, canManage: false, canWork: true, requesterId: ids.operator, requesterName: "합성 요청자",
      assigneeId: ids.staff, assigneeName: "합성 협조자", color: "#704198",
      metadata: { leadTeam: "교육팀", expenditure: true, budgetSource: "지자체", paymentMethod: "카드" }, note: "6개인지 확인해 주세요.", response: "", files: [], sharedFiles: [],
    };
    await page.route("**/rest/v1/rpc/portal_staff_duty_day_order_v1", route => {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.staff, p_keys: null, p_expected_revision: null });
      return route.fulfill({ json: { date: body.p_day, revision: 0, keys: [] } });
    });
    await scenario(page, "staff", [work], {
      calendarOverrides: overrides,
      dotPlanRpc: route => route.fulfill({ json: { rows: [cooperation] } }),
    });
    const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
    const agenda = calendar.locator(".shared-duty-calendar-agenda");
    async function select(day: string) {
      const cell = calendar.locator(`[data-shared-calendar-date="${day}"]`);
      if (!await cell.count()) await calendar.getByRole("button", { name: "다음 달", exact: true }).click();
      await cell.click();
      const close = calendar.getByRole("button", { name: "날짜 메뉴 닫기", exact: true });
      await expect(close).toBeVisible();
      if (width === 360) await close.click();
      else await page.keyboard.press("Escape");
      await expect(cell).toHaveAttribute("aria-expanded", "false");
      await expect(cell).toBeFocused();
    }
    await select(date);
    const dateHeading = agenda.getByRole("heading").first();
    await expect(dateHeading.locator("time")).toHaveAttribute("datetime", date);
    const openWork = agenda.getByRole("button", { name: "업무 상세 보기 · " + work.title, exact: true });
    await expect(openWork).toBeVisible();
    const cooperationRow = agenda.getByRole("listitem").filter({ hasText: cooperation.dotTitle });
    await expect(cooperationRow.getByRole("button", { name: "업무 상세 보기 · " + cooperation.dotTitle, exact: true })).toBeVisible();
    await expect(cooperationRow).toContainText("받은 협조");
    await expect(cooperationRow).toContainText("캘린더 표시일");
    await expect(cooperationRow.getByText("마감", { exact: true })).toHaveCount(0);
    const register = agenda.getByRole("button", { name: "이 날짜에 업무 등록", exact: true });
    await expect(register).toBeVisible();
    expect((await register.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    expect(await openWork.evaluate(button => button.scrollWidth <= button.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    const output = process.env.STAFF_WORKFLOW_SCREENSHOTS;
    if (output && width === 598) {
      await agenda.evaluate(element => element.scrollIntoView({ block: "center" }));
      await page.screenshot({ path: join(output, "선택한-날짜의-업무.png") });
    }
    await openWork.click();
    const drawer = page.getByRole("dialog", { name: work.title, exact: true });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(openWork).toBeFocused();
    await select(noAgenda);
    await expect(dateHeading.locator("time")).toHaveAttribute("datetime", noAgenda);
    await expect(agenda).toContainText("이 날짜에 예정된 업무가 없습니다.");
  });
}
