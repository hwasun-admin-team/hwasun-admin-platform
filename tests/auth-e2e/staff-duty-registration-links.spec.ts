import { enterSetting, applySetting } from "./staff-duty-editor-helper";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { scenario } from "./staff-workflow-fixture";
import { call, names, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("an unclassified calendar DOT is saved with its parent stage and a chosen past original", async ({ page }) => {
  test.setTimeout(110_000);
  try {
    const { daily, extra, file } = await seedMap();
    for (const migration of [
      "20261204025721_staff_workflow_map_defaults", "20261204025747_staff_workflow_map_reference_files",
      "20261204030731_staff_workflow_map_source_procedure",
      "20261207092000_staff_duty_relation_history", "20261207092100_staff_duty_create_link",
      "20261207092200_staff_duty_add_reference_files", "20261207110000_staff_duty_reopen",
      "20261207111000_staff_duty_metadata", "20261210103300_staff_duty_band_scope", "20261218030625_staff_duty_calendar_priority",
    ]) {
      await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    }
    await scenario(page, "staff", []);
    const service = workflowSqlService();
    await service.attachRpcs(page, ids.staff, [
      "portal_staff_duty_list_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_map_v2",
      "portal_staff_workflow_map_files_v1", "portal_staff_duty_create_link_v1",
    ]);
    await page.reload();
    await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "새 업무", exact: true });
    const name = "합성 점검 서류 등록";
    await drawer.getByRole("textbox", { name: "업무 명", exact: true }).fill(name);
    await drawer.getByRole("button", { name: "점 업무", exact: true }).click();
    await enterSetting(drawer,"parent");
    await drawer.getByRole("searchbox", { name: "상위 업무 찾기 (선택)" }).fill("정산 증빙");
    await drawer.getByRole("button", { name: new RegExp(names.extra) }).click();
    const notesStep = drawer.getByRole("button", { name: "7단계 메모·첨부", exact: true });
    await notesStep.click();
    const firstStep = drawer.getByRole("group", { name: "연결할 진행 단계" }).getByRole("button", { name: /^준비/ });
    await expect(firstStep).toBeFocused();
    await firstStep.click();
    await expect(drawer.getByText("상위 업무 · " + names.extra, { exact: true })).toBeVisible();
    await notesStep.click();
    await drawer.locator("summary").filter({hasText:"상세정보 연동"}).click();
    await drawer.getByLabel("참고 자료를 가져올 업무").selectOption(daily);
    await drawer.locator(".workflow-reference-files > summary").click();
    await drawer.getByRole("checkbox", { name: names.file, exact: true }).check();
    await applySetting(drawer);
    await enterSetting(drawer,"notes");
    // Changing the reference source used to quietly remove the selected original.
    const source = drawer.getByLabel("참고 자료를 가져올 업무");
    await source.selectOption("");
    const review = drawer.getByRole("alert").filter({hasText:"참고 자료 1개"});
    await expect(review).toBeVisible({timeout:2000});
    await applySetting(drawer);
    await expect(review.getByRole("button",{name:"기존 연결 유지"})).toBeFocused();
    await review.getByRole("button",{name:"기존 연결 유지"}).click();
    await expect(source).toHaveValue(daily);
    const original = drawer.getByRole("checkbox", { name: names.file, exact: true });
    const originals = drawer.locator(".workflow-reference-files");
    await expect(originals).toBeVisible();
    if (await originals.getAttribute("open") === null) await originals.locator(":scope > summary").click();
    await expect(original).toBeChecked();
    await source.selectOption("");
    await review.getByRole("button",{name:"연결 변경"}).click();
    await expect(source).toHaveValue("");
    await drawer.getByRole("button",{name:"취소", exact:true}).click();
    await expect(drawer.locator('[data-editor-row="notes"]')).toContainText("파일 1개");
    // A different edit lands between selection and submit. Run the original
    // request against the isolated SQL fixture and return its real rejection.
    const changed = await call<{revision:number}>("portal_staff_workflow_command_v1", randomUUID(), {
      op:"editTimeline",action:"update",id:extra,expectedRevision:1,stepKey:step,
      title:"최종 준비",estimatedMinutes:null,subtasks:[],
    });
    expect(changed.revision).toBe(2);
    await page.route("**/rest/v1/rpc/portal_staff_duty_create_link_v1",async route => {
      const args = route.request().postDataJSON();
      expect(args).toMatchObject({p_project_id:ids.project,p_expected_actor_id:ids.staff,p_workflow:false,
        p_command:{linkToStage:{caseId:extra,stepKey:step,expectedRevision:1}}});
      try {
        const json = await service.run(ids.staff,"select public.portal_staff_duty_create_link_v1($1,$2,$3,$4,$5) result",
          [args.p_project_id,args.p_expected_actor_id,args.p_request_id,args.p_command,args.p_workflow]);
        return route.fulfill({json});
      } catch (error) {
        expect(error).toMatchObject({code:"40001",message:"staff_duty_stage_link_changed"});
        const {code,message} = error as {code:string;message:string};
        return route.fulfill({status:409,json:{code,message}});
      }
    },{times:1});
    const save = drawer.getByRole("button",{name:"저장",exact:true});
    await save.click();
    const reviewStage = drawer.getByRole("button",{name:"변경된 단계 확인"});
    await expect(reviewStage).toBeVisible();
    const created = async () => (await db.query(
      "select id from portal_private.staff_duty_tasks where project_id=$1 and title=$2",[ids.project,name])).rows;
    expect(await created()).toHaveLength(0);
    await reviewStage.click();
    await drawer.getByRole("group",{name:"연결할 진행 단계"}).getByRole("button",{name:/최종 준비/}).click();
    await applySetting(drawer);
    await expect(drawer.locator('[data-editor-row="parent"]')).toContainText("최종 준비");
    await expect(drawer.locator('[data-editor-row="notes"]')).toContainText("파일 1개");
    await save.click();
    await expect(drawer).toBeHidden();
    expect(await created()).toHaveLength(1);
    const records = await db.query<{ duty: string; parent: string; stage: string; original: string }>(
      `select t.title as duty,l.case_id as parent,l.step_key as stage,r.file_id as original
       from portal_private.staff_duty_tasks t join portal_private.staff_workflow_dot_links l
       on (l.project_id,l.duty_id)=(t.project_id,t.id) join portal_private.staff_duty_reference_files r
       on (r.project_id,r.duty_id)=(t.project_id,t.id) where t.project_id=$1 and t.title=$2`,
      [ids.project, name],
    );
    expect(records.rows).toEqual([{ duty: name, parent: extra, stage: step, original: file }]);
  } finally { await db.close(); }
});
