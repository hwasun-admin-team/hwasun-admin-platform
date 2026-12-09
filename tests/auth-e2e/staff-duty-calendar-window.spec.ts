import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { openCalendarRecord, scenario, seedCase } from "./staff-workflow-fixture";

const calendar = "/?view=common-staff-duties";

test("a separate calendar preserves the opener, date and view, reuses its window and refreshes saved work", async ({page,context}) => {
  const task = seedCase(false);
  task.dueOn = seoulToday();
  await scenario(page, "staff", [task], { browserContext:context });
  const opener = page.getByRole("link",{name:"캘린더 새 창"});
  await page.getByRole("button",{name:"주간",exact:true}).click();
  await page.getByRole("button",{name:"다음 주",exact:true}).click();
  const date = new URL((await opener.getAttribute("href"))!).searchParams.get("calendarDate");
  const period = await page.locator(".shared-duty-calendar-toolbar h3").textContent();
  const originalUrl = page.url();
  const popup = context.waitForEvent("page");
  await opener.click();
  const widget = await popup;
  await expect(widget.getByRole("link",{name:"일반 화면으로 돌아가기"})).toBeVisible();
  expect(await widget.evaluate(() => window.opener === null)).toBe(true);
  expect(new URL(widget.url()).searchParams.get("calendarDate")).toBe(date);
  await expect(widget.locator(".shared-duty-calendar-toolbar h3")).toHaveText(period!);
  await expect(widget.getByRole("button",{name:"주간",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page).toHaveURL(originalUrl);
  await opener.click();
  expect(context.pages()).toHaveLength(2);
  await widget.setViewportSize({width:390,height:844});
  await widget.getByRole("button",{name:"오늘",exact:true}).click();
  await widget.reload();
  await expect(widget.getByRole("link",{name:"일반 화면으로 돌아가기"})).toBeVisible();
  expect(new URL(widget.url()).searchParams.get("calendarDate")).toBe(seoulToday());
  expect(await widget.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole("button",{name:"오늘",exact:true}).click();
  const mainDrawer = await openCalendarRecord(page, task.title);
  await mainDrawer.getByRole("button",{name:"기본 정보 변경",exact:true}).click();
  const editor = page.getByRole("dialog",{name:"업무 수정",exact:true});
  const titleDraft = editor.getByRole("textbox",{name:"업무 명",exact:true});
  await titleDraft.fill("저장 전인 원래 창의 초안");
  const widgetDrawer = await openCalendarRecord(widget, task.title);
  await widgetDrawer.getByRole("button",{name:"완료",exact:true}).click();
  const saved = widget.waitForResponse(response => response.url().endsWith("/portal_staff_duty_command_v1"));
  await widgetDrawer.getByRole("button",{name:"완료 저장",exact:true}).click();
  expect((await saved).ok()).toBe(true);
  await page.bringToFront();
  await expect(titleDraft).toHaveValue("저장 전인 원래 창의 초안");
  await editor.getByRole("button",{name:"닫기",exact:true}).click();
  await editor.getByRole("button",{name:"변경 버리기",exact:true}).click();
  await mainDrawer.getByRole("button",{name:"닫기",exact:true}).click();
  await expect(page.getByRole("button",{name:"완료 기록 1건"})).toBeVisible();
  if (await widgetDrawer.isVisible()) await widgetDrawer.getByRole("button",{name:"닫기",exact:true}).click();
  await widget.getByRole("link",{name:"일반 화면으로 돌아가기"}).click();
  await expect(widget.getByRole("link",{name:"캘린더 새 창"})).toBeVisible();
  await expect(widget).not.toHaveURL(/dutyWindow=/);
});

test("a blocked popup uses the normal new-tab link and retains the authorized team filter", async ({page,context}) => {
  await scenario(page, "staff", [], { browserContext:context, staffRole:"education-lead" });
  await page.getByRole("group",{name:"보기 범위",exact:true})
    .getByRole("button",{name:"공유 업무",exact:true}).click();
  await page.evaluate(() => { window.open = () => null; });
  const popup = context.waitForEvent("page");
  await page.getByRole("link",{name:"캘린더 새 창"}).click();
  const tab = await popup;
  await expect(tab.getByRole("link",{name:"일반 화면으로 돌아가기"})).toBeVisible();
  expect(new URL(tab.url()).searchParams.get("calendarRange")).toBe("shared");
  await expect(tab.getByRole("group",{name:"보기 범위",exact:true})
    .getByRole("button",{name:"공유 업무",exact:true})).toHaveAttribute("aria-pressed","true");
  await tab.goto(calendar + "&dutyWindow=calendar&calendarRange=team");
  await expect(tab.getByRole("group",{name:"보기 범위",exact:true})
    .getByRole("button",{name:"공유 업무",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("link",{name:"캘린더 새 창"})).toBeVisible();
});

test("a calendar window keeps team, cooperation and deadline filters without a category or assignee", async ({page,context}) => {
  await scenario(page, "staff", [], { browserContext:context });
  const mainFilters = page.locator(".shared-calendar-signal-filters");
  await mainFilters.locator("summary").click();
  await mainFilters.getByLabel("주관 팀").selectOption("교육팀");
  await mainFilters.getByLabel("협조 요청").selectOption("received");
  await mainFilters.getByLabel("마감 상태").selectOption("soon");
  const popup = context.waitForEvent("page");
  await page.getByRole("link", {name:"캘린더 새 창"}).click();
  const widget = await popup;
  const widgetFilters = widget.locator(".shared-calendar-signal-filters");
  const filters = widgetFilters.getByText("팀·협조·마감 필터 · 3개 적용", {exact:true});
  await expect(filters).toBeVisible();
  await widget.reload();
  await filters.click();
  await expect(widgetFilters.getByLabel("주관 팀")).toHaveValue("교육팀");
  await expect(widgetFilters.getByLabel("협조 요청")).toHaveValue("received");
  await expect(widgetFilters.getByLabel("마감 상태")).toHaveValue("soon");
  expect(decodeURIComponent(widget.url())).not.toContain("교육팀");
  await widget.getByRole("link", {name:"일반 화면으로 돌아가기"}).click();
  await expect(filters).toBeVisible();
  const tabOpened = context.waitForEvent("page");
  await page.getByRole("link", {name:"캘린더 새 창"}).click({button:"middle"});
  const tab = await tabOpened;
  await expect(tab.locator(".shared-calendar-signal-filters > summary")).toHaveText("팀·협조·마감 필터 · 3개 적용");
});

test("category and assignee filters survive a separate window without revealing them in its URL", async ({page,context}) => {
  await scenario(page, "operator", [seedCase(false)], { browserContext:context });
  await page.getByRole("button",{name:"전체 업무",exact:true}).click();
  await page.getByLabel("담당자별 보기").selectOption(ids.staff);
  const category = page.getByLabel("캘린더 분류");
  const choice = category.locator("option").nth(2);
  const value = (await choice.getAttribute("value"))!;
  await category.selectOption(value);
  const popup = context.waitForEvent("page");
  await page.getByRole("link",{name:"캘린더 새 창"}).click();
  const widget = await popup;
  await expect(widget.getByRole("link",{name:"일반 화면으로 돌아가기"})).toBeVisible();
  await expect(widget.getByLabel("담당자별 보기")).toHaveValue(ids.staff);
  await expect(widget.getByLabel("캘린더 분류")).toHaveValue(value);
  expect(decodeURIComponent(widget.url())).not.toContain(ids.staff);
  expect(decodeURIComponent(widget.url())).not.toContain(value);
  await widget.reload();
  await expect(widget.getByLabel("담당자별 보기")).toHaveValue(ids.staff);
  await expect(widget.getByLabel("캘린더 분류")).toHaveValue(value);
});

test("an account denied the duty page cannot mount the calendar through its window link", async ({page,context}) => {
  const service = rolePageRouteService("education", true);
  service.blockedPages.set("education", ["common-staff-duties"]);
  await service.attach(context);
  await loginAccessActor(page,"staff");
  let privateReads = 0;
  await context.route("**/rest/v1/rpc/portal_staff_duty_list_v1", route => { privateReads++; return route.fulfill({status:403,json:{code:"42501"}}); });
  await page.goto(calendar + "&dutyWindow=calendar&calendarRange=institution");
  await expect(page.locator("main .access-gate")).toBeVisible();
  await expect(page.getByRole("region",{name:"업무 캘린더"})).toHaveCount(0);
  expect(privateReads).toBe(0);
});
