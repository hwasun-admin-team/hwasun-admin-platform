import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { expandCalendarStage, openCalendarRecord, scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { WorkflowDetails } from "../../src/staff-workflow-model";

test("띠 하나에 점 네 개를 저장하고 3회 검토를 회차별로 완료한다", async ({page}, info) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(12_000);
  await page.setViewportSize({width:320,height:820});
  await setupDotPlanDatabase();
  try {
    for (const migration of [
      "20261210103300_staff_duty_band_scope", "20261211001000_staff_workflow_dot_occurrence_expense",
      "20261218012604_staff_workflow_dot_amount", "20261218012746_staff_workflow_dot_amount_check",
    ]) await db.exec(await readFile("supabase/migrations/" + migration + ".sql","utf8"));
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values($1)", [ids.operator]);
    await db.query("insert into public.portal_memberships values($1,$2,'coordinator')", [ids.project, ids.operator]);
    await db.query("insert into public.portal_foundation_operators values($1,$2,true)", [ids.project, ids.operator]);
    await db.query("insert into public.portal_operator_records values($1,$2,'담당 A','active')", [ids.project, ids.operator]);
    const service = workflowSqlService();
    await scenario(page,"operator",[]);
    const create = "portal_staff_workflow_create_with_dot_plans_v1";
    await service.attachRpcs(page,ids.operator,[create,"portal_staff_duty_list_v1","portal_staff_workflow_list_v1",
      "portal_staff_workflow_get_v1","portal_staff_workflow_command_v1","portal_staff_workflow_dot_plans_v1",
      "portal_staff_workflow_dot_plan_command_v1"]);
    await page.goto("/?view=common-staff-duties");
    await page.getByRole("button",{name:"이 날짜에 업무 등록"}).click();
    const editor = page.getByRole("dialog",{name:"새 업무",exact:true});
    const title = "합성 로드맵 운영";
    await editor.getByRole("textbox",{name:"업무 명",exact:true}).fill(title);
    await editor.getByRole("button",{name:/^진행 단계·점 업무/}).click();
    await editor.getByRole("button",{name:"새로 설계"}).click();
    await editor.getByRole("button",{name:/^1단계 펼치기/}).click();
    const batch = editor.locator(".sw-dot-batch:visible");
    const today = seoulToday();
    await batch.locator("summary").press("Enter");
    await batch.getByLabel("추가 방식").selectOption("3");
    await batch.getByLabel("반복할 점 업무명").fill("검토");
    await batch.getByLabel("1차 날짜").fill(dutyDateAdd(today, 1));
    await expect(batch.getByRole("alert")).toContainText("띠 기간");
    for (let i=1;i<=3;i++) await batch.getByLabel(i+"차 날짜").fill(today);
    expect(await batch.evaluate(node=>node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(2);
    await batch.getByRole("button",{name:"점 3개 단계에 넣기"}).click();
    await batch.locator("summary").click();
    await batch.getByLabel("점 업무명 목록").fill("결과 보고");
    await batch.getByLabel("1번 점 업무 날짜").fill(today);
    await batch.getByRole("button",{name:"점 1개 단계에 넣기"}).click();
    await expect(editor.locator(".sw-batch-item")).toHaveCount(4);
    await editor.getByRole("button",{name:"초안 적용",exact:true}).click();
    const preview = editor.locator(".duty-create-review");
    await preview.locator("summary").press("Enter");
    await expect(preview).toHaveAttribute("data-stage-dots","4");
    await expect(preview).toHaveAttribute("data-scheduled-dots","4");
    await expect(preview).toContainText("시간 없음");
    await expect(preview.locator("[data-dot-id]")).toHaveCount(4);
    expect(await editor.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({path: info.outputPath("preview-320.png")});
    const idsBeforeSave = await preview.locator("[data-dot-id]").evaluateAll(rows => rows.map(el=>({
      key:el.getAttribute("data-dot-id"), stage:el.closest("[data-stage-id]")?.getAttribute("data-stage-id"), date:el.getAttribute("data-due"),
    })));
    const receipt = page.waitForResponse(response=>response.url().endsWith("/"+create));
    await editor.getByRole("button",{name:"저장",exact:true}).click();
    const created = await receipt;
    expect(created.ok()).toBe(true);
    const {id} = await created.json();
    const state = async () => (await service.run<WorkflowDetails>(ids.operator,
      "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[ids.project,ids.operator,id])).case;
    const step = (await state()).steps[0];
    expect(idsBeforeSave).toEqual(step.subtasks?.map(dot => ({key:dot.key,stage:step.key,date:today})));
    expect(step.subtasks?.map(dot=>dot.title)).toEqual(["검토 · 1차","검토 · 2차","검토 · 3차","결과 보고"]);
    expect(created.request().postDataJSON().p_command.dotPlans).toEqual(step.subtasks?.map(dot=>expect.objectContaining({
      dotKey:dot.key,stepKey:step.key,startOn:today,dueOn:today,assigneeId:null,
    })));
    await page.setViewportSize({width:1149,height:909});
    await page.goto("/?view=common-staff-duties");
    await expect(page.locator("[data-calendar-header-dot]")).toHaveCount(4);
    await expect(page.locator('.shared-duty-calendar-segment[data-shape="bar"]')).toHaveCount(1);
    const drawer = await openCalendarRecord(page,title);
    const stage = await expandCalendarStage(drawer,step.key);
    await expect(stage.getByText("0/3회 완료",{exact:false})).toBeVisible();
    const rows = stage.locator("[data-workflow-subtask]");
    await expect(rows).toHaveCount(4);
    for (let i=0;i<3;i++) {
      await rows.nth(i).getByRole("button",{name:/^점 업무 완료 ·/}).click();
      await expect(stage.getByText((i+1)+"/3회 완료",{exact:false})).toBeVisible();
      expect((await state()).steps[0].subtasks?.map(dot=>dot.done)).toEqual([true,i>=1,i>=2,false]);
    }
    await rows.nth(1).getByRole("button",{name:/완료 취소/}).click();
    await expect(stage.getByText("2/3회 완료",{exact:false})).toBeVisible();
    const result = await state();
    expect(result.status).toBe("open");
    expect(result.steps[0].subtasks?.map(dot=>dot.done)).toEqual([true,false,true,false]);
    await stage.getByRole("button",{name:"점 업무 추가"}).click();
    const direct = stage.locator(".workflow-timeline-editor");
    await direct.getByLabel("점 업무명",{exact:true}).fill("추가 확인");
    await direct.getByLabel("점 업무 구분").selectOption("2");
    await expect(direct.getByRole("status")).toContainText("추가 확인 · 1차 ~ 추가 확인 · 2차");
    await direct.getByRole("button",{name:"점 업무 2개 저장"}).click();
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(4)).toContainText("0/2회 완료");
    await rows.nth(4).getByRole("button",{name:"추가 확인 · 1차 일정"}).click();
    const schedule = page.getByRole("dialog",{name:"점 업무 일정·협조"});
    await schedule.getByLabel("일정 구분").selectOption("day");
    await schedule.getByLabel("업무 날짜").fill(dutyDateAdd(today, 1));
    const savePlan = schedule.getByRole("button",{name:"일정·협조 저장"});
    await expect(savePlan).toBeDisabled();
    await schedule.getByLabel("업무 날짜").fill(today);
    await savePlan.click();
    await expect(schedule).toBeHidden();
    await expect(rows.nth(4)).toContainText(today);
    await expect(rows.nth(5)).toContainText("날짜 미정");
    expect((await state()).steps[0].subtasks?.map(dot=>dot.done)).toEqual([true,false,true,false,false,false]);
  } finally { await db.close(); }
});
