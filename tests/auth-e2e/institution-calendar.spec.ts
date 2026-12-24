import {test,expect} from "@playwright/test";
import {scenario,seedCase,activeId,earlierId,earlierTitle,openCalendarRecord} from "./staff-workflow-fixture";
import {accessFixtureIds as ids} from "../account-access-route-fixture";
import {seoulToday} from "../../src/directory-presentation";
import {emptyDutyMetadata} from "../../src/shared-duty-metadata";
import type {SharedDuty} from "../../src/shared-staff-duty-api";
import {dutyDateAdd} from "../../src/staff-duty-progress";

test("three calendar scopes combine shared duties, confirmed dates, minimal service dates and clearly labeled current academic drafts",async({page},testInfo)=>{
 const today=seoulToday();
 await page.addInitScript(({today})=>localStorage.setItem("hwasun-academic-schedule-v1",JSON.stringify({schema:1,revision:1,notes:{},teachingDays:{},events:[{id:"synthetic-draft",text:"합성 현재 학사일정",start:today,end:today,color:"#fff3a5",category:"event",academic:true}]})),{today});
 let saved:any=null;
 await scenario(page,"operator",[seedCase(false)],{calendarOverrides:new Map([[activeId,{dueOn:today,calendar:{importance:"high",startOn:today,recurring:false,color:null}}]]),
 institutionRpc:async route=>{
  const body=route.request().postDataJSON();
  if(route.request().url().endsWith("save_v1")){saved=body;return route.fulfill({json:{id:body.p_id,revision:body.p_expected_revision+1}});}
  return route.fulfill({json:{projectId:ids.project,actorId:ids.operator,canManage:true,events:[
   {id:"synthetic-confirmed",title:"합성 운영위원회",kind:"committee",start:today,end:today,revision:1,source:"academic"},
   {id:"synthetic-service",title:"합성 직원 · 연차",kind:"leave",start:today,end:today,revision:1,source:"service"}
  ]}});
 }});
 const range=page.getByRole("group",{name:"업무 범위",exact:true});
 await expect(range.getByRole("button")).toHaveText(["내 업무","공유 업무","전체 업무"]);
 const personal = page.locator(".institution-calendar-day-events");
 await expect(personal.getByRole("button",{name:"복무 · 합성 직원 · 연차",exact:true})).toBeVisible();
 await expect(personal.getByText("합성 운영위원회",{exact:true})).toHaveCount(0);
 await expect(personal.getByText("합성 현재 학사일정",{exact:true})).toHaveCount(0);
 await range.getByRole("button",{name:"전체 업무",exact:true}).click();
 await page.setViewportSize({width:1308,height:893});
 const events=page.locator('.institution-calendar-day-events');
 await expect(events.getByRole("button",{name:"행사 · 합성 운영위원회",exact:true})).toBeVisible();
 await expect(events.getByRole("button",{name:"복무 · 합성 직원 · 연차",exact:true})).toBeVisible();
 await expect(events.getByRole("button",{name:"행사 · 합성 현재 학사일정",exact:true})).toBeVisible();
 const cell=page.locator('[data-calendar-cell="'+today+'"]');
 const dateBox=await cell.locator('.shared-duty-calendar-day').boundingBox();
 const eventBox=await events.getByRole('button',{name:'행사 · 합성 현재 학사일정',exact:true}).boundingBox();
 expect(dateBox!.width).toBeGreaterThanOrEqual(20);
 expect(eventBox!.y).toBeGreaterThanOrEqual(dateBox!.y+dateBox!.height);
 await expect(cell.locator('.institution-calendar-day-events')).not.toContainText('초안');
 const typography=await events.getByRole('button',{name:'행사 · 합성 현재 학사일정',exact:true}).evaluate(button=>{
  const kind=button.querySelector('.institution-calendar-kind')!,title=button.querySelector('.institution-calendar-title')!;
  const a=getComputedStyle(kind),b=getComputedStyle(title),range=document.createRange();range.selectNodeContents(title);
  return { badge: kind.textContent, fill: a.backgroundColor, badgeWrap: a.whiteSpace, titleWrap: b.whiteSpace,
   overflow: b.textOverflow, kindRight: kind.getBoundingClientRect().right, lineStarts: Array.from(range.getClientRects(),r=>r.x) };
 });
 expect(typography).toMatchObject({ badge: "행사", fill: "rgb(217, 196, 248)", badgeWrap: "nowrap", titleWrap: "nowrap", overflow: "ellipsis" });
 for(const start of typography.lineStarts) expect(start).toBeGreaterThan(typography.kindRight);

 await page.getByLabel("현재 학사 초안 함께 보기").uncheck();
 await expect(events.getByRole("button",{name:"행사 · 합성 현재 학사일정",exact:true})).toHaveCount(0);
 await page.getByLabel("복무·출장",{exact:true}).uncheck();
 await expect(events.getByRole("button",{name:"복무 · 합성 직원 · 연차",exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"기관 확정 일정 등록",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"기관 확정 일정 등록",exact:true});
 await dialog.getByLabel("일정명",{exact:true}).fill("합성 수업 시작일");
 await dialog.getByRole("combobox",{name:"구분",exact:true}).selectOption("classStart");
 await dialog.getByRole("button",{name:"확정 일정 저장",exact:true}).click();
 await expect(dialog).toHaveCount(0);
 expect(saved.p_event).toEqual({title:"합성 수업 시작일",kind:"classStart",start:today,end:today});
 expect(saved.p_event).not.toHaveProperty("source");
 await range.getByRole("button",{name:"공유 업무",exact:true}).click();
 await expect(page.locator('.institution-calendar-controls')).toHaveCount(0);
 await expect(events.getByRole("button",{name:"복무 · 합성 직원 · 연차",exact:true})).toBeVisible();
 await range.getByRole("button",{name:"전체 업무",exact:true}).click();
 await events.getByRole("button",{name:"행사 · 합성 운영위원회",exact:true}).scrollIntoViewIfNeeded();
 await page.screenshot({path:testInfo.outputPath("institution-calendar-desktop.png")});
 await page.setViewportSize({width:390,height:844});
 await expect(events.getByRole("button",{name:"행사 · 합성 운영위원회",exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
 await events.getByRole("button",{name:"행사 · 합성 운영위원회",exact:true}).scrollIntoViewIfNeeded();
 await page.screenshot({path:testInfo.outputPath("institution-calendar-mobile.png")});
});

test("completed parent duty can request recoverable deletion without reopening its completion",async({page})=>{
 const today=seoulToday();
 await scenario(page,"staff",[seedCase(true)],{calendarOverrides:new Map([[earlierId,{dueOn:today,calendar:{importance:"low",startOn:today,recurring:false,color:null}}]])});
 let command:any;
 await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1",async route=>{command=route.request().postDataJSON().p_command;await route.fulfill({json:{id:earlierId,revision:2}});});
 const drawer=await openCalendarRecord(page,earlierTitle);
 await drawer.getByRole("button",{name:"업무 전체 삭제",exact:true}).click();
 await drawer.getByRole("button",{name:"O 삭제",exact:true}).click();
 await expect.poll(()=>command?.op).toBe("delete");
 expect(command).toMatchObject({id:earlierId,childIndex:null});
});

test("calendar separates institution, team and personal bands in both views without repainting a DOT", async ({ page }) => {
  const today = seoulToday();
  const start = dutyDateAdd(today, -new Date(today + "T00:00:00Z").getUTCDay());
  const institutionTitle = "합성 기관 일정 색상";
  const bands = [
    { scope: "administration", label: "행정팀", owner: ids.applicant, shared: true, color: "rgb(247, 215, 220)" },
    { scope: "education", label: "교육팀", owner: ids.staff, shared: true, color: "rgb(255, 248, 170)" },
    { scope: "personal", label: "내 업무", owner: ids.operator, shared: false, color: "rgb(194, 194, 194)" },
  ] as const;
  const due = bands.map((_, index) => dutyDateAdd(start, index + 1));
  const records = bands.map(({ label, owner }, index) => {
    const id = "98000000-0000-4000-8000-00000000009" + index;
    return { ...seedCase(false), id, dutyId: id, title: "합성 " + label + " 띠 일정", assigneeId: owner, dueOn: due[index] };
  });
  const dotColor = "#27745d";
  const dotId = "98000000-0000-4000-8000-000000000099";
  const dot = { ...seedCase(false), id: dotId, dutyId: dotId, title: "합성 점 일정", dueOn: dutyDateAdd(start, 4) };
  const overrides = new Map<string, Partial<SharedDuty>>();
  for (const [index, band] of bands.entries()) {
    overrides.set(records[index].dutyId, {
      visibility: band.shared ? "team" : "private",
      metadata: { ...emptyDutyMetadata, leadTeam: band.scope === "administration" ? "행정팀" : "교육팀" },
      // A personal record can already have both a saved team label and a chosen tint.
      calendar: { importance: "normal", startOn: null, recurring: false, color: band.shared ? null : "#526f86" },
    });
  }
  overrides.set(dotId, { calendar: { importance: "low", startOn: null, recurring: false, color: dotColor } });
  await scenario(page, "operator", [...records, dot], { calendarOverrides: overrides, institutionRpc: route => route.fulfill({ json: {
    projectId: ids.project, actorId: ids.operator, canManage: true,
    events: [{ id: "synthetic-colour-institution", title: institutionTitle, kind: "committee", start: today, end: today, revision: 1, source: "academic" }],
  } }) });

  await page.getByRole("group", { name: "업무 범위", exact: true }).getByRole("button", { name: "전체 업무", exact: true }).click();
  for (const mode of ["월간", "주간"]) {
    await page.getByRole("button", { name: mode, exact: true }).click();
    for (const [index, band] of bands.entries()) {
      const ribbon = page.locator(`.shared-duty-calendar-segment[data-calendar-band-scope="${band.scope}"]`);
      const title = ribbon.getByRole("button", { name: "업무 상세 보기 · " + records[index].title, exact: true });
      await expect(title).toBeVisible();
      await expect(title).toHaveAccessibleDescription(new RegExp(band.label));
      await expect(ribbon).toHaveCSS("background-color", band.color);
      if (band.scope === "personal") await expect(ribbon).toHaveAttribute("data-color", "#526f86");
    }
    const event = page.locator('[data-calendar-band-scope="institution"]').getByText(institutionTitle, { exact: true }).locator("..");
    await expect(event).toBeVisible();
    await expect(event).toHaveAccessibleDescription("교육원 일정");
    const eventBadge = event.locator(".institution-calendar-kind");
    await expect(eventBadge).toHaveText("행사");
    await expect(eventBadge).toHaveCSS("background-color", "rgb(217, 196, 248)");
    const swatch = page.locator(`.shared-duty-calendar-swatch[data-color="${dotColor}"]`);
    await expect(swatch).toBeVisible();
    await expect(swatch).not.toHaveAttribute("data-calendar-band-scope");
  }
});

test("staff see leave in personal and shared calendars and only shared duties alongside academic dates in all views", async ({ page, context }, testInfo) => {
  const today = seoulToday();
  const own = { ...seedCase(false), title: "합성 개인 준비 업무", dueOn: today };
  const sharedId = "98000000-0000-4000-8000-000000000085";
  const shared = { ...own, id: sharedId, dutyId: sharedId, assigneeId: ids.operator, title: "합성 공유 준비 업무" };
  const coId = "98000000-0000-4000-8000-000000000086";
  const assigned = { ...shared, id: coId, dutyId: coId, title: "합성 공동 담당 업무" };
  const leave = "합성 담당자 · 반차";
  const academic = "합성 학교 행사";
  await page.setViewportSize({ width: 320, height: 812 });
  await scenario(page, "staff", [own, shared, assigned], {
    browserContext: context,
    calendarOverrides: new Map<string, Partial<SharedDuty>>([
      [own.id, { visibility: "private" }],
      [shared.id, { visibility: "team" }],
      [assigned.id, { visibility: "private", coAssignees: [{ id: ids.staff, name: "합성 담당자" }] }],
    ]),
    institutionRpc: route => route.fulfill({ json: { projectId: ids.project, actorId: ids.staff, canManage: false,
      events: [
        { id: "academic", title: academic, source: "academic", kind: "event", start: today, end: today, revision: 1 },
        { id: "service", title: leave, source: "service", kind: "leave", start: today, end: today, revision: 2 },
      ],
    } }),
  });
  const range = page.getByRole("group", { name: "업무 범위", exact: true });
  const agenda = page.locator(".shared-duty-calendar-agenda");
  await expect(agenda).toContainText(own.title);
  await expect(agenda).toContainText(leave);
  await expect(agenda).not.toContainText(academic);
  await range.getByRole("button", { name: "공유 업무", exact: true }).click();
  await expect(agenda).toContainText(leave);
  await expect(agenda).not.toContainText(academic);
  await expect(agenda).not.toContainText(own.title);
  await range.getByRole("button", { name: "전체 업무", exact: true }).click();
  await expect(agenda).toContainText(shared.title);
  await expect(agenda).toContainText(assigned.title);
  await expect(agenda).toContainText(academic);
  await expect(agenda).toContainText(leave);
  await expect(agenda).not.toContainText(own.title);
  await expect(range.locator('button[aria-pressed="true"]')).toHaveText(["전체 업무"]);
  await expect(page.locator(".institution-calendar-controls")).toContainText("공유받은 업무");
  await expect(page.getByRole("button", { name: "기관 확정 일정 등록" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "담당자별 보기" })).toHaveCount(0);
  const leaveMarker = page.locator('[data-calendar-cell="' + today + '"]').getByRole("button", { name: "복무 · " + leave });
  await expect(leaveMarker.locator(".institution-calendar-kind")).toHaveText("반차");
  await leaveMarker.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("employee-week-320.png") });
  await leaveMarker.click();
  const dialog = page.getByRole("dialog", { name: leave });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "확정 일정 저장" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
  const popup = context.waitForEvent("page");
  await page.getByRole("link", { name: "오늘의 업무", exact: true }).click();
  const detached = await popup;
  await expect(detached).toHaveURL(/[?&]dutyWindow=today(?:&|$)/);
  await expect(detached.getByRole("heading", { name: "오늘의 업무", exact: true })).toBeVisible();
  await expect(detached.getByText(own.title, { exact: true })).toBeVisible();
  await expect(detached.getByText(assigned.title, { exact: true })).toBeVisible();
  await expect(detached.getByRole("button", { name: own.title + " 완료", exact: true })).toBeEnabled();
  await expect(detached.getByRole("button", { name: assigned.title + " 완료", exact: true, disabled: false })).toHaveCount(0);
  await expect(detached.getByText(shared.title, { exact: true })).toHaveCount(0);
  await detached.setViewportSize({ width: 420, height: 850 });
  await detached.screenshot({ path: testInfo.outputPath("today-timeline-desktop.png") });
  const viewCalendar = detached.getByRole("link", { name: "캘린더 보기", exact: true });
  await expect(viewCalendar).toHaveAttribute("target", "_blank");
  await expect(viewCalendar).toHaveAttribute("rel", /\bnoopener\b/);
  const opening = context.waitForEvent("page");
  await viewCalendar.click();
  const calendar = await opening;
  await expect(calendar).toHaveURL(/[?&]dutyWindow=calendar(?:&|$)/);
  const detachedAgenda = calendar.locator(".shared-duty-calendar-agenda");
  await expect(detachedAgenda).toContainText(leave);
  await expect(detachedAgenda).toContainText(academic);
  await expect(detachedAgenda).toContainText(shared.title);
  await expect(detachedAgenda).not.toContainText(own.title);
  await expect(calendar).toHaveURL(/calendarRange=all/);
  expect(await calendar.evaluate(() => window.opener === null)).toBe(true);
  await expect(detached).toHaveURL(/[?&]dutyWindow=today(?:&|$)/);
  await expect(detached.getByText(own.title, { exact: true })).toBeVisible();
});

test("calendar connection failure preserves duties and a retry restores read-only leave", async ({ page }) => {
  const today = seoulToday();
  const task = { ...seedCase(false), dueOn: today };
  let unavailable = true;
  await scenario(page, "staff", [task], { institutionRpc: route => unavailable
    ? route.fulfill({ status: 503, json: { code: "unavailable" } })
    : route.fulfill({ json: { projectId: ids.project, actorId: ids.staff, canManage: false, events: [
        { id: "service", title: "합성 직원 · 연차", source: "service", kind: "leave", start: today, end: today, revision: 1 },
      ] } }),
  });
  const retry = page.getByRole("button", { name: "연차 다시 확인" });
  await expect(retry).toBeVisible();
  await expect(page.locator(".shared-duty-calendar-agenda")).toContainText(task.title);
  unavailable = false;
  await retry.click();
  await expect(page.locator(".institution-selected-events")).toContainText("합성 직원 · 연차");
  await expect(retry).toHaveCount(0);
});
