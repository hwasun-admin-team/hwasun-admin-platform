import { test, expect, type Page } from "@playwright/test";
import type { LeaveWorkspace } from "../../src/leave-workspace";
import type { LeaveCommand, LeaveRepository, LeaveScope, LeaveSnapshot } from "../../src/leave-types";

// All names, contacts and records below are synthetic. The browser harness uses
// the real controller with an in-memory repository and never calls a live DB.
const actorId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const otherId = "33333333-3333-4333-8333-333333333333";
const directorId = "66666666-6666-4666-8666-666666666666";
const initialName = "합성 직원 원본";
const privateReason = "합성 비공개 신청 사유";
const privateContact = "synthetic-contact@example.invalid";
const defaultContact = "synthetic-default@example.invalid";

type Fixture = {
  controller: LeaveWorkspace;
  scope: LeaveScope;
  snapshot: LeaveSnapshot;
  calls: { operationId: string; command: LeaveCommand }[];
  invalidations: number;
  loads: number;
  mutations: number;
};
type FixtureWindow = Window & { leaveControllerFixture: Fixture };

function syntheticSnapshot(): LeaveSnapshot {
  const applicant = { displayName: initialName, affiliation: "합성 기관", jobTitle: "합성 담당", hiredOn: "2017-06-01" };
  return {
    contractVersion: "leave-2", projectId, actorId, initialized: true,
    canInitialize: false, canManage: true, canReview: true, managerIds: [actorId, otherId],
    approvers: [{ userId: otherId, displayName: "합성 부원장", stage: "vice" }, { userId: directorId, displayName: "합성 원장", stage: "director" }],
    profiles: [{ ...applicant, defaultContact, userId: actorId, verified: true, revision: 2 }],
    grants: [{ id: "44444444-4444-4444-8444-444444444444", userId: actorId, revision: 1,
      basis: { asOf: "2030-01-01", attendance80: true, confirmedFullMonths: 0 },
      periodStart: "2030-01-01", periodEnd: "2030-12-31", totalUnits: 84,
      openingUsage: [], note: "합성 검증 부여 근거", confirmedBy: otherId, confirmedAt: "2030-01-01T00:00:00Z" }],
    requests: [{ id: "55555555-5555-4555-8555-555555555555", userId: actorId, applicant,
      form: { kind: "annual", reason: privateReason, contact: privateContact, startTime: "09:00", endTime: "17:00", appliedOn: "2030-01-01", grantId: "44444444-4444-4444-8444-444444444444" },
      allocations: [{ date: "2030-03-04", units: 4, startTime: "09:00", endTime: "17:00" }], units: 4, status: "draft", revision: 1,
      approval: { stage: "author", viceApproverId: null, directorApproverId: null, author: null, vice: null, director: null },
      cancellationFrom: null, submittedAt: null, decidedBy: null, decidedAt: null,
      decisionNote: "", createdAt: "2030-01-01T00:00:00Z", updatedAt: "2030-01-01T00:00:00Z" }],
    events: [],
  };
}

async function mountHarness(page: Page, mode: "normal" | "uncertain" | "conflict" = "normal") {
  await page.goto("/");
  await page.evaluate(async ({ snapshot, mode }) => {
    const modulePath = "/src/leave-workspace.ts";
    const { LeaveWorkspace } = await import(modulePath);
    const host = document.createElement("section");
    host.id = "leave-controller-harness";
    host.className = "leave-workspace";
    host.style.cssText = "position:relative;background:white;padding:24px;z-index:1";
    document.body.append(host);
    const state = {
      controller: null as unknown as LeaveWorkspace,
      scope: { userId: snapshot.actorId, projectId: snapshot.projectId },
      snapshot, calls: [] as Fixture["calls"], invalidations: 0, loads: 0, mutations: 0,
    };
    const committed = new Set<string>();
    let lostResponse = false;
    const repository: LeaveRepository = {
      load: async () => { state.loads++; return structuredClone(state.snapshot); },
      invalidate: () => { state.invalidations++; },
      command: async (_scope, command, operationId) => {
        state.calls.push({ operationId, command: structuredClone(command) });
        if (mode === "conflict") throw Object.assign(new Error("Synthetic newer profile requires reconciliation"), { code: "conflict", mayHaveCommitted: false });
        if (!committed.has(operationId) && command.type === "saveRequest") {
          const profile = state.snapshot.profiles.find(item => item.userId === state.scope.userId)!;
          state.snapshot.requests.push({
            id: command.id, userId: state.scope.userId,
            applicant: { displayName: profile.displayName, affiliation: profile.affiliation, jobTitle: profile.jobTitle, hiredOn: profile.hiredOn },
            form: structuredClone(command.form), allocations: structuredClone(command.allocations),
            units: command.allocations.reduce((sum, row) => sum + row.units, 0), status: "draft", cancellationFrom: null,
            approval: { stage: "author", viceApproverId: null, directorApproverId: null, author: null, vice: null, director: null },
            revision: 1, submittedAt: null, decidedBy: null, decidedAt: null, decisionNote: "",
            createdAt: "2030-01-01T00:00:00Z", updatedAt: "2030-01-01T00:00:00Z",
          });
          committed.add(operationId); state.mutations++;
        }
        if (!committed.has(operationId) && command.type === "transition" && command.action === "submit") {
          const request = state.snapshot.requests.find(item => item.id === command.id)!;
          request.status = "submitted"; request.revision++;
          request.approval = {
            stage: "vice", viceApproverId: command.viceApproverId ?? null, directorApproverId: command.directorApproverId ?? null,
            author: { userId: state.scope.userId, displayName: request.applicant.displayName, at: "2030-01-01T01:00:00Z", note: "합성 작성자 제출 확인" },
            vice: null, director: null,
          };
          committed.add(operationId); state.mutations++;
        }
        if (mode === "uncertain" && !lostResponse) {
          lostResponse = true;
          throw Object.assign(new Error("Synthetic response lost after commit"), { code: "indeterminate", mayHaveCommitted: true });
        }
        return structuredClone(state.snapshot);
      },
    };
    state.controller = new LeaveWorkspace(repository);
    (window as unknown as FixtureWindow).leaveControllerFixture = state;
    state.controller.mount(host);
    await state.controller.connect(state.scope);
  }, { snapshot: syntheticSnapshot(), mode });
  const harness = page.locator("#leave-controller-harness");
  await harness.getByRole("tab", { name: /^승인 요청/ }).click();
  await expect(harness.getByRole("heading", { name: "내 신청 내역·승인 진행" })).toBeVisible();
  await expect(harness.getByRole("row", { name: new RegExp(initialName) }).first()).toBeVisible();
}

test("mixed leave uses the first annual date for notice and only annual hours for opening usage", async ({ page }) => {
  await mountHarness(page);
  const host = page.locator("#leave-controller-harness");
  await host.locator('[data-leave-action="new"]').click();
  const sheet = host.locator("#leave-request-form");
  await sheet.getByRole("checkbox", { name: "병가(진단서 제출)", exact: true }).check();
  await sheet.locator('[name="start"]').fill("2030-03-04");
  await sheet.getByRole("button", { name: "＋ 날짜 추가", exact: true }).click();
  await sheet.locator('[name="end"]').fill("2030-03-05");
  await sheet.locator('[name="appliedOn"]').fill("2030-02-19");
  await expect(host.locator("#leave-notice-days")).toContainText("충족하지 않는");
  await sheet.getByLabel("2030-03-04 09:00 사용 구분", { exact: true }).selectOption("sick");
  await expect(host.locator("#leave-notice-days")).not.toContainText("충족하지 않는");

  await host.getByRole("tab", { name: /^승인 요청/ }).click();
  const grant = host.locator("#leave-grant-form");
  await grant.locator('[name="start"]').fill("2030-03-05");
  await grant.locator('[name="end"]').fill("2030-12-31");
  await grant.locator('[name="days"]').fill("21");
  await grant.locator('[name="asOf"]').fill("2030-03-05");
  await grant.locator('[name="confirmedFullMonths"]').fill("0");
  await grant.locator('[name="opening"]').fill("2030-03=2");
  await grant.locator('[name="includesCurrent"]').check();
  await grant.locator('[name="note"]').fill("합성 이관 검증");
  page.once("dialog", dialog => dialog.accept());
  await grant.getByRole("button", { name: "부여·이관 확정", exact: true }).click();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.calls);
  expect(calls.at(-1)?.command).toMatchObject({ type: "grant", openingUsage: [{ month: "2030-03", units: 4 }] });
});

test("suspending access removes private DOM and exports while same-scope reconnect preserves the unsaved draft", async ({ page }) => {
  await mountHarness(page);
  const host = page.locator("#leave-controller-harness");
  await host.locator("[data-leave-open]").first().click();
  await host.locator("#leave-template").selectOption("detailed");
  await expect(host.locator("textarea[name=reason]")).toHaveValue(privateReason);
  await expect(host.locator("input[name=contact]")).toHaveValue(privateContact);
  const unsavedReason = "합성 메모리 작성 중 내용";
  await host.locator("textarea[name=reason]").fill(unsavedReason);
  await expect(host.locator(".leave-person")).toContainText(initialName);
  await expect(host.locator('[data-leave-action="download-draft"]')).toBeEnabled();

  await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.controller.suspend());
  await expect(host).toContainText("인사 기록 접근을 확인하고 있습니다");
  const privateDom = await host.evaluate(element => element.outerHTML);
  for (const text of [initialName, "합성 기관", "2017-06-01", privateReason, privateContact, unsavedReason]) expect(privateDom).not.toContain(text);
  await expect(host.locator("#leave-profile-form, #leave-request-form, #leave-stats-user")).toHaveCount(0);
  await expect(host.locator('[data-leave-action="csv"], [data-leave-action="print-draft"], [data-leave-action="download-draft"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.invalidations)).toBe(1);

  await page.evaluate(async () => {
    const fixture = (window as unknown as FixtureWindow).leaveControllerFixture;
    await fixture.controller.connect(fixture.scope);
  });
  await expect(host.locator("textarea[name=reason]")).toHaveValue(unsavedReason);
  await expect(host.locator("input[name=contact]")).toHaveValue(privateContact);
  await expect(host.locator(".leave-person")).toContainText(initialName);
  await expect(host.locator('[data-leave-action="submit-draft"]')).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.calls)).toHaveLength(0);
});

test("an uncertain save freezes fields and reconciles the identical operation once without marking a later edit saved", async ({ page }) => {
  await mountHarness(page, "uncertain");
  const host = page.locator("#leave-controller-harness");
  await host.locator('[data-leave-action="new"]').click();
  await host.locator("#leave-template").selectOption("detailed");
  if (!await host.locator("[data-row-index]").count()) {
    await host.locator("#leave-add-date").fill("2030-04-08");
    await host.locator('[data-leave-action="add-date"]').click();
  }
  await host.locator('[data-row-field="date"]').first().fill("2030-04-08");
  await host.locator('[data-row-field="preset"]').first().selectOption("full");
  await host.locator('textarea[name="reason"]').fill("합성 저장 대상 A");
  await host.getByRole("button", { name: "작성본 서버 저장", exact: true }).click();
  await expect(host).toContainText("처리 결과 확인 대기");
  await expect(host.locator('textarea[name="reason"]')).toBeDisabled();
  await expect(host.locator('[data-row-field="date"]').first()).toBeDisabled();
  await expect(host.locator('[data-leave-action="new"]')).toBeDisabled();
  await expect(host.getByRole("button", { name: "작성본 서버 저장", exact: true })).toBeDisabled();
  await expect(host.locator('[data-leave-action="print-draft"]')).toBeDisabled();
  await expect(host.locator('[data-leave-action="download-draft"]')).toBeDisabled();
  await expect(host.locator('textarea[name="reason"]').fill("합성 편집 B", { timeout: 250 })).rejects.toThrow();
  await expect(host.locator('textarea[name="reason"]')).toHaveValue("합성 저장 대상 A");

  await host.locator('[data-leave-action="reconcile"]').click();
  await expect(host).not.toContainText("처리 결과 확인 대기");
  await expect(host.locator('textarea[name="reason"]')).toBeEnabled();
  await expect(host.locator('textarea[name="reason"]')).toHaveValue("합성 저장 대상 A");
  await expect(host.locator('[data-leave-action="submit-draft"]')).toBeEnabled();
  const outcome = await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).leaveControllerFixture;
    return { calls: fixture.calls, mutations: fixture.mutations, count: fixture.snapshot.requests.length };
  });
  expect(outcome.calls).toHaveLength(2);
  expect(new Set(outcome.calls.map(call => call.operationId)).size).toBe(1);
  expect(outcome.calls[0].command).toEqual(outcome.calls[1].command);
  expect(outcome.calls[0].command).toMatchObject({ type: "saveRequest", expectedRevision: 0, form: { reason: "합성 저장 대상 A" } });
  expect(outcome.mutations).toBe(1);
  expect(outcome.count).toBe(2); // one pre-existing synthetic draft plus one save

  await host.locator('textarea[name="reason"]').fill("합성 편집 B");
  await expect(host.locator('[data-leave-action="submit-draft"]')).toBeEnabled();
  const savedReasons = await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.snapshot.requests.map(request => request.form.reason));
  expect(savedReasons).toContain("합성 저장 대상 A");
  expect(savedReasons).not.toContain("합성 편집 B");
});

test("new applications use fixed identity and default contact without carrying an old schedule or request override", async ({ page }) => {
  await mountHarness(page);
  const host = page.locator("#leave-controller-harness");
  await host.locator('[data-leave-action="new"]').click();
  await host.locator("#leave-template").selectOption("detailed");
  const form = host.locator("#leave-request-form");
  await expect(form.locator(".leave-person")).toContainText(initialName);
  await expect(form.locator(".leave-person")).toContainText("2017-06-01");
  await expect(form.locator('input[name="displayName"],input[name="hiredOn"]')).toHaveCount(0);
  await expect(form.locator('[name="contact"]')).toHaveValue(defaultContact);
  await expect(host.locator("[data-row-index]")).toHaveCount(0);
  await host.locator("#leave-add-date").fill("2030-04-08");
  await host.locator('[data-leave-action="add-date"]').click();
  await expect(host.locator("[data-row-index]")).toHaveCount(1);
  await form.locator('[name="contact"]').fill("synthetic-application-only@example.invalid");
  await form.locator('[name="reason"]').fill("합성 재방문 보존 내용");
  await host.getByRole("tab", { name: "기관 규칙", exact: true }).click();
  await host.getByRole("tab", { name: "신청서 작성", exact: true }).click();
  await expect(form.locator('[name="contact"]')).toHaveValue("synthetic-application-only@example.invalid");
  await expect(form.locator('[name="reason"]')).toHaveValue("합성 재방문 보존 내용");
  await expect(host.locator('[data-row-field="date"]')).toHaveValue("2030-04-08");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.snapshot.profiles[0].defaultContact)).toBe(defaultContact);
  page.once("dialog", dialog => dialog.accept());
  await host.locator('[data-leave-action="new"]').click();
  await host.locator("#leave-template").selectOption("detailed");
  await expect(form.locator('[name="contact"]')).toHaveValue(defaultContact);
  await expect(form.locator('[name="reason"]')).toHaveValue("개인사유");
  await expect(form.locator(".leave-person")).toContainText(initialName);
  await expect(host.locator("[data-row-index]")).toHaveCount(0);
  await expect(host.locator('input[name="start"]')).toHaveValue("");
  await expect(host.locator('input[name="end"]')).toHaveValue("");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.calls)).toHaveLength(0);
});

test("a saved application selects distinct vice/director approvers and displays the next actual approval stage", async ({ page }) => {
  await mountHarness(page);
  const host = page.locator("#leave-controller-harness");
  await host.locator("[data-leave-open]").first().click();
  await host.locator("#leave-template").selectOption("detailed");
  await host.locator("#leave-vice-approver").selectOption(otherId);
  await host.locator("#leave-director-approver").selectOption(directorId);
  page.once("dialog", dialog => dialog.accept());
  await host.locator('[data-leave-action="submit-draft"]').click();
  await expect(host).toContainText("부원장 결재 대기");
  const outcome = await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.calls);
  expect(outcome).toHaveLength(1);
  expect(outcome[0].command).toMatchObject({ type: "transition", action: "submit", expectedRevision: 1, viceApproverId: otherId, directorApproverId: directorId });
  await expect(host.locator('[data-leave-transition="approve"]')).toHaveCount(0);
});

test("printing a fully reviewed synthetic application separates three server approval records from blank signatures", async ({ page }) => {
  await mountHarness(page);
  await page.evaluate(async ({ otherId, directorId }) => {
    const fixture = (window as unknown as FixtureWindow).leaveControllerFixture;
    const request = fixture.snapshot.requests[0];
    request.status = "approved";
    request.units = 1;
    request.allocations = [
      { date: "2030-03-04", units: 0.5, startTime: "09:00", endTime: "10:00" },
      { date: "2030-03-04", units: 0.5, startTime: "15:00", endTime: "16:00" },
    ];
    request.approval = {
      stage: "complete", viceApproverId: otherId, directorApproverId: directorId,
      author: { userId: fixture.scope.userId, displayName: "합성 작성자 기록", at: "2030-01-01T00:00:00Z", note: "합성 작성 확인" },
      vice: { userId: otherId, displayName: "합성 부원장 기록", at: "2030-01-02T00:00:00Z", note: "합성 부원장 검토" },
      director: { userId: directorId, displayName: "합성 원장 기록", at: "2030-01-03T00:00:00Z", note: "합성 최종 승인" },
    };
    await fixture.controller.connect(fixture.scope);
  }, { otherId, directorId });
  const host = page.locator("#leave-controller-harness");
  await host.locator("[data-leave-open]").first().click();
  await host.locator("#leave-template").selectOption("detailed");
  const popupPromise = page.waitForEvent("popup");
  await host.locator('[data-leave-action="print-draft"]').click();
  const popup = await popupPromise;
  await expect(popup.locator(".approvals th")).toHaveText(["작성자", "부원장", "원장"]);
  for (let index = 0; index < 3; index++) await expect(popup.locator(".approvals td").nth(index)).toBeEmpty();
  await expect(popup.locator('[data-approval-stage="author"]')).toContainText("합성 작성자 기록");
  await expect(popup.locator('[data-approval-stage="vice"]')).toContainText("합성 부원장 기록");
  await expect(popup.locator('[data-approval-stage="director"]')).toContainText("합성 원장 기록");
  await expect(popup.locator("body")).toContainText("0.125일");
  await expect(popup.locator("body")).toContainText("0.25일");
  await expect(popup.locator("body")).toContainText("09:00~10:00");
  await expect(popup.locator("body")).toContainText("15:00~16:00");
  await popup.close();
});

test("an authorized editor cannot save overlapping same-day hour segments", async ({ page }) => {
  await mountHarness(page);
  const host = page.locator("#leave-controller-harness");
  await host.locator('[data-leave-action="new"]').click();
  await host.locator("#leave-template").selectOption("detailed");
  if (!await host.locator("[data-row-index]").count()) {
    await host.locator("#leave-add-date").fill("2030-04-08");
    await host.locator('[data-leave-action="add-date"]').click();
  }
  const first = host.locator("[data-row-index]").nth(0);
  await first.locator('[data-row-field="date"]').fill("2030-04-08");
  await first.locator('[data-row-field="preset"]').selectOption("custom");
  await first.locator('[data-row-field="startTime"]').fill("09:00");
  await first.locator('[data-row-field="endTime"]').fill("11:00");
  await first.locator('[data-row-action="duplicate"]').click();
  const second = host.locator("[data-row-index]").nth(1);
  await second.locator('[data-row-field="startTime"]').fill("10:00");
  await second.locator('[data-row-field="endTime"]').fill("12:00");
  await host.locator('textarea[name="reason"]').fill("합성 시간 겹침 검사");
  const save = host.getByRole("button", { name: "작성본 서버 저장", exact: true });
  if (await save.isEnabled()) await save.click();
  else await host.locator('[data-leave-action="print-draft"]').click();
  await expect(host.locator("#leave-status")).toHaveAttribute("role", "alert");
  await expect(host.locator("#leave-status")).toContainText(/겹|중복/);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.calls)).toHaveLength(0);
  expect(page.context().pages()).toHaveLength(1);
});

test("one-click submission can recover a lost save response and appears once in approval requests", async ({ page }) => {
  await mountHarness(page, "uncertain");
  const host = page.locator("#leave-controller-harness");
  await host.locator('[data-leave-action="new"]').click();
  await host.locator('[name="start"]').fill("2030-04-08");
  await host.locator('[name="reason"]').fill("합성 결재 복구");
  page.once("dialog", dialog => dialog.accept());
  await host.getByRole("button", { name: "결재 올리기" }).click();
  await expect(host).toContainText("처리 결과 확인 대기");
  await expect(host.getByRole("button", { name: "결재 올리기" })).toBeDisabled();
  await host.locator('[data-leave-action="reconcile"]').click();
  await expect(host.getByRole("tab", { name: /승인 요청/ })).toHaveAttribute("aria-selected", "true");
  const outcome = await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).leaveControllerFixture;
    return { calls: fixture.calls, submitted: fixture.snapshot.requests.filter(r => r.status === "submitted") };
  });
  expect(outcome.calls.map(call => call.command.type)).toEqual(["saveRequest", "saveRequest", "transition"]);
  expect(outcome.calls[0]).toEqual(outcome.calls[1]);
  expect(outcome.calls[2].operationId).not.toBe(outcome.calls[0].operationId);
  expect(outcome.submitted).toHaveLength(1);
  await host.locator(`[data-leave-open="${outcome.submitted[0].id}"]`).first().click();
  await expect(host.getByRole("button", { name: "결재 올리기" })).toBeDisabled();
  await expect(host.locator("[data-leave-sheet]")).toContainText("합성 결재 복구");
});
