import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const id = (n: number) => "98000000-0000-4000-8000-0000000009" + String(n).padStart(2, "0");
const day = "2026-12-16";

for (const width of [320, 1149]) {
  test("월간·주간에서 점·협조 전구·완료가 유지되고 중요 배지는 업무 상세의 대분류 옆에 표시된다 · " + width, async ({ page }, info) => {
    await page.clock.setFixedTime(new Date(day + "T03:00:00Z"));
    await page.setViewportSize({ width, height: 909 });
    const cases = ["공유 통학 차량 운행 점검", "별도 검토할 집행 증빙", "일반 교육 준비", "완료한 행사 기록",
      "연락처 정리", "교구 목록 검토", "장비 정리"].map((title, index) =>
      ({ ...seedCase(index === 3), id: id(index), dutyId: id(index), title, dueOn: day }));
    const priorities = new Map<string, Partial<SharedDuty>>([
      [id(0), { visibility: "team", calendar: { ...defaultSharedDutyCalendar, importance: "normal", priority: "high" } }],
      [id(1), { visibility: "private", calendar: { ...defaultSharedDutyCalendar, importance: "low", priority: "high" } }],
      [id(2), { visibility: "private", calendar: { ...defaultSharedDutyCalendar, importance: "high", priority: "normal" } }],
      [id(3), { visibility: "private", calendar: { ...defaultSharedDutyCalendar, importance: "high", priority: "high" } }],
    ]);
    for (const index of [4, 5, 6]) priorities.set(id(index), { visibility: "private",
      calendar: { ...defaultSharedDutyCalendar, importance: "low", priority: "normal" } });
    const request = {
      id: id(7), caseId: id(0), dutyId: id(0), caseTitle: cases[0].title, stepKey: seedStep.key, stepTitle: seedStep.title,
      dotKey: "check", dotTitle: "통학 차량 배차 협조", occurrenceOn: null, startOn: day, dueOn: day,
      requesterId: ids.operator, requesterName: "합성 요청자", assigneeId: ids.staff, assigneeName: staffName,
      note: "배차 시간 확인", response: "", done: false, revision: 1, canManage: false, canWork: true,
      metadata: emptyDutyMetadata, files: [], sharedFiles: [],
    };
    const independent = { ...request, id: id(8), caseId: id(9), dutyId: id(9),
      caseTitle: "별도 배정", dotTitle: "개별 점으로만 전달된 협조" };
    const { commands } = await scenario(page, "staff", cases, {
      calendarOverrides: priorities,
      dotPlanRpc: route => {
        const params = route.request().postDataJSON();
        return route.fulfill({ json: { rows: [request, independent].filter(plan =>
          (!params.p_plan_id || params.p_plan_id === plan.id) && (!params.p_case_id || params.p_case_id === plan.caseId)) } });
      },
    });
    const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
    const grid = calendar.locator(".shared-duty-calendar-grid");
    const band = (index: number) => grid.locator(".shared-duty-calendar-segment").filter({ hasText: cases[index].title });
    const dot = (index: number) => grid.locator('[data-calendar-header-dot="' + id(index) + '"]');
    const agenda = calendar.locator(".shared-duty-calendar-agenda");
    const star = ".shared-calendar-priority-star";
    for (const mode of ["월간", "주간"]) {
      await calendar.getByRole("button", { name: mode, exact: true }).click();
      await expect(band(0)).toHaveAttribute("data-shape", "bar");
      await expect(calendar.locator(star)).toHaveCount(0);
      await expect(band(0).locator(".shared-calendar-deadline-signal")).toBeVisible();
      await expect(band(0).locator("button")).toHaveAccessibleDescription(/공유 업무/);
      await expect(dot(1).locator(".shared-duty-calendar-dot")).toBeVisible();
      await expect(dot(1)).not.toHaveAccessibleDescription(/중요/);
      await expect(band(2)).toHaveAttribute("data-shape", "bar");
      await expect(band(3)).toHaveCSS("background-color", "rgb(237, 237, 237)");
      await expect(band(3).locator(".shared-calendar-done-mark")).toBeVisible();
      await expect(band(3).locator(".shared-duty-calendar-preview-title")).toHaveCSS("text-decoration-line", "line-through");
      await expect(band(0).locator(".shared-duty-calendar-preview-title")).toHaveCSS("text-decoration-line", "none");
      await expect(band(3).locator(".shared-calendar-deadline-signal")).toHaveCount(0);
      await expect(dot(7)).toHaveAccessibleDescription(/받은 협조/);
      await expect(dot(7).locator(".shared-calendar-dot-bulb")).toBeVisible();
      await expect(dot(8).locator(".shared-calendar-dot-bulb")).toBeVisible();
      await expect(agenda.locator(".shared-agenda-importance")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await grid.screenshot({ path: info.outputPath("priority-" + mode + "-" + width + ".png") });
      const more = grid.locator('[data-overflow-date="' + day + '"]');
      await more.press("Enter");
      const popup = page.locator(".shared-calendar-overflow");
      const row = popup.locator('[data-calendar-overflow-item="' + id(1) + '"]');
      await expect(row).toBeVisible();
      await expect(popup.locator(star)).toHaveCount(0);
      await expect(row.locator("button")).not.toHaveAccessibleDescription(/중요/);
      await popup.getByRole("button", { name: "목록 닫기" }).press("Enter");
      await expect(more).toBeFocused();
    }
    await calendar.getByRole("button", { name: "월간", exact: true }).click();
    const print = calendar.locator(".shared-calendar-print-briefing section").filter({ hasText: "중요업무" });
    await expect(print).not.toContainText(cases[0].title);
    await expect(print).not.toContainText(cases[1].title);
    for (const index of [1,2,0]) {
      const trigger=index === 1 ? dot(index) : band(index).locator("button.shared-duty-calendar-preview");
      await trigger.click();
      const drawer=page.getByRole("dialog",{name:cases[index].title,exact:true});
      const category=drawer.locator(".shared-duty-drawer-category");
      await expect(category).toBeVisible();
      const badge=category.locator("dd[data-important]");
      if (index===2) {
        await expect(badge).toHaveCount(0);
      } else {
        await expect(badge).toHaveText("중요");
        await expect(drawer.locator(".duty-detail-overview")).not.toContainText("중요도");
        expect(await category.evaluate(el=>{
          const label=el.querySelector("dd")!.getBoundingClientRect();
          const badge=el.querySelector("[data-important]")!.getBoundingClientRect();
          return badge.left>=label.right && Math.abs(badge.top+badge.height/2-label.top-label.height/2)<3 && badge.right<=innerWidth;
        })).toBe(true);
        if(index===1) await drawer.screenshot({path:info.outputPath("detail-badge-"+width+".png")});
      }
      await drawer.getByRole("button",{name:"닫기",exact:true}).first().click();
      await expect(drawer).toBeHidden();
    }
    expect(commands).toHaveLength(0);
  });
}
