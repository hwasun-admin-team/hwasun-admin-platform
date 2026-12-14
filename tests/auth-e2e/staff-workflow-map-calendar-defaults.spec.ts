import { enterSetting, applySetting } from "./staff-duty-editor-helper";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { WorkflowDetails } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { scenario } from "./staff-workflow-fixture";
import { call, names, node, seedMap, seedOriginal, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("a published map plan and selected original reach an independently editable calendar registration", async ({ page }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  const service = workflowSqlService();
  const original = "정산 기본 양식.txt";
  const instanceTitle = "이번 달 정산 확인";
  try {
    const { extra } = await seedMap();
    for (const migration of ["20261204025721_staff_workflow_map_defaults", "20261204025747_staff_workflow_map_reference_files",
      "20261204030731_staff_workflow_map_source_procedure", "20261207092100_staff_duty_create_link",
      "20261207092200_staff_duty_add_reference_files", "20261207110000_staff_duty_reopen",
      "20261207111000_staff_duty_metadata", "20261210103300_staff_duty_band_scope"]) {
      await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    }
    await db.query("insert into auth.users values ($1)", [ids.operator]);
    await db.query("insert into public.portal_memberships values ($1,$2,'coordinator')", [ids.project,ids.operator]);
    await db.query("insert into public.portal_foundation_operators values ($1,$2,true)", [ids.project,ids.operator]);
    await db.query("insert into public.portal_operator_records values ($1,$2,'담당 관리자','active')", [ids.project,ids.operator]);
    await call("portal_staff_workflow_command_v1", randomUUID(), { op: "editTimeline", action:"update", id:extra, expectedRevision:1,
      stepKey:step,title:"정산 기본 단계",estimatedMinutes:20,subtasks:[{key:"check",title:"기준 확인",done:false,important:true}] });
    const fileId = await seedOriginal(extra,original,"check");
    await scenario(page, "operator", []);
    await service.attachRpcs(page, ids.operator, [
      "portal_staff_duty_list_v1","portal_staff_duty_command_v1","portal_staff_workflow_get_v1","portal_staff_workflow_list_v1",
      "portal_staff_workflow_map_v2","portal_staff_workflow_map_positions_v1","portal_staff_workflow_map_presets_v1",
      "portal_staff_workflow_procedure_list_v1","portal_staff_workflow_map_procedure_save_v1","portal_staff_workflow_command_v1",
      "portal_staff_workflow_map_files_v1","portal_staff_workflow_map_mark_file_v1",
      "portal_staff_workflow_file_list_v1","portal_staff_workflow_flow_v1",
    ]);
    await page.route("**/storage/v1/object/**", async route => {
      const path = new URL(route.request().url()).pathname.split("/hwasun-staff-workflow/")[1];
      if (!path) return route.fallback();
      const allowed = await service.run<boolean>(ids.operator,
        "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",[path]);
      await route.fulfill(allowed ? {contentType:"text/plain",body:"123"} : {status:403,json:{message:"private original"}});
    });
    await page.reload();
    await page.getByRole("button",{name:"공유 업무 지도",exact:true}).click();
    await page.getByRole("button",{name:"전체 업무",exact:true}).click();
    const map = page.getByRole("region",{name:"공유 업무 지도",exact:true});
    await map.locator('button[data-band-id="duty:' + extra + '"]').click();
    await node(map,extra).press("Enter");
    const inspector = map.getByRole("region",{name:"선택한 업무",exact:true});
    await inspector.locator("summary").filter({hasText:"캘린더 기본 절차"}).click();
    await inspector.getByRole("button",{name:"기본 절차 저장",exact:true}).click();
    await expect(inspector.getByRole("button",{name:"기본 절차 갱신",exact:true})).toBeVisible();
    await inspector.locator("summary").filter({hasText:"파일 보관함"}).click();
    const source = inspector.getByRole("listitem").filter({hasText:original});
    await source.getByRole("button",{name:"기본 양식으로 지정"}).click();
    await expect(source.getByRole("button",{name:"기본 양식 해제"})).toBeVisible();
    await inspector.getByRole("textbox",{name:"업무 이름",exact:true}).fill("지난 분기 정산 검토");
    await inspector.getByRole("button",{name:"변경 저장",exact:true}).click();
    await expect(node(map,extra)).toHaveAttribute("data-title","지난 분기 정산 검토");

    // Open the everyday calendar from a fresh route; it has no selected map card.
    await page.goto("/?view=common-staff-duties");
    await page.getByRole("button",{name:"이 날짜에 업무 등록",exact:true}).click();
    const form = page.getByRole("dialog",{name:"새 업무",exact:true});
    await enterSetting(form,"classification");
    await form.getByRole("combobox",{name:"대분류(선택)",exact:true}).selectOption({label:"예산·회계"});
    const middle = form.getByRole("combobox",{name:"중분류 선택하기",exact:true});
    const middleValue = await middle.getByRole("option",{name:new RegExp(names.extra)}).getAttribute("value");
    await middle.selectOption(middleValue!);
    await applySetting(form);
    await form.getByRole("textbox",{name:"업무 명",exact:true}).fill(instanceTitle);
    await enterSetting(form,"people");
    await form.locator("summary").filter({hasText:"담당자 변경"}).click();
    await form.getByRole("combobox",{name:"대표 담당자",exact:true}).selectOption(ids.staff);
    await applySetting(form);
    await enterSetting(form,"stages");
    const stage = form.getByRole("textbox",{name:"단계 1",exact:true});
    await expect(stage).toHaveValue("정산 기본 단계");
    await stage.fill("이번 달의 정산 단계");
    await applySetting(form);
    await enterSetting(form,"notes");
    await form.locator("summary").filter({hasText:"가져올 참고 자료"}).click();
    const file = form.getByRole("checkbox",{name:original});
    await expect(file).not.toBeChecked();
    await form.getByRole("button",{name:"기본 양식만 선택"}).click();
    await expect(file).toBeChecked();
    await form.getByRole("button",{name:"선택 해제",exact:true}).click();
    await expect(file).not.toBeChecked();
    await file.check();
    await applySetting(form);
    await form.getByRole("button",{name:"저장",exact:true}).click();
    await expect(form).toBeHidden();

    const assigned = await db.query<{id:string}>("select id from portal_private.staff_duty_tasks where title=$1", [instanceTitle]);
    expect(assigned.rows).toHaveLength(1);
    const instanceId = assigned.rows[0].id;
    const instance = await call<WorkflowDetails>("portal_staff_workflow_get_v1",instanceId);
    expect(instance.case).toMatchObject({basisVersion:"map-v1",templateRevision:1});
    expect(instance.case.steps[0]).toMatchObject({title:"이번 달의 정산 단계",subtasks:[{key:"check",done:false}]});
    const published = await db.query<{steps:{title:string}[]}>("select steps from portal_private.staff_workflow_procedures where id=$1",[instance.case.templateId]);
    expect(published.rows[0].steps[0].title).toBe("정산 기본 단계");
    const references = await db.query("select source_case_id,file_id from portal_private.staff_duty_reference_files where duty_id=$1",[instanceId]);
    expect(references.rows).toEqual([{source_case_id:extra,file_id:fileId}]);
    expect((await call<unknown[]>("portal_staff_workflow_file_list_v1",instanceId))).toEqual([]);
    await page.goto("/?view=common-staff-duties&dutyPanel=archive&dutyCase=" + instanceId);
    await expect(page.locator(".workflow-archive-references details.workflow-reference-files")).toHaveAttribute("open", "");
    const download = page.waitForEvent("download");
    await page.getByRole("button",{name:original + " 원본 받기",exact:true}).click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe(original);
    expect(await readFile((await saved.path())!,"utf8")).toBe("123");
  } finally {
    await db.close();
  }
});
