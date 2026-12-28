import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { activeId, scenario, seedCase } from "./staff-workflow-fixture";

for (const width of [320, 1149]) test("긴 일정이 있어도 날짜에서 띠·점 등록이 한 화면에 들어간다 · " + width, async ({page}, info) => {
  const height = width === 320 ? 586 : 909;
  await page.setViewportSize({width, height});
  const date = seoulToday();
  const rows = Array.from({length: 3}, (_, i) => {
    const id = "98100000-0000-4000-8000-00000000001" + i;
    return {...seedCase(false), id, dutyId:id, dueOn:date, title:(i+1)+"차 " + "프로그램수업출석자료및정산내역확인".repeat(4)};
  });
  await page.route("**/rest/v1/rpc/portal_staff_duty_memo_read_v1", route =>
    route.fulfill({json:{ stickers:[], memos:[] }}));
  await scenario(page, "staff", rows, {browserContext:page.context()});
  const commands: unknown[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
    commands.push(route.request().postDataJSON().p_command);
    return route.fulfill({json:{id:"98000000-0000-4000-8000-000000000345"}});
  });
  const day = page.locator(`[data-shared-calendar-date="${date}"]`);
  const popup = page.locator(".shared-calendar-date-picker");
  await day.click();
  await expect(popup.getByRole("button", {name:/업무 상세 보기/})).toHaveCount(3);
  await page.screenshot({path:info.outputPath("day-" + width + ".png")});
  const metrics = await popup.evaluate(el=>({
    overflow:el.scrollWidth - el.clientWidth, left:el.getBoundingClientRect().left, right:el.getBoundingClientRect().right,
    top:el.getBoundingClientRect().top, bottom:el.getBoundingClientRect().bottom,
  }));
  expect(metrics.overflow).toBeLessThanOrEqual(1);
  expect(metrics.left).toBeGreaterThanOrEqual(0);
  expect(metrics.right).toBeLessThanOrEqual(width);
  expect(metrics.top).toBeGreaterThanOrEqual(0);
  expect(metrics.bottom).toBeLessThanOrEqual(height);
  for (const name of ["띠 일정 등록","점 일정 등록"]) {
    const action = popup.getByRole("button", {name, exact:true});
    await expect(action).toBeInViewport({ratio:1});
    expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  if (width===1149) {
    await page.setViewportSize({width:641, height:330});
    await expect(popup).toBeInViewport({ratio:1});
    await popup.getByRole("button", {name:"날짜 메뉴 닫기"}).click();
    await day.evaluate(el=>el.scrollIntoView({block:"center"}));
    await day.click();
    await expect(popup.getByRole("button", {name:"점 일정 등록"})).toBeInViewport({ratio:1});
    await page.setViewportSize({width,height});
  }
  await popup.getByRole("button", {name:"점 일정 등록"}).press("Escape");
  await expect(popup).toBeHidden();
  await expect(day).toBeFocused();
  await day.press("Enter");
  await popup.getByRole("button", {name:"날짜 메뉴 닫기"}).click();
  await expect(day).toBeFocused();
  for (const label of ["띠", "점"]) {
    await day.click();
    await popup.getByRole("button", {name:label+" 일정 등록", exact:true}).click();
    await expect(popup).toBeHidden();
    const form = page.getByRole("dialog", {name:"새 업무", exact:true});
    await expect(form.getByText("아직 저장되지 않음", { exact:true })).toBeVisible();
    await expect(form.locator(".duty-editor-date")).toContainText(label === "점" ? "기본 시간 09:00–17:00" : "시간 없음");
    await form.getByLabel("업무 명", {exact:true}).fill("합성 "+label+" 업무");
    expect(await form.evaluate(el=>el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await form.getByRole("button", {name:"저장", exact:true}).click();
    await expect(form).toBeHidden();
  }
  expect(commands).toMatchObject(["high","low"].map(importance=>({op:"create", dueOn:date, calendar:{importance}})));
});

for (const width of [320, 1149]) test("빈 날짜 및 키보드로 등록 메뉴를 열고 기간 확인 후 일정 화면에서 한 번 저장 · " + width, async ({page}, info) => {
  await page.setViewportSize({width, height:780});
  await page.clock.setFixedTime(new Date("2026-12-28T02:00:00Z"));
  await scenario(page, "staff", []);
  const commands: unknown[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
    commands.push(route.request().postDataJSON().p_command);
    return route.fulfill({json:{id:activeId, revision:1}});
  });
  const cell = page.locator('[data-calendar-cell="2026-12-28"]');
  const date = cell.locator("[data-shared-calendar-date]");
  const menu = cell.locator(".shared-calendar-date-picker");
  await expect(cell).toBeVisible();
  const box = (await cell.boundingBox())!;
  await cell.click({position:{x:box.width / 2, y:box.height - 4}});
  await expect(menu).toBeVisible();
  await expect(date).toBeFocused();
  await expect(menu.getByRole("button", {name:"점 일정 등록"})).toHaveAccessibleDescription("한 번에 끝낼 일");
  await date.press("Escape");
  await expect(menu).toBeHidden();
  await date.press("Enter");
  await menu.getByRole("button", {name:"띠 일정 등록"}).press("Enter");
  const form = page.getByRole("dialog", {name:"새 업무", exact:true});
  await form.getByLabel("업무 명", {exact:true}).fill("합성 회의 준비");
  await form.getByRole("button", {name:/^일정 변경/}).click();
  await form.getByRole("button", {name:"기간 선택"}).click();
  const picker = page.getByRole("dialog", {name:"기간 선택"});
  await picker.locator('[data-picker-day="2026-12-28"]').click();
  await picker.locator('[data-picker-day="2026-12-30"]').click();
  // In a new band, selecting the second endpoint applies the range to the draft only.
  await expect(picker).toHaveCount(0);
  await expect(form.getByRole("button", {name:"기간 선택", exact:true})).toBeFocused();
  await expect(form.getByLabel("시작일", {exact:true})).toHaveValue("2026-12-28");
  await expect(form.getByLabel("마감일", {exact:true})).toHaveValue("2026-12-30");
  expect(commands).toHaveLength(0);
  await form.getByRole("button", {name:"09:00–17:00"}).click();
  await form.getByLabel("종료 시간", {exact:true}).fill("16:30");
  await form.getByRole("button", {name:"닫기", exact:true}).click();
  const prompt = form.getByRole("alertdialog");
  await expect(prompt.getByRole("button", {name:"저장하고 닫기"})).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(form.getByLabel("시작일", {exact:true})).toHaveValue("2026-12-28");
  await expect(form.getByLabel("마감일", {exact:true})).toHaveValue("2026-12-30");
  await expect(form.getByLabel("종료 시간", {exact:true})).toHaveValue("16:30");
  expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const save = form.getByRole("button", {name:"저장", exact:true});
  await expect(save).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath("schedule-" + width + ".png")});
  expect(commands).toHaveLength(0);
  await save.press("Enter");
  await expect(form).toBeHidden();
  expect(commands).toMatchObject([{op:"create", title:"합성 회의 준비", dueOn:"2026-12-30",
    calendar:{startOn:"2026-12-28", startTime:"09:00", endTime:"16:30"}}]);
});

test("점 업무 기본 시간을 해제하고 응답이 끊기면 같은 요청으로만 다시 확인한다", async ({page}) => {
  await page.setViewportSize({width:390, height:800});
  await page.clock.setFixedTime(new Date("2026-12-28T02:00:00Z"));
  await scenario(page, "staff", []);
  const requests: unknown[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill(requests.length === 1 ? { status:503, json:{message:"temporarily unavailable"} }
      : { json:{id:activeId, revision:1} });
  });
  await page.locator('[data-shared-calendar-date="2026-12-28"]').click();
  await page.getByRole("button", {name:"점 일정 등록"}).click();
  const form = page.getByRole("dialog", {name:"새 업무", exact:true});
  await form.getByLabel("업무 명", {exact:true}).fill("합성 자료 회수");
  await form.locator(".duty-editor-date").click();
  await form.getByRole("button", {name:"시간 없음", exact:true}).click();
  const save = form.getByRole("button", {name:"저장", exact:true});
  await save.click();
  const retry = form.getByRole("button", {name:"같은 요청 다시 보내기"});
  await expect(retry).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(form.getByText("아직 저장되지 않음")).toBeHidden();
  await expect(form.getByLabel("시작 시간", {exact:true})).toHaveValue("");
  await expect(form.getByLabel("종료 시간", {exact:true})).toHaveValue("");
  expect(requests).toMatchObject([{p_request_id:expect.any(String),p_command:{op:"create",dueOn:"2026-12-28",
    calendar:{startTime:null,endTime:null}}}]);
  await retry.click();
  await expect(form).toBeHidden();
  expect(requests).toEqual([requests[0], requests[0]]);
});

test.describe("모바일 일정 등록", () => {
  test.use({hasTouch:true, viewport:{width:360, height:720}});
  test("일정에서 바로 저장해도 팀 공개는 별도로 확인한다", async ({page}) => {
    await scenario(page, "staff", []);
    const writes: unknown[] = [];
    await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
      writes.push(route.request().postDataJSON().p_command);
      return route.fulfill({json:{id:activeId, revision:1}});
    });
    const cell = page.locator(`[data-calendar-cell="${seoulToday()}"]`);
    await expect(cell).toBeVisible();
    const box = (await cell.boundingBox())!;
    await cell.tap({position:{x:box.width / 2, y:box.height - 4}});
    await cell.getByRole("button", {name:"점 일정 등록"}).tap();
    const form = page.getByRole("dialog", {name:"새 업무", exact:true});
    await form.getByLabel("업무 명", {exact:true}).fill("합성 회의 안내");
    const action = (name:string) => form.getByRole("button", {name,exact:true});
    await action("담당·협조·공유").tap();
    await form.locator(".duty-registration-sharing > summary").tap();
    await form.getByRole("checkbox", {name:/같은 팀에 공유/}).check();
    await action("3단계 일정·반복").tap();
    await action("저장").tap();
    const confirmation = form.getByRole("group", {name:"담당·공유 확인"});
    await expect(confirmation).toContainText("교육팀 팀원에게 공유");
    expect(writes).toEqual([]);
    await action("돌아가기").tap();
    await expect(confirmation).toBeHidden();
    expect(writes).toEqual([]);
    await action("저장").tap();
    await action("담당·공유 확인 후 저장").tap();
    await expect(form).toBeHidden();
    expect(writes).toMatchObject([{op:"create", visibility:"team", title:"합성 회의 안내"}]);
  });
});
