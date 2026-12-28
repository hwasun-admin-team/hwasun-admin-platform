import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page, type Route } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { workflowProcedures, type WorkflowDetails } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { openStaffWorkflowDatabase, asActor, db } from "../staff-workflow-db-fixture";
import { activeId, activeTitle, expandCalendarStage, openCalendarRecord, openCalendarTool, openDotMaterials, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

test("the ribbon reflects reordered stages, DOT progress and the originals saved from the calendar drawer", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const firstTitle = "주문 내역 확인", lastTitle = "수령 확인";
  const dot = { key: "match-order", title: "납품 수량 대조", important: false, done: true };
  work.steps = [
    { ...seedStep, title: firstTitle, subtasks: [dot] },
    { ...seedStep, key: "receive", title: lastTitle, subtasks: [] },
  ];
  const stageOriginal = { name: "교육 물품 검수.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n검수 기록\n%%EOF") };
  const dotOriginal = { name: "납품 수량.txt", mimeType: "text/plain", buffer: Buffer.from("수령한 물품 3개") };
  const files: StaffWorkflowFile[] = [{
    id: "98000000-0000-4000-8000-000000000033", caseId: activeId, stepKey: seedStep.key, dotKey: dot.key,
    kind: "material", name: dotOriginal.name, mime: dotOriginal.mimeType, size: dotOriginal.buffer.length,
    sha256: createHash("sha256").update(dotOriginal.buffer).digest("hex"), uploaderName: staffName, uploadedAt: recordedAt,
  }];
  const { cases } = await scenario(page, "staff", [work], { files, uploadFiles: [stageOriginal, dotOriginal] });
  const band = page.locator(".shared-duty-calendar-segment .shared-duty-calendar-preview").first();
  await band.hover();
  const summary = page.getByRole("tooltip");
  for (const text of [firstTitle, lastTitle, dot.title]) await expect(summary).toContainText(text);
  await expect(summary.getByRole("img", { name: "첨부파일 1개" })).toHaveCount(1);
  await expect(summary).not.toContainText(dotOriginal.name);
  await band.click();
  const drawer = page.getByRole("dialog", { name: activeTitle, exact: true });
  const stage = await expandCalendarStage(drawer, seedStep.key);
  await stage.getByRole("switch", {name: firstTitle + " 필수 단계"}).click();
  await expect.poll(() => cases.get(activeId)!.steps[0].requirement).toBe("optional");
  // The next required stage becomes the default after the first becomes optional.
  await expect(stage.getByRole("switch", {name:firstTitle + " 필수 단계"})).not.toBeChecked();
  await expandCalendarStage(drawer, seedStep.key);
  await stage.getByRole("button", {name: firstTitle + " 자료함 열기", exact: true}).click();
  const choose = stage.getByRole("button", { name: firstTitle + " 진행 자료 파일 선택", exact: true });
  const [picker] = await Promise.all([page.waitForEvent("filechooser"), choose.click()]);
  await picker.setFiles(stageOriginal);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const submit = stage.getByRole("button", { name: "진행 자료 저장", exact: true });
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect.poll(() => files.some(file => file.name === stageOriginal.name)).toBe(true);
  await stage.getByRole("button", { name: firstTitle + " 단계 완료", exact: true }).click();
  await expect(stage).toHaveAttribute("data-stage-status", "done");
  const handles = drawer.locator(".workflow-stage-marker[draggable=true]");
  await handles.first().dragTo(handles.nth(1));
  await expect.poll(() => cases.get(activeId)!.steps.map(item => item.title)).toEqual([lastTitle, firstTitle]);
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  await page.getByRole("button", { name: "이 날짜에 업무 등록" }).focus();
  await band.focus();
  await expect(summary.getByRole("img", { name: "첨부파일 1개" })).toHaveCount(2);
  await expect(summary).not.toContainText(stageOriginal.name);
  await expect(summary).not.toContainText(dotOriginal.name);
  const shown = await summary.innerText();
  expect(shown.indexOf(lastTitle)).toBeLessThan(shown.indexOf(firstTitle));
  await page.reload();
  await openCalendarRecord(page, activeTitle);
  await stage.getByRole("button", {name: firstTitle + " 단계 더보기", exact: true}).click();
  await stage.getByRole("button", {name: firstTitle + " 첨부파일 2개"}).click();
  const file = stage.getByRole("button", {name: stageOriginal.name + " 다운로드", exact: true});
  const [download] = await Promise.all([page.waitForEvent("download"), file.click()]);
  expect(await readFile((await download.path())!)).toEqual(stageOriginal.buffer);
});

test("holding a stage number and scrolling the drawer moves the stage under the pointer", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const next = { ...seedStep, key: "receive", title: "수령 확인" };
  // Keep the compact timeline tall enough to scroll a full stage under the held pointer.
  const remaining = Array.from({ length: 12 }, (_, index) => ({
    ...seedStep, key: `after-${index}`, title: `후속 확인 ${index + 1}`,
  }));
  work.steps = [seedStep, next, ...remaining];
  const { cases, commands } = await scenario(page, "staff", [work]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const first = drawer.getByRole("button", { name: "1단계 순서 변경 · " + seedStep.title });
  const second = drawer.getByRole("button", { name: "2단계 순서 변경 · " + next.title });

  await first.click();
  const destination = drawer.getByRole("combobox", { name: "이동할 단계 번호" });
  await expect(destination).toBeVisible();
  await destination.press("Escape");
  await expect(destination).toBeHidden();

  const pointer = await first.evaluate(button => {
    button.scrollIntoView({ block: "center", behavior: "instant" });
    const bounds = button.getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  });
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.down();
  // Scroll without moving the pointer or starting a native HTML drag.
  await second.evaluate((button, y) => {
    const bounds = button.getBoundingClientRect();
    button.closest(".shared-duty-calendar-drawer-body")!.scrollTop += bounds.top + bounds.height / 2 - y;
  }, pointer.y);
  await expect.poll(() => second.evaluate(
    (button, point) => button.contains(document.elementFromPoint(point.x, point.y)),
    pointer,
  )).toBe(true);
  await page.mouse.up();

  await expect.poll(() => cases.get(activeId)!.steps.map(step => step.key))
    .toEqual([next.key, seedStep.key, ...remaining.map(step => step.key)]);
  expect(commands.filter(command => command.op === "editTimeline" && command.action === "move")).toHaveLength(1);
});

test("a colleague follows their account notification to one private stage, replies and the sender closes the request", async ({ page, browser }) => {
  test.setTimeout(90000);
  await openStaffWorkflowDatabase();
  const colleague = await browser.newContext();
  try {
    await db.exec(await readFile("supabase/migrations/20261202074312_staff_workflow_stage_help.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/20261204004319_staff_stage_help_material_history.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/20261207025746_staff_stage_help_shared_files.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/20261207130000_staff_stage_help_targets.sql", "utf8"));
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values ($1),($2)", [ids.staff, ids.operator]);
    await db.query("insert into public.portal_access_accounts values ($1,$2,'교육 담당','staff','active',false),($1,$3,'자료 담당','staff','active',false)", [ids.project, ids.staff, ids.operator]);
    const base = workflowProcedures.general;
    const title = "합성 교구 구입 증빙";
    const dot = {key:"purchase-proof",title:"구매 증빙 확인",important:true,done:false,evidenceHint:"구매확인서"};
    const create = { op: "create", task: { op: "create", title, assigneeId: ids.staff, dueOn: seoulToday(), visibility: "private" },
      mode: "new", category: "general", year: 2026, sourceCaseId: null, basisVersion: base.version,
      steps: base.steps.map((step, i) => i === 1 ? { ...step, subtasks: [dot] } : step) };
    const {id} = await asActor<{id:string}>(ids.staff, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [ids.project, ids.staff, randomUUID(), create]);
    const {case: work} = await asActor<WorkflowDetails>(ids.staff, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [ids.project, ids.staff, id]);
    let queue: Promise<void> = Promise.resolve();
    const originals = new Map<string,Buffer>();
    const document = {name:"구매 확인서.txt",mimeType:"text/plain",buffer:Buffer.from("합성 증빙 수량 4개")};
    const run = <T,>(actor: string, sql: string, args: unknown[]) => {
      const result = queue.then(() => asActor<T>(actor,sql,args));
      queue = result.then(() => {}, () => {});
      return result;
    };
    async function helpRpc(route: Route, name: string, actor: string) {
      const body = route.request().postDataJSON();
      if (name === "portal_staff_workflow_help_count_v1")
        return route.fulfill({json:await run(actor,"select public.portal_staff_workflow_help_count_v1($1,$2) result",[ids.project,actor])});
      const read = name === "portal_staff_workflow_help_v1";
      const query = read ? "select public.portal_staff_workflow_help_v1($1,$2,$3,$4) result" : "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result";
      const parameters = read ? [body.p_case_id, body.p_help_id] : [body.p_request_id, body.p_command];
      await route.fulfill({ json: await run(actor, query, [ids.project, actor, ...parameters]) });
    }
    async function evidenceRoutes(tab: Page, actor: string) {
      if (actor === ids.staff) await tab.route("**/rest/v1/rpc/portal_staff_workflow_file_list_v1", async route => {
        const b = route.request().postDataJSON();
        expect(b).toMatchObject({p_project_id:ids.project,p_expected_actor_id:actor,p_case_id:id});
        await route.fulfill({json:await run(actor,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[ids.project,actor,id])});
      });
      // A private recipient uses their own grant through prepare, Storage RLS,
      // and normal commit. The case owner receives the same original bytes.
      await tab.route("**/rest/v1/rpc/portal_staff_workflow_help_file_prepare_v1", async route => {
        const b = route.request().postDataJSON();
        expect(b).toMatchObject({p_project_id:ids.project,p_expected_actor_id:actor,p_case_id:id,p_name:document.name,
          p_kind:"material",p_step_key:work.steps[1].key,p_mime:document.mimeType,p_size:document.buffer.length,
          p_sha256:createHash("sha256").update(document.buffer).digest("hex")});
        const args = [ids.project,actor,id,b.p_help_id,b.p_file_id,b.p_kind,b.p_step_key,b.p_name,b.p_mime,b.p_size,b.p_sha256];
        await route.fulfill({json:await run(actor,"select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result",args)});
      });
      await tab.route("**/rest/v1/rpc/portal_staff_workflow_file_commit_v1", async route => {
        const b=route.request().postDataJSON();
        expect(b).toMatchObject({p_project_id:ids.project,p_expected_actor_id:actor,p_case_id:id});
        await route.fulfill({json:await run(actor,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[ids.project,actor,id,b.p_file_id])});
      });
      await tab.route("**/storage/v1/object/**",async route => {
        const req=route.request(), path=new URL(req.url()).pathname.split("/hwasun-staff-workflow/")[1];
        if (!path) return route.fallback();
        const token=req.headers().authorization.split(" ")[1];
        expect(JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString()).sub).toBe(actor);
        if (req.method()==="GET") {
          await run(actor,"select name result from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1",[path]);
          return route.fulfill({body:originals.get(path)!,contentType:document.mimeType});
        }
        expect(req.method()).toBe("POST");
        const bytes=req.postDataBuffer()!, type=req.headers()["content-type"];
        const form=type.includes("multipart") ? await new Response(new Uint8Array(bytes),{headers:{"content-type":type}}).formData() : null;
        const uploaded=form?.get("");
        const payload=uploaded && typeof uploaded!=="string" ? Buffer.from(await uploaded.arrayBuffer()) : bytes;
        expect(payload).toEqual(document.buffer);
        await run(actor,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
          [path,actor,{size:payload.length,mimetype:document.mimeType}]);
        originals.set(path,payload);
        await route.fulfill({json:{Id:path.split("/").pop(),Key:path}});
      });
    }
    const flowRpc = async (route: Route) => route.fulfill({json: { links: [], handoffs: [], recipients: [{id:ids.operator, name:"자료 담당", team:"행정팀"}] }});
    await scenario(page, "staff", [work], {helpRpc, flowRpc});
    await evidenceRoutes(page,ids.staff);
    const drawer = await openCalendarRecord(page, title);
    const step = work.steps[1], note = "정산에 필요한 구매확인서를 보내 주세요.";
    const ledger = drawer.locator(".workflow-final-evidence");
    await openCalendarTool(drawer, "지출·증빙");
    await expect(ledger).toContainText("DOT 미첨부 1건");
    await ledger.getByRole("button", {name:dot.title + " 자료 요청"}).click();
    const compose = page.getByRole("dialog", {name:"자료·도움 요청", exact:true});
    await expect(compose.getByRole("textbox", {name:"요청 내용"})).toHaveValue(dot.title + " · " + dot.evidenceHint);
    await expect(compose.locator(`input[name="help-dots"][value="${dot.key}"]`)).toBeChecked();
    await compose.getByRole("button",{name:"닫기",exact:true}).click();
    const stageRow=drawer.locator(`[data-workflow-step="${step.key}"]`);
    await stageRow.getByRole("button",{name:step.title + " 자료·도움 요청"}).click();
    await expect(compose.getByRole("group",{name:"요청 대상",exact:true}).getByRole("checkbox",{checked:true})).toHaveCount(0);
    await expect(compose.getByRole("button",{name:"요청 보내기"})).toBeDisabled();
    await compose.getByRole("button",{name:"닫기",exact:true}).click();
    const more = stageRow.getByRole("button", {name:"점 업무 더보기 · " + dot.title});
    const dotRequest = stageRow.getByRole("menuitem", {name:"협조 · " + dot.title});
    await more.click();
    await dotRequest.click();
    await expect(compose.locator(`input[name="help-dots"][value="${dot.key}"]`)).toBeChecked();
    await compose.getByRole("button",{name:"닫기",exact:true}).click();
    await expect(more).toBeFocused();
    await more.press("Enter");
    await dotRequest.click();
    await compose.getByRole("button",{name:"담당자 추가", exact:true}).click();
    await compose.locator(`input[name="help-recipients"][value="${ids.operator}"]`).check();
    await compose.getByRole("textbox", {name:"요청 내용"}).fill(note);
    await compose.getByRole("button", {name:"요청 보내기"}).click();
    await expect(compose).toHaveCount(0);
    await expect(page.locator(".portal-status-toast:visible")).toHaveText("자료 담당 님에게 요청을 보냈습니다.");
    const second = await colleague.newPage();
    await scenario(second, "operator", [], {helpRpc});
    await evidenceRoutes(second,ids.operator);
    await second.getByRole("button", {name:"내 알림"}).click();
    const notification = second.getByRole("article", { name: title, exact: true });
    const alert = notification.getByRole("link", { name: "답변·자료 제출 · " + title, exact: true });
    await expect(alert).toBeVisible();
    await expect(alert).toHaveAttribute("data-received-request","true");
    await expect(notification).toHaveAttribute("data-attention", "true");
    await expect(notification.getByText("받은 요청", { exact: true })).toBeVisible();
    await expect(notification.getByText("점 업무 · " + dot.title + " (요청 당시 1번)", { exact: true })).toBeVisible();
    const address = (await alert.getAttribute("href"))!;
    await alert.click();
    const request = second.getByRole("dialog", {name:"단계 자료 요청"});
    await expect(request).toContainText(step.title);
    await expect(request).toContainText("점 업무 · " + dot.title + " (요청 당시 1번)");
    await expect(request).toContainText(note);
    const received = request.locator("header[data-received-request]");
    await expect(received).toContainText("받은 요청");
    await expect(received).toContainText(dot.title);
    await expect(request.locator('a[href*="dutyCase="]')).toHaveCount(0);
    const picker = request.getByRole("button", {name:"응답 자료 파일 선택"});
    const chooser = second.waitForEvent("filechooser");
    await picker.click();
    await (await chooser).setFiles(document);
    await expect(request.locator('input[type=file]')).toHaveAttribute("data-workflow-file-choice", "true");
    await second.evaluate(() => new Promise<void>(resolve => {
      window.addEventListener("calendar-drawer-access-restored", () => resolve(), {once:true});
      window.dispatchEvent(new Event("focus"));
    }));
    await expect(picker).toHaveAccessibleDescription(document.name);
    await expect(request.getByText(document.name,{exact:true})).toBeVisible();
    await request.getByRole("button", {name:"자료 저장",exact:true}).click();
    await expect(second.locator(".portal-status-toast:visible")).toHaveText("자료를 저장했습니다. 보내기를 누르면 요청자에게 전달됩니다.");
    await expect(request).toContainText(document.name);
    const response = "구매확인서 원본을 제출했습니다.";
    await request.getByRole("textbox", {name:"메시지 내용",exact:true}).fill(response);
    await request.getByRole("button", {name:"보내기",exact:true}).click();
    await expect(second.locator(".portal-status-toast:visible")).toHaveText("요청한 담당자에게 답변을 보냈습니다.");
    await expect(request).toContainText(response);
    await expect(received).toHaveCount(0);
    await page.goto(address);
    const original = page.getByRole("dialog", {name:"단계 자료 요청"});
    await expect(original).toContainText(response);
    await expect(original).toContainText("보낸 요청");
    await expect(original.locator("[data-received-request]")).toHaveCount(0);
    const [download] = await Promise.all([page.waitForEvent("download"),
      original.getByRole("button",{name:document.name,exact:true}).click()]);
    expect(download.suggestedFilename()).toBe(document.name);
    expect(await readFile((await download.path())!)).toEqual(document.buffer);
    expect(originals.size).toBe(1);
    await original.getByRole("button", {name:"확인 완료",exact:true}).click();
    await expect(original.getByRole("button", {name:"확인 완료",exact:true})).toHaveCount(0);
    await second.reload();
    await expect(request).toContainText("확인 완료");
    await page.goto("/?view=common-staff-duties");
    await openCalendarRecord(page, title);
    const toolbox = await openCalendarTool(drawer, "지출·증빙");
    await expect(ledger).toContainText("원본 1건 · DOT 미첨부 0건");
    await expect(ledger).toContainText(document.name);
    await expect(ledger).toContainText("자료 담당");
    await expect(ledger.getByRole("button", {name:dot.title + " 자료 요청"})).toHaveCount(0);
    await toolbox.click();
    const stage = await expandCalendarStage(drawer, step.key);
    const dotRow = stage.locator(".workflow-timeline-branch").filter({hasText:dot.title});
    await openDotMaterials(dotRow);
    await expect(dotRow).toContainText(document.name);
  } finally {
    await colleague.close();
    await db.close();
  }
});
