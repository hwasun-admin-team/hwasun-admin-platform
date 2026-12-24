import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, seedCase } from "./staff-workflow-fixture";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";

for (const width of [360, 390, 768, 1440]) {
  test(`assigned DOT endpoints and filters remain readable and scoped at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const today = seoulToday();
    const oneDay = width === 360 || width === 768;
    const due = oneDay ? today : dutyDateAdd(today, 2);
    const title = "합성 협조 요청으로 진행하는 교육 자료와 설치 일정 확인";
    const id = "98000000-0000-4000-8000-000000000094";
    const parent = "98000000-0000-4000-8000-000000000093";
    const item = { id, caseId: parent, dutyId: parent, caseTitle: "합성 상위 예산 업무", stepKey:"check", stepTitle:"준비",
      dotKey:"dot-run", dotTitle:title, occurrenceOn:null, startOn:today, dueOn:due, done:false, revision:1, canManage:false, canWork:true,
      requesterId:ids.operator, requesterName:"합성 요청자", assigneeId:ids.staff, assigneeName:"합성 협조자", color:"#704198",
      metadata:{leadTeam:"행정팀", expenditure:true, budgetSource:"지자체", paymentMethod:"카드"}, note:"합성 요청", response:"", files:[], sharedFiles:[] };
    await scenario(page,"staff",[], { dotPlanRpc: (route) => route.fulfill({json:{rows:[item]}}) });
    const calendar = page.getByRole("region",{name:"업무 캘린더",exact:true});
    const agenda = calendar.locator(".shared-duty-calendar-agenda");
    await expect(agenda.getByRole("button",{name:"업무 상세 보기 · "+title})).toBeVisible();
    await expect(agenda).toContainText(oneDay ? "캘린더 표시일" : "협조 마감");
    await expect(agenda).toContainText("협조 처리 필요");
    await expect(agenda).toContainText("협조 진행 1건");
    if (oneDay) await expect(agenda.locator(".duty-due-badge")).toHaveCount(0);
    else await expect(agenda.locator(".duty-due-badge")).toHaveText("D-2");
    await expect(agenda).toContainText("행정팀");
    await expect(agenda).toContainText("지자체");
    const todayDot = calendar.locator(`[data-calendar-cell="${today}"] .shared-duty-calendar-date-head`)
      .getByRole("button", { name: "업무 상세 보기 · " + title, exact: true });
    await expect(todayDot.locator(".shared-calendar-dot-bulb")).toBeVisible();
    await expect(todayDot.locator("[data-deadline-state]")).toHaveCount(oneDay ? 0 : 1);
    await expect(calendar.locator(`[data-calendar-cell="${today}"] .calendar-day-countdown`)).toHaveCount(0);
    if (!oneDay) await expect(calendar.locator(`[data-calendar-cell="${due}"] .calendar-day-countdown`)).toHaveText("D-2");
    await expect(calendar.locator(".shared-duty-calendar-segment")).toHaveCount(0);
    await expect(calendar.locator(`[data-calendar-cell="${dutyDateAdd(today,1)}"]`)
      .getByRole("button", { name: "업무 상세 보기 · " + title, exact: true })).toHaveCount(0);
    expect((await todayDot.boundingBox())?.width).toBeGreaterThan(8);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const scopeTools = calendar.locator(".shared-calendar-scope-toolbar");
    await expect(scopeTools.getByRole("group", { name: "업무 범위", exact: true })).toBeVisible();
    const filters = calendar.locator(".shared-calendar-sidebar-settings .shared-calendar-signal-filters");
    await expect(calendar.locator(".shared-calendar-signal-filters")).toHaveCount(1);
    await expect(filters).toBeHidden();
    await expect(scopeTools.locator(".calendar-applied-filters")).toHaveCount(0);
    await calendar.getByLabel("사이드바 설정", { exact: true }).click();
    await filters.getByLabel("주관 팀").selectOption("교육팀");
    await expect(agenda.getByRole("button", {name:"업무 상세 보기 · "+title})).toHaveCount(0);
    await filters.getByLabel("주관 팀").selectOption("행정팀");
    await filters.getByLabel("협조 요청").selectOption("received");
    await expect(agenda.getByRole("button",{name:"업무 상세 보기 · "+title})).toBeVisible();
    await filters.getByLabel("마감 상태").selectOption("soon");
    await expect(agenda.getByRole("button",{name:"업무 상세 보기 · "+title})).toHaveCount(oneDay ? 0 : 1);
    await filters.getByLabel("마감 상태").selectOption("overdue");
    await expect(agenda.getByRole("button",{name:"업무 상세 보기 · "+title})).toHaveCount(0);
    await calendar.getByRole("button",{ name: "설정 닫기", exact:true }).click();
    await scopeTools.getByRole("button",{ name: "행정팀 · 받은 협조 · 기한초과 필터 해제" }).click();
    await expect(scopeTools.locator(".calendar-applied-filters")).toHaveCount(0);
    await expect(agenda.getByRole("button",{name:"업무 상세 보기 · "+title})).toBeVisible();
  });
}

test("an administrator can distinguish the parent duty deadline from the assignee's saved cooperation reply", async ({ page }) => {
  const today = seoulToday();
  const work = { ...seedCase(false), dueOn: today };
  const plan = {
    id:"98000000-0000-4000-8000-000000000094", caseId:work.id, dutyId:work.dutyId,
    caseTitle:work.title, stepKey:"check", stepTitle:"합성 준비", dotKey:"confirm", dotTitle:"점검표 협조",
    occurrenceOn:null, startOn:today, dueOn:today, done:false, revision:1, canManage:true, canWork:true,
    requesterId:ids.staff, requesterName:"합성 요청자", assigneeId:ids.applicant, assigneeName:"합성 협조 담당",
    color:"#704198", metadata:{leadTeam:"행정팀", expenditure:true, budgetSource:"지자체", paymentMethod:"카드"},
    note:"합성 요청", response:"확인한 내용을 보냅니다.", files:[], sharedFiles:[],
  };
  await scenario(page, "operator", [work], { dotPlanRpc: route => route.fulfill({
    json:{ rows: route.request().postDataJSON().p_mode === "calendar" ? [plan] : [] },
  }) });
  await page.getByRole("button", { name:"전체 업무", exact:true }).click();
  const calendar = page.getByRole("region", { name:"업무 캘린더", exact:true });
  const agenda = calendar.locator(".shared-duty-calendar-agenda");
  const duty = agenda.getByRole("listitem").filter({ has:page.getByRole("button", { name:"업무 상세 보기 · " + work.title, exact:true }) });
  const cooperation = agenda.getByRole("listitem").filter({ has:page.getByRole("button", { name:"업무 상세 보기 · " + plan.dotTitle, exact:true }) });
  await expect(duty).toContainText("마감");
  await expect(cooperation).toContainText("회신 제출");
  await expect(cooperation).toContainText(plan.assigneeName);
  await expect(cooperation).toContainText("캘린더 표시일");
  await expect(cooperation).not.toContainText("마감");
  await expect(agenda.locator("header")).toContainText("진행 1건 · 완료 0건 · 협조 진행 1건");
  await calendar.getByLabel("사이드바 설정", { exact:true }).click();
  await calendar.getByLabel("마감 상태").selectOption("soon");
  await expect(duty).toBeVisible();
  await expect(cooperation).toHaveCount(0);
});
