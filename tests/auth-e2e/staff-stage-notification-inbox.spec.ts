import { expect, test, type Page } from "@playwright/test";
import { goTo } from "../ui-navigation";
import type { StageHelpRequest } from "../../src/staff-workflow-stage-help-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, scenario, seedStep } from "./staff-workflow-fixture";

function request(number: number, fields: Partial<StageHelpRequest>): StageHelpRequest {
  return {
    id: "623bf260-093a-4978-b97a-" + String(number).padStart(12, "0"),
    caseId: activeId, caseTitle: "합성 알림", stepKey: seedStep.key, stepTitle: "진행 검토",
    senderId: ids.staff, senderName: "합성 교육담당", recipientId: ids.operator, recipientName: "합성 운영담당",
    state: "requested", note: "합성 업무 자료를 확인해 주세요.", response: "", requestedAt: "2026-11-30T01:00:00Z",
    answeredAt: null, resolvedAt: null, resolverName: null, files: [], canAnswer: true, canResolve: false, canOpenCase: false,
    ...fields,
  };
}

async function enterInbox(page: Page, getRows: () => StageHelpRequest[], unavailable = () => false, home = false) {
  await scenario(page, "operator", [], {
    helpAlertsRpc: route => route.fulfill({ json: { count: 2, alerts: [] } }),
    helpRpc: (route, rpc) => {
      if (rpc.endsWith("_command_v1")) throw new Error("Inbox reading must not write to the workflow");
      if (unavailable()) return route.fulfill({ status: 403, json: { code: "42501" } });
      if (rpc === "portal_staff_workflow_help_count_v1") return route.fulfill({ json: 2 });
      const id = route.request().postDataJSON().p_help_id;
      return route.fulfill({ json: id ? getRows().filter(row => row.id === id) : getRows() });
    },
  });
  if (home) {
    await goTo(page, "원장 대시보드");
    const bell = page.locator(".admin-topbar .admin-notification");
    await expect(bell).toHaveAttribute("data-stage-help-count", "2");
    await bell.click();
  } else await page.goto("/?view=notifications&dutyView=personal");
  await expect(page.getByRole("heading", { name: "업무 단계 알림", exact: true })).toBeVisible();
  return page.locator("[data-stage-notification-list]");
}

for (const width of [1366, 390]) test("업무홈 상단 알림에서 답변할 요청을 먼저 확인한다 · " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 780 });
  const pending = request(6, { caseTitle: "합성 행사 명세" });
  const other = request(7, { caseTitle: "합성 교실 배치" });
  const inbox = await enterInbox(page, () => [pending, other], undefined, true);
  const replies = inbox.getByRole("region", { name: "답변할 요청", exact: true });
  await expect(replies.getByRole("article")).toHaveCount(2);
  await expect(replies.getByRole("link", { name: "답변하기 · 합성 행사 명세", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("stage notifications prioritize replies and preserve inbox filters across refresh", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const pending = request(1, { caseTitle: "합성 교구 점검", note: "교구에 부착할 등록표를 확인합니다.", canOpenCase: true });
  const answer = request(2, {
    caseTitle: "합성 회의 일정 정리", state: "answered", note: "회의실 배정을 확인해 주세요.",
    response: "회의실 일정을 확정했습니다.", requestedAt: "2026-12-01T01:00:00Z", answeredAt: "2026-12-01T03:00:00Z",
    senderId: ids.operator, senderName: "합성 운영담당", recipientId: ids.staff, recipientName: "합성 교육담당",
    canAnswer: false, canResolve: true,
  });
  const done = request(3, {
    caseTitle: "합성 분류 자료 마감", state: "resolved", requestedAt: "2026-12-02T01:00:00Z", answeredAt: "2026-12-02T02:00:00Z",
    resolvedAt: "2026-12-02T03:00:00Z", resolverName: "합성 운영담당", canAnswer: false,
  });
  let rows = [pending, done, answer];
  let denied = false;
  const inbox = await enterInbox(page, () => rows, () => denied);
  const card = (title: string) => inbox.getByRole("article").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  const receivedTab = inbox.getByRole("button", { name: "받은 요청", exact: true });
  const sentTab = inbox.getByRole("button", { name: "보낸 요청", exact: true });
  const replies = inbox.getByRole("region", { name: "답변할 요청", exact: true });
  const history = inbox.getByRole("region", { name: "확인한 요청", exact: true });
  await expect(receivedTab).toHaveAttribute("aria-pressed", "true");
  await expect(sentTab).toHaveAttribute("aria-pressed", "false");
  await expect(sentTab.locator(".stage-notification-tab-count")).toHaveText("1");
  await expect(sentTab).toHaveAccessibleDescription("확인할 답변 1건");
  await expect(inbox.getByRole("article")).toHaveCount(2);
  await expect(replies.getByRole("article")).toHaveAccessibleName(pending.caseTitle);
  await expect(history.getByRole("article")).toHaveAccessibleName(done.caseTitle);
  await expect(card(answer.caseTitle)).toHaveCount(0);
  await expect(card(pending.caseTitle).getByText("요청 본문", { exact: true })).toBeVisible();
  await expect(card(pending.caseTitle)).toContainText(pending.note);
  await expect(card(pending.caseTitle).getByText("답변 대기", { exact: true })).toBeVisible();
  await expect(card(pending.caseTitle).getByRole("link", { name: `답변하기 · ${pending.caseTitle}`, exact: true }))
    .toHaveAttribute("href", `?view=common-staff-duties&stageHelp=${pending.id}`);
  await expect(card(pending.caseTitle).getByRole("link", { name: `업무 단계 열기 · ${pending.caseTitle}`, exact: true }))
    .toHaveAttribute("href", `?view=common-staff-duties&dutyCase=${activeId}&dutyStep=${seedStep.key}`);
  await expect(card(done.caseTitle).getByRole("link", { name: `요청 열기 · ${done.caseTitle}`, exact: true })).toBeVisible();
  await expect(history.getByText("요청 본문", { exact: true })).toHaveCount(0);
  await expect(card(done.caseTitle).getByRole("link", { name: `요청 열기 · ${done.caseTitle}` })).toHaveAccessibleDescription(new RegExp(done.senderName));
  await sentTab.click();
  await expect(sentTab).toHaveAttribute("aria-pressed", "true");
  await expect(receivedTab).toHaveAttribute("aria-pressed", "false");
  await expect(inbox.getByRole("region", { name: "확인할 답변", exact: true }).getByRole("article")).toHaveAccessibleName(answer.caseTitle);
  await expect(card(answer.caseTitle).getByText("답변 본문", { exact: true })).toBeVisible();
  await expect(card(answer.caseTitle)).toContainText(answer.response);
  await expect(card(answer.caseTitle).getByRole("link", { name: `답변 확인 · ${answer.caseTitle}`, exact: true })).toBeVisible();
  await expect(card(answer.caseTitle).getByRole("link", { name: /업무 단계 열기|요청한 점 업무 열기/ })).toHaveCount(0);

  await inbox.getByText("검색·필터", { exact: true }).click();
  const direction = inbox.getByRole("combobox", { name: "요청 범위", exact: true });
  const order = inbox.getByRole("combobox", { name: "정렬", exact: true });
  await expect(direction).toHaveValue("sent");
  await direction.selectOption("all");

  const titles = inbox.getByRole("article").getByRole("heading");
  await inbox.getByRole("button", { name: /^처리 필요/ }).click();
  await expect(titles).toHaveCount(2);
  await expect(card(done.caseTitle)).toHaveCount(0);
  await inbox.getByRole("button", { name: /^확인 완료/ }).click();
  await expect(titles).toHaveText([done.caseTitle]);
  await inbox.getByRole("button", { name: /^전체/ }).click();

  await direction.selectOption("sent");
  await expect(titles).toHaveText([answer.caseTitle]);
  await direction.selectOption("all");
  await order.selectOption("newest");
  await expect(titles).toHaveText([done.caseTitle, answer.caseTitle, pending.caseTitle]);
  await order.selectOption("oldest");
  await expect(titles).toHaveText([pending.caseTitle, answer.caseTitle, done.caseTitle]);

  const search = inbox.getByRole("searchbox", { name: "업무·본문 검색", exact: true });
  await search.fill("부착할 등록표");
  await expect(titles).toHaveText([pending.caseTitle]);
  const updated = { ...pending, note: "교구에 부착할 등록표와 수정한 분류표를 확인합니다." };
  rows = [updated, done, answer];
  await inbox.getByRole("button", { name: "새로고침", exact: true }).click();
  await expect(card(pending.caseTitle)).toContainText(updated.note);
  await expect(search).toHaveValue("부착할 등록표");
  await expect(titles).toHaveText([pending.caseTitle]);
  await inbox.getByRole("button", { name: "필터 초기화", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(receivedTab).toHaveAttribute("aria-pressed", "true");
  await expect(titles).toHaveText([pending.caseTitle, done.caseTitle]);

  await search.fill("등록표");
  await expect(titles).toHaveText([pending.caseTitle]);
  denied = true;
  await inbox.getByRole("button", { name: "새로고침", exact: true }).click();
  await expect(inbox.getByRole("alert")).toBeVisible();
  await expect(inbox.getByRole("article")).toHaveCount(0);
  await expect(search).toBeHidden();
  await expect(inbox).not.toContainText(updated.note);
});

test("a narrow notification inbox exposes only available actions and opens the request by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const lastLine = "마지막으로 목차의 페이지 번호를 확인합니다.";
  const incoming = request(4, {
    caseTitle: "합성 안내 자료 검토", canAnswer: false, canOpenCase: false,
    note: ["안내 자료의 표지를 확인합니다.", "첨부 자료 순서를 맞춥니다.", "제목의 글자 크기를 비교합니다.", lastLine].join("\n"),
  });
  const inbox = await enterInbox(page, () => [incoming]);
  const card = inbox.getByRole("article");
  await expect(card.getByRole("heading", { name: incoming.caseTitle })).toBeVisible();
  await expect(inbox.getByRole("region", { name: "진행 중인 요청", exact: true }).getByRole("article")).toHaveAccessibleName(incoming.caseTitle);
  await expect(inbox.getByRole("region", { name: "답변할 요청", exact: true })).toHaveCount(0);
  await expect(card.getByText("요청 본문", { exact: true })).toBeVisible();
  await expect(card.getByRole("link", { name: /답변하기|업무 단계 열기|요청한 점 업무 열기/ })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "팝업 알림", exact: true })).toBeChecked();
  const expand = card.locator("summary").filter({ hasText: "요청 본문 펼치기" });
  await expect(card.getByText(lastLine)).toBeHidden();
  await expand.focus();
  await page.keyboard.press("Enter");
  await expect(card.getByText(lastLine)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  const open = card.getByRole("link", { name: `요청 열기 · ${incoming.caseTitle}`, exact: true });
  await expect(card).not.toHaveAttribute("data-attention", "true");
  await expect(open).not.toHaveAttribute("data-received-request", "true");
  await open.focus();
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`stageHelp=${incoming.id}`));
  const detail = page.getByRole("dialog", { name: "단계 자료 요청" });
  await expect(detail).toContainText(incoming.note);
  await expect(detail.getByRole("textbox", { name: "답변 내용", exact: true })).toHaveCount(0);
});

test("notifications and the calendar mailbox distinguish several recipients of the same stage request", async ({ page }) => {
  const answered = request(5, {
    senderId: ids.operator, senderName: "합성 운영담당", recipientId: ids.staff, recipientName: "합성 교육담당",
    state: "answered", response: "첫 번째 담당자의 답변입니다.", answeredAt: "2026-12-02T01:00:00Z",
    canAnswer: false, canResolve: true,
  });
  const waiting = request(6, {
    senderId: ids.operator, senderName: "합성 운영담당", recipientId: ids.applicant, recipientName: "합성 지원담당",
    canAnswer: false,
  });
  const inbox = await enterInbox(page, () => [waiting, answered]);
  await inbox.getByRole("button", { name: "보낸 요청", exact: true }).click();
  const answerCard = inbox.getByRole("article").filter({ hasText: answered.recipientName });
  const waitingCard = inbox.getByRole("article").filter({ hasText: waiting.recipientName });
  const answerLink = answerCard.getByRole("link", { name: `답변 확인 · ${answered.caseTitle}`, exact: true });
  const waitingLink = waitingCard.getByRole("link", { name: `요청 열기 · ${waiting.caseTitle}`, exact: true });
  await expect(answerLink).toHaveAttribute("href", `?view=common-staff-duties&stageHelp=${answered.id}`);
  await expect(waitingLink).toHaveAttribute("href", `?view=common-staff-duties&stageHelp=${waiting.id}`);
  await expect(answerLink).toHaveAccessibleDescription(new RegExp(answered.recipientName));
  await expect(answerCard).toHaveAttribute("data-attention", "true");
  await expect(waitingCard).not.toHaveAttribute("data-attention", "true");

  await page.goto("/?view=common-staff-duties&stageInbox=1");
  const mailbox = page.getByRole("group", { name: "협조함", exact: true });
  await mailbox.getByRole("button", { name: "보낸 요청", exact: true }).click();
  const answeredRow = mailbox.locator('[data-inbox-stage-help="' + answered.id + '"]');
  const waitingRow = mailbox.locator('[data-inbox-stage-help="' + waiting.id + '"]');
  await expect(answeredRow).toContainText(answered.recipientName);
  await expect(waitingRow).toContainText(waiting.recipientName);
  const answerButton = answeredRow.getByRole("button", { name: new RegExp(answered.caseTitle) });
  const waitingButton = waitingRow.getByRole("button", { name: new RegExp(waiting.caseTitle) });
  await expect(mailbox.locator("[data-attention]")).toHaveCount(1);
  await expect(answerButton).toHaveAttribute("data-attention", "true");
  await expect(waitingButton).not.toHaveAttribute("data-attention", "true");

  const selected = page.getByRole("region", { name: "협조 요청 상세", exact: true });
  const detail = page.getByRole("dialog", { name: "단계 자료 요청", exact: true });
  await answerButton.click();
  await expect(selected).toContainText(answered.response);
  await selected.getByRole("button", { name: "답변 확인", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`stageHelp=${answered.id}`));
  await expect(detail).toContainText(answered.response);
  await expect(detail.getByRole("button", { name: "확인 완료", exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "닫기", exact: true }).click();

  await waitingButton.click();
  await expect(selected).toContainText(waiting.recipientName);
  await expect(selected).not.toContainText(answered.response);
  await selected.getByRole("button", { name: "요청 열기", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`stageHelp=${waiting.id}`));
  await expect(detail).toContainText(waiting.recipientName);
  await expect(detail).not.toContainText(answered.response);
  await expect(detail.getByRole("button", { name: "확인 완료", exact: true })).toHaveCount(0);
});
