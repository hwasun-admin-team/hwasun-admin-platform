import { enterSetting, applySetting } from "./staff-duty-editor-helper";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { activeTitle, openCalendarRecord, scenario, seedCase } from "./staff-workflow-fixture";

test("빈 날짜와 날짜 키보드 진입, 시간 미지정과 기본 시간 복원",async({page})=>{
  const value="2026-12-28";
  await page.clock.setFixedTime(new Date(value+"T00:00:00Z"));
  const state=await scenario(page,"staff",[]);
  const cell=page.locator('[data-calendar-cell="'+value+'"]');
  const button=cell.locator("[data-shared-calendar-date]");
  const dot=page.getByRole("button",{name:"점 일정 등록",exact:true});
  await cell.scrollIntoViewIfNeeded();
  const position=await cell.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    for(let y=rect.height-5;y>=2;y-=4) for(let x=5;x<rect.width-3;x+=6)
      if(document.elementFromPoint(rect.x+x,rect.y+y)===el)return {x,y};
    throw Error("No clickable empty area");
  });
  await cell.click({position});
  await expect(dot).toBeVisible();
  await dot.press("Escape");
  await expect(button).toBeFocused();
  await button.press("Enter");
  await dot.click();
  const form=page.getByRole("dialog",{name:"새 업무",exact:true});
  await expect(form.getByText("아직 저장되지 않음",{exact:true})).toBeVisible();
  await form.getByLabel("업무 명",{exact:true}).fill("합성 점검 회의");
  await enterSetting(form,"schedule");
  await expect(form.getByLabel("마감일",{exact:true})).toHaveValue(value);
  await form.getByRole("button",{name:"시간 없음",exact:true}).click();
  await expect(form.locator(".duty-draft-time")).toContainText("시간 미지정");
  await form.getByRole("button",{name:"09:00–17:00",exact:true}).press("Enter");
  await expect(form.locator(".duty-draft-time")).toContainText("기본 업무 시간");
  expect(state.commands).toEqual([]);
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1",async route=>{
    const cmd=route.request().postDataJSON().p_command;
    if (cmd.op!=="create") return route.fallback();
    state.commands.push(cmd);
    await route.fulfill({json:{id:"98000000-0000-4000-8000-000000000085",revision:1}});
  });
  await form.getByRole("button",{name:"이 일정으로 저장",exact:true}).press("Enter");
  await expect(form).toHaveCount(0);
  expect(state.commands).toHaveLength(1);
  expect(state.commands[0]).toMatchObject({title:"합성 점검 회의",dueOn:value,calendar:{
    startTime:"09:00",endTime:"17:00"
  }});
});

async function registration(page: Page, shape: "띠" | "점") {
  await page.locator(`[data-shared-calendar-date="${seoulToday()}"]`).click();
  await page.getByRole("button", { name: shape + " 일정 등록", exact: true }).click();
  const form = page.getByRole("dialog", { name: "새 업무", exact: true });
  await enterSetting(form,"schedule");
  return form;
}
const day = (picker: Locator, date: string) => picker.locator(`[data-picker-day="${date}"]`);

test("registration range accepts cross-month endpoints, reverse drag and keyboard; cancel restores form focus", async ({ page }) => {
  const state = await scenario(page, "staff", []);
  const form = await registration(page, "띠");
  await form.getByLabel("마감일", { exact: true }).fill("2028-02-20");
  const trigger = form.getByRole("button", { name: "기간 선택" });
  const picker = page.getByRole("dialog", { name: "기간 선택", exact: true });
  await trigger.click();
  await day(picker, "2028-02-29").click();
  await picker.getByRole("button", { name: "다음 달" }).click();
  await day(picker, "2028-03-04").click();
  await expect(picker).toHaveCount(0);
  await expect(form.getByLabel("시작일", { exact: true })).toHaveValue("2028-02-29");
  await expect(form.getByLabel("마감일", { exact: true })).toHaveValue("2028-03-04");
  await expect(trigger).toBeFocused();

  await trigger.click();
  const from = (await day(picker, "2028-02-21").boundingBox())!;
  const to = (await day(picker, "2028-02-18").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await picker.getByRole("button", { name: "적용" }).click();
  await expect(form.getByLabel("시작일", { exact: true })).toHaveValue("2028-02-18");
  await expect(form.getByLabel("마감일", { exact: true })).toHaveValue("2028-02-21");

  await trigger.press("Enter");
  await expect(day(picker, "2028-02-18")).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("PageDown");
  await expect(day(picker, "2028-03-18")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(form.getByLabel("마감일", { exact: true })).toHaveValue("2028-03-18");
  await trigger.press("Enter");
  await day(picker, "2028-02-19").press("Space");
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(form.getByLabel("마감일", { exact: true })).toHaveValue("2028-03-18");
  expect(state.commands).toHaveLength(0);
});

test("editing a saved duty leaves missing hours and a custom end time intact", async ({ page }) => {
  const task = { ...seedCase(false), dueOn: seoulToday() };
  const calendarOverrides = new Map<string, Partial<SharedDuty>>();
  const state = await scenario(page, "staff", [task], { calendarOverrides });
  for (const endTime of ["", "15:30"]) {
    if (endTime) {
      calendarOverrides.set(task.dutyId, { calendar: {startOn:null, importance:"normal", color:null, recurring:false, startTime:null, endTime} });
      await page.reload();
    }
    const drawer = await openCalendarRecord(page, activeTitle);
    await drawer.getByRole("button", {name:"기본 정보 변경", exact:true}).click();
    const editor = page.getByRole("dialog", {name:"업무 수정", exact:true});
    await enterSetting(editor, "schedule");
    const start = editor.getByLabel("시작 시간", {exact:true});
    const end = editor.getByLabel("종료 시간", {exact:true});
    await expect(start).toHaveValue("");
    await expect(end).toHaveValue(endTime);
    await editor.getByRole("button", {name:"09:00–17:00"}).click();
    await expect(start).toHaveValue("09:00");
    await expect(end).toHaveValue("17:00");
    await editor.getByRole("button", {name:"취소", exact:true}).click();
    await expect(editor.locator("[data-editor-row=schedule]")).toContainText(endTime ? "마감 15:30" : "시간 없음");
  }
  expect(state.commands).toHaveLength(0);
});

test("existing dated duty retains an open-ended schedule until Apply; fixed date uses one day", async ({ page }) => {
  const today = seoulToday();
  const task = { ...seedCase(false), dueOn: today };
  const calendarOverrides = new Map<string, Partial<SharedDuty>>();
  const state = await scenario(page, "staff", [task], { calendarOverrides });
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route => {
    const command = route.request().postDataJSON().p_command;
    if (command.op !== "setSchedule") return route.fallback();
    expect(command).toMatchObject({ id: task.id, childIndex: null, expectedRevision: 1 });
    const { dueOn, ...schedule } = command.schedule;
    calendarOverrides.set(task.id, { dueOn, revision: 2, calendar: { ...schedule, importance: "normal", color: null } });
    state.commands.push(command);
    await route.fulfill({ json: { id: task.id, revision: 2 } });
  });
  const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
  await calendar.locator(`[data-shared-calendar-date="${today}"]`).click();
  await calendar.getByRole("button", { name: "업무 상세 보기 · " + activeTitle, exact: true }).first().click();
  const form = page.getByRole("dialog", { name: activeTitle, exact: true });
  await form.getByRole("button", { name: "일정 설정" }).click();
  await expect(form.getByLabel("시작일", { exact: true })).toHaveValue("");
  await form.getByLabel("마감일", { exact: true }).fill("2200-12-31");
  const trigger = form.getByRole("button", { name: "기간 선택" });
  await trigger.click();
  const picker = page.getByRole("dialog", { name: "기간 선택", exact: true });
  await expect(picker.getByRole("button", { name: "다음 달" })).toBeDisabled();
  await day(picker, "2200-12-31").press("ArrowRight");
  await expect(day(picker, "2200-12-31")).toBeFocused();
  await picker.getByRole("button", { name: "취소" }).click();
  await expect(form.getByLabel("시작일", { exact: true })).toHaveValue("");
  await trigger.click();
  await day(picker, "2200-12-20").click();
  await picker.getByRole("button", { name: "적용" }).click();
  await expect(form.getByLabel("시작일", { exact: true })).toHaveValue("2200-12-20");
  await expect(form.getByLabel("마감일", { exact: true })).toHaveValue("2200-12-20");
  await form.getByLabel("날짜 미정").check();
  await expect(trigger).toBeDisabled();
  await form.getByLabel("날짜 미정").uncheck();
  await form.getByLabel("반복 업무로 표시").check();
  await form.getByLabel("반복 주기").selectOption("weekly");
  expect(state.commands).toHaveLength(0);
  await form.getByRole("button", { name: "일정 저장" }).click();
  await expect(form.getByRole("button", { name: "일정 설정" })).toBeVisible();
  expect(state.commands).toMatchObject([{ op: "setSchedule", schedule: {
    dueOn: "2200-12-20", startOn: "2200-12-20", recurring: true, repeat: "weekly",
  } }]);
});

test.describe("mobile single-date picker", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 720 } });
  test("DOT selects one date by touch without adding a start date", async ({ page }) => {
    await scenario(page, "staff", []);
    const form = await registration(page, "점");
    const due = form.getByLabel("마감일", { exact: true });
    await due.fill("1900-01-01");
    await form.getByRole("button", { name: "날짜 선택" }).tap();
    const picker = page.getByRole("dialog", { name: "날짜 선택", exact: true });
    await expect(picker.getByRole("button", { name: "이전 달" })).toBeDisabled();
    await day(picker, "1900-01-20").tap();
    await picker.getByRole("button", { name: "적용" }).tap();
    await expect(due).toHaveValue("1900-01-20");
    await expect(form.getByLabel("시작일", { exact: true })).toHaveCount(0);

    await applySetting(form);
    await form.getByRole("button", { name: "띠 업무", exact: true }).tap();
    await enterSetting(form,"schedule");
    await form.getByRole("button", { name: "기간 선택" }).tap();
    const range = page.getByRole("dialog", { name: "기간 선택", exact: true });
    const firstDay = day(range, "1900-01-20");
    await expect(firstDay).toBeFocused();
    await firstDay.tap({ trial: true });
    const points = [];
    for (const date of ["1900-01-20", "1900-01-17", "1900-01-15"]) {
      const box = (await day(range, date).boundingBox())!;
      points.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
    const touches = await page.context().newCDPSession(page);
    await touches.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [points[0]] });
    for (const point of points.slice(1)) await touches.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
    await touches.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touches.detach();
    await expect(range.locator(".duty-date-summary")).toHaveText("1900년 1월 15일 – 1900년 1월 20일 (마감일 포함)");
    await range.getByRole("button", { name: "적용" }).tap();
    await expect(form.getByLabel("시작일", { exact: true })).toHaveValue("1900-01-15");
    await expect(due).toHaveValue("1900-01-20");
  });
});

test("independent DOT supports an interval, undated and a single day without altering the selected shape", async ({page}) => {
  const state = await scenario(page,"staff",[]);
  const form = await registration(page,"점");
  const trigger = form.getByRole("button",{name:"날짜 선택",exact:true});
  const dialog = page.getByRole("dialog",{name:"날짜 선택",exact:true});
  await form.getByLabel("마감일",{exact:true}).fill("2027-02-06");
  await trigger.click();
  await dialog.getByLabel("점 업무 일정").selectOption("period");
  await day(dialog,"2027-02-03").click();
  await day(dialog,"2027-02-14").click();
  await dialog.getByRole("button",{name:"적용",exact:true}).click();
  await expect(form.getByLabel("시작일",{exact:true})).toHaveValue("2027-02-03");
  await expect(form.getByLabel("마감일",{exact:true})).toHaveValue("2027-02-14");
  await trigger.click();
  await dialog.getByLabel("점 업무 일정").selectOption("undated");
  await dialog.getByRole("button",{name:"적용",exact:true}).click();
  await expect(form.getByLabel("마감일",{exact:true})).toHaveValue("");
  await trigger.click();
  await day(dialog,seoulToday()).click();
  await dialog.getByRole("button",{name:"적용",exact:true}).click();
  await expect(form.getByLabel("마감일",{exact:true})).toHaveValue(seoulToday());
  expect(state.commands).toEqual([]);
});
