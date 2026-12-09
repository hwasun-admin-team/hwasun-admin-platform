import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { canReadObject, connectHelpRoom, sendRpc, setupHelpRoom } from "./staff-workflow-help-room.fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const dialog = (page: Page) => page.getByRole("dialog", { name: "단계 자료 요청", exact: true });
const conversation = (drawer: Locator) => drawer.getByRole("region", { name: "현재 요청 대화" });
const send = (drawer: Locator) => drawer.getByRole("button", { name: "대화 보내기", exact: true });
const textbox = (drawer: Locator) => drawer.getByRole("textbox", { name: /^(대화|답변) 내용$/ });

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
    const question = "표의 파란 칸도 점검해 주세요.";
    const acknowledgement = "파란 칸을 확인했습니다.";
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
    await expect(conversation(requester).getByText(question, { exact: true })).toHaveCount(1);
    expect((await dbMessages(ids.staff)).filter(row => row.body === question)).toHaveLength(1);
    await recipient.reload();
    await expect(conversation(supplier)).toContainText(question);
    await textbox(supplier).fill(acknowledgement);
    await send(supplier).click();
    await expect(conversation(supplier)).toContainText(acknowledgement);

    const chooser = recipient.waitForEvent("filechooser");
    await supplier.getByRole("button", { name: "응답 자료 파일 선택" }).click();
    await (await chooser).setFiles({ name: pickerFile, mimeType: "text/plain", buffer: pickerBytes });
    await textbox(supplier).fill(pickerMemo);
    await supplier.getByRole("button", { name: "파일 메모 저장", exact: true }).click();
    await expect(conversation(supplier)).toContainText(pickerMemo);

    const transfer = await recipient.evaluateHandle(({ name, value }) => {
      const data = new DataTransfer();
      data.items.add(new File([value], name, { type: "text/plain" }));
      return data;
    }, { name: dropFile, value: dropText });
    const dropZone = supplier.locator("[data-stage-help-dropzone]");
    await dropZone.dispatchEvent("dragover", { dataTransfer: transfer });
    await dropZone.dispatchEvent("drop", { dataTransfer: transfer });
    await transfer.dispose();
    await supplier.getByRole("button", { name: "자료 제출", exact: true }).click();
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

    await textbox(supplier).fill("두 자료의 확인을 마쳤습니다.");
    await supplier.getByRole("button", { name: "답변 보내기", exact: true }).click();
    await expect(supplier.getByRole("button", { name: "답변 보내기", exact: true })).toHaveCount(0);
    await page.reload();
    const chat = conversation(requester);
    for (const body of [question, acknowledgement, pickerMemo, dropMemo]) {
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
    await recipient.setViewportSize({ width: 360, height: 740 });
    await fits(supplier);
    await supplier.getByRole("button", { name: pickerFile + " 회수", exact: true }).click();
    await supplier.getByRole("button", { name: "회수 확인", exact: true }).click();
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
  } finally {
    await peer.close();
    await db.close();
  }
});
