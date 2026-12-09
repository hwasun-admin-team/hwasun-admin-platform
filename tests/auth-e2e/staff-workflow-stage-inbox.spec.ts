import { join } from "node:path";
import { expect, test } from "@playwright/test";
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
  await expect(badge).toBeVisible();
  expect(inboxReads).toBe(0);
  await badge.click();
  const mailbox = page.getByRole("group",{name:"단계 자료 요청함",exact:true});
  await expect(mailbox).toHaveAttribute("open", "");
  await mailbox.getByRole("button", { name: /합성 실물 구매/ }).click();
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
  const work = seedCase(false);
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
  const mailbox = page.getByRole("group", {name:"단계 자료 요청함", exact:true});
  const incomingButton = mailbox.getByRole("button",{name:new RegExp(dots[1].title)});
  await expect(incomingButton).toHaveAttribute("data-received-request","true");
  await expect(mailbox.locator("[data-received-request]")).toHaveCount(1);
  await incomingButton.click();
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
  await compose.getByRole("combobox",{name:/받는 담당자/}).selectOption(ids.operator);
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
