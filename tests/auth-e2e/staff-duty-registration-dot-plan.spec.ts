import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";

test("initial calendar registration commits the private band and its collaborator's independent DOT period in one request", async ({page}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({width:360,height:800});
  await setupDotPlanDatabase();
  try {
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values($1),($2)", [ids.operator, ids.staff]);
    await db.query("insert into public.portal_memberships values($1,$2,'coordinator')", [ids.project, ids.operator]);
    await db.query("insert into public.portal_foundation_operators values($1,$2,true)", [ids.project, ids.operator]);
    await db.query("insert into public.portal_operator_records values($1,$2,'담당 A','active')", [ids.project, ids.operator]);
    await db.query("insert into public.portal_access_accounts values($1,$2,'협조 B','staff','active',false)", [ids.project,ids.staff]);
    const service = workflowSqlService();
    await scenario(page,"operator",[]);
    const rpc = "portal_staff_workflow_create_with_dot_plans_v1";
    await service.attachRpcs(page,ids.operator,[rpc,"portal_staff_duty_list_v1","portal_staff_workflow_list_v1"]);
    await page.goto("/?view=common-staff-duties");
    await page.getByRole("button",{name:"이 날짜에 업무 등록"}).click();
    const editor = page.getByRole("dialog",{name:"새 업무",exact:true});
    await editor.getByRole("textbox",{name:"업무 명",exact:true}).fill("합성 기관 행사");
    const rows = editor.locator("[data-editor-row]");
    await expect(rows).toHaveCount(6);
    const width = await rows.first().evaluate(el => el.clientWidth / el.closest("dialog")!.clientWidth);
    expect(width).toBeGreaterThan(.8);
    await enterSetting(editor,"stages");
    await editor.getByRole("button",{name:"단계와 점 업무 계획"}).click();
    const stage = editor.locator("[data-workflow-stage-plan]").first();
    await stage.locator(":scope > summary").click();
    await stage.getByRole("button",{name:/1단계 .* 추가/}).click();
    await stage.getByRole("textbox",{name:/1단계 1번 .*명/}).fill("차량 계약 확인");
    await stage.getByText("점 업무 일정·협조",{exact:true}).click();
    const day = seoulToday(), start = dutyDateAdd(day,2), end = dutyDateAdd(day,5);
    await stage.getByLabel("일정 구분").selectOption("period");
    await stage.getByLabel("시작일",{exact:true}).fill(start);
    await stage.getByLabel("마감일",{exact:true}).fill(end);
    const collaborators = stage.getByLabel("협조 담당자");
    await expect(collaborators.locator('option[value="' + ids.operator + '"]')).toHaveCount(0);
    await collaborators.selectOption(ids.staff);
    await stage.getByLabel("협조 요청 내용").fill("계약 자료를 확인해 주세요.");
    await applySetting(editor);
    const created = page.waitForResponse(response => response.url().endsWith("/"+rpc));
    await editor.getByRole("button",{name:"저장",exact:true}).click();
    const saved = await created;
    expect(saved.ok()).toBe(true);
    const {id} = await saved.json();
    await expect(editor).not.toBeVisible();
    const result = await service.run<{rows:{caseId:string;assigneeId:string;startOn:string;dueOn:string;dotTitle:string;note:string}[]}>(
      ids.staff,"select public.portal_staff_workflow_dot_plans_v1($1,$2,'mine') result",[ids.project,ids.staff]);
    expect(result.rows).toContainEqual(expect.objectContaining({caseId:id,assigneeId:ids.staff,startOn:start,dueOn:end,
      dotTitle:"차량 계약 확인",note:"계약 자료를 확인해 주세요."}));
    const detail = await service.run<{case:{dueOn:string;assigneeId:string}}>(ids.operator,
      "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[ids.project,ids.operator,id]);
    expect(detail.case).toMatchObject({dueOn:day,assigneeId:ids.operator});
  } finally { await db.close(); }
});
