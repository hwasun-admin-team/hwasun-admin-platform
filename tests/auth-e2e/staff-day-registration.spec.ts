import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase } from "./staff-workflow-fixture";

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
    await form.getByLabel("업무 명", {exact:true}).fill("합성 "+label+" 업무");
    expect(await form.evaluate(el=>el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await form.getByRole("button", {name:"저장", exact:true}).click();
    await expect(form).toBeHidden();
  }
  expect(commands).toMatchObject(["high","low"].map(importance=>({op:"create", dueOn:date, calendar:{importance}})));
});
