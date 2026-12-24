import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { activeTitle, openCalendarRecord, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

for (const width of [1149, 390, 320]) test(`one stable stage heading and reachable secondary tools at ${width}px`, async ({page}, info) => {
  await page.setViewportSize({width,height:909});
  const task = seedCase(false);
  task.dueOn = seoulToday();
  task.steps = [
    {...seedStep,key:"prepare", title:"준비", status:"pending", subtasks:[
      { key:"list", title:"안내 목록 만들기", done:false, important:false },
      { key:"check", title:"기존 서식과 항목 확인",done:false,important:false },
      { key:"survey", title:"개선 요청 모으기",done:false,important:false }
    ]},
    {...seedStep,key:"run",title:"진행",status:"pending",subtasks:[]},
    {...seedStep,key:"last",title:"여러 부서의 결과를 취합하고 공유하기 위한 아주 긴 단계 제목",requirement:"optional",estimatedMinutes:90,status:"pending",subtasks:[]}
  ];
  const {commands} = await scenario(page,"staff",[task]);
  const drawer = await openCalendarRecord(page,activeTitle);
  const first = drawer.locator('[data-workflow-step="prepare"]');
  const toggle = first.locator("button.workflow-stage-toggle");
  await expect(toggle).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  const progressNote = drawer.locator(".duty-detail-stage-progress small span");
  await expect(progressNote).toHaveText("점 업무 포함");
  expect(await progressNote.evaluate(el => {
    const note = el.getBoundingClientRect();
    const column = el.closest(".duty-detail-stage-progress")!.getBoundingClientRect();
    return note.height < parseFloat(getComputedStyle(el).lineHeight) * 1.5
      && note.left >= column.left - 1 && note.right <= column.right + 1;
  })).toBe(true);
  const dimensions = async () => drawer.locator(".workflow-step-heading[data-stage-summary]").evaluateAll(headers => headers.map(row=>{
    const rect = row.getBoundingClientRect(), label = row.querySelector("h4")!.getBoundingClientRect();
    const control = row.querySelector("button.workflow-stage-toggle")!.getBoundingClientRect();
    return {left:label.left,offset:label.left-row.closest("section.workflow-timeline-card")!.getBoundingClientRect().left,width:label.width, height:rect.height, toggle:control.width, overflow:row.scrollWidth-row.clientWidth};
  }));
  if (await toggle.getAttribute("aria-expanded") === "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded","false");
  const closed = await dimensions();
  await page.screenshot({path:info.outputPath("collapsed.png")});
  await toggle.click();
  await expect(first.getByText("안내 목록 만들기",{exact:true}).first()).toBeVisible();
  const opened = await dimensions();
  await info.attach("stage-layout", { body:JSON.stringify({width,closed,opened}), contentType:"application/json" });
  await page.screenshot({path:info.outputPath("expanded.png")});
  expect(closed).toHaveLength(3);
  expect(opened).toEqual(closed);
  for (const row of opened) {
    expect(row.height).toBeLessThanOrEqual(46);
    expect(row.overflow).toBeLessThanOrEqual(1);
    expect(row.width).toBeGreaterThan(34);
    expect(row.offset).toBeLessThanOrEqual(34);
    expect(row.left).toBe(opened[0].left);
  }
  await expect(toggle).toHaveAttribute("data-icon","chevronUp");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("data-icon","chevronDown");
  await expect(first.locator(".workflow-stage-content")).toBeHidden();
  const menu = drawer.locator('[data-workflow-step="last"] .workflow-stage-more');
  const panel = drawer.locator('[data-workflow-step="last"] .workflow-stage-popover');
  await menu.scrollIntoViewIfNeeded();
  await menu.press("ArrowDown");
  await expect(panel).toBeVisible();
  await expect(panel.locator("strong")).toHaveText(task.steps[2].title);
  await expect(panel.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(panel.getByRole("button").last()).toBeFocused();
  const bounds = await panel.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
  expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(909);
  await page.screenshot({path:info.outputPath("more.png")});
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(panel).toBeHidden();
  const tools = drawer.getByRole("button",{name:"업무 도구",exact:true});
  const remove = drawer.getByRole("button", { name:"업무 전체 삭제", exact:true });
  await expect(remove).toBeVisible();
  await expect(remove).toHaveText("전체 삭제");
  await expect(remove).toBeEnabled();
  await remove.press("Enter");
  const scope = drawer.locator(".duty-delete-scope");
  await expect(scope).toContainText(activeTitle);
  await expect(scope).toContainText("진행 단계 3개와 점 업무 3건");
  await expect(drawer.getByRole("button", {name:"X 취소",exact:true})).toBeFocused();
  await page.screenshot({path:info.outputPath("delete-scope.png")});
  await page.keyboard.press("Escape");
  await expect(remove).toBeFocused();
  await expect(scope).toHaveCount(0);
  expect(commands).toEqual([]);
  await expect(drawer.locator(".duty-toolbox")).toBeHidden();
  await expect(drawer.locator(".workflow-final-evidence")).toBeHidden();
  await tools.click();
  const grid = drawer.getByRole("region",{name:"업무 도구 선택",exact:true}).locator(".duty-toolbox-grid");
  const main = ["체크 항목","연결된 참고 자료","업무 원본 첨부","지출·예산 변경","지출·증빙","완료","추가 기능"];
  const extra = ["단계 연결","변경 이력","보관함·인계","색상 변경","중분류 설정","상세정보 연동","지도에서 보기"];
  const more = grid.getByRole("button",{name:"추가 기능",exact:true});
  const buttons = grid.getByRole("button");
  const checkWidth = async () => {
    expect(await grid.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  };
  await expect(grid).toHaveCount(1);
  await expect(more).toHaveAttribute("aria-expanded","false");
  await expect(buttons).toHaveCount(main.length);
  for (const [index,name] of main.entries()) await expect(buttons.nth(index)).toHaveAccessibleName(name);
  for (const name of extra) await expect(drawer.getByRole("button",{name,exact:true})).toHaveCount(0);
  await expect(drawer.getByRole("heading",{name:"추가 도구",exact:true})).toHaveCount(0);
  await checkWidth();
  await expect(toggle).toBeHidden();
  await page.screenshot({path:info.outputPath("tools.png")});
  await more.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded","true");
  await expect(remove).toHaveCount(1);
  await expect(grid.locator('[data-drawer-action="delete"]')).toHaveCount(0);
  await expect(grid).toHaveCount(1);
  for (const name of [...main,...extra]) {
    await expect(grid.getByRole("button",{name,exact:true})).toBeVisible();
    await expect(drawer.getByRole("button",{name,exact:true})).toHaveCount(1);
  }
  await checkWidth();
  await page.screenshot({path:info.outputPath("tools-expanded.png")});
  await more.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded","false");
  await expect(buttons).toHaveCount(main.length);
  await more.press("Enter");
  await grid.getByRole("button",{name:"색상 변경",exact:true}).focus();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute("aria-expanded","false");
  await expect(buttons).toHaveCount(main.length);
  await expect(tools).toHaveAttribute("aria-expanded","true");
  await page.keyboard.press("Escape");
  await expect(tools).toBeFocused();
  await expect(tools).toHaveAttribute("aria-expanded","false");
  await expect(toggle).toBeVisible();
  await tools.click();
  await expect(more).toHaveAttribute("aria-expanded","false");
  await grid.getByRole("button",{name:"체크 항목",exact:true}).click();
  await expect(drawer.getByRole("button",{name:"체크 항목 추가",exact:true})).toBeVisible();
  await expect(drawer.locator(".shared-duty-drawer-children summary")).toContainText("0건");
  await grid.getByRole("button",{name:"지출·증빙",exact:true}).click();
  await expect(drawer.locator(".workflow-final-evidence")).toHaveJSProperty("open",true);
  await drawer.getByRole("button",{name:"준비 단계 보기",exact:true}).click();
  await expect(toggle).toHaveAttribute("aria-expanded","true");
  await expect(toggle).toBeFocused();
  await expect(tools).toHaveAttribute("aria-expanded","false");
  await tools.click();
  await expect(tools).toHaveAttribute("aria-expanded","true");
  await page.keyboard.press("Escape");
  await expect(tools).toBeFocused();
  await expect(toggle).toBeVisible();
  await expect(tools).toHaveAttribute("aria-expanded","false");
  expect(commands).toEqual([]);
});

test.describe("compact touch controls", () => {
  test.use({ hasTouch:true, isMobile:true, viewport:{width:320,height:680} });
  test("long status and stage name leave room for the title on a phone", async ({page}, info) => {
    const task = seedCase(false);
    task.dueOn = seoulToday();
    const title = "여러 팀이 함께 처리하는 업무의 일괄 검토 단계 ".repeat(6).trim();
    task.steps = [{...seedStep, title, status:"skipped", requirement:"conditional",
      subtasks:Array.from({length:10}, (_,i) => ({key:"n"+i,title:"확인 "+i,important:false,done:false}))}];
    const {commands} = await scenario(page,"staff",[task]);
    const drawer = await openCalendarRecord(page,activeTitle);
    const row = drawer.locator(".workflow-step-heading[data-stage-summary]");
    await expect(row).toBeVisible();
    await page.evaluate(()=>document.fonts.ready);
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath("touch.png")});
    const rect = await row.evaluate(el => ({ height:el.clientHeight, title:el.querySelector("h4")!.clientWidth, overflow:el.scrollWidth-el.clientWidth }));
    expect(rect.height).toBeLessThanOrEqual(46);
    expect(rect.title).toBeGreaterThanOrEqual(34);
    expect(rect.overflow).toBeLessThanOrEqual(1);
    await row.locator(".workflow-stage-more").tap();
    const menu = row.locator(".workflow-stage-popover");
    await expect(menu.getByText(title,{exact:true})).toBeVisible();
    await expect(menu.getByText("이번 회차만 생략",{exact:true})).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row.locator(".workflow-stage-more")).toBeFocused();
    expect(commands).toEqual([]);
  });
});
