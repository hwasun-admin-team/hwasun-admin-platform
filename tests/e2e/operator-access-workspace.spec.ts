import { expect, test, type Page } from "@playwright/test";
import type { OperatorAdmin, OperatorCommand, OperatorState } from "../../src/operator-access-types";
import type { OperatorAccessWorkspace } from "../../src/operator-access-workspace";

const actor = "b1000000-0000-4000-8000-000000000001";
const staff = "b1000000-0000-4000-8000-000000000002";
const second = "b1000000-0000-4000-8000-000000000003";
const peer = "b1000000-0000-4000-8000-000000000004";
const project = "b2000000-0000-4000-8000-000000000001";
const otherProject = "b2000000-0000-4000-8000-000000000002";
type Call = { command: OperatorCommand; requestId: string };
type Fixture = {
  state: OperatorState;
  server: OperatorAdmin;
  calls: Call[];
  flags: { uncertain: boolean; conflict: boolean; hold: boolean };
  release?: () => void;
  emit(): void;
  workspace: OperatorAccessWorkspace;
};
type FixtureWindow = Window & { operatorFixture: Fixture };

async function setup(page: Page, twoOperators = false) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async ({ actor, staff, second, peer, project, twoOperators }) => {
    const source = "/src/operator-access-workspace.ts", model = "/src/operator-access-model.ts";
    const { OperatorAccessWorkspace } = await import(/* @vite-ignore */ source);
    const { parseOperatorCommand } = await import(/* @vite-ignore */ model);
    const server: OperatorAdmin = {
      contractVersion: "operator-admin-1", projectId: project,
      operators: [
        { userId: actor, email: "operator@example.invalid", name: "SYNTHETIC_EXISTING_OPERATOR", revision: 0 },
        ...(twoOperators ? [{ userId: peer, email: "peer@example.invalid", name: "SYNTHETIC_PEER_OPERATOR", revision: 4 }] : []),
      ],
      candidates: [
        { userId: staff, email: "staff@example.invalid", name: "SYNTHETIC_PARTIAL_STAFF", kind: "staff", status: "active", source: "managed", revision: 3, operatorRevision: 0 },
        { userId: second, email: "second@example.invalid", name: "SYNTHETIC_SECOND_CANDIDATE", kind: "staff", status: "active", source: "legacy", revision: 0, operatorRevision: 0 },
      ],
    };
    const state: OperatorState = { phase: "ready", scope: { userId: actor, projectId: project }, snapshot: structuredClone(server), busy: false, mutationOutcome: "none", message: "SYNTHETIC_VERIFIED_OPERATOR_SCOPE" };
    const listeners = new Set<() => void>(), calls: Call[] = [], flags = { uncertain: false, conflict: false, hold: false };
    const receipts = new Map<string, string>();
    const archivedAccountRevisions = new Map(server.candidates.map(row => [row.userId, row.revision]));
    const emit = () => listeners.forEach(listener => listener());
    const fixture = { state, server, calls, flags, emit } as Fixture;
    const port = {
      state: () => structuredClone(state),
      subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
      async refresh() {
        if (!state.scope || state.scope.userId !== actor || state.scope.projectId !== project || !server.operators.some(row => row.userId === actor)) {
          state.phase = "denied"; state.snapshot = null; state.busy = false; state.message = "전체관리자 권한을 다시 확인하세요."; emit(); return false;
        }
        state.phase = "ready"; state.snapshot = structuredClone(server); state.busy = false; emit(); return true;
      },
      async execute(input: OperatorCommand, id = crypto.randomUUID()) {
        const command = parseOperatorCommand(input) as OperatorCommand, requested = structuredClone(state.scope);
        calls.push({ command: structuredClone(command), requestId: id }); state.busy = true; emit();
        if (flags.hold) { flags.hold = false; await new Promise<void>(resolve => { fixture.release = resolve; }); }
        if (!requested || !state.scope || state.phase === "denied" || requested.userId !== state.scope.userId || requested.projectId !== state.scope.projectId || !server.operators.some(row => row.userId === state.scope!.userId)) {
          state.busy = false; state.phase = "denied"; state.snapshot = null; state.mutationOutcome = "access"; emit(); return false;
        }
        if (flags.conflict) {
          flags.conflict = false; const row = server.candidates.find(row => row.userId === command.userId);
          if (row) { row.revision++; row.name = "SYNTHETIC_CONCURRENT_STAFF"; }
          state.busy = false; state.mutationOutcome = "conflict"; state.message = "다른 관리자가 대상의 권한을 먼저 변경했습니다."; emit(); return false;
        }
        const signature = JSON.stringify(command), prior = receipts.get(id);
        if (prior && prior !== signature) throw Error("Synthetic fixture forbids changed-command replay");
        if (!prior) {
          if (command.type === "appointOperator") {
            const row = server.candidates.find(row => row.userId === command.userId);
            if (!row || row.revision !== command.expectedAccountRevision || row.operatorRevision !== command.expectedOperatorRevision) {
              state.busy = false; state.mutationOutcome = "conflict"; emit(); return false;
            }
            server.operators.push({ userId: row.userId, name: row.name, email: row.email, revision: command.expectedOperatorRevision + 1 });
            archivedAccountRevisions.set(row.userId, row.revision);
            server.candidates = server.candidates.filter(candidate => candidate.userId !== row.userId);
          } else {
            const row = server.operators.find(row => row.userId === command.userId);
            if (!row || row.revision !== command.expectedRevision || server.operators.length <= 1) {
              state.busy = false; state.mutationOutcome = "invalid"; state.message = "마지막 전체관리자는 해제할 수 없습니다."; emit(); return false;
            }
            server.operators = server.operators.filter(operator => operator.userId !== row.userId);
            server.candidates.push({ userId: row.userId, email: row.email, name: row.name, kind: "staff", status: "active", source: "managed", revision: (archivedAccountRevisions.get(row.userId) || 0) + 1, operatorRevision: row.revision + 1 });
          }
          receipts.set(id, signature);
        }
        if (flags.uncertain) {
          flags.uncertain = false; state.phase = "unavailable"; state.snapshot = null; state.busy = false; state.mutationOutcome = "uncertain"; state.pendingRequestId = id; state.message = "합성 응답 손실 · 같은 요청으로 확인하세요."; emit(); return false;
        }
        state.busy = false; state.mutationOutcome = "saved"; delete state.pendingRequestId;
        if (!server.operators.some(row => row.userId === actor)) { state.phase = "denied"; state.snapshot = null; state.message = "전체관리자 권한을 해제했습니다. 현재 계정의 접근 범위를 다시 확인하세요."; }
        else { state.phase = "ready"; state.snapshot = structuredClone(server); state.message = "전체관리자 저장을 확인했습니다."; }
        emit(); return true;
      },
    };
    const workspace = new OperatorAccessWorkspace(port), host = document.createElement("section");
    document.body.replaceChildren(host); host.innerHTML = workspace.view(project); workspace.mount(host, project);
    fixture.workspace = workspace; (window as unknown as FixtureWindow).operatorFixture = fixture;
  }, { actor, staff, second, peer, project, twoOperators });
}

async function confirm(page: Page, reason = "SYNTHETIC_EXPLICIT_OPERATOR_APPOINTMENT") {
  await page.locator("#oa-reason").fill(reason);
  await page.locator("#oa-confirm").check();
  await expect(page.locator("#oa-apply")).toBeEnabled();
}
async function expectContained(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
}

test("the verified operator list and searchable candidates do not send appointment commands", async ({ page }) => {
  await setup(page);
  await expect(page.locator(`[data-oa-operator="${actor}"]`)).toContainText("SYNTHETIC_EXISTING_OPERATOR");
  await expect(page.locator("[data-oa-candidate]")).toHaveCount(2);
  await page.locator("#oa-search").fill("SECOND@EXAMPLE.INVALID");
  await expect(page.locator("[data-oa-candidate]")).toHaveCount(1);
  await expect(page.locator(`[data-oa-candidate="${second}"]`)).toBeVisible();
  await page.locator(`[data-oa-appoint="${second}"]`).click();
  await page.locator("#oa-reason").fill("SYNTHETIC_CANCELLED_REVIEW");
  await page.locator("#oa-cancel").click();
  await expect(page.locator(`[data-oa-appoint="${second}"]`)).toBeFocused();
  await expect(page.locator("#oa-reason")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.calls)).toEqual([]);
  await expectContained(page);
});

test("promotion requires a named target, reason and deliberate confirmation while preserving the current operator", async ({ page }) => {
  await setup(page); const url = page.url();
  await page.locator(`[data-oa-appoint="${staff}"]`).click();
  await expect(page.locator("#oa-apply")).toBeDisabled();
  await page.locator("#oa-reason").fill("SYNTHETIC_AUTHORIZED_PROMOTION");
  await expect(page.locator("#oa-apply")).toBeDisabled();
  await expectContained(page);
  await page.screenshot({ path: `/tmp/operator-access-${test.info().project.name}.png`, fullPage: true });
  await page.locator("#oa-confirm").check(); await page.locator("#oa-apply").click();
  await expect(page.locator(`[data-oa-operator="${staff}"]`)).toContainText("SYNTHETIC_PARTIAL_STAFF");
  await expect(page.locator(`[data-oa-candidate="${staff}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-oa-operator="${actor}"]`)).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toEqual({ type: "appointOperator", userId: staff, expectedAccountRevision: 3, expectedOperatorRevision: 0, reason: "SYNTHETIC_AUTHORIZED_PROMOTION" });
  expect(page.url()).toBe(url); await expectContained(page);
});

test("a verified existing project member can be appointed without a fabricated managed account revision", async ({ page }) => {
  await setup(page);
  await expect(page.locator(`[data-oa-candidate="${second}"] [data-oa-source="legacy"]`)).toContainText("기존 프로젝트 회원");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.calls)).toEqual([]);
  await page.locator(`[data-oa-appoint="${second}"]`).click();
  await expect(page.locator("#oa-apply")).toBeDisabled();
  await confirm(page, "SYNTHETIC_VERIFIED_LEGACY_MEMBER_APPOINTMENT");
  await page.locator("#oa-apply").click();
  await expect(page.locator(`[data-oa-operator="${second}"]`)).toBeVisible();
  await expect(page.locator(`[data-oa-candidate="${second}"]`)).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toEqual({ type: "appointOperator", userId: second, expectedAccountRevision: 0, expectedOperatorRevision: 0, reason: "SYNTHETIC_VERIFIED_LEGACY_MEMBER_APPOINTMENT" });
  await expectContained(page);
});

test("operator removal requires confirmation and the remaining final operator stays protected", async ({ page }) => {
  await setup(page, true);
  await page.locator(`[data-oa-demote="${peer}"]`).click(); await confirm(page, "SYNTHETIC_DELEGATION_FINISHED");
  await page.locator("#oa-apply").click();
  await expect(page.locator(`[data-oa-operator="${peer}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-oa-candidate="${peer}"]`)).toBeVisible();
  await expect(page.locator(`[data-oa-demote="${actor}"]`)).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.calls[0].command)).toEqual({ type: "revokeOperator", userId: peer, expectedRevision: 4, reason: "SYNTHETIC_DELEGATION_FINISHED" });
});

test("an unknown appointment result keeps the exact request and cannot be replayed as a second grant", async ({ page }) => {
  await setup(page); await page.locator(`[data-oa-appoint="${staff}"]`).click(); await confirm(page);
  await page.evaluate(() => { (window as unknown as FixtureWindow).operatorFixture.flags.uncertain = true; });
  await page.locator("#oa-apply").click(); await expect(page.locator("#oa-retry")).toBeVisible();
  await expect(page.locator("#oa-reason")).toHaveCount(0);
  await page.locator("#oa-retry").click();
  await expect(page.locator(`[data-oa-operator="${staff}"]`)).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.calls);
  expect(calls).toHaveLength(2); expect(calls[0]).toEqual(calls[1]);
  expect(await page.evaluate(({ staff }) => (window as unknown as FixtureWindow).operatorFixture.server.operators.filter(row => row.userId === staff).length, { staff })).toBe(1);
});

test("a conflict compares fresh target revisions and requires a new explicit confirmation", async ({ page }) => {
  await setup(page); await page.locator(`[data-oa-appoint="${staff}"]`).click(); await confirm(page, "SYNTHETIC_PRESERVED_REASON");
  await page.evaluate(() => { (window as unknown as FixtureWindow).operatorFixture.flags.conflict = true; });
  await page.locator("#oa-apply").click(); await expect(page.locator("#oa-compare")).toBeVisible();
  await page.locator("#oa-compare").click();
  await expect(page.locator("#oa-rebase")).toBeFocused();
  await page.locator("#oa-rebase").click();
  await expect(page.locator("#oa-confirm")).toBeFocused();
  await expect(page.locator("#oa-confirm")).not.toBeChecked();
  await expect(page.locator("#oa-reason")).toHaveValue("SYNTHETIC_PRESERVED_REASON");
  await page.locator("#oa-confirm").check(); await page.locator("#oa-apply").click();
  await expect(page.locator(`[data-oa-operator="${staff}"]`)).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.calls);
  expect(calls[0].command).toMatchObject({ expectedAccountRevision: 3 });
  expect(calls[1].command).toMatchObject({ expectedAccountRevision: 4 });
  expect(calls[0].requestId).not.toBe(calls[1].requestId);
});

test("late responses and a different institution cannot restore a closed private draft", async ({ page }) => {
  await setup(page); await page.locator(`[data-oa-appoint="${staff}"]`).click(); await confirm(page, "SYNTHETIC_PRIVATE_OPERATOR_REASON");
  await page.evaluate(() => { (window as unknown as FixtureWindow).operatorFixture.flags.hold = true; });
  await page.locator("#oa-apply").click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as FixtureWindow).operatorFixture.release)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.workspace.leave())).toBe(false);
  await page.evaluate(({ otherProject }) => { const f = (window as unknown as FixtureWindow).operatorFixture; f.state.scope = { userId: f.state.scope!.userId, projectId: otherProject }; f.state.phase = "denied"; f.state.snapshot = null; f.emit(); f.release?.(); }, { otherProject });
  await expect(page.locator("#oa-reason")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("SYNTHETIC_PRIVATE_OPERATOR_REASON");
  await expect(page.locator("[data-oa-operator], [data-oa-candidate]")).toHaveCount(0);
  expect(await page.evaluate(({ staff }) => (window as unknown as FixtureWindow).operatorFixture.server.operators.some(row => row.userId === staff), { staff })).toBe(false);
});

test("self removal clears the former manager view without deleting the account", async ({ page }) => {
  await setup(page, true); await page.locator(`[data-oa-demote="${actor}"]`).click(); await confirm(page, "SYNTHETIC_SELF_REMOVAL");
  await page.locator("#oa-apply").click();
  await expect(page.locator("[data-oa-operator], [data-oa-candidate]")).toHaveCount(0);
  await expect(page.locator("#oa-reason")).toHaveCount(0);
  const server = await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.server);
  expect(server.operators.some(row => row.userId === actor)).toBe(false);
  expect(server.candidates.some(row => row.userId === actor)).toBe(true);
});

test("long unbroken candidate names remain readable inside the mobile appointment card", async ({ page }) => {
  await setup(page);
  const name = "SYNTHETIC_" + "VERIFIED_LONG_NAME_".repeat(7).slice(0, 110);
  await page.evaluate(({ name, userId }) => {
    const fixture = (window as unknown as FixtureWindow).operatorFixture;
    fixture.server.candidates.find(row => row.userId === userId)!.name = name;
    fixture.state.snapshot = structuredClone(fixture.server);
    fixture.emit();
  }, { name, userId: second });
  const heading = page.locator(`[data-oa-candidate="${second}"] h4`);
  await expect(heading).toHaveText(name);
  const layout = await heading.evaluate(element => ({
    textWidth: element.scrollWidth,
    available: element.clientWidth,
    page: document.documentElement.scrollWidth,
    viewport: innerWidth,
  }));
  expect(layout.textWidth).toBeLessThanOrEqual(layout.available + 1);
  expect(layout.page).toBeLessThanOrEqual(layout.viewport + 1);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).operatorFixture.calls)).toEqual([]);
});
