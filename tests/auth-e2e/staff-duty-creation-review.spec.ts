import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("체크 네 개는 제목과 분리되고 달력에는 띠 하나만 남는다", async ({page}, info) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(12_000);
  await page.setViewportSize({width:1149,height:909});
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
    const rpc = "portal_staff_duty_command_v1";
    await service.attachRpcs(page,ids.operator,[rpc,"portal_staff_duty_list_v1","portal_staff_workflow_list_v1"]);
    await page.goto("/?view=common-staff-duties");
    await page.getByRole("button",{name:"이 날짜에 업무 등록"}).click();
    const editor = page.getByRole("dialog",{name:"새 업무",exact:true});
    await editor.getByRole("textbox",{name:"업무 명",exact:true}).fill("방학 중 로드맵 관리");
    await editor.getByRole("button",{name:/^진행 단계·점 업무/}).press("Enter");
    const items = ["운영 요구사항 확인","계획 수립","운영 점검","검토 결과 정리"];
    for (const [index,title] of items.entries()) {
      await editor.getByRole("button",{name:"체크 항목 추가"}).press("Enter");
      const box = editor.getByRole("textbox",{name:"체크 항목 " + (index+1),exact:true});
      await expect(box).toBeFocused();
      await box.fill(title);
    }
    await editor.getByRole("button",{name:"초안 적용"}).press("Enter");
    const preview = editor.locator(".duty-create-review");
    await preview.locator("summary").press("Enter");
    await expect(preview).toHaveAttribute("data-checks","4");
    await expect(preview).toContainText("띠 1 · 체크 4");
    await expect(preview).toContainText("요청 없음");
    await preview.getByRole("button",{name:"제목에 [연습] 붙이기"}).click();
    await expect(preview).toContainText("[연습] 방학 중 로드맵 관리");
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath("review-1149.png")});
    const receipt = page.waitForResponse(response=>response.url().endsWith("/"+rpc));
    await editor.getByRole("button",{name:"저장",exact:true}).press("Enter");
    const result=await receipt;
    expect(result.ok()).toBe(true);
    const command = result.request().postDataJSON().p_command;
    expect(command.structure.checklist).toEqual(items.map(title=>expect.objectContaining({title,childKind:"dot"})));
    await expect(editor).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.shared-duty-calendar-segment[data-shape="bar"]')).toHaveCount(1);
    await expect(page.locator(".shared-duty-calendar-segment")).toContainText("[연습] 방학 중 로드맵 관리");
    await expect(page.locator("[data-calendar-header-dot]")).toHaveCount(0);
  } finally { await db.close(); }
});
