import { test, expect } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase, openCalendarRecord, type Case } from "./staff-workflow-fixture";

function mapRow(row: Case) {
  return { ...row, startOn:null, section:"공통 업무", expenditure:false, archiveClass:null, completedAt:null,
    purchaseLinked:false, recurring:false, canEdit:true, materialCount:0, rollupMaterialCount:0,
    stages: row.steps.map((step, i) => ({...step, position:i+1, materialCount:0,
      dots:step.subtasks?.map(dot=>({...dot,materialCount:0})) ?? []})) };
}

for (const width of [1149, 320]) {
  test("새 업무로 복사한 점 업무와 원본의 상태, 보관함 묶음 선택 · " + width, async ({page}, info) => {
    await page.setViewportSize({width,height:909});
    const previous = seedCase(true);
    const open = seedCase(false);
    open.title = "이번 달 강사비 지급";
    open.dueOn = seoulToday();
    previous.title = "지난달 강사비 지급";
    previous.dueOn = "2026-11-30";
    const dot = {title:"11월 강사비 서류 확인", key:"nov", done:true, important:true, evidenceHint:"서명부"};
    previous.steps[0].subtasks = [dot];
    const {cases,commands} = await scenario(page,"staff",[previous,open]);
    await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route =>
      route.fulfill({json:{cases:[...cases.values()].map(mapRow),links:[]}}));
    const drawer = await openCalendarRecord(page,open.title);
    const stage = drawer.locator('[data-workflow-step="'+open.steps[0].key+'"]');
    const changed = "12월 보조 강사비 서명 확인";
    for (const group of [true,false]) {
      await stage.getByRole("button",{name:"점 업무 추가"}).click();
      const form = stage.locator(".workflow-timeline-editor");
      await form.getByRole("button",{name:"기존 업무 복사"}).click();
      const finder = page.getByRole("dialog",{name:"복사할 점 업무 찾기"});
      await finder.getByRole("searchbox",{name:"점 업무 검색"}).fill("ㄱㅅㅂ");
      const match = finder.getByRole("button",{name:/11월 강사비 서류 확인.*지난달/});
      await expect(match).toBeVisible();
      if(group) await finder.screenshot({path:info.outputPath("picker-"+width+".png")});
      await match.click();
      const title = form.getByRole("textbox",{name:"점 업무명"});
      await expect(title).toHaveValue(dot.title);
      await expect(title).toBeFocused();
      await expect(form.getByLabel("준비할 자료")).toBeHidden();
      if (group) {
        await title.fill("");
        await expect(form.locator('[type="submit"]')).toBeDisabled();
        await title.fill(changed);
        await form.screenshot({path:info.outputPath("copy-"+width+".png")});
        expect(await form.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(2);
      } else {
        await form.getByRole("switch",{name:/같은 업무로 묶기/}).uncheck();
      }
      await form.getByRole("button",{name:group?"수정해서 복사":"그대로 복사"}).click();
      await expect(form).toHaveCount(0);
      const saved = cases.get(open.id)!.steps[0].subtasks!.at(-1)!;
      expect(saved).toMatchObject({title:group?changed:dot.title,done:false,important:true,evidenceHint:"서명부"});
      expect(saved.key).not.toBe(dot.key);
      expect(saved.key.startsWith("ds1_")).toBe(group);
    }
    expect(commands).toHaveLength(2);
    expect(cases.get(previous.id)!.steps[0].subtasks).toEqual([dot]);
    await page.goto("/?view=common-staff-duties&dutyPanel=archive");
    await page.getByRole("button",{name:"점 업무 묶음",exact:true}).click();
    const list = page.getByRole("region",{name:"점 업무 묶음 목록"});
    await expect(list.getByRole("status")).toHaveText("묶음 1개 · 점 업무 2건");
    await expect(list).toContainText(changed);
    await expect(list).toContainText(dot.title);
  });
}
