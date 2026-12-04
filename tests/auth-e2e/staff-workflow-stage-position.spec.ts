import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { activeId, activeTitle, openCalendarRecord, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

test("moves a stage by number on a narrow screen and with a keyboard, preserving its edited title and requirement", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const work = seedCase(false);
  work.dueOn = seoulToday();
  work.steps = [seedStep, {...seedStep, key: "receive", title: "물품 수령"}, {...seedStep, key: "review", title: "검수"}];
  const {cases} = await scenario(page, "staff", [work]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const stage = drawer.locator('[data-workflow-step="receive"]');
  const title = "물품 검수";
  const heading = stage.getByRole("heading", {name: "물품 수령"});
  await heading.dblclick();
  const form = stage.getByRole("group", {name: "단계 수정"});
  const titleInput = form.locator(".workflow-step-heading").getByRole("textbox", {name: "단계 제목"});
  await expect(titleInput).toBeFocused();
  await expect(heading).toHaveCount(0);
  await titleInput.fill("저장하지 않을 제목");
  await titleInput.press("Escape");
  await expect(heading).toBeFocused();
  await heading.press("F2");
  await titleInput.fill(title);
  await form.getByRole("switch", {name: "필수 단계", exact: true}).uncheck();
  await stage.getByRole("button", {name: "단계 저장", exact: true}).click();
  await expect(stage.getByRole("switch", {name: title + " 필수 단계"})).not.toBeChecked();
  const handle = stage.getByRole("button", {name: /단계 순서 변경/});
  await handle.click();
  const chooser = stage.getByRole("combobox", {name: "이동할 단계 번호"});
  await expect(chooser).toBeFocused();
  await chooser.selectOption("3");
  await expect(handle).toHaveAccessibleName("3단계 순서 변경 · " + title);
  await expect(handle).toBeEnabled();
  await handle.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(handle).toHaveAccessibleName("2단계 순서 변경 · " + title);
  expect(cases.get(activeId)!.steps[1]).toMatchObject({key: "receive", requirement: "optional", title});
  await page.reload();
  await openCalendarRecord(page, activeTitle);
  await expect(handle).toHaveAccessibleName("2단계 순서 변경 · " + title);
});

test("holds a numbered stage through scrolling and drops it on another stage card", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const checks = Array.from({length: 6}, (_, index) => ({key: "dot" + index, title: "증빙 확인 " + (index + 1), done: true, important: false}));
  work.steps = [{...seedStep, status: "done", subtasks: checks}, {...seedStep, key: "receive", title: "물품 수령"}];
  const {cases} = await scenario(page, "staff", [work]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const handle = drawer.getByRole("button", {name: "1단계 순서 변경 · " + seedStep.title});
  const target = drawer.getByRole("heading", {name: "물품 수령", exact: true});
  const list = drawer.locator("ol.workflow-timeline");
  await list.evaluate(node => {
    for (const type of ["dragstart", "drop"]) {
      node.addEventListener(type, event => { if (event.isTrusted) node.dataset[type] = "received"; }, {once:true});
    }
  });
  await handle.evaluate(node => node.scrollIntoView({block: "center"}));
  const source = (await handle.boundingBox())!;
  const x = source.x + source.width / 2, y = source.y + source.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 16, y, {steps: 6});
  await expect(list).toHaveAttribute("data-dragstart", "received");
  const beforeScroll = await drawer.evaluate(node => node.scrollTop);
  await page.mouse.wheel(0, 450);
  await expect.poll(() => drawer.evaluate(node => node.scrollTop)).toBeGreaterThan(beforeScroll);
  await target.scrollIntoViewIfNeeded();
  const dest = (await target.boundingBox())!;
  const tx = dest.x + dest.width / 2, ty = dest.y + dest.height / 2;
  await page.mouse.move(tx, ty, {steps: 12});
  await page.mouse.move(tx + 2, ty + 2);
  await page.mouse.up();
  await expect(list).toHaveAttribute("data-drop", "received");
  await expect.poll(() => cases.get(activeId)!.steps.map(item => item.key)).toEqual(["receive", seedStep.key]);
});
