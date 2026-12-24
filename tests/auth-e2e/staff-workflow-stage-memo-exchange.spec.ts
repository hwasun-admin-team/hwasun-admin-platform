import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { asActor, db, openWorkflowMapDatabase } from "../staff-workflow-db-fixture";
import { createCase, names, seedOriginal, step } from "./staff-workflow-map-fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const memoRead = "portal_staff_workflow_stage_memos_v1";
const helpHistory = "portal_staff_workflow_help_history_v1";
const baseUrl = "/?view=common-staff-duties";
const sharedCheckbox = "이 업무를 볼 수 있는 사람에게 공유";
const memoRpc = [memoRead, "portal_staff_workflow_stage_memo_save_v1"];
const helpRpc = ["portal_staff_recall_submission_v1", "portal_staff_evidence_access_v1", "portal_staff_workflow_help_v1", "portal_staff_workflow_help_count_v1",
  "portal_staff_workflow_help_command_v1", "portal_staff_workflow_help_messages_v1", helpHistory, "portal_staff_workflow_help_file_prepare_v1", "portal_staff_workflow_file_commit_v1"];

async function setup(feature: "memo" | "help") {
  if (feature === "memo") {
    await openWorkflowMapDatabase();
    await db.exec(await readFile("supabase/migrations/20261204004601_staff_workflow_stage_memos.sql", "utf8"));
  } else {
    await setupDotPlanDatabase();
    for (const migration of ["20261207111900_staff_duty_original_attachments","20261207112100_staff_workflow_dot_plan_files","20261207130000_staff_stage_help_targets",
      "20261207130001_staff_stage_help_original_scope","20261208012029_staff_evidence_access","20261208012104_staff_submission_recall","20261208050000_staff_stage_help_messages"]) {
      await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    }
  }
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1),($2),($3)", [ids.staff,ids.applicant,ids.operator]);
  await db.query(`insert into public.portal_access_accounts values
    ($1,$2,'교육 담당','staff','active',false),($1,$3,'자료 담당','staff','active',false),($1,$4,'다른 담당','staff','active',false)`,
    [ids.project,ids.staff,ids.applicant,ids.operator]);
}

async function connect(page: Page, actor: "staff" | "applicant", service: ReturnType<typeof workflowSqlService>, rpcs: string[]) {
  await scenario(page, actor, []);
  await service.attachRpcs(page, ids[actor], [
    "portal_staff_duty_list_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
    "portal_staff_workflow_flow_v1", ...rpcs,
  ]);
}

async function stage(page: Page, caseId: string) {
  await page.goto(baseUrl + "&dutyCase=" + caseId + "&dutyStep=" + step);
  const card = page.locator('[data-workflow-step="' + step + '"]');
  await expect(card).toBeVisible();
  return card;
}

test("a private stage memo can be shared and withdrawn without exposing its text in shared workflow history", async ({ page, browser }) => {
  test.setTimeout(120000);
  const peer = await browser.newContext();
  try {
    await setup("memo");
    const id = await createCase("협업 단계 메모", false, "team");
    const service = workflowSqlService();
    const reader = await peer.newPage();
    await connect(page, "staff", service, memoRpc);
    await connect(reader, "applicant", service, memoRpc);
    const ownerStage = await stage(page, id);
    const state = ownerStage.getByRole("button", {name:/단계 상태 ·/});
    await state.click();
    await expect(ownerStage.getByRole("button", { name: "진행 상태 변경", exact: true })).toBeEnabled();
    await state.press("Escape");
    await ownerStage.getByRole("button", { name: "단계 메모·참고 자료", exact: true }).click();
    const author = ownerStage.getByRole("region", { name: "단계 메모", exact: true });
    const text = author.getByRole("textbox", {name:"메모 내용"});
    const share = author.getByRole("checkbox", {name:sharedCheckbox});
    const save = author.getByRole("button", {name:"메모 저장",exact:true});
    await expect(share).not.toBeChecked();
    const privateText = "급식 정산을 위한 개인 확인 초안";
    const sharedText = "행정팀과 함께 확인할 거래명세서 항목";
    await text.fill(privateText);
    await save.click();
    await expect(author.getByText(privateText, {exact:true})).toBeVisible();
    await expect(author.getByText("나만 보기", {exact:true})).toBeVisible();

    async function readOther() {
      const card = await stage(reader, id);
      const request = reader.waitForResponse(response => response.url().endsWith("/" + memoRead));
      await card.getByRole("button", { name: "단계 메모·참고 자료", exact: true }).click();
      const payload = await (await request).text();
      return { panel:card.getByRole("region", {name:"단계 메모",exact:true}), payload };
    }

    const hidden = await readOther();
    expect(hidden.payload).not.toContain(privateText);
    await expect(hidden.panel).not.toContainText(privateText);
    await author.getByRole("button", {name:"메모 수정",exact:true}).click();
    await text.fill(sharedText);
    await share.check();
    await save.click();
    await expect(author.getByText("업무 열람자에게 공유", {exact:true})).toBeVisible();
    const shared = await readOther();
    expect(shared.payload).toContain(sharedText);
    expect(shared.payload).not.toContain(privateText);
    await expect(shared.panel.getByText(sharedText, {exact:true})).toBeVisible();
    await expect(shared.panel.getByRole("button", {name:"메모 수정",exact:true})).toHaveCount(0);
    await author.getByRole("button", {name:"메모 수정",exact:true}).click();
    await share.uncheck();
    await save.click();
    await expect(author.getByText("나만 보기", {exact:true})).toBeVisible();
    const withdrawn = await readOther();
    expect(withdrawn.payload).not.toContain(sharedText);
    await expect(withdrawn.panel).not.toContainText(sharedText);
    const general = await service.run<object>(ids.applicant,
      "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[ids.project,ids.applicant,id]);
    expect(JSON.stringify(general)).not.toContain(privateText);
    expect(JSON.stringify(general)).not.toContain(sharedText);
    const reopened = await stage(page,id);
    await reopened.getByRole("button", {name:"단계 메모·참고 자료",exact:true}).click();
    await expect(reopened.getByText(sharedText,{exact:true})).toBeVisible();
  } finally {
    await peer.close();
    await db.close();
  }
});

const helpCommand = (actor: string, command: object) => asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [ids.project,actor,randomUUID(),command]);

async function seedHelpFile(actor: string, caseId: string, helpId: string, name: string, bytes: Buffer) {
  const fileId = randomUUID(), mime = "text/plain";
  const sha = createHash("sha256").update(bytes).digest("hex");
  const {path} = await asActor<{path:string}>(actor, "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,$7,$8,$9,$10) result",
    [ids.project,actor,caseId,helpId,fileId,step,name,mime,bytes.length,sha]);
  await asActor(actor, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,actor,{size:bytes.length,mimetype:mime}]);
  await asActor(actor, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [ids.project,actor,caseId,fileId]);
  return path;
}

test("the material recipient can reuse a matching earlier exchange while another recipient’s exchange stays private", async ({page,browser}) => {
  test.setTimeout(120000);
  const peer = await browser.newContext();
  try {
    await setup("help");
    const sourceTitle = "10월 급식 원본 수합", hiddenTitle = "타 담당자 전용 급식 교환", title = "11월 급식 정산";
    const prior = await createCase(sourceTitle), restricted = await createCase(hiddenTitle), current = await createCase(title, true);
    const exampleTitle = "지난달 급식 배부";
    const example = await createCase(exampleTitle, true, "team");
    await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='인원 대조 후 배부 완료' where id=$1", [example]);
    const sharedName = "공유할 단계 확인표.txt", excludedName = "점업무 내부 금액표.txt";
    const privateName="지정 협조자 전용.txt";
    const plan=await asActor<{id:string}>(ids.staff,"select public.portal_staff_workflow_dot_plan_command_v1($1,$2,$3,$4) result",
      [ids.project,ids.staff,randomUUID(),{op:"save",caseId:current,stepKey:step,dotKey:"served",occurrenceOn:null,expectedRevision:0,
        startOn:null,dueOn:null,assigneeId:ids.operator,note:"협조자 단독 확인",sharedFileIds:[]}]);
    const privateFile=randomUUID();
    const {path:privatePath}=await asActor<{path:string}>(ids.operator,
      "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'served',$7,'text/plain',3,$8) result",
      [ids.project,ids.operator,current,plan.id,privateFile,step,privateName,createHash("sha256").update("123").digest("hex")]);
    await asActor(ids.operator,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
      [privatePath,ids.operator,{size:3,mimetype:"text/plain"}]);
    await asActor(ids.operator,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[ids.project,ids.operator,current,privateFile]);
    const sharedPath = [ids.project,current,await seedOriginal(current,sharedName)].join("/");
    const excludedPath = [ids.project,current,await seedOriginal(current,excludedName,"served")].join("/");
    const material = "급식 거래명세서", filename = "10월 거래명세서.txt";
    const bytes = Buffer.from("합성 거래내역 3개");
    const response = "납품 확인이 끝난 급식 거래명세서를 보냅니다.";
    const seed = async (caseId: string, recipient: string, reply: string, name: string) => {
      const {id} = await helpCommand(ids.staff, {op:"request",caseId,stepKey:step,recipientId:recipient,material,note:"월말 거래명세서 원본을 부탁합니다."});
      const path = await seedHelpFile(recipient,caseId,id,name,bytes);
      await helpCommand(recipient,{op:"answer",id,note:reply});
      await helpCommand(ids.staff,{op:"resolve",id});
      return {id,path};
    };
    const historical = await seed(prior,ids.applicant,response,filename);
    const secretResponse = "별도 담당자의 비공개 출력 내역", secretFile = "대외비 거래내역.txt";
    const hidden = await seed(restricted,ids.operator,secretResponse,secretFile);
    const service = workflowSqlService();
    const mayReadObject = (actor: string, path: string) => service.run<boolean>(actor,
      "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result", [path]);
    expect(await mayReadObject(ids.operator,hidden.path)).toBe(true);
    expect(await mayReadObject(ids.applicant,hidden.path)).toBe(false);
    const recipient = await peer.newPage();
    await connect(page,"staff",service,[...helpRpc,"portal_staff_workflow_file_list_v1"]);
    await connect(recipient,"applicant",service,helpRpc);
    const objects = new Map([[historical.path,bytes],[sharedPath,Buffer.from("123")]]);
    await recipient.route("**/storage/v1/object/**", async route => {
      const request = route.request();
      const path = decodeURIComponent(new URL(request.url()).pathname.split("/hwasun-staff-workflow/")[1] ?? "");
      if (!path) return route.fallback();
      if (request.method() === "GET") {
        const allowed = await mayReadObject(ids.applicant,path);
        const body = objects.get(path);
        return allowed && body ? route.fulfill({body,contentType:"text/plain"}) : route.fulfill({status:403});
      }
      expect(request.method()).toBe("POST");
      const form = await new Response(Uint8Array.from(request.postDataBuffer()!),
        {headers:{"Content-Type": request.headers()["content-type"]}}).formData();
      const blob = form.get("");
      if (!(blob instanceof Blob)) throw Error("Missing uploaded document");
      const body = Buffer.from(await blob.arrayBuffer());
      expect(body).toEqual(bytes);
      await service.run(ids.applicant,
        "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
        [path,ids.applicant,{size:body.length,mimetype:"text/plain"}]);
      objects.set(path,body);
      await route.fulfill({json:{Key:path,Id:path.split("/").at(-1)}});
    });
    const card = await stage(page,current);
    // Only a separately permitted original can be included in this request.
    const sharing = card.getByRole("button",{name:sharedName + " 공개 범위 변경 · 비공개"});
    await sharing.click();
    const setting = card.getByRole("region",{name:sharedName + " 원본 공개 범위"});
    await expect(setting.getByRole("radio",{name:"나만 보기"})).toBeChecked();
    await setting.getByRole("radio",{name:"일부 공개"}).check();
    await setting.getByRole("checkbox",{name:/자료 담당/}).check();
    await setting.getByRole("button",{name:"공개 범위 저장"}).click();
    await expect(card.getByRole("button",{name:sharedName + " 공개 범위 변경 · 일부 공개"})).toBeVisible();
    await card.getByRole("button",{name:/자료·도움 요청/}).click();
    const compose = page.getByRole("dialog", {name:"자료·도움 요청",exact:true});
    const target=compose.getByRole("group",{name:"요청 대상",exact:true});
    await target.locator("label").filter({hasText:names.dot}).getByRole("checkbox").check();
    await compose.getByRole("button",{name:"담당자 추가",exact:true}).click();
    const applicant = compose.getByRole("checkbox", {name:/자료 담당/});
    const operator = compose.locator(`input[name="help-recipients"][value="${ids.operator}"]`);
    await applicant.check();
    const loadOriginals=compose.getByRole("button",{name:"공유할 파일 조회"});
    await expect(compose.getByText("선택한 자료 0개").or(loadOriginals)).toBeVisible();
    if (await loadOriginals.isVisible()) await loadOriginals.click();
    await expect(compose.getByRole("checkbox",{name:sharedName})).toHaveCount(0);
    await expect(compose.getByRole("checkbox",{name:excludedName})).toHaveCount(0);
    await expect(compose.getByRole("checkbox",{name:privateName})).toHaveCount(0);
    await target.getByRole("checkbox",{name:"단계 전체",exact:true}).check();
    const explicitlyShared = compose.getByRole("checkbox",{name:sharedName});
    await expect(explicitlyShared).not.toBeChecked();
    await explicitlyShared.check();
    await expect(compose.getByText("선택한 자료 1개")).toBeVisible();
    await operator.check();
    await expect(compose.getByRole("group", {name:"자료 담당 님에게 제공할 자료"}).getByRole("checkbox", {name:sharedName})).toBeChecked();
    await expect(compose.getByRole("group", {name:"다른 담당 님에게 제공할 자료"}).getByRole("checkbox", {name:sharedName})).toHaveCount(0);
    await applicant.uncheck();
    await expect(explicitlyShared).toHaveCount(0);
    await operator.uncheck();
    await applicant.check();
    await expect(explicitlyShared).not.toBeChecked();
    await explicitlyShared.check();
    await compose.getByLabel("요청할 자료",{exact:false}).fill(material);
    const note = "지난달처럼 급식 거래명세서 확인본을 보내주세요.";
    await compose.getByLabel("요청 내용",{exact:true}).fill(note);
    await compose.getByRole("button",{name:"요청 보내기",exact:true}).click();
    await expect(compose).toHaveCount(0);
    await expect(page.locator(".portal-status-toast:visible")).toHaveText("자료 담당 님에게 요청을 보냈습니다.");
    let historyCalls = 0;
    recipient.on("request", request => { if (request.url().endsWith("/" + helpHistory)) historyCalls++; });
    await recipient.goto(baseUrl + "&stageInbox=1");
    const mailbox = recipient.getByRole("group",{name:"협조함",exact:true});
    await mailbox.getByRole("button",{name:new RegExp(title)}).click();
    const selection = recipient.getByRole("region", { name: "협조 요청 상세", exact: true });
    await expect(selection).not.toContainText(privateName);
    await selection.getByRole("button", { name: "답변하기", exact: true }).click();
    const detail = recipient.getByRole("dialog",{name:"단계 자료 요청"});
    await expect(detail).not.toContainText(privateName);
    expect(await mayReadObject(ids.applicant,privatePath)).toBe(false);
    const participants = detail.locator(".workflow-help-participants");
    await expect(participants).toContainText("요청자 교육 담당");
    await expect(participants).toContainText("자료 담당 자료 담당");
    await expect(detail).toContainText(material);
    await expect(detail).toContainText(note);
    const shared = detail.getByRole("region",{name:"요청자가 공유한 자료"});
    await expect(shared).toContainText(sharedName);
    await expect(detail).not.toContainText(excludedName);
    expect(await mayReadObject(ids.applicant,excludedPath)).toBe(false);
    const [download] = await Promise.all([recipient.waitForEvent("download"),shared.getByRole("button",{name:sharedName,exact:true}).click()]);
    expect(await readFile((await download.path())!)).toEqual(Buffer.from("123"));
    await detail.getByRole("button", {name:"지난 업무 처리 사례"}).click();
    const examples = detail.getByRole("region", {name:"지난 업무 처리 사례"});
    const picker = examples.getByRole("combobox", {name:"지난 업무",exact:true});
    await picker.selectOption(example);
    await expect(picker).not.toContainText(hiddenTitle);
    // Permission for an exchange does not grant permission for its entire case.
    await expect(picker).not.toContainText(sourceTitle);
    await expect(examples).toContainText("인원 대조 후 배부 완료");
    await examples.getByRole("combobox", {name:"진행 단계"}).selectOption(step);
    await examples.getByRole("combobox", {name:"점 업무"}).selectOption("served");
    await expect(examples).toContainText("당일 서명부");
    await expect(examples).not.toContainText(privateName);
    expect(historyCalls).toBe(0);
    const candidates = recipient.waitForResponse(r => r.url().endsWith("/" + helpHistory));
    await detail.getByRole("button",{name:"관련 교환 자료"}).click();
    const recommendation = detail.getByRole("region",{name:"과거 교환 자료 추천"});
    await expect(recommendation).toContainText(sourceTitle);
    await recommendation.locator("summary").filter({hasText:material}).click();
    await expect(recommendation).toContainText(filename);
    const sent = await (await candidates).text();
    expect(sent).toContain(historical.id);
    for (const confidential of [hidden.id,hiddenTitle,secretResponse,secretFile]) {
      expect(sent).not.toContain(confidential);
      await expect(detail).not.toContainText(confidential);
    }
    await recommendation.getByRole("button",{name:"이전 답변 사용"}).click();
    const message = detail.getByRole("textbox",{name:"메시지 내용",exact:true});
    const send = detail.getByRole("button",{name:"보내기",exact:true});
    const state = detail.locator(".workflow-help-request-target");
    await expect(recipient.locator(".portal-status-toast:visible")).toHaveText("이전 답변을 메시지에 넣었습니다.");
    await expect(message).toHaveValue(response);
    const useFile = recommendation.getByRole("button",{name:/이 파일 제출/});
    await useFile.click();
    await expect(useFile).toHaveText("제출됨");
    await expect(useFile).toBeDisabled();
    expect(objects.size).toBe(3);
    const [submittedPath] = [...objects.keys()].filter(path => path !== historical.path && path !== sharedPath);
    expect(objects.get(submittedPath)).toEqual(bytes);
    expect(await mayReadObject(ids.staff,submittedPath)).toBe(false);
    expect(await mayReadObject(ids.operator,submittedPath)).toBe(false);
    await send.click();
    await expect(state).toHaveAttribute("data-state","answered");
    await expect(message).toHaveValue("");
    await expect(send).toBeDisabled();
    await page.goto(recipient.url());
    const sender = page.getByRole("dialog",{name:"단계 자료 요청"});
    await expect(sender).toContainText(response);
    await expect(sender.getByRole("button",{name:"관련 교환 자료"})).toHaveCount(0);
    await sender.getByRole("button",{name:"지난 업무 처리 사례"}).click();
    await sender.getByRole("combobox",{name:"지난 업무",exact:true}).selectOption(example);
    await expect(sender.getByRole("region",{name:"지난 업무 처리 사례"})).toContainText("인원 대조 후 배부 완료");
    await sender.getByRole("button",{name:"확인 완료",exact:true}).click();
    await expect(sender.getByRole("button",{name:"확인 완료",exact:true})).toHaveCount(0);
    expect(await mayReadObject(ids.applicant,sharedPath)).toBe(false);
    await recipient.reload();
    const withdraw = detail.getByRole("button",{name:"제출 전체 회수",exact:true});
    await withdraw.click();
    await detail.getByRole("button",{name:"유지",exact:true}).click();
    expect(await mayReadObject(ids.staff,submittedPath)).toBe(true);
    await withdraw.click();
    await detail.getByRole("button",{name:"회수 확인",exact:true}).click();
    await expect(state).toHaveAttribute("data-state","requested");
    await expect(message).toBeEditable();
    expect(await mayReadObject(ids.staff,submittedPath)).toBe(false);
    await page.reload();
    await expect(sender).toContainText("최근 회수");
    await expect(sender).not.toContainText(response);
    await expect(sender.getByRole("button",{name:filename,exact:true})).toHaveCount(0);
    await expect(sender.getByRole("button",{name:"제출 전체 회수",exact:true})).toHaveCount(0);
    await message.fill("변경한 제출 내용");
    await send.click();
    await expect(state).toHaveAttribute("data-state","answered");
    await expect(message).toHaveValue("");
    await page.reload();
    await expect(sender).toContainText("변경한 제출 내용");
    expect(await mayReadObject(ids.staff,submittedPath)).toBe(false);
  } finally {
    await peer.close();
    await db.close();
  }
});
