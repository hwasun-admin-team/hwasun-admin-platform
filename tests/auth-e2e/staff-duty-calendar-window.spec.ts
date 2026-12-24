import { expect, test, type Page } from "@playwright/test";
import { openTodaySection } from "./today-menu.fixture";
import { seoulToday } from "../../src/directory-presentation";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { openCalendarRecord, openCalendarTools, scenario, seedCase } from "./staff-workflow-fixture";

const calendar = "/?view=common-staff-duties";

async function expectToday(widget: Page) {
  await expect(widget).toHaveURL(/[?&]dutyWindow=today(?:&|$)/);
  await expect(widget.getByRole("heading", { name: "오늘의 업무", exact: true })).toBeVisible();
  expect(await widget.evaluate(() => window.opener === null)).toBe(true);
}

async function showDetachedCalendar(widget: Page) {
  await expectToday(widget);
  const previousUrl = widget.url();
  const link = widget.getByRole("link", { name: "캘린더 보기", exact: true });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /\bnoopener\b/);
  const opened = widget.context().waitForEvent("page");
  await link.click();
  const detached = await opened;
  await expect(detached).toHaveURL(/[?&]dutyWindow=calendar(?:&|$)/);
  await expect(detached.getByRole("link", { name: "일반 화면으로 돌아가기" })).toBeVisible();
  expect(await detached.evaluate(() => window.opener === null)).toBe(true);
  await expect(widget).toHaveURL(previousUrl);
  await expectToday(widget);
  return detached;
}

test("today ignores the opener's week and range, completes only my duty at 320px and refreshes the opener", async ({ page, context }, testInfo) => {
  const today = seoulToday();
  const mine = { ...seedCase(false), dueOn: today, title: "합성 교육원 프로그램 운영 결과 확인 및 담당자별 제출 서류 정리" };
  const otherId = "98000000-0000-4000-8000-000000000086";
  const other = { ...mine, id: otherId, dutyId: otherId, assigneeId: ids.operator, title: "합성 다른 담당자 업무" };
  const laterId = "98000000-0000-4000-8000-000000000087";
  const later = { ...mine, id: laterId, dutyId: laterId, dueOn: seoulToday(new Date(Date.now() + 7 * 86400000)), title: "합성 다음 주 업무" };
  const { commands } = await scenario(page, "staff", [mine, other, later], {
    browserContext: context,
    calendarOverrides: new Map([[mine.dutyId, { visibility: "private" }]]),
  });
  // Use ordinary duties, with no workflow, stage or DOT state on either side.
  await context.route("**/rest/v1/rpc/portal_staff_workflow_list_v1", route => route.fulfill({ json: { cases: [] } }));
  await page.reload();
  const sharedRange = page.getByRole("group", { name: "업무 범위", exact: true }).getByRole("button", { name: "공유 업무", exact: true });
  await sharedRange.click();
  await page.getByRole("button", { name: "주간", exact: true }).click();
  await page.getByRole("button", { name: "다음 주", exact: true }).click();
  const opener = page.getByRole("link", { name: "오늘의 업무", exact: true });
  await expect(opener).toHaveAttribute("title", "오늘의 업무 새 창으로 열기");
  await expect(opener).toHaveAttribute("target", "_blank");
  await expect(opener).toHaveAttribute("rel", /noopener/);
  await expect(page.getByRole("button", { name: "오늘의 업무", exact: true })).toHaveCount(0);
  const popup = context.waitForEvent("page");
  await opener.click();
  const widget = await popup;
  await widget.setViewportSize({ width: 320, height: 680 });
  await expectToday(widget);
  await expect(widget.locator("time[datetime]").first()).toHaveAttribute("datetime", today);
  await expect(widget.getByRole("button", { name: "항상 위에 고정", exact: true })).toBeVisible();
  const finish = widget.getByRole("button", { name: mine.title + " 완료", exact: true });
  await expect(finish).toBeEnabled();
  await expect(widget.getByText(other.title, { exact: true })).toHaveCount(0);
  await expect(widget.getByText(later.title, { exact: true })).toHaveCount(0);
  await expect(widget.getByRole("region", { name: "업무 캘린더" })).toHaveCount(0);
  await opener.click();
  expect(context.pages()).toHaveLength(2);
  await expect(widget.getByRole("button", { name: "완료 저장", exact: true })).toHaveCount(0);
  expect(commands).toHaveLength(0);
  expect(await widget.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await widget.screenshot({ path: testInfo.outputPath("today-timeline-320.png") });
  await finish.click();
  await expect(finish).toHaveCount(0);
  await expect(widget.getByRole("button", { name: "메뉴 열기", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(widget.getByRole("list", { name: "완료한 업무" })).toHaveCount(0);
  await openTodaySection(widget, "완료 내역");
  await expect(widget.getByRole("list", { name: "완료한 업무" }).getByText(mine.title, { exact: true })).toBeVisible();
  expect(commands).toEqual([expect.objectContaining({ op: "complete", id: mine.dutyId })]);
  await expectToday(widget);
  await page.bringToFront();
  await expect(page.getByRole("button", { name: "완료 기록 1건" })).toBeVisible();
  await expect(sharedRange).toHaveAttribute("aria-pressed", "true");
});

test("a separate calendar preserves the date and view, keeps Today open for reuse and refreshes saved work", async ({page,context}) => {
  const task = seedCase(false);
  task.dueOn = seoulToday();
  await scenario(page, "staff", [task], { browserContext:context });
  const opener = page.getByRole("link",{name:"오늘의 업무",exact:true});
  await page.getByRole("button",{name:"주간",exact:true}).click();
  await page.getByRole("button",{name:"다음 주",exact:true}).click();
  const date = new URL((await opener.getAttribute("href"))!).searchParams.get("calendarDate");
  const period = await page.locator(".shared-duty-calendar-toolbar h3").textContent();
  const originalUrl = page.url();
  const popup = context.waitForEvent("page");
  await opener.click();
  const today = await popup;
  const detached = await showDetachedCalendar(today);
  expect(new URL(detached.url()).searchParams.get("calendarDate")).toBe(date);
  await expect(detached.locator(".shared-duty-calendar-toolbar h3")).toHaveText(period!);
  await expect(detached.getByRole("button",{name:"주간",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page).toHaveURL(originalUrl);
  await opener.click();
  expect(context.pages()).toHaveLength(3);
  await expectToday(today);
  await expect(detached).toHaveURL(/[?&]dutyWindow=calendar(?:&|$)/);
  await detached.setViewportSize({width:390,height:844});
  await detached.getByRole("button",{name:"오늘",exact:true}).click();
  await detached.reload();
  await expect(detached.getByRole("link",{name:"일반 화면으로 돌아가기"})).toBeVisible();
  expect(new URL(detached.url()).searchParams.get("calendarDate")).toBe(seoulToday());
  expect(await detached.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole("button",{name:"오늘",exact:true}).click();
  const mainDrawer = await openCalendarRecord(page, task.title);
  await mainDrawer.getByRole("button",{name:"기본 정보 변경",exact:true}).click();
  const editor = page.getByRole("dialog",{name:"업무 수정",exact:true});
  const titleDraft = editor.getByRole("textbox",{name:"업무 명",exact:true});
  await titleDraft.fill("저장 전인 원래 창의 초안");
  const widgetDrawer = await openCalendarRecord(detached, task.title);
  await openCalendarTools(widgetDrawer);
  await widgetDrawer.getByRole("button",{name:"완료",exact:true}).click();
  const saved = detached.waitForResponse(response => response.url().endsWith("/portal_staff_duty_command_v1"));
  await widgetDrawer.getByRole("button",{name:"완료 저장",exact:true}).click();
  expect((await saved).ok()).toBe(true);
  await page.bringToFront();
  await expect(titleDraft).toHaveValue("저장 전인 원래 창의 초안");
  await editor.getByRole("button",{name:"닫기",exact:true}).click();
  await editor.getByRole("button",{name:"저장 없이 닫기",exact:true}).click();
  await mainDrawer.getByRole("button",{name:"닫기",exact:true}).click();
  await expect(page.getByRole("button",{name:"완료 기록 1건"})).toBeVisible();
  if (await widgetDrawer.isVisible()) await widgetDrawer.getByRole("button",{name:"닫기",exact:true}).click();
  await detached.getByRole("link",{name:"일반 화면으로 돌아가기"}).click();
  await expect(detached.getByRole("link",{name:"오늘의 업무",exact:true})).toBeVisible();
  await expect(detached).not.toHaveURL(/dutyWindow=/);
  await expectToday(today);
});

test("a blocked popup uses the normal new-tab link and retains the authorized team filter", async ({page,context}) => {
  await scenario(page, "staff", [], { browserContext:context, staffRole:"education-lead" });
  await page.getByRole("button",{name:"공유 업무",exact:true}).click();
  await page.evaluate(() => { window.open = () => null; });
  const popup = context.waitForEvent("page");
  await page.getByRole("link",{name:"오늘의 업무",exact:true}).click();
  const tab = await showDetachedCalendar(await popup);
  expect(new URL(tab.url()).searchParams.get("calendarRange")).toBe("team");
  await expect(tab.getByRole("button",{name:"공유 업무",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(tab.getByRole("combobox",{name:"담당자별 보기",exact:true})).toHaveCount(0);
  await expect(page.getByRole("link",{name:"오늘의 업무",exact:true})).toBeVisible();
});

test("a calendar window keeps team, cooperation and deadline filters without a category or assignee", async ({page,context}) => {
  await scenario(page, "staff", [], { browserContext:context });
  const mainFilters = page.locator(".shared-calendar-signal-filters");
  await page.getByLabel("사이드바 설정", { exact:true }).click();
  await mainFilters.getByLabel("주관 팀").selectOption("교육팀");
  await mainFilters.getByLabel("협조 요청").selectOption("received");
  await mainFilters.getByLabel("마감 상태").selectOption("soon");
  const popup = context.waitForEvent("page");
  await page.getByRole("link", {name:"오늘의 업무",exact:true}).click();
  const widget = await showDetachedCalendar(await popup);
  const widgetFilters = widget.locator(".shared-calendar-signal-filters");
  const filters = widget.getByRole("button", {name:"교육팀 · 받은 협조 · 마감 임박 필터 해제"});
  await expect(filters).toBeVisible();
  await widget.reload();
  await expect(filters).toBeVisible();
  await expect(widget.getByLabel("사이드바 설정", { exact:true })).toBeHidden();
  expect(decodeURIComponent(widget.url())).not.toContain("교육팀");
  await widget.getByRole("link", {name:"일반 화면으로 돌아가기"}).click();
  await expect(filters).toBeVisible();
  await widget.getByLabel("사이드바 설정", { exact:true }).click();
  await expect(widgetFilters.getByLabel("주관 팀")).toHaveValue("교육팀");
  await expect(widgetFilters.getByLabel("협조 요청")).toHaveValue("received");
  await expect(widgetFilters.getByLabel("마감 상태")).toHaveValue("soon");
  const tabOpened = context.waitForEvent("page");
  await page.getByRole("link", {name:"오늘의 업무",exact:true}).click({button:"middle"});
  const tab = await showDetachedCalendar(await tabOpened);
  const clear = tab.getByRole("button", {name:"교육팀 · 받은 협조 · 마감 임박 필터 해제"});
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(tab.getByRole("searchbox", {name:"업무 검색", exact:true})).toBeFocused();
  await tab.getByRole("link", { name: "오늘의 업무", exact: true }).click();
  await expectToday(tab);
});

test("category and assignee filters survive a separate window without revealing them in its URL", async ({page,context}) => {
  const other = { ...seedCase(false), dueOn: seoulToday(), title: "합성 직원 전용 업무" };
  const myId = "98000000-0000-4000-8000-000000000088";
  const mine = { ...other, id: myId, dutyId: myId, title: "합성 관리자 개인 업무", assigneeId: ids.operator };
  await scenario(page, "operator", [mine, other], { browserContext:context });
  await page.getByRole("button",{name:"전체 업무",exact:true}).click();
  await page.getByLabel("담당자별 보기").selectOption(ids.staff);
  const category = page.getByLabel("캘린더 분류");
  const choice = category.locator("option").nth(2);
  const value = (await choice.getAttribute("value"))!;
  await category.selectOption(value);
  const popup = context.waitForEvent("page");
  await page.getByRole("link",{name:"오늘의 업무",exact:true}).click();
  const widget = await popup;
  await expectToday(widget);
  await expect(widget.getByText(mine.title, { exact: true })).toBeVisible();
  await expect(widget.getByText(other.title, { exact: true })).toHaveCount(0);
  const detached = await showDetachedCalendar(widget);
  await expect(detached.getByLabel("담당자별 보기")).toHaveValue(ids.staff);
  await expect(detached.getByLabel("캘린더 분류")).toHaveValue(value);
  expect(decodeURIComponent(detached.url())).not.toContain(ids.staff);
  expect(decodeURIComponent(detached.url())).not.toContain(value);
  await detached.reload();
  await expect(detached.getByLabel("담당자별 보기")).toHaveValue(ids.staff);
  await expect(detached.getByLabel("캘린더 분류")).toHaveValue(value);
});

test("an account denied the duty page cannot mount the calendar through its window link", async ({page,context}) => {
  const service = rolePageRouteService("education", true);
  service.blockedPages.set("education", ["common-staff-duties"]);
  await service.attach(context);
  await loginAccessActor(page,"staff");
  let privateReads = 0;
  await context.route("**/rest/v1/rpc/portal_staff_duty_list_v1", route => { privateReads++; return route.fulfill({status:403,json:{code:"42501"}}); });
  for (const mode of ["today", "calendar"]) {
    await page.goto(calendar + "&dutyWindow=" + mode + "&calendarRange=institution");
    await expect(page.locator("main .access-gate")).toBeVisible();
    await expect(page.getByRole("heading", { name: "오늘의 업무", exact: true })).toHaveCount(0);
    await expect(page.getByRole("region",{name:"업무 캘린더"})).toHaveCount(0);
  }
  expect(privateReads).toBe(0);
});
