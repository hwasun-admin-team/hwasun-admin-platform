import { test, expect, type Page } from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { dotAssignmentHref } from "../../src/workflow-dot-assignment-events";
import type { DotMessage, InboxReceipt, WorkInboxPage } from "../../src/work-receipts";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, scenario, seedStep, staffName } from "./staff-workflow-fixture";

const now = "2026-12-23T03:00:00Z";
const day = "2026-12-23";
const title = "학기 말 교실별 준비물 점검";
const otherTitle = "동료에게 요청한 인원 확인";

async function setup(page: Page, width: number, dueAt?: string, kind: "dot" | "shared" | "stage" = "dot") {
  await page.setViewportSize({ width, height: 909 });
  await page.clock.setFixedTime(new Date(now));
  const row: InboxReceipt = {
    id: "a4100000-0000-4000-8000-000000000001", kind, date: kind === "dot" ? day : null, daily: kind === "dot",
    title, parentTitle: "겨울 학기 준비", stageName: seedStep.title, startDate: day, dueDate: day, dueAt,
    requesterId: ids.operator, requesterName: managerName, recipientId: ids.staff, recipientName: staffName,
    requestPreview: "각 교실에 비치된 준비물을 점검하고 부족한 수량을 알려 주세요.",
    ...(kind==="shared"?{section:"교육 운영",requestBody:"비품 수량 확인\n부족한 수량 기록\n물품대장에 반영"}:{}),
    revision: 0, turnAt: "2026-12-22T01:00:00Z", seenAt: null, decision: null, decidedAt: null,
    remindAt: null, done: false, canRespond: true, canNudge: false, canDefer: true, canMessage: true,
    canViewThread: true, canExtend: false, canHandoff: false, alert: dueAt?"overdue":"nudge", alertAt: now,
  };
  // A second alert in the same list is visible to the requester, but only the colleague can answer it.
  const other: InboxReceipt = {
    ...row, id: "a4100000-0000-4000-8000-000000000002", title: otherTitle,
    requesterId: ids.staff, requesterName: staffName, recipientId: ids.operator, recipientName: managerName,
    requestPreview: "신청 인원을 확인해 주세요.", canRespond: false, canDefer: false, alert: "changed",
    seenAt: "2026-12-23T02:00:00Z", decision: "planning", decidedAt: now, revision: 1,
  };
  const plan = {
    id: row.id, caseId: activeId, dutyId: activeId, caseTitle: row.parentTitle,
    stepKey: seedStep.key, stepTitle: row.stageName, dotKey: "inspect", dotTitle: title, daily: true,
    occurrenceOn: day, startOn: day, dueOn: day, requesterId: ids.operator, requesterName: managerName,
    assigneeId: ids.staff, assigneeName: staffName, note: row.requestPreview, response: "", revision: 1,
    done: false, completedAt: null, canManage: false, canWork: true, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
  };
  await scenario(page, "staff", [], {
    dotPlanRpc: async route => {
      const planId = route.request().postDataJSON().p_plan_id;
      await route.fulfill({ json: { rows: !planId || planId === row.id ? [plan] : [] } });
    },
  });
  const events: string[] = [];
  const messages: DotMessage[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_work_receipts_v1", async route => {
    const { p_actor_id, p_project_id, p_command: command } = route.request().postDataJSON();
    expect([p_actor_id, p_project_id]).toEqual([ids.staff, ids.project]);
    if (command.op === "inbox") {
      const inbox: WorkInboxPage = { rows: row.recipientId === ids.staff ? [row] : [], fromDate: day, toDate: day, nextDate: null };
      return route.fulfill({ json: inbox });
    }
    if (command.op === "thread") return route.fulfill({ json: { messages } });
    if (command.op !== "list") {
      expect(command).toMatchObject({
        kind: row.kind, id: row.id, date: row.date, recipientId: row.recipientId,
        expectedRevision: row.revision, expectedTurnAt: row.turnAt,
      });
      if (command.op === "beginDifficulty") {
        row.difficultyAt = "2026-12-23T06:00:00Z";
        row.alert = row.alertAt = row.remindAt = null;
        events.push(command.op);
        return route.fulfill({ json: { rows: [row, other] } });
      }
      if (command.op === "message") {
        const mine = row.recipientId === ids.staff;
        messages.push({ topic: command.topic, body: command.body, id: command.messageId,
          authorId: ids.staff, authorName: staffName, sentAt: now, kind: mine ? "question" : "reply" });
        row.lastMessageAt = now;
        if (mine) {
          row.decision = command.topic;
          row.seenAt ??= now;
          row.decidedAt = now;
          row.difficultyAt = null;
          row.revision++;
        }
        events.push(command.topic);
        return route.fulfill({ json: { rows: [row, other] } });
      }
      expect(command.op).toBe("respond");
      events.push(command.decision ?? command.delay ?? "seen");
      row.revision++;
      row.seenAt ??= now;
      row.decision = command.decision ?? null;
      row.decidedAt = row.decision ? now : null;
      if (row.decision === "planning" || row.decision === "priority") {
        expect(Date.parse(command.revisitAt)).toBeGreaterThan(Date.parse(now));
        row.remindAt = command.revisitAt;
      } else {
        expect(command).not.toHaveProperty("revisitAt");
        row.remindAt = row.decision ? null : "2026-12-23T06:00:00Z";
      }
      // The work survives the notification. Acknowledgement immediately removes the alert from the RPC.
      row.alert = null;
      row.alertAt = null;
    }
    return route.fulfill({ json: { rows: [row, other] } });
  });
  // This staff role opens notifications through the calendar bell.
  await page.goto("/?view=common-staff-duties");
  await page.locator("a.workflow-scope-notification").click();
  const tasks = page.locator(".work-alerts article.wa-task");
  const card = tasks.filter({ hasText: title });
  const sibling = tasks.filter({ hasText: otherTitle });
  const panel = card.locator(".wr-panel");
  const shelf = page.locator(".my-work-shelf [data-item]").filter({ hasText: title });
  return { row, events, card, sibling, panel, shelf, messages };
}

for (const width of [1149, 320]) {
  test(`알림 카드에서 수신 확인과 응답 변경 후 목록에서 같은 회차를 다시 연다 · ${width}px`, async ({ page }) => {
    const { row, events, card, sibling, panel, shelf } = await setup(page, width);
    const fan = panel.locator(".wr-fan");
    await expect(fan).toBeVisible();
    await expect(sibling).toBeVisible();
    await expect(card.locator(".wa-request p")).toBeHidden();
    await card.locator(".wa-request summary").press("Enter");
    await expect(card.locator(".wa-request p")).toHaveText(row.requestPreview!);
    await card.locator(".wa-request summary").press("Enter");
    expect(events).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("recipient-" + width + ".png"), animations: "disabled" });
    await expect(sibling.locator(".wr-picker, .wr-buttons")).toHaveCount(0);
    await expect(card.getByRole("link", { name: "업무 상세" })).toHaveAttribute("href", dotAssignmentHref(row.id));
    const bounds = await fan.boundingBox();
    await expect(panel.locator(".wr-guide, .wr-switch")).toHaveCount(0);
    await expect(fan).toHaveAttribute("data-guide", "inner");
    await expect(fan.locator(".wr-select-note")).toHaveText("선택");
    await expect(fan.locator(".wr-hub circle")).toHaveCSS("stroke", "rgb(223, 118, 29)");
    expect((await panel.boundingBox())!.height).toBeLessThanOrEqual(181);
    expect(bounds!.width).toBeGreaterThanOrEqual(width === 320 ? 220 : 255);
    expect(bounds!.width).toBeLessThanOrEqual(270);
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    expect(await card.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

    const timing = page.locator("dialog.wr-dialog");
    const button = (name: string) => panel.getByRole("button", { name, exact: true });
    await button("봤어요").press("Enter");
    await expect(timing).toBeVisible();
    expect(row.alert).toBeNull();
    await timing.getByRole("button", { name: "3시간 뒤" }).click();
    await expect(panel).toContainText("다시 알림");
    await expect(fan).toHaveCount(0);
    await button("결정하기").click();
    await expect(fan).toBeVisible();
    await expect(timing).toHaveCount(0);
    await button("고민 중").press("Enter");
    await expect(fan).toHaveAttribute("data-guide", "outer");
    await expect(fan.locator(".wr-leaf .wr-slice").first()).toHaveCSS("stroke", "rgb(223, 118, 29)");
    await fan.screenshot({ path: test.info().outputPath("thinking-" + width + ".png"), animations: "disabled" });
    await button("일정 계획 중").press("Enter");
    await expect(timing.getByRole("button", { name: "3시간 뒤" })).toHaveAttribute("aria-pressed", "true");
    await timing.getByRole("button", { name: "응답 보내기" }).click();
    await expect(panel.locator(".wr-state")).toHaveText("일정 계획 중");
    await expect(panel).toContainText("15:00");
    expect(row.remindAt).toEqual("2026-12-23T06:00:00.000Z");
    await expect(fan).toHaveCount(0);
    await button("응답 변경").click();
    await expect(fan).toBeVisible();
    await expect(timing).toHaveCount(0);
    await button("진행").press("Enter");
    await button("이미 진행 중").press("Enter");
    await expect(panel.locator(".wr-state")).toHaveText("이미 진행 중");
    await expect(card).toHaveAttribute("data-working", "true");
    const totals=page.locator(".wa-board h2");
    await expect(totals).toContainText("새 알림 1건");
    await expect(totals).toContainText("이어서 처리 1건");
    await expect(card).toHaveCSS("border-left-color", "rgb(220, 115, 28)");
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("working-" + width + ".png") });
    await expect(panel.locator(".wr-picker")).toHaveCount(0);
    await expect(panel).not.toContainText("다시 알림");
    await expect(sibling.locator(".wr-picker, .wr-buttons")).toHaveCount(0);
    expect(events).toEqual(["seen", "3h", "planning", "working"]);
    await card.getByRole("button", { name: "알림만 닫기" }).click();
    await expect(card).toHaveCount(0);
    await expect(shelf).toContainText("이미 진행 중");
    await page.reload();
    await page.locator("a.workflow-scope-notification").click();
    await expect(shelf).toContainText("이미 진행 중");
    await expect(card).toHaveCount(0);
    await shelf.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("shelf-" + width + ".png") });
    await expect(shelf.getByRole("link")).toHaveAttribute("href", dotAssignmentHref(row.id));
    await shelf.getByRole("link").click();
    await expect(page.locator(".workflow-dot-detail .wr-panel .wr-state")).toHaveText("이미 진행 중");
    expect(row).toMatchObject({ date: day, revision: 4, decision: "working", done: false, remindAt: null });
    expect(events).toHaveLength(4);
  });
}

test("알림에서 확인 직후 바로 선택하고 접어도 확인 기록은 유지된다", async ({ page }) => {
  const { panel, events } = await setup(page, 320);
  await panel.getByRole("button", { name: "봤어요", exact: true }).click();
  await page.locator("dialog.wr-dialog").getByRole("button", { name: "지금 선택" }).click();
  await expect(page.locator("dialog.wr-dialog")).toHaveCount(0);
  const fan = panel.locator(".wr-fan");
  await expect(fan).toBeVisible();
  await expect(panel.getByRole("button", { name: "진행", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(fan).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "결정하기" })).toBeFocused();
  expect(events).toEqual(["seen"]);
  await panel.getByRole("button", { name: "결정하기" }).click();
  await fan.getByRole("button", { name: "지금 할래요" }).press("Enter");
  await expect(panel.locator(".wr-state")).toHaveText("지금 할래요");
  expect(events).toEqual(["seen", "start"]);
});

test("우선순위 조율 알림은 저장 전 취소하고 한국 시각으로 직접 지정하거나 변경할 수 있다", async ({ page }) => {
  const { panel, events, row } = await setup(page, 320, "2026-12-23T03:20:00Z");
  await expect(page.locator(".wa-caption").first()).toContainText("마감 30분 이내");
  await expect(page.locator(".wa-next").first()).toContainText("해당 업무 완료");
  const fan = panel.locator(".wr-fan");
  const editor = page.getByRole("dialog", { name: "다시 확인할 시간" });
  const time = editor.getByLabel("직접 입력 · 한국 시간");
  const choose = fan.getByRole("button", { name: "우선순위 조율 중" });
  await fan.getByRole("button", { name: "고민 중" }).press("Enter");
  await choose.press("Enter");
  await expect(time).toHaveValue("2026-12-23T12:10");
  await editor.getByRole("button", { name: "응답창 닫기" }).click();
  expect(events).toEqual([]);
  await choose.press("Enter");
  const send = editor.getByRole("button", { name: "응답 보내기" });
  await time.fill("2026-12-23T12:00");
  await expect(send).toBeDisabled();
  await time.fill("2026-12-23T12:17");
  await page.screenshot({ path: test.info().outputPath("revisit-320.png"), animations: "disabled" });
  expect(await editor.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await send.click();
  await expect(panel).toContainText("12:17");
  expect(row.remindAt).toBe("2026-12-23T03:17:00.000Z");
  await panel.getByRole("button", { name: "알림 변경" }).click();
  await expect(time).toHaveValue("2026-12-23T12:17");
  await editor.getByRole("button", { name: "내일 오전 9시" }).click();
  await expect(time).toHaveValue("2026-12-24T09:00");
  await expect(editor).toContainText("마감 이후");
  await editor.getByRole("button", { name: "변경 저장" }).click();
  await expect(panel).toContainText("09:00");
  expect(row.remindAt).toBe("2026-12-24T00:00:00.000Z");
  expect(events).toEqual(["priority", "priority"]);
});

test("마감이 지나면 빠른 확인을 권하고 긴 알림도 직접 고를 수 있다", async ({ page }) => {
  const { panel, row } = await setup(page, 1149, "2026-12-23T02:30:00Z");
  await expect(page.locator(".wa-caption").first()).toContainText("마감 시간 지남");
  await panel.getByRole("button", { name: "고민 중" }).press("Enter");
  await panel.getByRole("button", { name: "일정 계획 중" }).press("Enter");
  const editor = page.getByRole("dialog", { name: "다시 확인할 시간" });
  await expect(editor).toContainText("마감이 지났어요");
  await expect(editor.getByLabel("직접 입력 · 한국 시간")).toHaveValue("2026-12-23T12:15");
  await editor.getByRole("button", { name: "30분 뒤" }).click();
  await editor.getByRole("button", { name: "응답 보내기" }).click();
  await expect(panel).toContainText("12:30");
  expect(row.remindAt).toBe("2026-12-23T03:30:00.000Z");
});

for (const kind of ["shared", "stage"] as const) {
  test(`${kind}의 어려움은 질문·일정·인계로 연결되고 요청자에게 담당자의 응답 버튼이 보이지 않는다`, async ({ page }) => {
    const { row, panel, card, events, messages } = await setup(page, 320, undefined, kind);
    if(kind==="shared"){
      await expect(card.locator(".wa-facts")).toContainText("교육 운영");
      await card.locator(".wa-request summary").click();
      await expect(card.locator(".wa-request p")).toHaveText(row.requestBody!);
      await card.locator(".wa-request summary").click();
    }
    const choice = (name: string) => panel.getByRole("button", { name, exact: true });
    await choice("어려움").press("Enter");
    await expect(choice("보류")).toHaveCount(0);
    await expect(choice("질문 하기")).toBeEnabled();
    await expect(choice("일정 변경")).toBeEnabled();
    await expect(choice("업무 인계")).toBeEnabled();
    await expect.poll(() => events.slice()).toEqual(["beginDifficulty"]);
    expect(row.seenAt).toBeNull();
    await panel.screenshot({ path: test.info().outputPath(kind + "-difficulty.png"), animations: "disabled" });
    await choice("질문 하기").press("Enter");
    const question = page.getByRole("dialog", { name: "질문 하기" });
    await question.getByLabel("요청자에게 질문").fill("몇 개를 준비하면 될까요?");
    await question.getByRole("button", { name: "질문 보내기" }).click();
    await expect(panel.locator(".wr-state")).toHaveText("질문 보냄");
    await choice("응답 변경").click();
    await expect(choice("재질문")).toBeEnabled();
    const schedule = kind === "stage";
    await choice(schedule ? "일정 변경" : "업무 인계").press("Enter");
    const proposal = page.getByRole("dialog", { name: schedule ? "일정 변경 제안" : "업무 인계 제안" });
    await proposal.getByLabel(schedule ? "희망 마감일" : "인계 희망 동료 이름").fill(schedule ? "2026-12-24" : "합성 동료");
    await proposal.getByLabel("제안 사유").fill("같은 시간에 수업이 예정되어 있습니다.");
    await proposal.getByRole("button", { name: "제안 보내기" }).click();
    await expect(panel.locator(".wr-state")).toHaveText(schedule ? "일정 변경 제안" : "인계 제안");
    expect(row).toMatchObject({ recipientId: ids.staff, dueDate: day, done: false });
    expect(messages).toHaveLength(2);
    expect(events).toEqual(["beginDifficulty", "question", "beginDifficulty", schedule ? "extend" : "transfer"]);

    // Switch the viewer's role for the next synthetic assignment without reusing their private response actions.
    Object.assign(row, { recipientId: ids.operator, recipientName: managerName, requesterId: ids.staff, requesterName: staffName,
      canRespond: false, alert: "changed", alertAt: now, turnAt: now });
    await page.goto("/?view=common-staff-duties");
    await page.locator("a.workflow-scope-notification").click();
    await expect(card).toBeVisible();
    await expect(panel.locator(".wr-picker, .wr-buttons")).toHaveCount(0);
    await expect(card.getByRole("button", { name: /답변하기/ })).toBeVisible();
    await card.getByRole("button", { name: /답변하기/ }).click();
    const reply=page.getByRole("dialog",{name:"담당자에게 답변"});
    await reply.getByLabel("협조 담당자에게 답변").fill("일정을 확인하고 알려드리겠습니다.");
    await reply.getByRole("button",{name:"답변 보내기"}).click();
    await expect(reply).toHaveCount(0);
    expect(messages.at(-1)).toMatchObject({kind:"reply",body:"일정을 확인하고 알려드리겠습니다."});
    expect(messages.at(-1)?.topic).toBeUndefined();
  });
}
