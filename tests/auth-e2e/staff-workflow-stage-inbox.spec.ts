import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, activeTitle, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

test("an employee with no general notifications page opens a personal stage request from their account badge", async ({ page }) => {
  const row = {
    id: "501e1260-093a-4978-b97a-0128c6999061", caseId: "737a57e7-0de0-4015-b7ae-5a19b28be58c",
    caseTitle: "합성 실물 구매", stepKey: "inspect", stepTitle: "실물 검수", dotKey: "photo", dotTitle: "검수 사진 확인",
    senderId: ids.operator, senderName: "합성 행정담당", recipientId: ids.staff, recipientName: "합성 교육담당",
    state: "requested", note: "보관함의 납품 사진을 보내 주세요.", response: "", requestedAt: "2026-12-02T00:00:00Z",
    answeredAt: null, resolvedAt: null, resolverName: null, files: [], canAnswer: true, canResolve: false, canOpenCase: false,
  };
  let inboxReads = 0;
  await scenario(page, "staff", [], { helpRpc: async (route, rpc) => {
    if (rpc.endsWith("_count_v1")) return route.fulfill({ json: 1 });
    if (rpc.endsWith("_messages_v1")) return route.fulfill({json:[]});
    const body = route.request().postDataJSON();
    if (!body.p_help_id && !body.p_case_id) inboxReads++;
    return route.fulfill({ json: [row] });
  } });
  const badge = page.getByRole("link", { name: "단계 자료 요청 알림 1건" });
  const mailbox = page.getByRole("group", { name: "협조함", exact: true });
  const summary = mailbox.locator(":scope > summary");
  await expect(badge).toBeVisible();
  await expect(mailbox.getByRole("button", { name: /합성 실물 구매/ })).toBeVisible();
  await expect(mailbox).not.toContainText(row.note);
  await summary.click();
  await expect(mailbox).not.toHaveAttribute("open", "");
  const closedReads = inboxReads;
  await badge.click();
  await expect(mailbox).toHaveAttribute("open", "");
  await expect(summary).toBeFocused();
  await expect.poll(() => inboxReads).toBeGreaterThan(closedReads);
  await mailbox.getByRole("button", { name: /합성 실물 구매/ }).click();
  const selected = page.getByRole("region", { name: "협조 요청 상세", exact: true });
  await expect(selected.getByRole("heading", { name: /합성 실물 구매/ })).toBeVisible();
  await expect(selected).toContainText(row.note);
  await selected.getByRole("button", { name: "답변하기", exact: true }).click();
  const request = page.getByRole("dialog", { name: "단계 자료 요청" });
  await expect(request).toContainText(row.note);
  await expect(request).toContainText(row.dotTitle);
  await expect(request.locator('a[href*="dutyCase="]')).toHaveCount(0);
  await expect(page).toHaveURL(/stageHelp=501e1260/);
  await request.getByRole("button", { name: "닫기" }).click();
  await expect(request).toHaveCount(0);
  await expect(page).not.toHaveURL(/stageHelp=/);
});

test("an authorized recipient follows the requested DOT and only pending incoming work is marked", async ({page, context}) => {
  await page.setViewportSize({width:1109,height:901});
  const dots = ["정산 명세", "검수 사진", "확인서"].map((title,index) => ({
    key: "item-" + index, title, important: false, done: false,
  }));
  const work = { ...seedCase(false), dueOn: seoulToday() };
  work.steps = [{...seedStep, subtasks:dots}];
  const incoming = {
    id: "501e1260-093a-4978-b97a-0128c6999061", caseId: activeId, caseTitle: activeTitle,
    stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: dots[1].key, dotTitle: dots[1].title,
    senderId: ids.operator, senderName: "합성 행정담당", recipientId: ids.staff, recipientName: "합성 교육담당",
    state: "requested", note: "검수 사진을 보내 주세요.", response: "", requestedAt: "2026-12-02T00:00:00Z",
    answeredAt: null, resolvedAt: null, resolverName: null, files: [], canAnswer: true, canResolve: false, canOpenCase: true,
  };
  const outgoing = {...incoming, id:"501e1260-093a-4978-b97a-0128c6999062", dotKey:dots[0].key,
    dotTitle:dots[0].title, senderId:ids.staff, recipientId:ids.operator, canAnswer:false};
  const answered = {...incoming, id:"501e1260-093a-4978-b97a-0128c6999063", dotKey:dots[2].key,
    dotTitle:dots[2].title, state:"answered", answeredAt:"2026-12-02T01:00:00Z", response:"제출함", canAnswer:false};
  const sent: unknown[] = [];
  await scenario(page, "staff", [work], {
    browserContext: context,
    flowRpc: route => route.fulfill({json:{links:[], handoffs:[], recipients:[{id:ids.operator,name:"합성 행정담당",team:"행정팀"}]}}),
    helpRpc: async (route,rpc) => {
    if (rpc.endsWith("_command_v1")) {
      sent.push(route.request().postDataJSON().p_command);
      return route.fulfill({json:{id:outgoing.id}});
    }
    if (rpc.endsWith("_count_v1")) return route.fulfill({json:1});
    if (rpc.endsWith("_history_v1") || rpc.endsWith("_messages_v1")) return route.fulfill({json:[]});
    const id = route.request().postDataJSON().p_help_id;
    const rows = [outgoing, incoming, answered];
    return route.fulfill({json:id ? rows.filter(row => row.id === id) : rows});
  }});
  await page.getByRole("link",{name:"단계 자료 요청 알림 1건"}).click();
  const mailbox = page.getByRole("group", {name:"협조함", exact:true});
  const incomingRow = mailbox.locator('[data-inbox-stage-help="' + incoming.id + '"]');
  const incomingButton = incomingRow.getByRole("button", { name: new RegExp(activeTitle) });
  await expect(incomingButton).toHaveAttribute("data-received-request", "true");
  await expect(mailbox.locator("[data-received-request]")).toHaveCount(1);
  await incomingButton.click();
  const selected = page.getByRole("region", { name: "협조 요청 상세", exact: true });
  await expect(selected).toContainText(incoming.dotTitle);
  await expect(selected.getByRole("heading", { name: "요청 내용", level: 4, exact: true })).toBeVisible();
  await expect(selected).toContainText(incoming.note);
  await expect(page.locator('[data-inbox-highlight][data-inbox-identity="duty:' + activeId + '"]')).toBeFocused();
  await selected.getByRole("button", { name: "답변하기", exact: true }).click();
  const request = page.getByRole("dialog",{name:"단계 자료 요청",exact:true});
  const summary = request.locator("header[data-received-request]");
  await expect(summary).toContainText(incoming.note);
  const screenshots = process.env.STAFF_WORKFLOW_SCREENSHOTS;
  if (screenshots) await page.screenshot({path:join(screenshots, "request-target.png")});
  const answer = request.getByRole("textbox", {name:"답변 내용",exact:true});
  await answer.fill("작성하던 답변");
  const [targetPage] = await Promise.all([
    context.waitForEvent("page"),
    summary.getByRole("link",{name:"요청한 점 업무 열기",exact:true}).click(),
  ]);
  await expect(page).toHaveURL(new RegExp("stageHelp=" + incoming.id));
  await expect(answer).toHaveValue("작성하던 답변");
  await expect(targetPage).toHaveURL(new RegExp("dutyCase=" + activeId + "&dutyStep=" + seedStep.key + "&dutyDot=" + dots[1].key));
  expect(await targetPage.evaluate(() => window.opener === null)).toBe(true);
  const detail = targetPage.getByRole("dialog",{name:"단계 자료 요청",exact:true});
  const stage = targetPage.locator('[data-workflow-step="' + seedStep.key + '"]');
  const target = stage.locator('[data-workflow-subtask="' + dots[1].key + '"]');
  await expect(target).toBeFocused();
  await expect(target).toContainText("받은 요청");
  if (screenshots) await stage.screenshot({path:join(screenshots, "request-target-timeline.png")});
  await expect(target).toHaveCSS("border-top-color", "rgb(187, 87, 23)");
  await expect(target).toHaveCSS("border-top-width", "2px");
  await expect(stage.locator("[data-received-request]")).toHaveCount(1);
  await expect(stage.locator(".workflow-timeline-card")).not.toHaveAttribute("data-received-request","true");
  incoming.state = "answered";
  await targetPage.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(stage.locator("[data-received-request]")).toHaveCount(0);

  await stage.getByRole("button", {name:seedStep.title + " 자료·도움 요청"}).click();
  const compose = targetPage.getByRole("dialog", {name:"자료·도움 요청",exact:true});
  await compose.getByRole("textbox",{name:"요청 내용"}).fill("검수표도 요청합니다.");
  await compose.locator("summary").filter({hasText:"이 단계의 요청"}).click();
  const earlier = compose.getByRole("link", {name:/점 업무 · 검수 사진/});
  await earlier.click();
  await expect(detail).toHaveCount(0);
  await compose.getByRole("button",{name:"계속 작성"}).click();
  await expect(compose.getByRole("textbox",{name:"요청 내용"})).toHaveValue("검수표도 요청합니다.");
  await earlier.click();
  await compose.getByRole("button",{name:"변경 버리기"}).click();
  await expect(detail).toContainText(incoming.note);
  await expect(compose).toHaveCount(0);
  expect(sent).toHaveLength(0);
  await detail.getByRole("button",{name:"닫기",exact:true}).click();
  await stage.getByRole("button", {name:seedStep.title + " 자료·도움 요청"}).click();
  await compose.getByRole("combobox",{name:"요청 대상"}).selectOption("stage");
  await compose.getByRole("checkbox", {name:/합성 행정담당/}).check();
  await compose.getByRole("textbox",{name:"요청 내용"}).fill("검수표도 요청합니다.");
  await compose.locator("summary").filter({hasText:"이 단계의 요청"}).click();
  await earlier.click();
  await compose.getByRole("alertdialog").getByRole("button",{name:"자료·도움 요청 보내기"}).click();
  await expect(detail).toContainText(incoming.note);
  await expect(compose).toHaveCount(0);
  expect(sent).toEqual([{op:"request", caseId:activeId, stepKey:seedStep.key, recipientId:ids.operator, note:"검수표도 요청합니다."}]);
});

test("a stage-wide request opens the highlighted stage without selecting a DOT", async ({ page, context }) => {
  const work = seedCase(false);
  const request = {
    id: "501e1260-093a-4978-b97a-0128c6999064", caseId: activeId, caseTitle: activeTitle,
    stepKey: seedStep.key, stepTitle: seedStep.title, senderId: ids.operator, senderName: "합성 행정담당",
    recipientId: ids.staff, recipientName: "합성 교육담당", state: "requested", note: "이번 단계의 결과를 확인해 주세요. ".repeat(12).trim(),
    response: "", requestedAt: "2026-12-02T00:00:00Z", answeredAt: null, resolvedAt: null, files: [],
    canAnswer: true, canResolve: false, canOpenCase: true,
  };
  await scenario(page, "staff", [work], { browserContext: context, helpRpc: async (route, rpc) => {
    if (rpc.endsWith("_count_v1")) return route.fulfill({ json: 1 });
    return route.fulfill({ json: rpc === "portal_staff_workflow_help_v1" ? [request] : [] });
  } });
  await page.goto("?view=common-staff-duties&stageHelp=" + request.id);
  const detail = page.getByRole("dialog", { name: "단계 자료 요청" });
  const fullNote = detail.locator("header details").filter({ hasText: "요청 내용 전체 보기" });
  await expect(fullNote).not.toHaveAttribute("open", "");
  await fullNote.locator("summary").click();
  await expect(fullNote.locator("p")).toHaveText(request.note);
  await fullNote.locator("summary").click();
  const [timeline] = await Promise.all([
    context.waitForEvent("page"),
    detail.getByRole("link", { name: "업무 단계 열기", exact: true }).click(),
  ]);
  await expect(timeline).toHaveURL(new RegExp("dutyCase=" + activeId + "&dutyStep=" + seedStep.key + "$"));
  const stage = timeline.locator('[data-workflow-step="' + seedStep.key + '"]');
  await expect(stage.locator(".workflow-timeline-card")).toHaveAttribute("data-received-request", "true");
  await expect(stage.getByRole("heading", { name: seedStep.title, exact: true })).toBeFocused();
  await expect(stage.locator("[data-workflow-subtask][data-received-request]")).toHaveCount(0);
  await expect(detail).toContainText(request.note);
});

test("a mobile stage request can correct rejected requests and only retries the unconfirmed receipt", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const calls: { p_request_id: string; p_command: { recipientId: string; note: string } }[] = [];
  await scenario(page, "staff", [seedCase(false)], {
    flowRpc: route => route.fulfill({ json: { links: [], handoffs: [], recipients: [
      { id: ids.operator, name: "합성 행정담당", team: "행정팀" },
      { id: ids.applicant, name: "합성 교육담당", team: "교육팀" },
      { id: ids.staff, name: "합성 요청자", team: "교육팀" },
    ] } }),
    helpRpc: (route, rpc) => {
      if (rpc.endsWith("_count_v1")) return route.fulfill({ json: 0 });
      if (!rpc.endsWith("_command_v1")) return route.fulfill({ json: [] });
      const body = route.request().postDataJSON();
      calls.push(body);
      if (body.p_command.note === "수정이 필요한 초안") return route.fulfill({ status: 400, json: { code: "22023" } });
      if (body.p_command.recipientId === ids.applicant && calls.length === 4) return route.fulfill({ json: {} });
      return route.fulfill({ json: { id: "501e1260-093a-4978-b97a-0128c6999065" } });
    },
  });
  await page.goto(`?view=common-staff-duties&dutyCase=${activeId}&dutyStep=${seedStep.key}`);
  const stage = page.locator(`[data-workflow-step="${seedStep.key}"]`);
  await stage.getByRole("button", { name: `${seedStep.title} 자료·도움 요청` }).click();
  const compose = page.getByRole("dialog", { name: "자료·도움 요청", exact: true });
  const recipients = compose.getByRole("group", { name: "받는 담당자 (자료 제공)" });
  await recipients.getByRole("checkbox", { name: /합성 행정담당/ }).check();
  await recipients.getByRole("checkbox", { name: /합성 교육담당/ }).check();
  await expect(recipients.getByRole("checkbox", { name: /합성 요청자/ })).toHaveCount(0);
  await expect(recipients.getByText("2명 선택")).toBeVisible();
  const note = compose.getByRole("textbox", { name: "요청 내용" });
  await note.fill("수정이 필요한 초안");
  await compose.getByRole("button", { name: "요청 보내기", exact: true }).click();
  await expect(compose.getByRole("listitem").filter({ hasText: "발송 실패" })).toHaveCount(2);
  await expect(note).toBeEditable();
  await expect(recipients.getByRole("checkbox", { name: /합성 행정담당/ })).toBeEnabled();

  await note.fill("합성 확인표를 보내 주세요.");
  await compose.getByRole("button", { name: "요청 보내기", exact: true }).click();
  await expect(compose.getByRole("listitem").filter({ hasText: "합성 행정담당" })).toContainText("보냄");
  await expect(compose.getByRole("listitem").filter({ hasText: "합성 교육담당" })).toContainText("발송 확인 필요");
  expect(calls.slice(2).map(call => call.p_command.recipientId)).toEqual([ids.operator, ids.applicant]);
  expect(calls[2].p_request_id).not.toBe(calls[3].p_request_id);

  await compose.getByRole("button", { name: "요청 다시 보내기", exact: true }).click();
  await expect(compose).toHaveCount(0);
  await expect(stage).toContainText("담당자 2명에게 요청을 보냈습니다.");
  expect(calls.slice(2).map(call => call.p_command.recipientId)).toEqual([ids.operator, ids.applicant, ids.applicant]);
  expect(calls[4]).toEqual(calls[3]);
});
