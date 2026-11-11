import { test, expect, type Page } from "@playwright/test";
import type { LeaveWorkspace } from "../../src/leave-workspace";
import type { LeaveCommand, LeaveRepository, LeaveScope, LeaveSnapshot } from "../../src/leave-types";

// All names, contacts and records below are synthetic. The browser harness uses
// the real controller with an in-memory repository and never calls a live DB.
const actorId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const otherId = "33333333-3333-4333-8333-333333333333";
const initialName = "합성 직원 원본";
const privateReason = "합성 비공개 신청 사유";
const privateContact = "synthetic-contact@example.invalid";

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
    contractVersion: "leave-1", projectId, actorId, initialized: true,
    canInitialize: false, canManage: true, managerIds: [actorId, otherId],
    profiles: [{ ...applicant, userId: actorId, verified: true, revision: 2 }],
    grants: [{ id: "44444444-4444-4444-8444-444444444444", userId: actorId, revision: 1,
      basis: { asOf: "2030-01-01", attendance80: true, confirmedFullMonths: 0 },
      periodStart: "2030-01-01", periodEnd: "2030-12-31", totalUnits: 84,
      openingUsage: [], note: "합성 검증 부여 근거", confirmedBy: otherId, confirmedAt: "2030-01-01T00:00:00Z" }],
    requests: [{ id: "55555555-5555-4555-8555-555555555555", userId: actorId, applicant,
      form: { kind: "annual", reason: privateReason, contact: privateContact, startTime: "09:00", endTime: "17:00", appliedOn: "2030-01-01", grantId: "44444444-4444-4444-8444-444444444444" },
      allocations: [{ date: "2030-03-04", units: 4 }], units: 4, status: "draft", revision: 1,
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
            revision: 1, submittedAt: null, decidedBy: null, decidedAt: null, decisionNote: "",
            createdAt: "2030-01-01T00:00:00Z", updatedAt: "2030-01-01T00:00:00Z",
          });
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
  await expect(page.locator("#leave-controller-harness #leave-profile-form input[name=displayName]")).toHaveValue(initialName);
}

test("suspending access removes private DOM and exports while same-scope reconnect preserves the unsaved draft", async ({ page }) => {
  await mountHarness(page);
  const host = page.locator("#leave-controller-harness");
  await host.locator("[data-leave-open]").first().click();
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
  await expect(host.locator('[data-leave-transition="submit"]')).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.calls)).toHaveLength(0);
});

test("an uncertain save freezes fields and reconciles the identical operation once without marking a later edit saved", async ({ page }) => {
  await mountHarness(page, "uncertain");
  const host = page.locator("#leave-controller-harness");
  await host.locator('[data-leave-action="new"]').click();
  await host.locator('input[name="start"]').fill("2030-04-08");
  await host.locator('input[name="end"]').fill("2030-04-08");
  await host.locator('[data-leave-action="generate"]').click();
  await host.locator('textarea[name="reason"]').fill("합성 저장 대상 A");
  await host.getByRole("button", { name: "작성본 서버 저장", exact: true }).click();
  await expect(host).toContainText("처리 결과 확인 대기");
  await expect(host.locator('textarea[name="reason"]')).toBeDisabled();
  await expect(host.locator('input[name="start"]')).toBeDisabled();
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
  await expect(host.locator('[data-leave-transition="submit"]')).toBeEnabled();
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
  await expect(host.locator('[data-leave-transition="submit"]')).toBeDisabled();
  const savedReasons = await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.snapshot.requests.map(request => request.form.reason));
  expect(savedReasons).toContain("합성 저장 대상 A");
  expect(savedReasons).not.toContain("합성 편집 B");
});

test("reloading a newer profile keeps the dirty form's original CAS revision until an explicit reset", async ({ page }) => {
  await mountHarness(page, "conflict");
  const host = page.locator("#leave-controller-harness");
  const name = host.locator('#leave-profile-form input[name="displayName"]');
  await name.fill("합성 미저장 직원 수정");
  await page.evaluate(() => {
    const profile = (window as unknown as FixtureWindow).leaveControllerFixture.snapshot.profiles[0];
    profile.displayName = "합성 다른 창의 최신 직원";
    profile.revision = 3;
  });
  await host.locator('[data-leave-action="reload"]').first().click();
  await expect(host.locator("#leave-status")).toContainText("기록을 불러왔습니다");
  await expect(name).toHaveValue("합성 미저장 직원 수정");
  await host.getByRole("button", { name: "직원 정보 저장·확인 요청", exact: true }).click();
  await expect(host.locator("#leave-status")).toContainText("newer profile requires reconciliation");
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).leaveControllerFixture.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toMatchObject({ type: "saveProfile", expectedRevision: 2, profile: { displayName: "합성 미저장 직원 수정" } });
  await expect(name).toHaveValue("합성 미저장 직원 수정");
  await expect(host.locator('[data-leave-action="profile-reset"]')).toBeVisible();
});
