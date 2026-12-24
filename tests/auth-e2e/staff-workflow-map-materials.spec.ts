import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { connect, createCase, focusPanel, node, seedOriginal } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("map materials stay scoped to one workflow, allow drag or button actions, and respect server access", async ({page}) => {
  test.setTimeout(120_000);
  const name = "전월 정산서.txt";
  const actor = ids.staff;
  const rpc = "portal_staff_workflow_stage_references_v1";
  const service = workflowSqlService();
  try {
    await setupDotPlanDatabase();
    for (const migration of [
      "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
      "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
      "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
      "20261210103300_staff_duty_band_scope", "20261214034413_staff_workflow_stage_references",
    ]) await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values($1)", [actor]);
    await db.query("insert into public.portal_access_accounts values($1,$2,'교육 담당','staff','active',false)", [ids.project,actor]);
    const source = await createCase("전월 정산");
    const file = await seedOriginal(source, name);
    const target = await createCase("이번 달 정산");
    await db.query("update portal_private.staff_workflow_steps set status='skipped' where case_id=$1 and step_key='evidence'", [target]);
    await page.setViewportSize({width:1500,height:1000});
    const map = await connect(page, "staff", service);
    await service.attachRpcs(page, actor, [rpc, "portal_staff_workflow_material_library_v1"]);
    const list = () => service.run<{items:{stepKey:string; file:{id:string}}[]}>(actor,
      "select public.portal_staff_workflow_stage_references_v1($1,$2,$3,null,$4) result", [ids.project,actor,target,{op:"list"}]);
    const stages = focusPanel(map).getByRole("region",{name:"단계 참고 자료"});
    const links = stages.getByRole("group",{name:"단계별 연결 자료"});
    const picker = stages.locator(".swr-browser");
    const run = node(map,target + "/stage:run");
    await node(map,target).press("Enter");
    await expect(stages.getByRole("button",{name:/1\. 준비/})).toHaveAttribute("aria-pressed","true");
    await expect(stages.getByRole("button",{name:/3\. 결과/})).toBeDisabled();
    await expect(node(map,source + "/stage:run")).not.toHaveAttribute("data-stage-target");
    await expect(node(map,target + "/stage:evidence")).not.toHaveAttribute("data-stage-target");
    await expect(picker).not.toHaveAttribute("open");
    await picker.locator(":scope > summary").click();
    await picker.getByRole("searchbox").fill("정산서");
    const candidate = picker.getByRole("article",{name:/전월 정산서/});
    await candidate.getByRole("button",{name:"이 단계에 연결"}).press("Enter");
    const first = links.getByRole("button",{name:/원본 보기 .* 준비/});
    await expect(first).toBeVisible();
    await expect(candidate.getByRole("button",{name:"연결됨"})).toBeDisabled();
    await picker.locator(":scope > summary").click();
    await first.press("Enter");
    const preview = page.getByRole("dialog",{name:"받은 자료 미리보기"});
    await expect(preview.getByRole("textbox",{name:"원본 내용"})).toHaveValue("123");
    await expect(preview.getByRole("textbox",{name:"원본 내용"})).toHaveAttribute("readonly");
    await preview.getByRole("button",{name:"닫기",exact:true}).click();
    await expect(first).toBeFocused();
    const box = links.locator(".swr-box").filter({has:page.getByRole("button",{name:/원본 보기 .* 준비/})});
    await expect(run).toHaveAttribute("data-stage-target","run");
    await box.dragTo(run);
    const second = links.getByRole("button",{name:/원본 보기 .* 진행/});
    await expect(second).toBeVisible();
    await expect(node(map,target)).toHaveAttribute("aria-pressed","true");
    expect((await list()).items).toMatchObject([{stepKey:"prepare",file:{id:file}}, {stepKey:"run",file:{id:file}}]);
    // The drop zone appears only after a real drag has started.
    await box.hover();
    const start = (await box.boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height + 8, {steps:4});
    const zone = links.locator(".swr-unlink-zone");
    await zone.hover();
    await zone.hover({position:{x:15,y:12}});
    await expect(zone).toHaveAttribute("data-material-over","true");
    await page.mouse.up();
    await expect(first).toHaveCount(0);
    await expect(second).toBeVisible();
    await run.press("Enter");
    await expect(stages.getByRole("button",{name:/2\. 진행/})).toHaveAttribute("aria-pressed","true");
    await links.getByRole("button",{name:/단계 연결 해제/}).click();
    await expect(links).toHaveCount(0);
    expect((await list()).items).toHaveLength(0);
    await picker.locator(":scope > summary").click();
    await picker.getByRole("searchbox").fill("정산서");
    await candidate.locator(".swr-box").dragTo(stages.getByRole("button",{name:/1\. 준비/}));
    await expect(first).toBeVisible();
    await page.setViewportSize({width:360,height:760});
    await stages.scrollIntoViewIfNeeded();
    expect(await stages.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await focusPanel(map).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize({width:1500,height:1000});
    await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='정산 완료' where id=$1",[target]);
    await node(map,target).press("Enter");
    await expect(stages.getByText("읽기 전용")).toBeVisible();
    await expect(first).toBeEnabled();
    await expect(links.locator('[draggable="true"]')).toHaveCount(0);
    await expect(links.getByRole("button",{name:/단계 연결 해제/})).toHaveCount(0);
    await expect(picker).toHaveCount(0);
    // Access can change after loading the diagram, while downloading the original.
    await page.route("**/rest/v1/rpc/portal_staff_workflow_file_list_v1", route =>
      route.fulfill({status:403, json:{code:"42501",message:"staff_workflow_unavailable"}}));
    await page.route("**/rest/v1/rpc/" + rpc, route => route.fulfill({json:{items:[],canEdit:false}}));
    await first.click();
    await expect(stages.getByRole("alert")).toContainText("자료 열람 권한이 변경되었습니다.");
    await expect(preview).toHaveCount(0);
    await expect(first).toHaveCount(0);
  } finally { await db.close(); }
});
