import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { WorkflowHandoff } from "../../src/staff-workflow-flow";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const day = seoulToday(), due = dutyDateAdd(day, 4), later = dutyDateAdd(due, 7);
const dotId = "98000000-0000-4000-8000-000000000090";
const noDateId = "98000000-0000-4000-8000-000000000091";
const handoffId = "98000000-0000-4000-8000-000000000092";
const privateId = "98000000-0000-4000-8000-000000000093";

for (const width of [390, 1109]) {
  test(`cooperation and handoffs locate permitted calendar work and preserve private follow-up at ${width}px`, async ({ page }) => {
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
    let assigned = true;
    await scenario(page, "staff", [work], {
      dotPlanRpc: async (route, rpc) => {
        expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
        const args = route.request().postDataJSON();
        const plans = assigned ? [dot, undated] : [undated];
        return route.fulfill({ json: { rows: args.p_plan_id ? plans.filter(p => p.id === args.p_plan_id) : plans } });
      },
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

    const handoffs = page.getByRole("region", { name: "받은 업무 인계" });
    const source = handoffs.locator('[data-inbox-handoff="' + handoffId + '"]');
    await source.getByRole("button", { name: work.title, exact: true }).click();
    await expect(page.locator('[data-inbox-highlight][data-inbox-identity="duty:' + activeId + '"]')).toBeFocused();
    const restricted = handoffs.locator('[data-inbox-handoff="' + privateId + '"]');
    await restricted.getByRole("button", { name: privateHandoff.caseTitle, exact: true }).click();
    await expect(restricted.getByText(privateHandoff.note, { exact: true })).toBeVisible();
    await restricted.getByRole("button", { name: "접수", exact: true }).click();
    await expect(restricted.locator(".workflow-inbox-state")).toHaveText("접수 완료");

    await page.getByText("점 업무 협조 요청함", { exact: true }).click();
    const inbox = page.locator('[data-inbox-dot="' + dotId + '"]');
    await inbox.getByRole("button", { name: dot.dotTitle, exact: true }).click();
    await expect(page.locator('[data-inbox-highlight][data-inbox-day="' + due + '"][data-inbox-identity="dot:' + dotId + '"]')).toBeFocused();
    await inbox.getByRole("button", { name: "내 후속일 지정" }).click();
    await inbox.getByLabel("내 후속일", { exact: true }).fill(later);
    await inbox.getByRole("button", { name: "후속일 저장" }).click();
    await page.reload();
    await page.getByText("점 업무 협조 요청함", { exact: true }).click();
    await inbox.getByRole("button", { name: "내 후속일 " + later, exact: true }).click();
    const reminder = page.getByRole("region", { name: "내 협조 후속 일정" });
    await expect(reminder.getByRole("button", { name: dot.dotTitle })).toBeFocused();
    await expect(inbox.getByRole("time")).toHaveAttribute("datetime", due);
    const noDateRow = page.locator('[data-inbox-dot="' + noDateId + '"]');
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key.includes(":personal-dot-followup:")) throw new DOMException("Quota exceeded", "QuotaExceededError");
        return set.call(this, key, value);
      };
    });
    await noDateRow.getByRole("button", { name: "내 후속일 지정" }).click();
    await noDateRow.getByLabel("내 후속일", { exact: true }).fill(later);
    await noDateRow.getByRole("button", { name: "후속일 저장" }).click();
    await expect(noDateRow.getByRole("status")).toContainText("후속 날짜를 저장하지 못했습니다");
    await noDateRow.getByRole("button", { name: "취소", exact: true }).click();
    await noDateRow.getByRole("button", { name: undated.dotTitle, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "점 업무 상세", exact: true });
    await expect(dialog.getByText(undated.note, { exact: true })).toBeVisible();
    assigned = false;
    await page.reload();
    await expect(page.getByRole("region", { name: "업무 캘린더" })).toBeVisible();
    await page.getByText("점 업무 협조 요청함", { exact: true }).click();
    await expect(noDateRow).toBeVisible();
    await expect(inbox).toHaveCount(0);
    await expect(reminder).toHaveCount(0);
    await expect(page.locator("[data-inbox-reminder]")).toHaveCount(0);
  });
}
