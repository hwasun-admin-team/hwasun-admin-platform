import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { activeId, managerName, recordedAt, scenario, seedStep, staffName } from "./staff-workflow-fixture";

for (const width of [360, 1149]) {
  test(`사이드바 톱니바퀴는 첫 카드와 같은 줄에 남고 모든 카드를 숨겨도 다시 열 수 있다 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 909 });
    await scenario(page, "staff", []);
    const sidebar = page.getByRole("complementary", { name: "캘린더 사이드바" });
    const settings = sidebar.locator(".shared-calendar-sidebar-settings");
    const gear = settings.locator("summary");
    await expect(gear).toHaveAccessibleName("사이드바 설정");
    for (const label of ["협조함", "공유 업무", "메모", "반복 업무"]) {
      await expect(gear).toBeVisible();
      const first = sidebar.locator("[data-calendar-sidebar-widget]:visible").first();
      await expect(first).toBeVisible();
      expect(Math.abs((await gear.boundingBox())!.y - (await first.boundingBox())!.y)).toBeLessThan(5);
      expect((await gear.boundingBox())!.width).toBeLessThanOrEqual(44);
      await gear.click();
      const check = settings.getByRole("checkbox", { name: label, exact: true });
      await check.uncheck();
      await check.press("Escape");
      await expect(gear).toBeFocused();
      await expect(check).toBeHidden();
    }
    await expect(sidebar.locator("[data-calendar-sidebar-widget]:visible")).toHaveCount(0);
    await gear.press("Enter");
    await settings.getByRole("button", { name: "사이드바 기본값 복원" }).click();
    await settings.getByRole("button", { name: "설정 닫기" }).click();
    await expect(gear).toBeFocused();
    await expect(sidebar.locator("[data-calendar-sidebar-widget]:visible")).toHaveCount(4);
  });
}

for (const actor of ["operator", "staff"] as const) {
  test(`the cooperation panel starts visible for ${actor} with a previously hidden sharing panel`, async ({ page }) => {
    const key = `hwasun:staff-duty-calendar-date:${ids.project}:${ids[actor]}:sidebar`;
    await page.addInitScript(({ key }) => {
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, JSON.stringify({
          version: 1, order: ["memo", "shared", "recurring"], hidden: ["shared"],
        }));
      }
    }, { key });

    await scenario(page, actor, []);
    const sidebar = page.getByRole("complementary", { name: "캘린더 사이드바", exact: true });
    const mailbox = sidebar.getByRole("group", { name: "협조함", exact: true });
    await expect(mailbox).toBeVisible();
    await expect(sidebar.locator('[data-calendar-sidebar-widget="shared"]')).toBeHidden();

    const settings = sidebar.locator(".shared-calendar-sidebar-settings");
    await settings.locator("summary").click();
    await settings.getByRole("checkbox", { name: "협조함", exact: true }).uncheck();
    await expect(mailbox).toBeHidden();
    await page.reload();
    await expect(page.getByRole("region", { name: "업무 캘린더", exact: true })).toBeVisible();
    await expect(sidebar.locator('[data-calendar-sidebar-widget="cooperation"]')).toHaveAttribute("hidden", "");
    await expect(sidebar.locator('[data-calendar-sidebar-widget="shared"]')).toBeHidden();
  });
}

test("cooperation counts actionable requests once and withholds totals when a source fails", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const dot = {
    id: "98000000-0000-4000-8000-000000000090", caseId: activeId, dutyId: activeId, caseTitle: "합성 검수",
    stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: "photo", dotTitle: "합성 사진 제출",
    occurrenceOn: null, startOn: null, dueOn: null, requesterId: ids.operator, requesterName: managerName,
    assigneeId: ids.staff, assigneeName: staffName, note: "합성 사진 요청", response: "", done: false, revision: 1,
    canManage: false, canWork: true, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
  };
  const sent = {
    id: "98000000-0000-4000-8000-000000000091", caseId: activeId, caseTitle: "합성 답변 확인",
    stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: null, dotTitle: null, senderId: ids.staff,
    senderName: staffName, recipientId: ids.operator, recipientName: managerName, note: "합성 자료 요청",
    response: "합성 답변", state: "answered", requestedAt: recordedAt, answeredAt: recordedAt,
    resolvedAt: null, resolverName: null, files: [], canAnswer: false, canResolve: true, canOpenCase: false,
  };
  const waiting = {
    ...sent, id: "98000000-0000-4000-8000-000000000092", caseTitle: "합성 답변 대기",
    response: "", state: "requested", answeredAt: null, canResolve: false,
  };
  // A legacy self-addressed request belongs to the received side only.
  const self = {
    ...waiting, id: "98000000-0000-4000-8000-000000000093", caseTitle: "합성 본인 요청",
    recipientId: ids.staff, recipientName: staffName, canAnswer: true,
  };
  let failMine = false;
  await scenario(page, "staff", [], {
    dotPlanRpc: route => {
      const mine = route.request().postDataJSON().p_mode === "mine";
      if (mine && failMine) return route.fulfill({ status: 400, json: { code: "22023", message: "synthetic error" } });
      return route.fulfill({ json: { rows: mine ? [dot] : [] } });
    },
    helpRpc: (route, rpc) => route.fulfill({
      json: rpc.endsWith("_count_v1") ? Number(self.canAnswer) + 1 : [sent, waiting, self],
    }),
  });
  const inbox = page.getByRole("group", { name: "협조함", exact: true });
  const incoming = inbox.getByRole("button", { name: "받은 요청", exact: true });
  const outgoing = inbox.getByRole("button", { name: "보낸 요청", exact: true });
  const filter = inbox.getByLabel("완료 상태");
  const total = inbox.locator(".calendar-cooperation-count");
  await expect(total).toHaveText("처리 필요 3");
  await expect(incoming).toHaveAccessibleDescription("처리 필요 2건");
  await expect(outgoing).toHaveAccessibleDescription("처리 필요 1건");
  await expect(filter).toHaveValue("all");
  await expect(inbox.getByRole("button", { name: /합성 본인 요청/ })).toBeVisible();
  await outgoing.click();
  await expect(inbox.getByRole("button", { name: /합성 본인 요청/ })).toHaveCount(0);
  await expect(inbox.getByRole("button", { name: /합성 답변 대기/ })).toBeVisible();
  await filter.selectOption("attention");
  const answer = inbox.getByRole("button", { name: /합성 답변 확인/ });
  await expect(answer).toBeVisible();
  await expect(inbox.getByRole("button", { name: /합성 답변 대기/ })).toHaveCount(0);

  dot.response = "제출 완료";
  self.canAnswer = false;
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await expect(total).toHaveText("처리 필요 1");
  await expect(filter).toHaveValue("attention");
  await expect(outgoing).toHaveAttribute("aria-pressed", "true");
  await incoming.click();
  await expect(incoming).toHaveAccessibleDescription("처리 필요 0건");
  await inbox.getByRole("button", { name: "보낸 요청에서 처리할 항목 1건 보기" }).press("Enter");
  await expect(answer).toBeFocused();
  await expect(outgoing).toHaveAttribute("aria-pressed", "true");
  await expect(filter).toHaveValue("attention");

  failMine = true;
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await expect(inbox.getByRole("alert")).toContainText("점 업무 협조");
  await expect(answer).toBeVisible();
  await expect(total).toHaveCount(0);
  await expect(inbox.locator(".calendar-cooperation-direction-count")).toHaveCount(0);
  await incoming.click();
  await expect(inbox.getByText(/처리할 항목이 없습니다/)).toHaveCount(0);
  failMine = false;
  await inbox.getByRole("button", { name: "다시 조회", exact: true }).click();
  await expect(total).toHaveText("처리 필요 1");
  await expect(inbox.getByRole("alert")).toHaveCount(0);
});
