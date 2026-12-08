import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { seedMap } from "./staff-workflow-map-fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";
import { applySetting, editorSection, enterSetting } from "./staff-duty-editor-helper";

test("the common editor saves a private dated duty, a locally applied budget, and an immutable original after a lost storage reply",async ({page}) => {
  test.setTimeout(130_000);
  try {
    await seedMap();
    for (const m of ["20261204025721_staff_workflow_map_defaults","20261204025747_staff_workflow_map_reference_files",
      "20261204030731_staff_workflow_map_source_procedure","20261207092100_staff_duty_create_link","20261207092200_staff_duty_add_reference_files",
      "20261207110000_staff_duty_reopen","20261207111000_staff_duty_metadata","20261207111900_staff_duty_original_attachments"]) {
      await db.exec(await readFile("supabase/migrations/"+m+".sql","utf8"));
    }
    await scenario(page,"staff",[]);
    const sql = workflowSqlService();
    await sql.attachRpcs(page,ids.staff,["portal_staff_duty_list_v1","portal_staff_duty_command_v1","portal_staff_duty_originals_v1"]);
    let commits = 0, uploads = 0, created = 0;
    let firstCommit = true;
    const contents = Buffer.from("synthetic original\n");
    const hash = createHash("sha256").update(contents).digest("hex");
    await page.route("**/rest/v1/rpc/portal_staff_duty_originals_v1", async route => {
      if (route.request().postDataJSON().p_op === "commit") {
        commits++;
        if (firstCommit) {
          firstCommit = false;
          return route.fulfill({status:503,json:{message:"synthetic acknowledgement delay"}});
        }
      }
      return route.fallback();
    });
    await page.route("**/storage/v1/object/**hwasun-staff-duty/**",async route => {
      const path = new URL(route.request().url()).pathname.split("/hwasun-staff-duty/")[1];
      if (route.request().method() === "POST") {
        if (uploads++) return route.fulfill({status:409,json:{statusCode:"409",message:"already exists"}});
        await sql.run(ids.staff,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-duty',$1,$2,$3) returning true result",
          [path,ids.staff,{size:contents.length,mimetype:"text/plain"}]);
        return route.fulfill({json:{Key:"hwasun-staff-duty/"+path}});
      }
      return route.fulfill({body:contents,contentType:"text/plain"});
    });
    page.on("request", req => {
      if (req.url().endsWith("/portal_staff_duty_command_v1") && req.postDataJSON().p_command.op === "create") created++;
    });
    await page.reload();
    await page.getByRole("button",{name:"이 날짜에 업무 등록",exact:true}).click();
    const editor = page.getByRole("dialog",{name:"새 업무",exact:true});
    const title = "합성 원본 포함 교육 계획";
    const name = editor.getByRole("textbox",{name:"업무 명",exact:true});
    await name.dispatchEvent("compositionstart");
    await name.fill(title);
    await name.press("Enter");
    await expect(editor).toBeVisible();
    expect(created).toBe(0);
    await name.dispatchEvent("compositionend",{data:title});
    await name.fill(title);
    for (const width of [360,390,768,1109]) {
      await page.setViewportSize({width,height:width > 500 ? 900 : 820});
      await expect(editor.locator("[data-editor-row]")).toHaveText([
        /일정·반복/,/담당·협조·공유/,/진행 단계·점 업무/,/지출·예산/,/분류·주관 팀·색상/,/메모·첨부/]);
      expect(await editor.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
      const rows = editor.locator(".duty-editor-rows");
      expect(await rows.evaluate(el => el.getBoundingClientRect().width /
        el.closest("dialog")!.getBoundingClientRect().width)).toBeGreaterThan(.8);
      if (process.env.CALENDAR_EDITOR_SCREENSHOTS) await page.screenshot({path:join(process.env.CALENDAR_EDITOR_SCREENSHOTS,"등록-"+width+".png")});
    }
    const budget = editor.getByRole("button",{name:editorSection.budget,exact:true});
    await budget.press("Enter");
    await editor.getByLabel("지출 여부").selectOption("false");
    await editor.getByRole("button",{name:"취소",exact:true}).click();
    await expect(budget).toBeFocused();
    await expect(budget).toContainText("미입력");
    await enterSetting(editor,"budget");
    await editor.getByLabel("지출 여부").selectOption("true");
    await expect(editor.getByRole("combobox", {name: "예산 출처", exact: true})).toHaveAccessibleDescription(/출처별로 점 업무\(DOT\).*각 결제의 증빙/);
    await editor.getByLabel("예산 출처").selectOption("지자체");
    await editor.getByLabel("결제 방식").selectOption("카드");
    await editor.getByLabel("금액(원, 선택)", {exact:true}).fill("9450000");
    await expect(editor.getByText("금구백사십오만원", {exact:true})).toBeVisible();
    await applySetting(editor);
    await enterSetting(editor,"classification");
    await editor.getByRole("combobox",{name:/주관 팀/}).selectOption("교육팀");
    await applySetting(editor);
    await enterSetting(editor,"notes");
    const picker = editor.getByLabel("첨부 파일 선택");
    await picker.setInputFiles({name:"검증.txt",mimeType:"text/plain",buffer:contents});
    await expect(editor.getByRole("button",{name:"검증.txt 첨부 제외"})).toBeVisible();
    await applySetting(editor);
    expect(uploads).toBe(0);
    await editor.getByRole("button",{name:"저장",exact:true}).click();
    await expect(editor.getByRole("alert")).toContainText("업무는 저장했습니다");
    await editor.getByRole("button",{name:"같은 요청 다시 보내기"}).click();
    await expect(editor).toBeHidden();
    expect(created).toBe(1);
    expect(commits).toBe(2);
    const rows = await db.query<{task:string; metadata:{budgetSource:string;amount:number|null}; sha256:string}>(
      "select t.id task,portal_private.staff_duty_metadata(t) metadata,o.sha256 from portal_private.staff_duty_tasks t join portal_private.staff_duty_originals o on (o.project_id,o.duty_id)=(t.project_id,t.id) where t.project_id=$1 and t.title=$2 and o.committed_at is not null",
      [ids.project,title]);
    expect(rows.rows).toMatchObject([{sha256:hash,metadata:{leadTeam:"교육팀",expenditure:true,budgetSource:"지자체",paymentMethod:"카드",amount:9450000}}]);
    await page.reload();
    const detail = page.getByRole("button",{name:"업무 상세 보기 · "+title,exact:true});
    await detail.first().click();
    await page.getByText("업무 원본 첨부",{exact:true}).click();
    await expect(page.getByRole("button",{name:"검증.txt",exact:true})).toBeVisible();
  } finally { await db.close(); }
});
