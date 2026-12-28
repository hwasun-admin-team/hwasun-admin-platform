import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import type { WorkflowDetails } from "../../src/staff-workflow-model";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";
import { call, names, seedMap, seedOriginal } from "./staff-workflow-map-fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("stage shortcuts focus a compact summary and independently opened stages keep their edits in order", async ({page}) => {
  await page.setViewportSize({width:320,height:740});
  await scenario(page, "staff", []);
  await page.getByRole("button", {name:"이 날짜에 업무 등록", exact:true}).click();
  const drawer = page.getByRole("dialog", {name:"새 업무", exact:true});
  await enterSetting(drawer, "stages");
  await drawer.getByRole("button", {name:"새로 설계"}).click();
  const steps = drawer.getByRole("region", {name:"진행 순서"});
  const route = steps.getByRole("group", {name:"단계별 점 업무 바로가기"});
  await expect(steps.getByRole("button", {name:/단계 펼치기/})).toHaveCount(3);
  await route.getByRole("button", {name:/2\. 진행/}).press("Enter");
  const second = steps.getByRole("button", {name:/^2단계 펼치기/});
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute("aria-expanded", "false");
  await expect(second).toContainText("필수");
  await expect(second).toContainText("자료·요청 0건");
  await expect(steps.getByRole("button", {name:/받은 자료 찾기/})).toHaveCount(0);
  await second.press("Space");
  await expect(steps.getByRole("button", {name:"2단계 받은 자료 찾기"})).toBeVisible();
  await steps.getByRole("button", {name:"단계 추가", exact:true}).click();
  const lastTitle = steps.getByRole("textbox", {name:"단계 4", exact:true});
  await expect(lastTitle).toBeFocused();
  await steps.getByRole("button", {name:/^4단계 접기/}).click();
  const added = steps.getByRole("button", {name:/^4단계 펼치기/});
  await expect(added).toContainText("입력 확인");
  await expect(drawer.getByRole("button", {name:"초안 적용", exact:true})).toBeDisabled();
  await added.click();
  const title = "정산 자료 확인 및 지출내역 대조와 최종 보고서 정리";
  await lastTitle.fill(title);
  await steps.getByLabel("단계 기준").selectOption("conditional");
  await steps.getByRole("button", {name:"4단계 위로 이동"}).click();
  const moved = steps.getByRole("button", {name:/^3단계 접기/});
  await expect(moved).toContainText(title);
  await moved.press("Enter");
  await expect(steps.getByRole("button", {name:/^3단계 펼치기/})).toContainText("조건부");
  await expect(steps.getByRole("button", {name:/^2단계 접기/})).toBeVisible();
  expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await applySetting(drawer);
  await enterSetting(drawer, "stages");
  await expect(steps.getByRole("button", {name:/단계 펼치기/})).toHaveCount(4);
  await steps.getByRole("button", {name:/^3단계 펼치기/}).click();
  await expect(steps.getByRole("textbox", {name:"단계 3", exact:true})).toHaveValue(title);
  await steps.getByRole("button", {name:title + " 제외"}).click();
  await expect(steps.getByRole("button", {name:/^3단계 펼치기 · 결과/})).toBeFocused();
  await expect(route.getByRole("button", {name:/^3\. 결과/})).toHaveAttribute("aria-current","step");
});

test("reuse a completed case, link only selected originals, and move a DOT without changing the source", async ({page}) => {
  test.setTimeout(120_000);
  try {
    const { daily, extra, file } = await seedMap();
    for (const migration of [
      "20261204025721_staff_workflow_map_defaults", "20261204025747_staff_workflow_map_reference_files",
      "20261204030731_staff_workflow_map_source_procedure", "20261207092000_staff_duty_relation_history",
      "20261207092100_staff_duty_create_link", "20261207092200_staff_duty_add_reference_files",
      "20261207110000_staff_duty_reopen", "20261207111000_staff_duty_metadata", "20261210103300_staff_duty_band_scope",
      "20261218030625_staff_duty_calendar_priority",
    ]) await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    const sameName = await seedOriginal(extra, names.file);
    await db.query("insert into portal_private.staff_duty_reference_files(project_id,duty_id,source_case_id,file_id,selected_by) values ($1,$2,$3,$4,$5)",
      [ids.project, daily, extra, sameName, ids.staff]);
    await scenario(page, "staff", []);
    const service = workflowSqlService();
    await service.attachRpcs(page, ids.staff, [
      "portal_staff_duty_list_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
      "portal_staff_workflow_command_v1", "portal_staff_workflow_flow_v1", "portal_staff_workflow_file_list_v1",
      "portal_staff_workflow_map_files_v1",
    ]);
    await page.reload();
    await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const drawer = page.getByRole("dialog", {name:"새 업무", exact:true});
    const title = "합성 새 회차 급간식 배부 계획";
    await drawer.getByLabel("업무 명", {exact:true}).fill(title);
    await enterSetting(drawer, "stages");
    await drawer.getByRole("button", {name:"그대로 반복"}).press("Enter");
    const search = drawer.getByLabel("완료 업무 찾기");
    await search.fill("없는 이름");
    await expect(drawer.getByText("일치하는 완료 업무가 없습니다.")).toBeVisible();
    await search.fill("급간식배부");
    await drawer.getByRole("button", {name:new RegExp(names.daily)}).click();
    await expect(drawer.getByRole("region",{name:"다음 회차 미리보기"})).toContainText("이전 완료");
    const files = drawer.getByRole("region", {name:"이전 자료 연결"});
    const original = files.getByRole("checkbox", {name:new RegExp(names.dot)});
    await expect(files.getByRole("checkbox", {name:new RegExp(names.file)})).toHaveCount(2);
    await expect(original).not.toBeChecked();
    await original.check();
    await drawer.getByRole("button", {name:"수정 후 사용"}).click();
    await expect(original).toBeChecked();
    for (const width of [320,360,1149]) {
      await page.setViewportSize({ width, height: 909 });
      expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (process.env.STAFF_WORKFLOW_SCREENSHOTS) await page.screenshot({path:join(process.env.STAFF_WORKFLOW_SCREENSHOTS,"reuse-" + width + ".png")});
    }
    const route = drawer.getByRole("group", {name:"단계별 점 업무 바로가기"});
    await route.getByRole("button", {name:/1\. 준비/}).press("Enter");
    const summary = drawer.getByRole("button", {name:/^1단계 펼치기/});
    await expect(summary).toBeFocused();
    await expect(summary).toContainText("점 업무 1개");
    await summary.press("Enter");
    await drawer.locator('[data-workflow-stage-plan="prepare"] > summary').click();
    await drawer.getByLabel("1단계 " + names.dot + " 연결 단계").selectOption("run");
    await expect(drawer.locator('[data-workflow-stage-plan="run"] > summary')).toBeFocused();
    await expect(route.getByRole("button", {name:/2\. 진행/})).toContainText("점 업무 1개");
    await drawer.getByRole("button", {name:"2단계 위로 이동"}).click();
    await drawer.getByRole("button", {name:"1단계 이름 수정"}).click();
    await drawer.getByLabel("단계 1", {exact:true}).fill("이번 회차 배부");
    await files.getByText("수정본 따로 첨부").click();
    await files.getByLabel("첨부 파일 선택").setInputFiles({ name:"수정본.txt", mimeType:"text/plain", buffer:Buffer.from("revision") });
    await expect(files.getByRole("button", { name:"수정본.txt 첨부 제외" })).toBeVisible();
    await applySetting(drawer);
    const notes = drawer.locator('[data-editor-row="notes"]');
    await expect(notes).toContainText("파일 2개");
    await drawer.getByRole("button", { name:"점 업무", exact:true }).click();
    await expect(drawer.getByText(/이전 자료는 점 업무에 저장되지 않습니다/)).toBeVisible();
    await expect(notes).toContainText("없음");
    await drawer.getByRole("button", { name:"띠 업무", exact:true }).click();
    await expect(notes).toContainText("파일 2개");
    await enterSetting(drawer, "notes");
    await drawer.getByRole("button", { name:"수정본.txt 첨부 제외" }).click();
    await applySetting(drawer);
    await enterSetting(drawer, "stages");
    await expect(original).toBeChecked();
    await expect(route).toContainText("이번 회차 배부");
    await drawer.getByRole("button",{name:"새로 설계"}).click();
    await drawer.locator(".duty-editor-section-actions").getByRole("button",{name:"적용"}).click();
    await expect(drawer.getByRole("button",{name:"계속 편집"})).toBeFocused();
    await drawer.getByRole("button",{name:"변경 확인"}).click();
    await expect(files).toHaveCount(0);
    await drawer.locator(".duty-editor-section-actions").getByRole("button",{name:"취소"}).click();
    await expect(drawer.locator('[data-editor-row="notes"]')).toContainText("파일 1개");
    await drawer.getByRole("button",{name:"저장", exact:true}).click();
    await expect(drawer).toBeHidden();
    const result = await db.query<{id:string;source_case_id:string;file_id:string}>(
      "select t.id,r.source_case_id,r.file_id from portal_private.staff_duty_tasks t join portal_private.staff_duty_reference_files r on t.id=r.duty_id where t.title=$1", [title]);
    expect(result.rows).toMatchObject([{source_case_id:daily,file_id:file}]);
    const get = (id:string) => call<WorkflowDetails>("portal_staff_workflow_get_v1", id);
    const next = await get(result.rows[0].id);
    expect(next.case).toMatchObject({mode:"adapt",sourceCaseId:daily});
    expect(next.case.steps[0]).toMatchObject({key:"run",title:"이번 회차 배부",status:"pending",subtasks:[{key:"served",done:false}]});
    expect((await get(daily)).case.steps[0]).toMatchObject({key:"prepare",subtasks:[{key:"served",done:true}]});
  } finally { await db.close(); }
});
