import { mockFeed } from "./staff-result-feed.fixture";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { activeId, activeTitle, managerName, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const id = "98000000-0000-4000-8000-000000000090";
const answer = {
  id, source: "dot", caseId: activeId, title: activeTitle, stepKey: seedStep.key, stepTitle: seedStep.title,
  person: staffName, target: "분기별 교육 운영 실적 대조", kind: "answer", unread: true,
  note: "교육일지와 대조해 주세요.", response: "세 건 모두 일치합니다.", fileCount: 1,
  occurredAt: "2026-12-15T11:00:00.123456Z",
};
const task = { ...answer, id: activeId, stepKey: "", stepTitle: "", source: "duty", target: "", kind: "completion",
  note: "", response: "", fileCount: undefined, occurredAt: "2026-12-15T12:00:00.123456Z" };
test("실시간 협조 알림은 한 건씩 갱신하고 원본·결과를 구분하며 확인은 별도로 저장한다", async ({ page }, testInfo) => {
  await page.setViewportSize({width:320, height:790});
  const file = {id:"501e1260-093a-4978-b97a-0128c6999073", caseId:activeId, kind:"material", stepKey:seedStep.key,
    dotKey:"check", name:"점검결과.txt", mime:"text/plain", size:5, sha256:"1".repeat(64), uploadedAt:recordedAt, uploaderName:staffName};
  let row = { ...answer };
  await scenario(page, "operator", [seedCase(false)], {
    dotPlanRpc: route => route.fulfill({json:{rows:[{ id, caseId:activeId, dutyId:activeId, caseTitle:activeTitle,
      stepKey:seedStep.key, stepTitle:seedStep.title, dotKey:"check", dotTitle:row.target, occurrenceOn:null,
      startOn:null, dueOn:null, requesterId:ids.operator, requesterName:managerName, assigneeId:ids.staff,
      assigneeName:staffName, note:row.note, response:row.response, done:row.kind==="completion", revision:1,
      canManage:true, canWork:false, metadata:emptyDutyMetadata, files:[file],
      sharedFiles:[{...file,id:"501e1260-093a-4978-b97a-0128c6999074",name:"요청기준.txt",uploaderName:managerName}] }]}}),
  });
  const feed = await mockFeed(page, ids.operator);
  let available = false, reads = 0, fail = true;
  await page.route("**/rpc/portal_staff_results_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({p_project_id:ids.project,p_expected_actor_id:ids.operator});
    reads++;
    return route.fulfill({json:{rows:available && (body.p_include_read || row.unread) ? [row] : []}});
  });
  await page.route("**/rpc/portal_staff_result_ack_v1", route => {
    expect(route.request().postDataJSON()).toEqual({p_project_id:ids.project,p_expected_actor_id:ids.operator,
      p_id:id,p_source:"dot",p_alert_at:row.occurredAt});
    if (fail) {fail=false; return route.fulfill({status:500,json:{code:"TEST"}});}
    row.unread=false;
    return route.fulfill({json:true});
  });
  await page.goto("/?view=notifications");
  await expect.poll(() => !!feed() && reads >= 2).toBeTruthy();
  await expect(page.locator(".stage-notification-empty")).toBeVisible();
  const bell = page.locator(".admin-notification");
  const popup = page.getByRole("region",{name:"새 업무 알림"});
  const sent = page.getByRole("button",{name:"보낸 요청",exact:true});
  await sent.click();
  available = true;
  feed()!(ids.otherProject);
  await expect(bell).not.toHaveAttribute("data-stage-sent-count","1");
  feed()!();
  await expect(popup).toContainText("점 업무 제출 · 완료 전",{timeout:5000});
  await expect(popup).not.toContainText(row.response);
  await expect(bell).toHaveAttribute("data-stage-sent-count","1");
  row={...row,kind:"completion",occurredAt:"2026-12-15T11:00:00.123457Z"};
  feed()!();
  await expect(popup).toContainText("협조 점 업무 완료",{timeout:5000});
  await expect(popup).toContainText("완료자 " + staffName);
  await expect(popup.locator("article")).toHaveCount(1);
  await expect(popup.getByRole("link",{name:"결과 열기"})).toHaveAttribute("href","?view=common-staff-duties&dotAssignment="+id);
  await popup.getByRole("button",{name:"이 알림 닫기"}).click();
  const card = page.locator("article[data-result=dot]");
  await expect(card).toContainText("완료자 " + staffName);
  await expect(card).toContainText(row.note);
  await expect(card).toContainText(row.response);
  await expect(card).toContainText("제출 자료 1개");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({path:testInfo.outputPath("results-mobile.png"),fullPage:true});
  const mark = card.getByRole("button",{name:/알림 확인/});
  await mark.press("Enter");
  await expect(card.getByRole("alert")).toContainText("저장하지 못했습니다");
  await mark.press("Enter");
  await expect(mark).toBeDisabled();
  await expect(bell).not.toHaveAttribute("data-stage-sent-count");
  await card.getByRole("link",{name:/답변·자료 보기/}).press("Enter");
  const dialog = page.getByRole("dialog",{name:"점 업무 상세"});
  await expect(dialog).toContainText(row.note);
  await expect(dialog).toContainText(row.response);
  await expect(dialog.getByLabel("요청 원본 파일")).toContainText("요청기준.txt");
  await expect(dialog.getByLabel("제출 파일",{exact:true})).toContainText("점검결과.txt");
  await page.screenshot({path:testInfo.outputPath("result-detail.png")});
});

test("업무 배정자가 전체 업무 완료 알림으로 해당 상세를 연다",async ({page},testInfo)=>{
  await page.setViewportSize({width:1149,height:909});
  await scenario(page,"operator",[seedCase(false)], {calendarOverrides:new Map([[activeId,{completedAt:recordedAt,completedByName:staffName}]])});
  await page.route("**/rpc/portal_staff_results_v1",route=>route.fulfill({json:{rows:[task,{...answer,source:"handoff",target:"인수",fileCount:undefined}]}}));
  await page.goto("/?view=notifications");
  await page.getByRole("button",{name:"보낸 요청",exact:true}).click();
  await expect(page.locator("article[data-result=handoff]")).toContainText("단계 인계 · 인수");
  const card = page.locator("article[data-result=duty]");
  await expect(card).toContainText("공유 업무 완료");
  await expect(card).toContainText("완료자 " + staffName);
  await page.screenshot({path:testInfo.outputPath("results-desktop.png")});
  await card.getByRole("link",{name:/공유 업무 보기/}).click();
  await expect(page.getByRole("dialog")).toContainText(activeTitle);
});

test("일반 알림 메뉴가 없는 직원도 본인의 협조 결과만 확인할 수 있다",async ({page})=>{
  await scenario(page,"staff",[]);
  await page.route("**/rpc/portal_staff_results_v1",route=>route.fulfill({json:{rows:[{...answer,person:managerName}]}}));
  await page.reload();
  await page.locator("a.workflow-scope-notification").click();
  const dialog=page.getByRole("dialog",{name:"업무 요청과 결과"});
  await dialog.getByRole("button",{name:"보낸 요청",exact:true}).click();
  await expect(dialog).toContainText(answer.response);
  await dialog.getByRole("button",{name:"닫기"}).click();
  await expect(dialog).not.toBeVisible();
});

const requestedAt = "2026-12-15T10:00:00.123455Z";
const stage = {
  id: "98000000-0000-4000-8000-000000000091", caseId: activeId, caseTitle: "합성 자료 취합",
  stepKey: seedStep.key, stepTitle: seedStep.title, senderId: ids.staff, senderName: staffName,
  recipientId: ids.operator, recipientName: managerName, state: "requested", note: "자료를 확인해 주세요.",
  requestedAt, response: "", files: [], sharedFiles: [], answeredAt: null, resolvedAt: null, resolverName: null,
  canPostMessage: true, canAnswer: true, canResolve: false, canOpenCase: false,
  unread: true, alertAt: requestedAt, completions: [],
};
const joint = { ...answer, source: "jointDot", kind: "completion", fileCount: undefined, note: "", response: "" };

test("받은 요청을 보는 중에도 공동 담당자의 실제 점 업무 완료자를 즉시 표시하고 한 번만 확인한다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { commands } = await scenario(page, "operator", [], {
    helpRpc: (route, rpc) => route.fulfill({ json: rpc.endsWith("_count_v1") ? 1 : [stage] }),
  });
  let ready = false, confirmed = 0;
  await page.route("**/rpc/portal_staff_results_v1", route =>
    route.fulfill({ json: { rows: ready ? [{ ...joint, unread: !confirmed }] : [] } }));
  await page.route("**/rpc/portal_staff_result_ack_v1", route => {
    expect(route.request().postDataJSON()).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids.operator,
      p_source: "jointDot", p_id: id, p_alert_at: joint.occurredAt });
    confirmed++;
    return route.fulfill({ json: true });
  });
  await page.goto("/?view=notifications");
  const list = page.locator("[data-stage-notification-list]");
  await expect(list.getByRole("article", { name: stage.caseTitle })).toBeVisible();
  const received = list.getByRole("button", { name: "받은 요청", exact: true });
  await received.focus();
  ready = true;
  await page.evaluate(() => window.dispatchEvent(new Event("workflow-dot-assignment-changed")));
  const summary = list.getByRole("region", { name: "새 업무 완료" });
  await expect(page.locator(".admin-notification")).toHaveAttribute("data-stage-sent-count", "1");
  await expect(summary).toHaveCount(0);
  await list.getByRole("button", { name: /^전체/ }).click();
  await received.focus();
  await expect(summary).toContainText("완료자 " + staffName, { timeout: 4000 });
  await expect(summary).toContainText(joint.target);
  await expect(received).toBeFocused();
  await expect(received).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".admin-notification")).toHaveAttribute("data-stage-sent-count", "1");
  const href = "?view=common-staff-duties&dutyCase=" + activeId + "&dutyStep=" + seedStep.key;
  await expect(summary.getByRole("link")).toHaveAttribute("href", href);
  await page.screenshot({ path: testInfo.outputPath("joint-completion-320.png"), fullPage: true });
  await summary.getByRole("button", { name: "보낸 요청 보기" }).press("Enter");
  await expect(summary).toHaveCount(0);
  const card = list.locator("article[data-result=jointDot]");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("공동 담당 점 업무 완료");
  await expect(card).toContainText("완료자 " + staffName);
  await expect(card.getByRole("link", { name: /완료한 단계 보기/ })).toHaveAttribute("href", href);
  await card.getByRole("button", { name: /알림 확인/ }).press("Enter");
  await expect(card.getByRole("button", { name: /알림 확인/ })).toBeDisabled();
  await expect(page.locator(".admin-notification")).not.toHaveAttribute("data-stage-sent-count");
  await expect(list.getByRole("region", { name: "읽은 결과 알림" })).toContainText(joint.target);
  await list.getByRole("button", { name: "확인 완료 0건" }).click();
  await expect(card).toHaveCount(0);
  expect(confirmed).toBe(1);
  expect(commands).toEqual([]);
});

test("일부 알림의 조회 권한이나 응답에 문제가 있어도 다른 점 업무 결과를 표시한다", async ({ page }) => {
  await scenario(page, "operator", [], {
    helpRpc: route => route.fulfill({ status: 403, json: { code: "42501" } }),
  });
  await page.route("**/rpc/portal_staff_results_v1", route => route.fulfill({
    json: { rows: [{ ...answer, id: "invalid", title: "숨길 항목" }, { ...answer, kind: "completion" }] },
  }));
  await page.goto("/?view=notifications");
  const list = page.locator("[data-stage-notification-list]");
  await expect(list.getByRole("alert")).toContainText("일부를 불러오지 못했습니다");
  await expect(list).not.toContainText("숨길 항목");
  await list.getByRole("button", { name: "보낸 요청", exact: true }).click();
  await expect(list.locator("article[data-result=dot]")).toContainText("완료자 " + staffName);
  await expect(page.locator(".admin-notification")).toHaveAttribute("data-stage-sent-count", "1");
});

test("벨 요약의 최근 12건 밖에 있는 미확인 원요청도 재요청과 한 번만 센다", async ({ page }) => {
  const alerts = Array.from({ length: 12 }, (_, index) => ({
    id: "623bf260-093a-4978-b97a-" + String(index).padStart(12, "0"), kind: "request",
    title: "별도 요청 " + index, stepTitle: seedStep.title, occurredAt: answer.occurredAt,
  }));
  await scenario(page, "operator", [], {
    helpAlertsRpc: route => route.fulfill({ json: { count: 13, receivedCount: 13, sentCount: 0, alerts } }),
  });
  const reminder = { source: "stage", id: stage.id, direction: "received", unread: true,
    originalUnread: true, canRemind: false, remindedAt: requestedAt,
    title: stage.caseTitle, stepTitle: seedStep.title, target: "단계 전체", person: staffName };
  await page.route("**/rpc/portal_staff_request_reminders_v1", route => route.fulfill({ json: { rows: [reminder] } }));
  await page.reload();
  const bell = page.locator(".admin-notification");
  await expect(bell).toHaveAccessibleName(/재요청 1건/);
  await expect(bell).toHaveAttribute("data-stage-help-count", "13");
});

for (const variant of ["stage", "dot", "newer"] as const) {
  test("재요청을 먼저 표시하고 중복 없이 해당 협조를 열어 읽음 처리한다 · " + variant, async ({ page }, testInfo) => {
    const source = variant === "newer" ? "stage" : variant;
    await page.setViewportSize({ width: source === "stage" ? 1149 : 320, height: 850 });
    const incoming = { ...stage, alertAt: variant === "newer" ? "2026-12-15T10:00:00.123457Z" : requestedAt };
    const reminder = {
      source, id: source === "stage" ? stage.id : id, direction: "received", canRemind: false, unread: true,
      remindedAt: "2026-12-15T10:00:00.123456Z", title: source === "stage" ? stage.caseTitle : activeTitle,
      stepTitle: seedStep.title, target: source === "stage" ? "단계 전체" : answer.target, person: staffName,
    };
    let available = false, acknowledgements = 0, originals = 0;
    const { commands } = await scenario(page, "operator", [seedCase(false)], {
      helpRpc: (route, rpc) => {
        if (rpc.endsWith("_count_v1")) return route.fulfill({ json: Number(incoming.unread) });
        if (rpc.endsWith("_ack_v1")) {
          expect(route.request().postDataJSON()).toMatchObject({ p_help_id: incoming.id, p_alert_at: requestedAt });
          originals++;
          incoming.unread = false;
          return route.fulfill({ json: true });
        }
        return route.fulfill({ json: rpc === "portal_staff_workflow_help_v1" ? [incoming] : [] });
      },
      dotPlanRpc: route => route.fulfill({ json: { rows: [{
        id, caseId: activeId, dutyId: activeId, caseTitle: activeTitle, stepKey: seedStep.key, stepTitle: seedStep.title,
        dotKey: "check", dotTitle: answer.target, occurrenceOn: null, startOn: null, dueOn: null,
        requesterId: ids.staff, requesterName: staffName, assigneeId: ids.operator, assigneeName: managerName,
        note: answer.note, response: "", done: false, revision: 1, canManage: false, canWork: true,
        metadata: emptyDutyMetadata, files: [], sharedFiles: [],
      }] } }),
    });
    await page.route("**/rpc/portal_staff_results_v1", route => route.fulfill({ json: { rows: [task] } }));
    await page.route("**/rpc/portal_staff_request_reminders_v1", route => route.fulfill({ json: { rows: available ? [
      reminder, { ...reminder, id: activeId, direction: "sent", title: "보낸 재요청 제외" },
      { ...reminder, id: "98000000-0000-4000-8000-000000000099", unread: false, title: "읽은 재요청 제외" },
    ] : [] } }));
    await page.route("**/rpc/portal_staff_request_reminder_ack_v1", route => {
      expect(route.request().postDataJSON()).toEqual({
        p_project_id: ids.project, p_expected_actor_id: ids.operator, p_source: source, p_id: reminder.id, p_alert_at: reminder.remindedAt,
      });
      acknowledgements++;
      reminder.unread = false;
      return route.fulfill({ json: true });
    });
    await page.goto("/?view=notifications");
    const list = page.locator("[data-stage-notification-list]");
    await expect(list.getByRole("article", { name: stage.caseTitle })).toBeVisible();
    available = true;
    await page.evaluate(() => window.dispatchEvent(new Event("staff-results-updated")));
    const popup = page.locator(".stage-help-popup").first();
    await expect(popup).toContainText("재요청 · 우선 처리", {timeout:3500});
    await expect(popup).toContainText("요청자 " + staffName);
    await expect(popup.getByRole("link", {name:"협조 열기"})).toHaveAttribute("href", "?view=common-staff-duties&" +
      (source === "stage" ? "stageHelp=" : "dotAssignment=") + reminder.id);
    const priorities = list.getByRole("region", { name: "재요청", exact: true });
    await expect(list.getByRole("heading").first()).toHaveText("재요청", { timeout: 4000 });
    await expect(priorities.getByRole("link")).toHaveCount(1);
    await expect(priorities).toContainText("요청자 " + staffName);
    await expect(list.getByRole("article", { name: stage.caseTitle })).toHaveCount(source === "stage" ? 0 : 1);
    await expect(page.locator(".admin-notification")).toHaveAttribute("data-stage-help-count", source === "stage" ? "1" : "2");
    await expect(page.locator(".admin-notification")).toHaveAccessibleName(/재요청 1건/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath("reminder-" + variant + ".png"), fullPage: true });
    await list.getByRole("button", { name: "보낸 요청", exact: true }).click();
    const link = priorities.getByRole("link");
    await expect(link).toHaveAttribute("href", "?view=common-staff-duties&" +
      (source === "stage" ? "stageHelp=" : "dotAssignment=") + reminder.id);
    await link.press("Enter");
    const dialog = page.getByRole("dialog", { name: source === "stage" ? "단계 자료 요청" : "점 업무 상세", exact: true });
    await expect(dialog).toContainText(source === "stage" ? stage.note : answer.note);
    expect(acknowledgements).toBe(1);
    expect(originals).toBe(variant === "stage" ? 1 : 0);
    expect(commands).toEqual([]);
  });
}
