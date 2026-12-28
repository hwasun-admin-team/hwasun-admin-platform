import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { WorkflowFlow } from "../../src/staff-workflow-flow";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { openCalendarRecord, scenario } from "./staff-workflow-fixture";
import { call, createCase, day, names, seedOriginal, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("one original search separates permitted stages, calendar dates, child dots and original files before confirming", async ({page}, info) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const actor = ids.staff;
  const refs = "portal_staff_workflow_stage_references_v1";
  const flow = "portal_staff_workflow_flow_command_v1";
  const writes: string[] = [];
  try {
    await setupDotPlanDatabase();
    for (const migration of [
      "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
      "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
      "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
      "20261210103300_staff_duty_band_scope", "20261214034413_staff_workflow_stage_references",
    ]) await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    await db.query("insert into public.portal_projects values ($1)",[ids.project]);
    await db.query("insert into auth.users values($1)",[actor]);
    await db.query("insert into public.portal_access_accounts values($1,$2,'교육 담당','staff','active',false)",[ids.project,actor]);
    const target = await createCase(names.extra);
    const past = await createCase("지난 배부 기록",true);
    const file = await seedOriginal(past,"수령 명세.txt","served");
    await call("portal_staff_duty_command_v1",randomUUID(),{op:"complete",id:past});
    await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='지난 기록' where id=$1",[past]);
    const {id:calendar} = await call<{id:string}>("portal_staff_duty_command_v1",randomUUID(),{
      op:"create",title:"수령 현황",assigneeId:actor,visibility:"private",dueOn:day,
      calendar:{importance:"low",startOn:day,recurring:true,repeat:"daily",color:null},
    });
    await call("portal_staff_duty_command_v1",randomUUID(),{op:"addSubtask",id:target,
      title:"수령 현황",workType:null,expectedRevision:1,childKind:"dot"});
    await scenario(page,"staff",[]);
    const service = workflowSqlService();
    await service.attachRpcs(page,actor,[
      "portal_staff_duty_list_v1","portal_staff_workflow_list_v1","portal_staff_workflow_get_v1",
      "portal_staff_workflow_map_v2","portal_staff_workflow_flow_v1","portal_staff_workflow_file_list_v1",
      "portal_staff_workflow_dot_references_v1","portal_staff_workflow_dot_reference_save_v1",
      "portal_staff_workflow_material_library_v1",refs,flow,
    ]);
    page.on("request",request => {
      if (request.url().endsWith("/" + flow)) writes.push(flow);
      if (request.url().endsWith("/" + refs) && request.postDataJSON().p_command.op !== "list") writes.push(refs);
      if (request.url().endsWith("/portal_staff_workflow_dot_reference_save_v1")) writes.push("dot");
    });
    const links = async () => (await service.run<WorkflowFlow>(actor,
      "select public.portal_staff_workflow_flow_v1($1,$2,$3) result",[ids.project,actor,target])).links;
    const references = () => service.run<{items:{stepKey:string; file:{id:string; caseId:string}}[]}>(actor,
      "select public.portal_staff_workflow_stage_references_v1($1,$2,$3,null,$4) result",[ids.project,actor,target,{op:"list"}]);
    await page.reload();
    const drawer = await openCalendarRecord(page,names.extra);
    const run = drawer.locator('[data-workflow-step="run"]');
    await run.getByRole("button",{name:"점 업무 추가"}).click();
    await run.getByRole("button",{name:"원본 연결",exact:true}).click();
    const dialog = page.getByRole("dialog",{name:"단계 연결",exact:true});
    const picker = dialog.getByRole("region",{name:"점 업무 원본 연결"});
    const input = picker.getByRole("searchbox");
    const filter = picker.getByLabel("원본 종류");
    const chooseAgain = picker.getByRole("button",{name:"다른 원본 선택"});
    await page.setViewportSize({width:320,height:900});
    const fits = () => expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await input.fill("수령");
    await expect(picker.getByRole("button",{name:/수령 현황.*캘린더 점/})).toBeVisible();
    await expect(picker.getByRole("button",{name:/수령 현황.*하위 점/})).toBeVisible();
    await expect(picker.getByRole("button",{name:/지난 회차.*단계 점/})).toBeVisible();
    const material = picker.getByRole("button",{name:"수령 명세.txt 자료 선택"});
    await expect(material).toBeVisible();
    await fits();
    await page.screenshot({path:info.outputPath("original-search-320.png")});
    await material.press("Enter");
    await expect(picker.getByRole("button",{name:"단계 참고 자료로 연결"})).toBeEnabled();
    await page.screenshot({path:info.outputPath("original-file-confirm-320.png")});
    await chooseAgain.press("Enter");
    await expect(input).toHaveValue("수령");
    expect(writes).toEqual([]);
    await filter.selectOption("stage");
    await input.fill("지난 배부");
    await picker.getByRole("button",{name:/준비.*지난 회차/}).press("Enter");
    await picker.getByRole("button",{name:new RegExp(names.dot)}).press("Enter");
    await expect(picker.getByRole("button",{name:"이 단계에 원본 연결"})).toBeEnabled();
    await chooseAgain.press("Enter");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("지난 배부");
    await input.fill("수령");
    await filter.selectOption("calendar");
    const next = dutyDateAdd(day,1);
    await picker.getByLabel("캘린더 실행일").fill(next);
    await picker.getByRole("button",{name:new RegExp("수령 현황.*" + next)}).press("Enter");
    await expect(picker).toContainText(next + " 회차");
    await fits();
    expect(writes).toEqual([]);
    await picker.getByRole("button",{name:"이 단계에 업무 연결"}).press("Enter");
    await expect.poll(links).toMatchObject([{dutyId:calendar,childIndex:null,occurrenceOn:next,stepKey:"run"}]);
    await expect(filter).toHaveValue("calendar");
    await expect(input).toHaveValue("수령");
    await expect(picker.getByLabel("캘린더 실행일")).toHaveValue(next);
    await expect(picker.getByRole("button",{name:/수령 현황.*연결됨/})).toBeVisible();
    await picker.getByLabel("캘린더 실행일").fill("");
    await filter.selectOption("child");
    await picker.getByRole("button",{name:/수령 현황.*하위 점/}).press("Enter");
    await expect(picker).toContainText("체크 항목");
    expect(writes).toEqual([flow]);
    await picker.getByRole("button",{name:"이 단계에 업무 연결"}).press("Enter");
    await expect.poll(links).toEqual(expect.arrayContaining([expect.objectContaining({dutyId:target,childIndex:0,occurrenceOn:null,stepKey:"run"})]));
    await input.fill("수령");
    await filter.selectOption("file");
    await expect(input).toHaveValue("수령");
    await material.press("Enter");
    await expect(picker).toContainText("원본 파일과 열람 권한은 그대로입니다.");
    await fits();
    await expect(picker.getByRole("button",{name:"단계 참고 자료로 연결"})).toBeEnabled();
    expect(writes).toEqual([flow,flow]);
    await picker.getByRole("button",{name:"단계 참고 자료로 연결"}).press("Enter");
    await expect.poll(references).toMatchObject({items:[{stepKey:"run",file:{id:file,caseId:past}}]});
    await input.fill("수령");
    await material.press("Enter");
    await expect(picker).toContainText("이미 이 단계에 연결된 원본입니다.");
    await expect(picker.getByRole("button",{name:"단계 참고 자료로 연결"})).toHaveCount(0);
    expect(writes).toEqual([flow,flow,refs]);
    expect((await db.query("select case_id,step_key,dot_key from portal_private.staff_workflow_files where id=$1",[file])).rows)
      .toEqual([{case_id:past,step_key:step,dot_key:"served"}]);
  } finally { await db.close(); }
});
