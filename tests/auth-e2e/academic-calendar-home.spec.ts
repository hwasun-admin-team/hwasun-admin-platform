import { test, expect } from "@playwright/test";
import { scenario, seedCase } from "./staff-workflow-fixture";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { seoulToday } from "../../src/directory-presentation";

test("home, academic calendar and combined duties share institutional dates and read-only leave", async ({ page },info) => {
  const today = seoulToday();
  const events = [
    { id:"school", title:"합성 교육원 행사", start:today, end:today, source:"academic", kind:"event", revision:1 },
    { id:"staff", title:"합성 교직원 · 반차", start:today, end:today, source:"service", kind:"leave", revision:1 },
  ];
  const writes: unknown[] = [];
  await page.setViewportSize({width:390,height:844});
  await scenario(page,"operator",[seedCase(false)], {institutionRpc:async route => {
    const body = route.request().postDataJSON();
    expect(body.p_project_id).toBe(ids.project);
    expect(body.p_expected_actor_id).toBe(ids.operator);
    if (route.request().url().endsWith("_save_v1")) {
      writes.push(body.p_event);
      events.push({...body.p_event,id:body.p_id,revision:1,source:"academic"});
      return route.fulfill({json:{id:body.p_id,revision:1}});
    }
    return route.fulfill({json:{projectId:ids.project,actorId:ids.operator,canManage:true,events}});
  }});
  const nav = page.getByRole("navigation",{name:"빠른 업무 메뉴"});
  await nav.getByText("업무 홈",{exact:true}).click();
  const preview = page.locator("[data-academic-month]");
  await expect(preview).toContainText(events[0].title);
  await expect(preview).toContainText(events[1].title);
  await expect(page.locator('[aria-labelledby="admin-institution-schedule"] [data-go]')).toHaveAttribute("data-go", "학사일정");
  await preview.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("academic-home.png")});
  await preview.locator('.admin-mini-month [aria-current=date]').click();
  await expect(page).toHaveURL(new RegExp("view=academic-schedule&date="+today));
  const schedule = page.locator("#academic-schedule");
  await expect(schedule.locator('.schedule-entry[data-source="service"]')).toContainText(events[1].title);
  await expect(schedule.locator('button.schedule-entry[data-source="service"]')).toHaveCount(0);
  await expect(schedule.locator('.schedule-entry[data-source="academic"]')).toContainText(events[0].title);
  await expect(page.locator(".admin-breadcrumb,.demo-banner,.schedule-storage,.foundation-context")).toHaveCount(0);
  await expect(page.locator('.admin-tabs').getByText('월중행사표')).toHaveCount(0);
  for (const width of [320,390,1149]) {
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({path:info.outputPath("academic-"+width+".png")});
  }
  expect(writes).toEqual([]);
  await schedule.locator('[data-action="add"]').first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("일정명").fill("새 합성 교육원 행사");
  await dialog.getByRole("button",{name:"교육원에 공유",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(schedule.locator('.schedule-entry').filter({hasText:"새 합성 교육원 행사"})).toHaveCount(1);
  expect(writes).toEqual([{title:"새 합성 교육원 행사",start:today,end:today,kind:"event"}]);
  await page.setViewportSize({width:390,height:844});
  await nav.getByText("캘린더",{exact:true}).click();
  const day = page.locator('.institution-calendar-day-events');
  await expect(day.getByRole("button",{name:"복무 · "+events[1].title,exact:true})).toBeVisible();
  await expect(day.getByRole("button",{name:"행사 · 새 합성 교육원 행사",exact:true})).toHaveCount(0);
  await page.getByRole("group",{name:"업무 범위",exact:true}).getByText("전체 업무",{exact:true}).click();
  await expect(day.getByRole("button",{name:"행사 · 새 합성 교육원 행사",exact:true})).toBeVisible();
  await expect(day.getByRole("button",{name:"복무 · "+events[1].title,exact:true})).toBeVisible();
});

test("one registration button switches destination without losing the date or text, and closes tools on Escape",async ({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  await scenario(page,"operator",[seedCase(false)]);
  await page.goto("/?view=academic-schedule&date=2026-12-18");
  const schedule=page.locator("#academic-schedule");
  await expect(schedule.locator(".schedule-month-events").getByText("종강식(급간식 종료)",{exact:true})).toHaveCount(1);
  const header=schedule.locator(".schedule-heading");
  await expect(header.getByRole("button")).toHaveCount(1);
  const tools=schedule.locator(".schedule-tools summary");
  await tools.click();
  await expect(schedule.getByText("학사일정 백업 내려받기")).toBeVisible();
  for(const pseudo of ["::before","::after"]) expect(await tools.evaluate((e,p)=>getComputedStyle(e,p).content,pseudo)).toBe("none");
  await tools.press("Escape");
  await expect(tools).toBeFocused();
  await expect(schedule.getByText("학사일정 백업 내려받기")).toBeHidden();
  const open=header.getByRole("button",{name:"일정 등록", exact:true});
  await open.click();
  const dialog=page.getByRole("dialog",{name:"일정 등록"});
  const local=dialog.getByRole("button",{name:"이 브라우저에 저장",exact:true});
  const share=dialog.getByRole("button",{name:"교육원 일정",exact:true});
  await expect(share).toHaveAttribute("aria-pressed","true");
  await expect(dialog.getByLabel("시작일")).toHaveValue("2026-12-18");
  await dialog.getByLabel("일정명").fill("등록 방식 전환 확인");
  await dialog.getByLabel("종료일").fill("2026-12-20");
  await page.screenshot({path:info.outputPath("new-shared.png")});
  await local.click();
  await expect(local).toBeFocused();
  await expect(dialog.getByLabel("행사·계획 내용")).toHaveValue("등록 방식 전환 확인");
  await expect(dialog.getByLabel("종료일")).toHaveValue("2026-12-20");
  await dialog.getByLabel("분류",{exact:true}).selectOption("counsel");
  await dialog.getByLabel("행사·계획 내용").fill("긴 제목 검증".repeat(35));
  await share.click();
  await dialog.getByRole("button",{name:"교육원에 공유"}).click();
  await expect(dialog.getByRole("alert")).toContainText("160자");
  await local.click();
  await expect(dialog.getByLabel("분류",{exact:true})).toHaveValue("counsel");
  await expect(dialog.getByLabel("행사·계획 내용")).toHaveValue("긴 제목 검증".repeat(35));
  await dialog.getByLabel("행사·계획 내용").fill("저장한 합성 초안");
  await page.setViewportSize({width:320,height:700});
  expect(await dialog.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("new-local.png")});
  await dialog.getByRole("button",{name:"이 브라우저에 저장",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(schedule.locator(".schedule-entry").filter({hasText:"저장한 합성 초안"})).toHaveCount(1);
  await page.reload();
  await expect(schedule.locator(".schedule-entry").filter({hasText:"저장한 합성 초안"})).toHaveCount(1);
});

test("academic edit keeps the revision, and copying waits for explicit sharing under a new ID", async ({page},info) => {
  const original = { id:"school", source:"academic", title:"학사일정 점검", kind:"meeting", start:"2028-01-22", end:"2028-01-24", revision:2 };
  const events = [original];
  const writes: {p_id: string; p_expected_revision: number; p_event: Partial<typeof original>}[] = [];
  await page.setViewportSize({width:390,height:844});
  await scenario(page, "operator", [seedCase(false)], {institutionRpc:async route => {
    const body=route.request().postDataJSON();
    if (route.request().url().endsWith("_save_v1")) {
      writes.push(body);
      const event = { ...body.p_event, id:body.p_id, revision:body.p_expected_revision+1, source:"academic" };
      const index = events.findIndex(item=>item.id===body.p_id);
      if (index < 0) events.push(event); else events[index]=event;
      return route.fulfill({json:{id:event.id,revision:event.revision}});
    }
    return route.fulfill({json:{projectId:ids.project,actorId:ids.operator,canManage:true,events}});
  }});
  await page.goto("/?view=academic-schedule&date=2028-01-23");
  const schedule=page.locator("#academic-schedule");
  const row=schedule.locator("button.schedule-entry").filter({hasText:original.title});
  await row.click();
  const editor=schedule.locator(".schedule-dialog");
  await editor.getByRole("button",{name:"한 주 뒤",exact:true}).click();
  await editor.getByLabel("일정명",{exact:true}).press("Control+Enter");
  await expect(editor).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({p_id:original.id,p_expected_revision:2,p_event:{
    start:"2028-01-29",end:"2028-01-31",kind:"meeting",title:original.title,
  }});
  await expect(row).toContainText("01.29");
  await row.click();
  const copy=editor.getByRole("button",{name:"다른 날짜에 복사"});
  await copy.click();
  const picker=page.getByRole("dialog",{name:"날짜 선택",exact:true});
  await picker.locator('[data-picker-day="2028-01-09"]').click();
  await picker.press("Escape");
  await expect(copy).toBeFocused();
  await expect(editor.getByLabel("시작일")).toHaveValue("2028-01-29");
  await copy.click();
  await picker.locator('[data-picker-day="2028-01-09"]').click();
  await picker.locator('[data-picker-day="2028-01-07"]').click();
  await page.screenshot({path:info.outputPath("academic-range.png")});
  await picker.getByRole("button",{name:"적용",exact:true}).click();
  await expect(editor.getByLabel("시작일")).toHaveValue("2028-01-07");
  await expect(editor.getByLabel("종료일")).toHaveValue("2028-01-09");
  await expect(editor.getByLabel("일정명")).toHaveValue(original.title);
  expect(writes).toHaveLength(1);
  await editor.getByRole("button",{name:"교육원에 공유",exact:true}).click();
  await expect(row).toHaveCount(2);
  expect(writes).toHaveLength(2);
  expect(writes[1].p_id).not.toBe(original.id);
  expect(writes[1]).toMatchObject({p_expected_revision:0,p_event:{
    start:"2028-01-07",end:"2028-01-09",kind:"meeting",title:original.title,
  }});
});

test("staff can register a local draft without being offered institution writes",async({page})=>{
  const service = rolePageRouteService("education");
  service.extras.set(ids.staff,["academic-schedule"]);
  await service.attach(page);
  await page.route("**/rest/v1/rpc/portal_institution_calendar_*", async route => {
    expect(route.request().url()).toMatch(/_read_v1$/);
    await route.fulfill({json:{projectId:ids.project,actorId:ids.staff,canManage:false,events:[]}});
  });
  await loginAccessActor(page,"staff");
  await page.goto("/?view=academic-schedule&date=2027-02-15");
  const calendar=page.locator("#academic-schedule");
  await expect(calendar.locator(".schedule-monthly")).toHaveAttribute("aria-busy","false");
  await calendar.getByRole("button",{name:"일정 등록",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"일정 등록"});
  await expect(dialog.getByRole("button",{name:/교육원/})).toHaveCount(0);
  await expect(dialog.getByLabel("시작일")).toHaveValue("2027-02-15");
  await expect(dialog.getByRole("button",{name:"이 브라우저에 저장",exact:true})).toBeVisible();
  await dialog.press("Escape");
  await expect(calendar.getByRole("button",{name:"일정 등록",exact:true})).toBeFocused();
});
