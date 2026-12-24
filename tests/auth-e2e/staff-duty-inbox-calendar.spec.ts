import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { WorkflowHandoff } from "../../src/staff-workflow-flow";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, openArchiveInbox, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const day = seoulToday(), due = dutyDateAdd(day, 4), later = dutyDateAdd(due, 7);
const dotId = "98000000-0000-4000-8000-000000000090";
const noDateId = "98000000-0000-4000-8000-000000000091";
const handoffId = "98000000-0000-4000-8000-000000000092";
const privateId = "98000000-0000-4000-8000-000000000093";
const stageHelpId = "98000000-0000-4000-8000-000000000094";

for (const width of [390, 1109]) {
  test(`calendar cooperation preserves private follow-up and handoffs stay in the archive at ${width}px`, async ({ page }) => {
    test.setTimeout(80_000);
    await page.setViewportSize({ width, height: 901 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const work = { ...seedCase(false), dueOn: due };
    const dot = { id: dotId, caseId: activeId, dutyId: activeId, caseTitle: work.title, stepKey: seedStep.key,
      stepTitle: seedStep.title, dotKey: "assigned", dotTitle: "합성 기한 있는 협조", occurrenceOn: null, startOn: day,
      dueOn: due, requesterId: ids.operator, requesterName: managerName, assigneeId: ids.staff, assigneeName: staffName,
      note: "합성 요청 내용", response: "", done: false, revision: 1, canManage: false, canWork: true,
      metadata: emptyDutyMetadata, files: [], sharedFiles: [] };
    const undated = { ...dot, id: noDateId, dotKey: "undated", dotTitle: "합성 날짜 없는 협조", startOn: null, dueOn: null };
    const handoff: WorkflowHandoff = { id: handoffId, caseId: activeId, caseTitle: work.title, stepKey: seedStep.key,
      stepTitle: seedStep.title, senderId: ids.operator, senderName: managerName, recipientId: ids.staff,
      recipientName: staffName, note: "비공개 원본 대신 전달한 내용", state: "sent", sentAt: recordedAt, respondedAt: null,
      responseNote: "", files: [] };
    const privateHandoff = { ...handoff, id: privateId, caseId: privateId, caseTitle: "다른 직원의 원본" };
    const stageHelp = {
      id: stageHelpId, caseId: privateId, caseTitle: "합성 자료 요청", stepKey: seedStep.key, stepTitle: seedStep.title,
      dotKey: null, dotTitle: null, senderId: ids.operator, senderName: managerName, recipientId: ids.staff,
      recipientName: staffName, note: "합성 증빙 원본을 부탁드립니다.", response: "", material: "", state: "requested",
      requestedAt: recordedAt, answeredAt: null, resolvedAt: null, resolverName: null,
      files: [], canAnswer: true, canResolve: false, canOpenCase: false,
    };
    let assigned = true;
    await scenario(page, "staff", [work], {
      dotPlanRpc: async (route, rpc) => {
        expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
        const args = route.request().postDataJSON();
        const plans = assigned ? [dot, undated] : [undated];
        return route.fulfill({ json: { rows: args.p_plan_id ? plans.filter(p => p.id === args.p_plan_id) : plans } });
      },
      helpRpc: (route, rpc) => route.fulfill({
        json: rpc.endsWith("_count_v1") ? 1 : rpc.endsWith("_messages_v1") || rpc.endsWith("_history_v1") ? [] : [stageHelp],
      }),
      flowRpc: async (route, rpc) => {
        const args = route.request().postDataJSON();
        if (rpc.endsWith("command_v1")) {
          expect(args.p_command).toMatchObject({ op: "accept", handoffId: privateId });
          privateHandoff.state = "accepted";
          privateHandoff.respondedAt = recordedAt;
          return route.fulfill({ json: { id: privateId } });
        }
        return route.fulfill({ json: { links: [], recipients: [], handoffs: [handoff, privateHandoff]
          .filter(h => args.p_case_id == null || args.p_case_id === h.caseId) } });
      },
    });

    const pending = page.getByRole("button", { name: /미완료 \d+건$/ });
    await expect(pending).toBeEnabled();
    await pending.press("Enter");
    const agenda = page.locator(".shared-duty-calendar-agenda");
    await expect(agenda.getByRole("heading").first()).toBeFocused();
    const filter = agenda.getByRole("button", { name: "미완료만 보기", exact: true });
    await expect(filter).toHaveAttribute("aria-pressed", "true");
    await filter.click();
    await expect(agenda.getByRole("button", { name: "미완료만 보기" })).not.toHaveAttribute("aria-pressed", "true");
    const mailbox = page.getByRole("group", { name: "협조함", exact: true });
    const requestDetail = page.getByRole("region", { name: "협조 요청 상세", exact: true });
    const openMailbox = async () => {
      const summary = mailbox.locator(":scope > summary");
      await expect(summary).toBeVisible();
      if (await mailbox.getAttribute("open") === null) await summary.click();
      await expect(mailbox).toHaveAttribute("open", "");
    };

    await expect(page.locator("[data-inbox-handoff]")).toHaveCount(0);

    await openMailbox();
    if (width === 1109) {
      const board = await page.locator(".shared-duty-calendar-board").boundingBox();
      const box = await mailbox.boundingBox();
      expect(board).not.toBeNull();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(board!.x + board!.width - 1);
    }
    const inbox = mailbox.locator('[data-inbox-dot="' + dotId + '"]');
    const material = mailbox.locator('[data-inbox-stage-help="' + stageHelpId + '"]');
    await expect(material).toContainText(stageHelp.caseTitle);
    await expect(inbox).toContainText(dot.dotTitle);
    await expect(mailbox).not.toContainText(stageHelp.note);
    await expect(mailbox).not.toContainText(dot.note);
    await material.getByRole("button", { name: new RegExp(stageHelp.caseTitle) }).click();
    await expect(requestDetail.getByRole("heading", { name: new RegExp(stageHelp.caseTitle) })).toBeVisible();
    await expect(requestDetail.getByRole("heading", { name: "요청 내용", level: 4, exact: true })).toBeVisible();
    await expect(requestDetail).toContainText(stageHelp.note);
    await expect(page.locator('[data-inbox-highlight][data-inbox-identity="duty:' + privateId + '"]')).toHaveCount(0);
    await requestDetail.getByRole("button", { name: "답변하기", exact: true }).click();
    const stageDialog = page.getByRole("dialog", { name: "단계 자료 요청", exact: true });
    await expect(stageDialog).toContainText(stageHelp.note);
    await expect(stageDialog.locator('a[href*="dutyCase="]')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp("stageHelp=" + stageHelpId));
    if (width === 390) {
      await page.goBack();
      await expect(stageDialog).toHaveCount(0);
      await expect(page).not.toHaveURL(/stageHelp=/);
      await requestDetail.getByRole("button", { name: "답변하기", exact: true }).click();
      await expect(stageDialog).toContainText(stageHelp.note);
    }
    await stageDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(stageDialog).toHaveCount(0);
    await inbox.getByRole("button", { name: dot.dotTitle, exact: true }).click();
    await expect(page.locator('[data-inbox-highlight][data-inbox-day="' + due + '"][data-inbox-identity="dot:' + dotId + '"]')).toBeFocused();
    const bubble = page.getByRole("group", { name: "협조 요청 미리보기" });
    await expect(bubble).toContainText(dot.note);
    await expect(page.locator("[data-inbox-highlight]")).toHaveCSS("outline-color", "rgb(230, 106, 9)");
    await page.keyboard.press("Tab");
    await expect(bubble.getByRole("button", { name: "요청 열기" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(bubble).toHaveCount(0);
    await expect(requestDetail.getByRole("heading", { name: dot.dotTitle, exact: true })).toBeVisible();
    await expect(requestDetail.getByRole("heading", { name: "요청 내용", level: 4, exact: true })).toBeVisible();
    await expect(requestDetail).toContainText(dot.note);
    await requestDetail.getByRole("button", { name: "내 후속일 지정" }).click();
    await requestDetail.getByLabel("내 후속일", { exact: true }).fill(later);
    await requestDetail.getByRole("button", { name: "후속일 저장" }).click();
    await expect(page).not.toHaveURL(/stageHelp=/);
    await page.reload();
    await openMailbox();
    await expect(stageDialog).toHaveCount(0);
    await inbox.getByRole("button", { name: dot.dotTitle, exact: true }).click();
    await requestDetail.getByRole("button", { name: "내 후속일 " + later, exact: true }).click();
    const reminder = page.getByRole("region", { name: "내 협조 후속 일정" });
    await expect(reminder.getByRole("button", { name: dot.dotTitle })).toBeFocused();
    await expect(requestDetail.locator("time")).toHaveAttribute("datetime", due);
    const noDateRow = mailbox.locator('[data-inbox-dot="' + noDateId + '"]');
    await noDateRow.getByRole("button", { name: undated.dotTitle, exact: true }).click();
    await expect(requestDetail.getByRole("heading", { name: undated.dotTitle, exact: true })).toBeVisible();
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key.includes(":personal-dot-followup:")) throw new DOMException("Quota exceeded", "QuotaExceededError");
        return set.call(this, key, value);
      };
    });
    await requestDetail.getByRole("button", { name: "내 후속일 지정" }).click();
    await requestDetail.getByLabel("내 후속일", { exact: true }).fill(later);
    await requestDetail.getByRole("button", { name: "후속일 저장" }).click();
    await expect(requestDetail.getByRole("status")).toContainText("후속 날짜를 저장하지 못했습니다");
    await requestDetail.getByRole("button", { name: "취소", exact: true }).click();
    await requestDetail.getByRole("button", { name: "요청 열기", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "점 업무 상세", exact: true });
    await expect(dialog.getByText(undated.note, { exact: true })).toBeVisible();
    assigned = false;
    await page.reload();
    await expect(page.getByRole("region", { name: "업무 캘린더" })).toBeVisible();
    await openMailbox();
    await expect(noDateRow).toBeVisible();
    await expect(inbox).toHaveCount(0);
    await expect(reminder).toHaveCount(0);
    await expect(page.locator("[data-inbox-reminder]")).toHaveCount(0);
    const handoffs = await openArchiveInbox(page);
    const source = handoffs.locator('[data-inbox-handoff="' + handoffId + '"]');
    await source.getByRole("button", { name: work.title, exact: true }).click();
    await expect(source.locator("[data-inbox-source] > summary")).toBeFocused();
    await expect(source.getByRole("button", { name: "원래 단계 열기" })).toBeVisible();
    const restricted = handoffs.locator('[data-inbox-handoff="' + privateId + '"]');
    await restricted.getByRole("button", { name: privateHandoff.caseTitle, exact: true }).click();
    await expect(restricted.getByText(privateHandoff.note, { exact: true })).toBeVisible();
    await expect(restricted.getByRole("button", { name: "원래 단계 열기" })).toHaveCount(0);
    await restricted.getByRole("button", { name: "접수", exact: true }).click();
    await expect(restricted.locator(".workflow-inbox-state")).toHaveText("접수 완료");
  });
}

test("a received DOT keeps submission and direct completion separate and protects unsent work", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 901 });
  await page.clock.setFixedTime(new Date(day + "T20:00:00+09:00"));
  const work = { ...seedCase(false), dueOn: due };
  const dot = { id: dotId, caseId: activeId, dutyId: activeId, caseTitle: work.title, stepKey: seedStep.key,
    stepTitle: seedStep.title, dotKey: "assigned", dotTitle: "합성 배정 업무", occurrenceOn: null, startOn: day, dueOn: due,
    requesterId: ids.operator, requesterName: managerName, assigneeId: ids.staff, assigneeName: staffName,
    note: "합성 요청", response: "", done: false, revision: 1, canManage: false, canWork: true,
    completedAt: null as string | null,
    metadata: emptyDutyMetadata, files: [], sharedFiles: [] };
  const history = [1, 2, 3].map(index => ({
    id: "98000000-0000-4000-8000-00000000010" + index, caseId: activeId, caseTitle: "합성 회신 " + index,
    stepKey: seedStep.key, stepTitle: seedStep.title, senderId: ids.operator, senderName: managerName,
    recipientId: ids.staff, recipientName: staffName, response: "제출 완료", state: "resolved", note: "",
    requestedAt: recordedAt, answeredAt: recordedAt, resolverName: managerName,
    resolvedAt: [dutyDateAdd(day, -1) + "T23:59:59+09:00", day + "T18:03:00+09:00", day + "T00:02:00+09:00"][index - 1],
    canAnswer: false, canResolve: false, canOpenCase: false, files: [],
  }));
  const commands: string[] = [];
  await scenario(page, "staff", [work], {
    helpRpc: (route, rpc) => route.fulfill({ json: rpc.endsWith("_count_v1") ? 0 : [...history, history[0]] }),
    dotPlanRpc: async (route, rpc) => {
      if (!rpc.endsWith("command_v1")) return route.fulfill({ json: { rows: [dot] } });
      const command = route.request().postDataJSON().p_command;
      commands.push(command.op);
      if (command.op === "respond") dot.response = command.response;
      if (command.op === "setDone") {
        dot.done = command.done;
        dot.completedAt = command.done ? day + "T19:01:00+09:00" : null;
      }
      dot.revision++;
      await route.fulfill({ json: { id: dot.id } });
    },
  });
  const mailbox = page.getByRole("group", { name: "협조함", exact: true });
  if (await mailbox.getAttribute("open") === null) await mailbox.locator(":scope > summary").click();
  const row = mailbox.getByRole("button", { name: dot.dotTitle, exact: true });
  const items = mailbox.locator(".calendar-cooperation-row");
  const show = (name: string) => mailbox.getByRole("button", { name, exact: true });
  const filters = show("받은 요청 필터");
  await expect(filters).toHaveAccessibleDescription("처리할 1건");
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await expect(show("완료 3건")).toHaveCount(0);
  await expect(items).toHaveCount(1);
  await expect(row).toContainText("마감 " + due.slice(5).replace("-", "."));
  await filters.press("Enter");
  await expect(show("처리할 1건")).toHaveAttribute("aria-pressed", "true");
  await show("완료 3건").press("Enter");
  await expect(filters).toBeFocused();
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await expect(show("완료 3건 필터 해제")).toBeVisible();
  await expect(items).toHaveCount(3);
  await expect(items.locator("time")).toHaveText(["오늘 18:03", "오늘 00:02", dutyDateAdd(day, -1).replaceAll("-", ".")]);
  await mailbox.screenshot({ path: info.outputPath("cooperation-history-320.png") });
  await filters.click();
  await show("전체 4건").click();
  await expect(items).toHaveCount(4);
  await filters.press("Space");
  await show("처리할 1건").press("Space");
  await expect(items).toHaveCount(1);
  expect(await mailbox.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  await mailbox.screenshot({ path: info.outputPath("cooperation-320.png") });
  await expect(row).toHaveAccessibleDescription(/점 업무 배정 · 직접 완료 필요/);
  await row.click();
  const preview = page.getByRole("region", { name: "협조 요청 상세" });
  await expect(preview).toContainText("점 업무 배정 · 직접 완료 필요");
  await preview.getByRole("button", { name: "요청 열기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "점 업무 상세", exact: true });
  const complete = dialog.getByRole("button", { name: "점 업무 완료", exact: true });
  await expect(complete).toHaveAccessibleDescription(/합성 배정 업무.*직접 눌러/);
  await dialog.getByLabel("제출할 파일", { exact: true }).setInputFiles({
    name: "합성.txt", mimeType: "text/plain", buffer: Buffer.from("합성 자료"),
  });
  await expect(complete).toBeDisabled();
  await dialog.getByRole("button", { name: "선택 취소", exact: true }).click();
  await expect(complete).toBeEnabled();
  await dialog.getByLabel("수행 내용").fill("합성 예약 확인");
  await expect(complete).toBeDisabled();
  await dialog.getByRole("button", { name: "내용 제출", exact: true }).click();
  await expect(complete).toBeEnabled();
  await expect(complete).toHaveAccessibleDescription(/제출 후에도.*직접 눌러/);
  await expect(row).toContainText("제출됨 · 직접 완료 필요");
  expect(commands).toEqual(["respond"]);
  await complete.press("Enter");
  await expect(dialog.getByRole("button", { name: "점 업무 완료 취소", exact: true })).toBeFocused();
  await expect(row).toHaveCount(0);
  await page.keyboard.press("Escape");
  await filters.press("Enter");
  await expect(show("처리할 0건")).toHaveAttribute("aria-pressed", "true");
  await expect(show("완료 4건")).toBeVisible();
  await show("완료 4건").click();
  await page.reload();
  await expect(filters).toHaveAccessibleDescription("처리할 0건");
  await expect(items).toHaveCount(0);
  await filters.click();
  await show("완료 4건").click();
  await expect(items).toHaveCount(4);
  await expect(items.first()).toContainText(dot.dotTitle);
  await expect(items.first()).toContainText("오늘 19:01");
  await expect(row).toContainText("협조 완료");
  await show("완료 4건 필터 해제").click();
  await expect(items).toHaveCount(0);
  expect(commands).toEqual(["respond", "setDone"]);
});
