import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { downloadedBytes, pdfFormFixture } from "../document-support/files";
import { db } from "../staff-workflow-db-fixture";
import { seedMap } from "./staff-workflow-map-fixture";
import { openCalendarTool, scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";
import { applySetting, editorSection, enterSetting } from "./staff-duty-editor-helper";

test("the common editor saves a private dated duty, expenditure status, and an immutable PDF after a lost storage reply",async ({page}) => {
  test.setTimeout(130_000);
  try {
    await seedMap();
    for (const m of ["20261204025721_staff_workflow_map_defaults","20261204025747_staff_workflow_map_reference_files",
      "20261204030731_staff_workflow_map_source_procedure","20261207092100_staff_duty_create_link","20261207092200_staff_duty_add_reference_files",
      "20261207110000_staff_duty_reopen","20261207111000_staff_duty_metadata","20261207111900_staff_duty_original_attachments",
      "20261210103300_staff_duty_band_scope","20261218030625_staff_duty_calendar_priority"]) {
      await db.exec(await readFile("supabase/migrations/"+m+".sql","utf8"));
    }
    await scenario(page,"staff",[]);
    const sql = workflowSqlService();
    await sql.attachRpcs(page,ids.staff,["portal_staff_duty_list_v1","portal_staff_duty_command_v1","portal_staff_duty_originals_v1"]);
    let commits = 0, uploads = 0, created = 0;
    let firstCommit = true;
    const file = { name: "검증.pdf", mimeType: "application/pdf", buffer: pdfFormFixture("SYNTHETIC_DUTY_ORIGINAL") };
    const hash = createHash("sha256").update(file.buffer).digest("hex");
    const stored = new Map<string, Buffer>();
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
      const request = route.request();
      const path = new URL(request.url()).pathname.split("/hwasun-staff-duty/")[1];
      if (request.method() === "POST") {
        uploads++;
        if (stored.has(path)) return route.fulfill({status:409,json:{statusCode:"409",message:"already exists"}});
        const body = request.postDataBuffer()!;
        const type = request.headers()["content-type"];
        const form = type.includes("multipart") ? await new Response(new Uint8Array(body), { headers: { "content-type": type } }).formData() : null;
        const uploaded = form?.get("");
        const payload = uploaded && typeof uploaded !== "string" ? Buffer.from(await uploaded.arrayBuffer()) : body;
        expect(payload).toEqual(file.buffer);
        await sql.run(ids.staff,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-duty',$1,$2,$3) returning true result",
          [path,ids.staff,{size:payload.length,mimetype:file.mimeType}]);
        stored.set(path, payload);
        return route.fulfill({json:{Key:"hwasun-staff-duty/"+path}});
      }
      const payload = stored.get(path);
      return route.fulfill(payload ? {body:payload,contentType:file.mimeType} : {status:404});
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
        /분류·주관 팀·색상/,/일정·반복/,/진행 단계·점 업무·체크/,/담당·협조·공유/,/지출·예산/,/메모·첨부/]);
      expect(await editor.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
      const rows = editor.locator(".duty-editor-rows");
      expect(await rows.evaluate(el => el.getBoundingClientRect().width /
        el.closest("dialog")!.getBoundingClientRect().width)).toBeGreaterThan(.8);
      if (process.env.CALENDAR_EDITOR_SCREENSHOTS) await page.screenshot({path:join(process.env.CALENDAR_EDITOR_SCREENSHOTS,"등록-"+width+".png")});
    }
    const budget = editor.getByRole("button",{name:editorSection.budget,exact:true});
    await budget.press("Enter");
    const expenditure = editor.getByRole("group", { name: "지출 여부", exact: true });
    const noExpense = expenditure.getByRole("radio", { name: "지출 없음", exact: true });
    const hasExpense = expenditure.getByRole("radio", { name: "지출 있음", exact: true });
    await expect(expenditure.getByRole("radio")).toHaveCount(2);
    await expect(noExpense).not.toBeChecked();
    await expect(hasExpense).not.toBeChecked();
    await noExpense.check();
    await expect(noExpense).toBeChecked();
    await editor.getByRole("button",{name:"취소",exact:true}).click();
    await expect(budget).toBeFocused();
    await expect(budget).toContainText("미입력");
    await enterSetting(editor,"budget");
    await hasExpense.check();
    await expect(editor.getByLabel(/예산 출처|결제 방식/)).toHaveCount(0);
    const amount = editor.getByRole("textbox", { name: "지출 예정 금액(원, 선택)", exact: true });
    await expect(amount).toHaveValue("");
    await amount.fill("120400");
    await expect(amount).toHaveValue("120,400");
    await expect(editor.getByText(/출처별로 점 업무/)).toHaveCount(0);
    await applySetting(editor);
    await expect(budget).toContainText("지출 있음 · 120,400원");
    const bar = editor.getByRole("button", { name: "띠 업무", exact: true });
    await editor.getByRole("button", { name: "점 업무", exact: true }).click();
    await expect(bar).toHaveAttribute("aria-pressed", "false");
    await enterSetting(editor,"classification");
    const leads = editor.getByRole("group", { name: "주관", exact: true });
    await expect(leads.getByRole("radio", { name: "내 업무" })).toBeChecked();
    await leads.getByRole("radio", { name: "팀 업무" }).check();
    const teams = editor.getByRole("group", { name: "주관 팀", exact: true });
    for (const label of ["교육원", "행정팀", "교육팀"]) {
      await expect(teams.getByRole("radio", { name: label, exact: true })).toBeVisible();
    }
    await teams.getByRole("radio", { name: "교육팀", exact: true }).check();
    await applySetting(editor);
    await expect(bar).toHaveAttribute("aria-pressed", "false");
    await bar.click();
    await enterSetting(editor,"notes");
    const picker = editor.getByLabel("첨부 파일 선택");
    const drop = editor.locator(".workflow-file-drop");
    await drop.evaluate(el => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["synthetic"], "검증.exe"));
      el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    });
    await expect(editor.getByRole("alert")).toContainText("한글");
    await drop.evaluate((el, bytes) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([new Uint8Array(bytes)], "검증.pdf", { type: "application/pdf" }));
      dataTransfer.items.add(new File(["synthetic text"], "별도자료.txt", { type: "text/plain" }));
      el.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
      el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    }, Array.from(file.buffer));
    await expect(editor.getByRole("alert")).toHaveCount(0);
    await editor.getByRole("button",{name:"별도자료.txt 첨부 제외"}).click();
    await editor.getByRole("button",{name:file.name + " 첨부 제외"}).click();
    await picker.setInputFiles(file);
    await expect(editor.getByRole("button",{name:file.name + " 첨부 제외"})).toBeVisible();
    await applySetting(editor);
    expect(uploads).toBe(0);
    await editor.getByRole("button",{name:"저장",exact:true}).click();
    await expect(editor.getByRole("alert")).toContainText("업무는 저장했습니다");
    await editor.getByRole("button",{name:"같은 요청 다시 보내기"}).click();
    await expect(editor).toBeHidden();
    expect(created).toBe(1);
    expect(commits).toBe(2);
    expect(stored.size).toBe(1);
    const rows = await db.query<{task:string; calendar:{bandScope:string}; metadata:{expenditure:boolean;budgetSource:null;paymentMethod:null;amount:number}; mime:string; sha256:string}>(
      "select t.id task,t.calendar,portal_private.staff_duty_metadata(t) metadata,o.mime,o.sha256 from portal_private.staff_duty_tasks t join portal_private.staff_duty_originals o on (o.project_id,o.duty_id)=(t.project_id,t.id) where t.project_id=$1 and t.title=$2 and o.committed_at is not null",
      [ids.project,title]);
    expect(rows.rows).toMatchObject([{mime:file.mimeType,sha256:hash,calendar:{bandScope:"education"},metadata:{leadTeam:"교육팀",expenditure:true,budgetSource:null,paymentMethod:null,amount:120400}}]);
    expect(rows.rows[0]?.calendar).not.toHaveProperty("startTime");
    expect(rows.rows[0]?.calendar).not.toHaveProperty("endTime");
    await page.reload();
    const detailButton = {name:"업무 상세 보기 · "+title,exact:true};
    const ribbon = page.locator('.shared-duty-calendar-segment[data-calendar-band-scope="education"]')
      .filter({has:page.getByRole("button",detailButton)}).first();
    await expect(ribbon).toHaveCSS("border-inline-start-color", "rgb(255, 248, 170)");
    await ribbon.getByRole("button",detailButton).click();
    await openCalendarTool(page.getByRole("dialog",{name:title,exact:true}), "업무 원본 첨부");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button",{name:file.name,exact:true}).click()]);
    expect(download.suggestedFilename()).toBe(file.name);
    expect(await downloadedBytes(download)).toEqual(file.buffer);
  } finally { await db.close(); }
});
