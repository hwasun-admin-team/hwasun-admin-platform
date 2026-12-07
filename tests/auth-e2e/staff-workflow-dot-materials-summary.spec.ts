import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { activeId, activeTitle, expandCalendarStage, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const source: StaffWorkflowFile = {
  id:"98000000-0000-4000-8000-000000000041",caseId:activeId,kind:"material",stepKey:seedStep.key,
  dotKey:"file",name:"증빙.txt",size:3,mime:"text/plain",sha256:"a".repeat(64),uploadedAt:recordedAt,uploaderName:staffName,
};

function workWithDots() {
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const dot = {done:false, important:false};
  work.steps[0].subtasks = [
    {...dot,key:"empty",title:"간단 점검",recurrence:"once"},
    {...dot,key:"repeat",title:"정기 점검",recurrence:"repeat"},
    {...dot,key:"hint",title:"수량 확인",evidenceHint:"확인서 원본"},
    {...dot,key:"file",title:"구입 증빙"},
  ];
  return work;
}

test("an empty one-off DOT stays on one line and its keyboard materials action returns focus", async ({page}) => {
  await scenario(page,"staff",[workWithDots()],{files:[source]});
  const drawer = await openCalendarRecord(page,activeTitle);
  const stage = await expandCalendarStage(drawer,seedStep.key);
  const dot = stage.locator('[data-workflow-subtask="empty"]');
  const summary = dot.locator(".workflow-dot-materials > summary");
  const more = dot.getByRole("button", {name:"점 업무 더보기 · 간단 점검"});
  await expect(stage.locator('[data-workflow-subtask="file"] summary').first()).toContainText("첨부파일 1개");
  for(const width of [360,1109]) {
    await page.setViewportSize({width,height:901});
    await expect(summary).toBeHidden();
    await expect(more).toBeVisible();
    expect(await dot.evaluate(el => getComputedStyle(el).gridTemplateRows.trim().split(/\s+/).length)).toBe(1);
  }
  await more.press("Enter");
  const option = dot.getByRole("menuitem",{name:"점 업무 자료 열기 · 간단 점검"});
  await option.press("Enter");
  await expect(summary).toBeFocused();
  await expect(dot.getByText("제출된 자료가 없습니다.",{exact:true})).toBeVisible();
  await expect(dot.getByLabel("간단 점검 제출 자료 파일",{exact:true})).toBeAttached();
  await summary.press("Space");
  await expect(summary).toBeHidden();
  await expect(more).toBeFocused();
  for(const [key,text] of [["repeat","반복"],["hint","확인서 원본"],["file","첨부파일 1개"]]) {
    const direct = stage.locator('[data-workflow-subtask="' + key + '"] .workflow-dot-materials > summary');
    await expect(direct).toBeVisible();
    await expect(direct).toContainText(text);
  }
});

test("a teammate can open an authorized original directly while an empty DOT has no materials action", async ({page}) => {
  await scenario(page,"applicant",[workWithDots()],{files:[source]});
  await page.goto("/?view=common-staff-duties&dutyCase=" + activeId);
  const dot = page.locator('[data-workflow-subtask="empty"]');
  const saved = page.locator('[data-workflow-subtask="file"]');
  await expect(saved.locator(".workflow-dot-materials > summary")).toContainText("첨부파일 1개");
  await expect(dot.getByText("간단 점검",{exact:true})).toBeVisible();
  await expect(dot.locator(".workflow-dot-materials, .workflow-dot-readonly-info")).toHaveCount(0);
  await expect(dot.getByRole("button",{name:/점 업무 더보기/})).toHaveCount(0);
  await saved.locator(".workflow-dot-materials > summary").press("Enter");
  await expect(saved.getByRole("button",{name:"증빙.txt 다운로드",exact:true})).toBeVisible();
  await expect(saved.locator('input[type="file"]')).toHaveCount(0);
});
