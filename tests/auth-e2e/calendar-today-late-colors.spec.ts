import { expect, test, type Locator } from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");

async function expectLate(row: Locator, days: number) {
  const badge = row.locator(".duty-late-badge");
  await expect(badge).toBeVisible();
  await expect(badge).toContainText(days + "일 경과");
  await expect(badge).toHaveCSS("color", "rgb(148, 32, 68)");
}

test("공동 담당과 받은 협조는 고유색을 유지하고 캘린더와 오늘의 업무에서 같은 경과일을 표시한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  // Seoul has crossed midnight. UTC is still the 15th.
  const now = new Date("2026-12-16T00:10:00+09:00");
  await page.clock.setFixedTime(now);
  const duties = ["공동 정산", "오늘 점검", "내일 점검", "이미 완료"].map((title, i) => ({
    ...seedCase(i === 3), id: id(801+i), dutyId: id(801+i), title,
    dueOn: ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-13"][i],
  }));
  const request = {
    id: id(811), caseId: id(810), dutyId: id(810), caseTitle: "물품 대여", stepKey: seedStep.key, stepTitle: seedStep.title,
    dotKey: "check", dotTitle: "대여표 대조", occurrenceOn: null, startOn: "2026-12-11", dueOn: "2026-12-14",
    requesterId: ids.staff, requesterName: staffName, assigneeId: ids.operator, assigneeName: managerName,
    done: false, revision: 1, canManage: false, canWork: true, color: "#485ba3", metadata: emptyDutyMetadata,
    note: "수량 확인", response: "자료 제출", files: [], sharedFiles: [],
  };
  const displayOnly = { ...request, id: id(812), dotKey: "mark", dotTitle: "표시일만 있는 협조", startOn: request.dueOn };
  await page.route("**/rest/v1/rpc/portal_staff_duty_defaults_get_v1", route =>
    route.fulfill({json:{role:"education",boardRoleId:"educator",overrides:[]}}));
  await page.route("**/rest/v1/rpc/portal_staff_duty_board_get_v1", route => route.fulfill({json:{board:null}}));
  const { commands } = await scenario(page, "operator", duties, {
    calendarOverrides: new Map<string, Partial<SharedDuty>>(duties.map(task => [task.id, {
      visibility: "team", assignmentRole: "coassignee", coAssignees: [{ id: ids.operator, name: managerName }],
      ...(task.status === "closed" && { completedAt: now.toISOString() }),
    }])),
    dotPlanRpc: route => route.fulfill({ json: { rows: [request, displayOnly] } }),
  });

  const inbox = page.locator(".calendar-cooperation-inbox");
  const shared = page.locator(".calendar-shared-summary");
  const calendarLate = page.locator(".shared-calendar-overdue-list .calendar-overdue-row");
  await expect(calendarLate).toHaveCount(2);
  await expectLate(calendarLate.filter({ hasText: request.dotTitle }), 2);
  await expectLate(calendarLate.filter({ hasText: duties[0].title }), 1);
  await expect(inbox).toHaveCSS("border-top-color", "rgb(183, 117, 37)");
  await expectLate(inbox.locator(".calendar-cooperation-row").filter({ hasText: request.dotTitle }), 2);
  await expect(inbox.locator(".duty-late-badge")).toHaveCount(1);
  await page.locator('[data-shared-calendar-date="2026-12-16"]').press("ArrowLeft");
  await expect(shared).toHaveCSS("border-top-color", "rgb(59, 136, 114)");
  await expectLate(shared.locator("li").filter({ hasText: duties[0].title }), 1);
  const band = page.locator(".shared-duty-calendar-segment").filter({ hasText: duties[0].title });
  await expect(band.locator('[data-deadline-state="overdue"]')).toBeVisible();
  await expect(band).toHaveAttribute("data-calendar-band-scope", "education");
  const dot = page.locator('[data-calendar-cell="2026-12-14"] .shared-duty-calendar-swatch').filter({has:page.locator(".calendar-dot-late")});
  await expect(dot).toHaveCount(1);
  await expect(dot).toHaveAccessibleDescription(/2일 경과/);
  await expect(dot.locator(".shared-calendar-dot-bulb")).toHaveCSS("color","rgb(72, 91, 163)");
  await expect(page.locator('.shared-duty-calendar-agenda .duty-late-badge')).toHaveText("1일 경과");
  await expect(page.locator(".shared-duty-calendar-tracks [data-deadline-state=overdue]")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("late-calendar.png") });
  await page.setViewportSize({width:320,height:840});
  await expect(dot.locator(".calendar-dot-late")).toBeVisible();
  await expect(page.locator(".shared-calendar-overdue-list .duty-late-category")).toHaveText(["협조","공동 담당"]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({width:1149,height:909});

  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  const todayLate = page.locator(".today-late-preview .tt-late-list li");
  await expect(todayLate).toHaveCount(2);
  await expectLate(todayLate.filter({ hasText: request.dotTitle }), 2);
  await expectLate(todayLate.filter({ hasText: duties[0].title }), 1);
  await expect(todayLate.locator(".duty-late-category")).toHaveText(["협조","공동 담당"]);
  await expect(todayLate.locator(".tt-late-marker").first()).toHaveCSS("background-color","rgb(72, 91, 163)");
  await page.screenshot({ path: info.outputPath("late-today.png") });
  await page.setViewportSize({width:320,height:840});
  await expectLate(todayLate.first(),2);
  expect(await todayLate.evaluateAll(rows=>rows.some(el=>el.scrollWidth>el.clientWidth+1))).toBe(false);
  await page.setViewportSize({width:1149,height:909});
  await page.getByRole("button", { name: "협조 요청 보기", exact: true }).click();
  const requests = page.locator(".tt-panel .tt-inbox > li");
  await expect(requests).toHaveCount(2);
  await expectLate(requests.filter({ hasText: request.dotTitle }), 2);
  await expect(requests.locator(".duty-late-badge")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "공유 업무 보기", exact: true }).click();
  const received = page.locator(".tt-panel .tt-items > li");
  await expect(received).toHaveCount(4);
  await expectLate(received.filter({ hasText: duties[0].title }), 1);
  await expect(received.locator(".duty-late-badge")).toHaveCount(1);
  expect(commands).toEqual([]);
});
