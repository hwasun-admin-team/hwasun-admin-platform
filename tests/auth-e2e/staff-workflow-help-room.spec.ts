import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { canReadObject, connectHelpRoom, sendRpc, setupHelpRoom } from "./staff-workflow-help-room.fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const dialog = (page: Page) => page.getByRole("dialog", { name: "단계 자료 요청", exact: true });
const conversation = (drawer: Locator) => drawer.getByRole("region", { name: "현재 요청 대화" });
const send = (drawer: Locator) => drawer.getByRole("button", { name: "보내기", exact: true });
const textbox = (drawer: Locator) => drawer.getByRole("textbox", { name: "메시지 내용", exact: true });
const discussion = (drawer: Locator) => drawer.getByRole("checkbox", { name: "답변 전 대화", exact: true });
const shortcut = (drawer: Locator) => drawer.getByRole("button", { name: "메시지 작성", exact: true });
const state = (drawer: Locator) => drawer.locator(".workflow-help-request-target");
const toast = (page: Page) => page.locator('.portal-status-toast[role="status"]:visible');

async function checkComposer(drawer: Locator) {
  await expect(textbox(drawer)).toBeEditable();
  await expect(drawer.locator("textarea:visible")).toHaveCount(1);
  await expect(send(drawer)).toHaveCount(1);
  await expect(drawer.getByRole("button", { name: /^(답변 보내기|대화 보내기|대화 작성|답변·첨부)$/ })).toHaveCount(0);
  await shortcut(drawer).press("Enter");
  await expect(textbox(drawer)).toBeFocused();
}

async function fits(drawer: Locator) {
  await expect.poll(() => drawer.evaluate(element =>
    element.scrollWidth <= element.clientWidth + 1 && element.getBoundingClientRect().right <= window.innerWidth + 1)).toBe(true);
}

test("stage request messages, file notes and recalls persist across two staff sessions", async ({ page, browser }) => {
  test.setTimeout(120000);
  const peer = await browser.newContext({ viewport: { width: 598, height: 681 } });
  try {
    const { helpId, url } = await setupHelpRoom();
    const recipient = await peer.newPage();
    page.setDefaultTimeout(12000);
    recipient.setDefaultTimeout(12000);
    const service = workflowSqlService();
    const objects = new Map<string, Buffer>();
    await connectHelpRoom(page, "staff", service, objects);
    await connectHelpRoom(recipient, "applicant", service, objects);
    await page.goto(url);
    await recipient.goto(url);
    const requester = dialog(page);
    const supplier = dialog(recipient);
    await fits(supplier);
    await checkComposer(requester);
    await expect(discussion(requester)).toHaveCount(0);
    await checkComposer(supplier);
    await expect(discussion(supplier)).not.toBeChecked();
    const question = "표의 파란 칸도 점검해 주세요.";
    const acknowledgement = "표의 파란 칸에는 참여 인원을 적을까요?";
    const pickerFile = "교실-점검표.txt", dropFile = "준비물-목록.txt";
    const pickerMemo = "점검표의 오른쪽 칸을 확인했습니다.";
    const dropMemo = "목록의 두 번째 줄을 확인했습니다.";
    const pickerBytes = Buffer.from("표본 하나"), dropText = "표본 둘";
    const dbMessages = (actor: string) => service.run<{ body: string; fileId: string | null }[]>(actor,
      "select public.portal_staff_workflow_help_messages_v1($1,$2,$3) result", [ids.project, actor, helpId]);

    // Lose one acknowledgement after the server has already committed the message.
    let attempts = 0;
    await page.route("**/rest/v1/rpc/" + sendRpc, async route => {
      const params = route.request().postDataJSON();
      if (params.p_body !== question || ++attempts > 1) return route.fallback();
      await service.run(ids.staff, "select public.portal_staff_workflow_help_message_send_v1($1,$2,$3,$4,$5,$6) result",
        [ids.project, ids.staff, helpId, params.p_request_id, question, null]);
      await route.fulfill({ status: 503, json: { message: "Temporary connection failure" } });
    });
    await expect(send(requester)).toBeDisabled();
    await textbox(requester).fill(question);
    await send(requester).click();
    await expect(requester.getByRole("alert")).toBeVisible();
    await expect(textbox(requester)).toHaveValue(question);
    await send(requester).click();
    await expect(toast(page)).toHaveText("메시지를 보냈습니다.");
    await expect(toast(page)).toHaveCSS("pointer-events", "none");
    await expect(toast(page)).toHaveCSS("animation-duration", "4s");
    await expect(conversation(requester).getByText(question, { exact: true })).toHaveCount(1);
    expect((await dbMessages(ids.staff)).filter(row => row.body === question)).toHaveLength(1);
    await expect(toast(page)).toHaveCount(0, { timeout: 7000 });
    await expect(conversation(requester)).toContainText(question);
    await recipient.reload();
    await expect(conversation(supplier)).toContainText(question);
    await discussion(supplier).check();
    await expect(supplier.locator("[data-stage-help-dropzone]")).toHaveCount(0);
    await textbox(supplier).fill(acknowledgement);
    await send(supplier).click();
    await expect(toast(recipient)).toHaveText("메시지를 보냈습니다.");
    await expect(conversation(supplier)).toContainText(acknowledgement);
    await expect(state(supplier)).toHaveAttribute("data-state", "requested");
    await expect(discussion(supplier)).not.toBeChecked();
    await expect(textbox(supplier)).toHaveValue("");
    await expect(send(supplier)).toBeDisabled();

    const chooser = recipient.waitForEvent("filechooser");
    await supplier.getByRole("button", { name: "응답 자료 파일 선택" }).click();
    await (await chooser).setFiles({ name: pickerFile, mimeType: "text/plain", buffer: pickerBytes });
    await expect(discussion(supplier)).toHaveCount(0);
    await textbox(supplier).fill(pickerMemo);
    await supplier.getByRole("button", { name: "파일 메모 저장", exact: true }).click();
    await expect(toast(recipient)).toHaveText("파일 메모를 저장했습니다. 답변을 보내면 요청자가 볼 수 있습니다.");
    await expect(conversation(supplier)).toContainText(pickerMemo);
    await expect(state(supplier)).toHaveAttribute("data-state", "requested");

    const transfer = await recipient.evaluateHandle(({ name, value }) => {
      const data = new DataTransfer();
      data.items.add(new File([value], name, { type: "text/plain" }));
      return data;
    }, { name: dropFile, value: dropText });
    const dropZone = supplier.locator("[data-stage-help-dropzone]");
    await dropZone.dispatchEvent("dragover", { dataTransfer: transfer });
    await dropZone.dispatchEvent("drop", { dataTransfer: transfer });
    await transfer.dispose();
    await supplier.getByRole("button", { name: "자료 저장", exact: true }).click();
    await expect(toast(recipient)).toHaveText("자료를 저장했습니다. 보내기를 누르면 요청자에게 전달됩니다.");
    const annotate = supplier.getByRole("button", { name: dropFile + " 메모 작성", exact: true });
    await annotate.click();
    await textbox(supplier).fill(dropMemo);
    await supplier.getByRole("button", { name: "파일 메모 저장", exact: true }).click();
    await expect(conversation(supplier)).toContainText(dropMemo);

    const created = await dbMessages(ids.applicant);
    const pickerId = created.find(row => row.body === pickerMemo)?.fileId;
    const dropId = created.find(row => row.body === dropMemo)?.fileId;
    expect(pickerId).toBeTruthy();
    expect(dropId).toBeTruthy();
    expect(pickerId).not.toBe(dropId);
    const pickerPath = [...objects.keys()].find(path => path.endsWith("/" + pickerId))!;
    const dropPath = [...objects.keys()].find(path => path.endsWith("/" + dropId))!;
    expect(objects.size).toBe(2);
    expect(objects.get(pickerPath)).toEqual(pickerBytes);
    expect(objects.get(dropPath)).toEqual(Buffer.from(dropText));
    expect(await canReadObject(service, ids.staff, pickerPath)).toBe(false);
    const whileDraft = await dbMessages(ids.staff);
    expect(whileDraft.map(row => row.body)).not.toContain(pickerMemo);
    expect(whileDraft.map(row => row.body)).not.toContain(dropMemo);
    expect(await canReadObject(service, ids.operator, pickerPath)).toBe(false);
    const outsider = await dbMessages(ids.operator).catch((error: unknown) => {
      expect(error).toMatchObject({ code: "42501" });
      return [];
    });
    expect(outsider).toEqual([]);

    const answer = "두 자료의 확인을 마쳤습니다.";
    await expect(discussion(supplier)).not.toBeChecked();
    await textbox(supplier).fill(answer);
    await send(supplier).click();
    await expect(toast(recipient)).toHaveText("요청한 담당자에게 답변을 보냈습니다.");
    await expect(state(supplier)).toHaveAttribute("data-state", "answered");
    await expect(discussion(supplier)).toHaveCount(0);
    await checkComposer(supplier);
    await expect(textbox(supplier)).toHaveValue("");
    const followUp = "자료 2쪽의 합계도 확인해 주세요.";
    await textbox(supplier).fill(followUp);
    await expect(send(supplier)).toHaveAttribute("aria-keyshortcuts", /Control\+Enter/);
    await textbox(supplier).press("Control+Enter");
    await expect(toast(recipient)).toHaveText("메시지를 보냈습니다.");
    await expect(conversation(supplier).getByText(followUp, { exact: true })).toHaveCount(1);
    await expect(state(supplier)).toHaveAttribute("data-state", "answered");
    const chatBodies = (await dbMessages(ids.staff)).map(row => row.body);
    expect(chatBodies).not.toContain(answer);
    expect(chatBodies).toContain(followUp);
    await page.reload();
    const chat = conversation(requester);
    for (const body of [question, acknowledgement, pickerMemo, dropMemo, answer, followUp]) {
      await expect(chat.getByText(body, { exact: true })).toHaveCount(1);
    }
    const download = page.waitForEvent("download");
    await chat.getByRole("button", { name: pickerFile + " 다운로드", exact: true }).click();
    expect(await readFile((await (await download).path())!)).toEqual(pickerBytes);
    const capture = process.env.STAFF_WORKFLOW_SCREENSHOTS;
    if (capture) {
      await mkdir(capture, { recursive: true });
      await conversation(supplier).getByText(question, { exact: true }).evaluate(element => {
        const message = element.closest("li")!;
        const list = message.parentElement!;
        list.scrollTop += message.getBoundingClientRect().top - list.getBoundingClientRect().top;
      });
      await supplier.evaluate(element => { element.scrollTop = 0; });
      await recipient.screenshot({ path: join(capture, "request-room.png") });
    }
    await recipient.setViewportSize({ width: 320, height: 740 });
    await fits(supplier);
    await supplier.getByRole("button", { name: pickerFile + " 회수", exact: true }).click();
    await supplier.getByRole("button", { name: "회수 확인", exact: true }).click();
    await expect(toast(recipient)).toHaveText("선택한 파일을 회수했습니다.");
    await expect(supplier.getByRole("button", { name: pickerFile + " 회수", exact: true })).toHaveCount(0);
    await page.reload();
    await expect(chat).toContainText(dropMemo);
    await expect(chat).not.toContainText(pickerMemo);
    await expect(requester).not.toContainText(pickerFile);
    expect(await canReadObject(service, ids.staff, pickerPath)).toBe(false);
    expect(await canReadObject(service, ids.staff, dropPath)).toBe(true);
    const visibleAfterRecall = await dbMessages(ids.staff);
    expect(visibleAfterRecall.map(row => row.body)).not.toContain(pickerMemo);
    expect(visibleAfterRecall.map(row => row.body)).toContain(dropMemo);
    await requester.getByRole("button", { name: "확인 완료", exact: true }).click();
    await expect(toast(page)).toHaveText("이 요청을 확인 완료했습니다.");
    await recipient.reload();
    for (const room of [requester, supplier]) {
      await expect(state(room)).toHaveAttribute("data-state", "resolved");
      await expect(textbox(room)).toHaveCount(0);
      await expect(send(room)).toHaveCount(0);
      await expect(shortcut(room)).toHaveCount(0);
      await expect(conversation(room)).toContainText(followUp);
    }
  } finally {
    await peer.close();
    await db.close();
  }
});

test("320px에서 첨부와 메시지를 함께 보내고 답변 처리 실패 후 파일·메모 중복 없이 다시 보낸다", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 320, height: 720 });
  try {
    const { helpId, url } = await setupHelpRoom();
    const service = workflowSqlService();
    const objects = new Map<string, Buffer>();
    await connectHelpRoom(page, "applicant", service, objects);
    const file = { name: "수업준비물과교실별인원점검결과를기록한최종확인표.txt",
      mimeType: "text/plain", buffer: Buffer.from("점검 완료") };
    const body = "수업 준비물을 확인했습니다.\n마지막 줄에 추가 인원을 기록해 두었습니다.";
    const messages = (actor: string) => service.run<{body:string; fileId:string | null}[]>(actor,
      "select public.portal_staff_workflow_help_messages_v1($1,$2,$3) result", [ids.project, actor, helpId]);
    let attempts = 0;
    await page.route("**/rest/v1/rpc/portal_staff_workflow_help_command_v1", route => {
      const command = route.request().postDataJSON().p_command;
      if (command.op !== "answer" || ++attempts > 1) return route.fallback();
      expect(command.id).toBe(helpId);
      return route.fulfill({ status: 503, json: { message: "Temporary connection failure" } });
    });
    await page.goto(url);
    const room = dialog(page);
    await checkComposer(room);
    await expect(discussion(room)).not.toBeChecked();
    await textbox(room).fill(body);
    const chooser = page.waitForEvent("filechooser");
    await room.getByRole("button", { name: "응답 자료 파일 선택" }).click();
    await (await chooser).setFiles(file);
    await expect(discussion(room)).toHaveCount(0);
    await expect(send(room)).toBeEnabled();
    await fits(room);
    await send(room).click();
    await expect(room.getByRole("alert")).toBeVisible();
    await expect(textbox(room)).toHaveValue(body);
    await expect(state(room)).toHaveAttribute("data-state", "requested");
    await expect(send(room)).toBeEnabled();
    await fits(room);
    expect(attempts).toBe(1);
    expect(objects.size).toBe(1);
    const [path] = objects.keys();
    expect(objects.get(path)).toEqual(file.buffer);
    expect(await canReadObject(service, ids.staff, path)).toBe(false);
    expect(await messages(ids.staff)).toHaveLength(0);
    await send(room).click();
    await expect(toast(page)).toHaveText("요청한 담당자에게 답변을 보냈습니다.");
    await expect(state(room)).toHaveAttribute("data-state", "answered");
    await expect(textbox(room)).toHaveValue("");
    expect(attempts).toBe(2);
    expect(objects.size).toBe(1);
    expect(await messages(ids.staff)).toMatchObject([{ body, fileId: path.split("/").at(-1) }]);
    expect(await canReadObject(service, ids.staff, path)).toBe(true);
    expect(await canReadObject(service, ids.operator, path)).toBe(false);
    await page.reload();
    await expect(state(room)).toHaveAttribute("data-state", "answered");
    await expect(conversation(room).getByRole("button", { name: file.name + " 다운로드", exact: true })).toHaveCount(1);
    await expect(conversation(room).getByText(body, { exact: true })).toHaveCount(1);
    await fits(room);
  } finally {
    await db.close();
  }
});

test("서로 다른 팀은 하나의 요청에서 기한과 형식을 확인하고 보완 후 다시 제출한다", async ({page,browser})=>{
  test.setTimeout(180000);
  const peer=await browser.newContext({viewport:{width:320,height:760}});
  try {
    const {helpId,url}=await setupHelpRoom(true);
    const recipient=await peer.newPage(), service=workflowSqlService(), objects=new Map<string,Buffer>();
    await connectHelpRoom(page,"staff",service,objects);
    await connectHelpRoom(recipient,"applicant",service,objects);
    await page.goto(url);
    await recipient.goto(url);
    const requester=dialog(page), supplier=dialog(recipient);
    for (const panel of [supplier,requester]) {
      await expect(state(panel)).toContainText("서명한 PDF");
      await expect(state(panel)).toContainText("2026-12-30");
      await expect(state(panel)).toContainText(helpId.slice(-8));
      await fits(panel);
    }
    await expect(supplier.getByRole("link",{name:"요청한 점 업무 열기"})).toHaveCount(0);
    await textbox(supplier).fill("첫 제출");
    await send(supplier).press("Enter");
    await expect(state(supplier)).toHaveAttribute("data-state","answered");
    await page.reload();
    await page.setViewportSize({width:360,height:736});
    await requester.getByRole("button",{name:"보완 요청",exact:true}).press("Enter");
    const reason="확인표 둘째 쪽에 상세한 수량과 서명을 남겨 주세요.";
    await requester.getByRole("textbox",{name:"보완 사유"}).fill(reason);
    await fits(requester);
    await requester.getByRole("button",{name:"보완 요청 보내기"}).click();
    await expect(state(requester)).toContainText("보완 대기");
    await recipient.setViewportSize({width:390,height:844});
    await recipient.reload();
    await expect(state(supplier)).toContainText(reason);
    await fits(supplier);
    await textbox(supplier).fill("보완 제출");
    await send(supplier).click();
    await expect(state(supplier)).toContainText("보완 답변 도착");
    await page.reload();
    await expect(conversation(requester)).toContainText("보완 제출");
    await requester.getByRole("button",{name:"확인 완료",exact:true}).click();
    await expect(state(requester)).toHaveAttribute("data-state","resolved");
    await recipient.reload();
    await expect(state(supplier)).toHaveAttribute("data-state","resolved");
    await expect(conversation(supplier)).toContainText(reason);
    await expect(send(supplier)).toHaveCount(0);
  } finally {
    await peer.close();
    await db?.close();
  }
});
