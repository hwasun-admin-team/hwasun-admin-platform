import { expect, test, type Locator } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { activeId, activeTitle, expandCalendarStage, openCalendarRecord, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

async function expectCompactStage(form: Locator) {
  await expect(form.getByRole("spinbutton")).toHaveCount(0);
  await expect(form.locator(".workflow-step-badges")).toHaveCount(0);
  const line = form.locator(".workflow-stage-line");
  await expect(line.getByRole("button", {name: "취소", exact: true})).toBeVisible();
  await expect(line.getByRole("button", {name: "단계 저장", exact: true})).toBeVisible();
  await line.scrollIntoViewIfNeeded();
  await expect.poll(() => line.evaluate(row => {
    const controls = Array.from(row.querySelectorAll("input,select,button"), el => el.getBoundingClientRect());
    const {left, right} = row.getBoundingClientRect();
    return controls.length === 4 && left >= 0 && right <= window.innerWidth + 1 &&
      controls.every((box, i) => box.width >= 44 && box.height >= 44 && box.right <= right + 1 &&
        Math.abs(controls[0].top - box.top) <= 1 && (!i || controls[i - 1].right <= box.left));
  })).toBe(true);
}

for (const width of [320, 1149]) {
  test("stage edit and add share one row at " + width + "px and preserve existing estimates", async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    const work = seedCase(false);
    work.dueOn = seoulToday();
    work.steps = [{...seedStep, estimatedMinutes: 45}];
    const { cases } = await scenario(page, "staff", [work]);
    const drawer = await openCalendarRecord(page, activeTitle);
    const stage = drawer.locator('[data-workflow-step="' + seedStep.key + '"]');
    await stage.getByRole("heading", {name: seedStep.title, exact: true}).dblclick();
    const form = stage.getByRole("group", {name: "단계 수정", exact: true});
    const titleField = form.getByRole("textbox", {name: "단계 제목"});
    const title = "교육 프로그램 참여자 출석부와 강사비 지급 증빙 자료 최종 대조";
    await titleField.fill(title);
    await titleField.press("Tab");
    const select = form.getByRole("combobox", {name: "단계 기준"});
    await expect(select).toBeFocused();
    await select.selectOption("conditional");
    await expectCompactStage(form);
    await page.screenshot({path: test.info().outputPath("stage-edit-" + width + ".png"), animations: "disabled"});
    await titleField.press("Enter");
    await expect(stage.getByRole("heading", {name: title, exact: true})).toBeVisible();
    expect(cases.get(activeId)!.steps[0]).toMatchObject({title, requirement: "conditional", estimatedMinutes: 45});
    await drawer.getByRole("button", {name: "단계 추가", exact: true}).click();
    const add = drawer.getByRole("group", {name: "단계 추가", exact: true});
    await expectCompactStage(add);
    await page.screenshot({path: test.info().outputPath("stage-add-" + width + ".png"), animations: "disabled"});
    await expect(add.getByRole("button", {name: "단계 저장"})).toBeDisabled();
    await add.getByRole("button", {name: "취소", exact: true}).click();
    await expect(add).toHaveCount(0);
    expect(cases.get(activeId)!.steps).toHaveLength(1);
  });
}

test("moves a stage by number on a narrow screen and with a keyboard, preserving its edited title and requirement", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const work = seedCase(false);
  work.dueOn = seoulToday();
  work.steps = [seedStep, {...seedStep, key: "receive", title: "물품 수령"}, {...seedStep, key: "review", title: "검수"}];
  const {cases} = await scenario(page, "staff", [work]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const stage = drawer.locator('[data-workflow-step="receive"]');
  await expect(stage.getByRole("button", {name: "물품 수령 단계 펼치기"})).toHaveAttribute("aria-expanded", "false");
  const title = "물품 검수";
  const heading = stage.getByRole("heading", {name: "물품 수령"});
  await heading.dblclick();
  const form = stage.getByRole("group", {name: "단계 수정"});
  const titleInput = form.getByRole("textbox", {name: "단계 제목"});
  await expect(titleInput).toBeFocused();
  await expect(heading).toHaveCount(0);
  await titleInput.fill("저장하지 않을 제목");
  await titleInput.press("Escape");
  const editTitle = stage.getByRole("button", {name: "물품 수령 단계 제목 수정"});
  await expect(editTitle).toBeFocused();
  await editTitle.press("F2");
  await titleInput.fill(title);
  await form.getByRole("combobox", {name: "단계 기준"}).selectOption("optional");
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
  await expandCalendarStage(drawer,seedStep.key);
  const handle = drawer.getByRole("button", {name: "1단계 순서 변경 · " + seedStep.title});
  const target = drawer.getByRole("heading", {name: "물품 수령", exact: true});
  const list = drawer.getByRole("region", { name: "업무 진행과 증빙", exact: true }).locator("ol.workflow-timeline");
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
  await expect(drawer.getByRole("complementary", { name: "단계 정보" })).toBeVisible();
  const timelineScroller = drawer.locator(":scope > .shared-duty-calendar-drawer-body");
  const beforeScroll = await timelineScroller.evaluate(node => node.scrollTop);
  await page.mouse.wheel(0, 450);
  await expect.poll(() => timelineScroller.evaluate(node => node.scrollTop)).toBeGreaterThan(beforeScroll);
  await target.scrollIntoViewIfNeeded();
  const dest = (await target.boundingBox())!;
  const tx = dest.x + dest.width / 2, ty = dest.y + dest.height / 2;
  await page.mouse.move(tx, ty, {steps: 12});
  await page.mouse.move(tx + 2, ty + 2);
  await page.mouse.up();
  await expect(list).toHaveAttribute("data-drop", "received");
  await expect.poll(() => cases.get(activeId)!.steps.map(item => item.key)).toEqual(["receive", seedStep.key]);
});

test("adds a DOT from a collapsed stage and confirms deletion in a modal", async ({ page }) => {
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const { cases } = await scenario(page, "staff", [work]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const stage = drawer.locator('[data-workflow-step="' + seedStep.key + '"]');
  await stage.getByRole("button", { name: seedStep.title + " 단계 접기", exact: true }).click();
  await expect(stage.getByRole("button", { name: seedStep.title + " 단계 펼치기", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(stage.getByRole("button", {name: "단계 메모"})).toBeHidden();
  await stage.getByRole("button", {name: /점 업무 추가$/}).click();
  await stage.getByRole("textbox", {name: "점 업무명"}).fill("서식 확인");
  await stage.getByRole("combobox", {name: "점 업무 구분"}).selectOption("repeat");
  await stage.getByLabel("점 업무 표시 색상").fill("#a33165");
  await stage.getByRole("checkbox", {name:"중요 업무",exact:true}).check();
  await stage.getByRole("button", {name: "점 업무 저장"}).click();
  const dot = stage.locator("[data-workflow-subtask]");
  await expect(dot.getByText("서식 확인", {exact:true})).toBeVisible();
  expect(cases.get(activeId)!.steps[0].subtasks![0]).toMatchObject({color:"#a33165",recurrence:"repeat",important:true});
  const star = dot.getByRole("img",{name:"중요 점 업무",exact:true});
  await expect(star).toBeVisible();
  await expect(star.locator("path")).toHaveAttribute("fill","#a33165");
  await expect(dot.locator(".workflow-dot-color")).toHaveCount(0);
  const more = dot.getByRole("button", {name:"점 업무 더보기 · 서식 확인",exact:true});
  await more.click();
  await page.getByRole("menuitem", {name:"점 업무 수정 · 서식 확인",exact:true}).click();
  await stage.getByRole("checkbox",{name:"중요 업무",exact:true}).uncheck();
  await stage.getByRole("button",{name:"점 업무 저장",exact:true}).click();
  await expect(star).toHaveCount(0);
  await expect(dot.locator(".workflow-dot-color")).toHaveCSS("background-color","rgb(163, 49, 101)");
  const remove = page.getByRole("menuitem", {name:"점 업무 삭제 · 서식 확인",exact:true});
  await more.click();
  await remove.click();
  const confirm = page.getByRole("dialog", {name:"점 업무 삭제 확인",exact:true});
  await expect(confirm.getByRole("button",{name:"취소"})).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.press("Enter");
  await remove.click();
  await confirm.getByRole("button",{name:"삭제 확인"}).click();
  await expect(dot).toHaveCount(0);
  expect(cases.get(activeId)!.steps[0].subtasks).toEqual([]);
});

test("keeps a long DOT title, completion check and keyboard-accessible menu in one row", async ({ page }, info) => {
  const title = "현장 확인 자료와 영수증 대조 ".repeat(7).trim();
  const work = seedCase(false);
  work.dueOn = seoulToday();
  work.steps = [{ ...seedStep, subtasks: [{ key: "check", title, important: true, done: false,
    evidenceHint: "원본 명세서와 확인서 제출", recurrence: "repeat" }] }];
  await scenario(page, "staff", [work]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const stage = await expandCalendarStage(drawer, seedStep.key);
  const dot = stage.locator('[data-workflow-subtask="check"]');
  const name = dot.getByText(title, { exact: true });
  const check = dot.getByRole("button", { name: "점 업무 완료 · " + title, exact: true });
  const more = dot.getByRole("button", { name: "점 업무 더보기 · " + title, exact: true });
  const tools = stage.getByRole("group", { name: seedStep.title + " 단계 도구" });
  const actions = tools.locator("button.workflow-action-labelled");
  await expect(actions).toHaveCount(4);
  await expect(tools.locator(".workflow-stage-complete")).toHaveText("단계 완료");
  for (const width of [1149, 390, 320, 360]) {
    await page.setViewportSize({ width, height: 901 });
    await dot.scrollIntoViewIfNeeded();
    const sizes = await actions.evaluateAll(buttons => buttons.map(button => {
      const {width, height, top} = button.getBoundingClientRect();
      const caption = button.querySelector(".workflow-action-caption")!;
      return {width, height, top, font: parseFloat(getComputedStyle(caption).fontSize), overflow: button.scrollWidth - button.clientWidth};
    }));
    for (const size of sizes) {
      expect(Math.abs(size.width - sizes[0].width)).toBeLessThan(1);
      expect(size.height).toBeGreaterThanOrEqual(44);
      expect(size.font).toBeGreaterThanOrEqual(14);
      expect(size.overflow).toBeLessThanOrEqual(1);
    }
    expect(new Set(sizes.map(size => Math.round(size.top))).size).toBe(width === 1149 ? 1 : 2);
    await stage.screenshot({path:info.outputPath("stage-controls-"+width+".png"),animations:"disabled"});
    const [nameBox, checkBox, moreBox] = await Promise.all([name.boundingBox(), check.boundingBox(), more.boundingBox()]);
    if (!nameBox || !checkBox || !moreBox) throw new Error("점 업무 이름과 두 버튼이 모두 보여야 합니다.");
    const checkCenter = checkBox.y + checkBox.height / 2;
    expect(nameBox.width).toBeGreaterThanOrEqual(63);
    expect(checkCenter).toBeGreaterThanOrEqual(nameBox.y - 1);
    expect(checkCenter).toBeLessThanOrEqual(nameBox.y + nameBox.height + 1);
    expect(Math.abs(checkCenter - moreBox.y - moreBox.height / 2)).toBeLessThan(2);
    expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(checkBox.x + 1);
    expect(checkBox.x + checkBox.width).toBeLessThanOrEqual(moreBox.x + 1);
    expect(Math.min(checkBox.width, checkBox.height, moreBox.width, moreBox.height)).toBeGreaterThanOrEqual(44);
    expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(width);
    expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await name.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis")).toBe(true);
    expect(await name.evaluate(el => el.closest("[title]")?.getAttribute("title"))).toBe(title);
  }
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.press("Enter");
  const menu = page.getByRole("menu", { name: "점 업무 도구 · " + title, exact: true });
  await expect(menu.getByRole("menuitem",{name:"점 업무 자료 열기 · " + title,exact:true})).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "협조 · " + title, exact: true })).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  const edit = menu.getByRole("menuitem", { name: "점 업무 수정 · " + title, exact: true });
  await expect(edit).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "점 업무 이동 · " + title, exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await more.press("Enter");
  await edit.press("Enter");
  const editor = stage.getByRole("textbox", { name: "점 업무명", exact: true });
  await expect(editor).toHaveValue(title);
  await editor.press("Escape");
  await expect(more).toBeFocused();
});

test.describe("stage tools by touch", () => {
  test.use({hasTouch:true, isMobile:true, viewport:{width:360,height:780}});
  test("tapping a stage title edits it and the status disclosure preserves waiting and focus", async ({page}) => {
    const work = seedCase(false);
    work.dueOn = seoulToday();
    const {cases} = await scenario(page,"staff",[work]);
    const drawer = await openCalendarRecord(page,activeTitle);
    const stage = drawer.locator('[data-workflow-step="' + seedStep.key + '"]');
    const editTitle = stage.getByRole("button",{name:seedStep.title + " 단계 제목 수정"});
    await editTitle.tap();
    const name = stage.getByRole("textbox",{name:"단계 제목"});
    await expect(name).toBeFocused();
    await name.fill("취소할 제목");
    await name.press("Escape");
    await expect(editTitle).toBeFocused();
    const tools = stage.getByRole("group",{name:seedStep.title + " 단계 도구"});
    await expect(tools.getByRole("button",{name:/단계 편집|진행 상태 변경|예외 승인|단계 제거/})).toHaveCount(0);
    const status = stage.getByRole("button",{name:/단계 상태 ·/});
    await status.tap();
    const progress = stage.getByRole("button",{name:"진행 상태 변경"});
    await expect(progress).toBeVisible();
    await progress.tap();
    await stage.getByRole("button",{name:"취소",exact:true}).tap();
    await expect(status).toBeFocused();
    await status.press("Enter");
    await progress.press("Enter");
    await stage.getByRole("combobox",{name:"상태",exact:true}).selectOption("waiting");
    await stage.getByLabel("진행 사유").fill("기관 회신 대기");
    await stage.getByRole("button",{name:"중간 저장"}).tap();
    await expect(status).toHaveAccessibleName(seedStep.title + " 단계 상태 · 자료 대기");
    await expect(status).toBeFocused();
    expect(cases.get(activeId)?.steps[0]).toMatchObject({title:seedStep.title,status:"waiting",note:"기관 회신 대기"});
  });
});
