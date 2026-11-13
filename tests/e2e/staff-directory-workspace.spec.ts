import { expect, test, type Page } from "@playwright/test";
import type { StaffDirectoryCommand, StaffDirectorySnapshot, StaffRecord } from "../../src/staff-directory-types";
import type { StaffDirectoryWorkspace } from "../../src/staff-directory-workspace";

const actorId = "b1000000-0000-4000-8000-000000000001", nextActor = "b1000000-0000-4000-8000-000000000002";
const projectId = "b2000000-0000-4000-8000-000000000001", firstId = "b3000000-0000-4000-8000-000000000001", secondId = "b3000000-0000-4000-8000-000000000002";
type StaffFixture = {
  workspace: StaffDirectoryWorkspace; snapshot: StaffDirectorySnapshot;
  calls: { command: StaffDirectoryCommand; requestId: string }[]; readReleases: (() => void)[];
  flags: { uncertain: boolean; holdRead: boolean; holdPostWriteRead: boolean; denyRead: boolean; conflict: boolean };
};
type StaffWindow = Window & { staffFixture: StaffFixture };

async function setup(page: Page) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async ({ actorId, projectId, firstId, secondId }) => {
    const url = "/src/staff-directory-workspace.ts", repositoryURL = "/src/staff-directory-repository.ts";
    const { StaffDirectoryWorkspace } = await import(/* @vite-ignore */ url);
    const { StaffDirectoryError } = await import(/* @vite-ignore */ repositoryURL);
    const basic = { employeeNumber: "SYNTHETIC-001", name: "합성가 직원", department: "합성 교육팀", position: "합성 팀원", hireDate: "2024-02-29", email: "synthetic-staff@example.invalid", phone: "", notes: "", status: "unknown" as const };
    const row = (id: string, values: object): StaffRecord => ({ id, revision: 1, data: { ...basic, ...values }, source: { sourceName: "synthetic-roster.xlsx", sourceSha256: "a".repeat(64), sourceKey: (id === firstId ? "b" : "c").repeat(64), sheet: "Synthetic staff", row: id === firstId ? 3 : 4 }, accountUserId: null, archivedAt: null, updatedAt: "2026-11-13T00:00:00Z", updatedBy: actorId });
    const snapshot: StaffDirectorySnapshot = { contractVersion: "staff-directory-1", projectId, actorId, staff: [row(secondId, { employeeNumber: "SYNTHETIC-002", name: "합성나 직원", department: "합성 행정팀", status: "active" }), row(firstId, {})] };
    const receipts = new Map<string, unknown>();
    const fixture: StaffFixture = { workspace: null as unknown as StaffDirectoryWorkspace, snapshot, calls: [], readReleases: [], flags: { uncertain: false, holdRead: false, holdPostWriteRead: false, denyRead: false, conflict: false } };
    const repository = {
      async read(scope: { userId: string; projectId: string }) {
        const selected = structuredClone(snapshot); selected.actorId = scope.userId; selected.projectId = scope.projectId;
        if (scope.userId !== actorId) selected.staff = [row(firstId, { name: "합성 신규계정 직원" })];
        if (fixture.flags.holdRead) { fixture.flags.holdRead = false; await new Promise<void>(resolve => fixture.readReleases.push(resolve)); }
        if (fixture.flags.denyRead) throw new StaffDirectoryError("합성 인사관리 권한 회수", false, true);
        return selected;
      },
      async command(_scope: unknown, command: StaffDirectoryCommand, requestId: string) {
        fixture.calls.push({ command: structuredClone(command), requestId });
        if (fixture.flags.conflict) { fixture.flags.conflict = false; throw new StaffDirectoryError("합성 버전 충돌", false, false, true); }
        if (!receipts.has(requestId)) {
          const old = "id" in command ? snapshot.staff.find(item => item.id === command.id) : null;
          if (command.type === "saveStaff") {
            const stored: StaffRecord = { id: command.id, data: structuredClone(command.data), revision: command.expectedRevision + 1, source: old?.source ?? null, accountUserId: null, archivedAt: null, updatedAt: "2026-11-13T00:01:00Z", updatedBy: actorId };
            snapshot.staff = [...snapshot.staff.filter(item => item.id !== command.id), stored];
          } else if (command.type === "archiveStaff" || command.type === "restoreStaff") {
            if (!old) throw new Error("Synthetic row missing");
            old.archivedAt = command.type === "archiveStaff" ? "2026-11-13T00:02:00Z" : null; old.revision++;
          }
          receipts.set(requestId, { contractVersion: "staff-directory-1", requestId, saved: true, id: "id" in command ? command.id : null, revision: command.type === "saveStaff" || command.type === "archiveStaff" || command.type === "restoreStaff" ? command.expectedRevision + 1 : null, imported: 0, skipped: 0 });
        }
        if (fixture.flags.uncertain) { fixture.flags.uncertain = false; throw new StaffDirectoryError("합성 저장 결과 미확인", true); }
        if (fixture.flags.holdPostWriteRead) { fixture.flags.holdPostWriteRead = false; fixture.flags.holdRead = true; }
        return structuredClone(receipts.get(requestId));
      },
    };
    const root = document.createElement("section"); root.id = "staff-directory-workspace"; root.className = "staff-directory-workspace"; root.style.padding = "16px";
    document.body.replaceChildren(root);
    fixture.workspace = new StaffDirectoryWorkspace(repository); fixture.workspace.mount(root); fixture.workspace.connect({ userId: actorId, projectId });
    (window as unknown as StaffWindow).staffFixture = fixture;
  }, { actorId, projectId, firstId, secondId });
  await expect(page.getByRole("table", { name: "내부 직원 기본정보" })).toContainText("합성가 직원");
}

test("internal staff list searches, filters, edits and reloads actual acknowledged basics", async ({ page }) => {
  await setup(page);
  const table = page.getByRole("table", { name: "내부 직원 기본정보" });
  await expect(table.locator("tbody tr").first()).toContainText("합성가 직원");
  await page.getByLabel("직원 검색", { exact: true }).fill("합성나");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table).toContainText("합성나 직원");
  await page.getByLabel("직원 검색", { exact: true }).fill("");
  await page.getByRole("combobox", { name: "부서 필터", exact: true }).selectOption("합성 교육팀");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await table.getByRole("button", { name: "상세·수정", exact: true }).click();
  await expect(page.getByLabel("입사일자", { exact: true })).toHaveValue("2024-02-29");
  await expect(page.getByLabel("전화번호", { exact: true })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "재직 상태", exact: true })).toHaveValue("unknown");
  await expect(page.getByRole("textbox", { name: "주민등록번호", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "계좌번호", exact: true })).toHaveCount(0);
  await page.getByLabel("성명", { exact: true }).fill("합성 수정 직원");
  await page.getByLabel("업무 메모", { exact: true }).fill("합성 업무 담당");
  await page.getByRole("button", { name: "기본정보 저장", exact: true }).click();
  await expect(table).toContainText("합성 수정 직원");
  const calls = await page.evaluate(() => (window as unknown as StaffWindow).staffFixture.calls);
  expect(calls).toHaveLength(1); expect(calls[0].command).toMatchObject({ type: "saveStaff", id: firstId, expectedRevision: 1, data: { name: "합성 수정 직원", notes: "합성 업무 담당", status: "unknown" } });
  await page.getByRole("button", { name: "명부 새로고침", exact: true }).click();
  await expect(table).toContainText("합성 수정 직원");
  expect(await page.evaluate(id => (window as unknown as StaffWindow).staffFixture.snapshot.staff.find(row => row.id === id)?.accountUserId, firstId)).toBeNull();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("staff removal and restore require a target, reason and explicit confirmation", async ({ page }) => {
  await setup(page);
  const table = page.getByRole("table", { name: "내부 직원 기본정보" });
  await table.locator("tbody tr").filter({ hasText: "합성가 직원" }).getByRole("button", { name: "상세·수정", exact: true }).click();
  await page.getByRole("button", { name: "직원 명부에서 삭제", exact: true }).click();
  await expect(page.getByRole("button", { name: "삭제 확정", exact: true })).toBeDisabled();
  await page.getByLabel("삭제·복구 사유", { exact: true }).fill("합성 중복 명부 정리");
  await page.getByLabel("대상과 영향을 확인했습니다", { exact: true }).check();
  await page.getByRole("button", { name: "삭제 확정", exact: true }).click();
  await expect(table).not.toContainText("합성가 직원");
  await page.getByRole("button", { name: "삭제함", exact: true }).click();
  const trash = page.getByRole("table", { name: "삭제한 내부 직원 기본정보" });
  await expect(trash).toContainText("합성가 직원");
  await trash.getByRole("button", { name: "복구", exact: true }).click();
  await page.getByLabel("삭제·복구 사유", { exact: true }).fill("합성 원본 확인 후 복구");
  await page.getByLabel("대상과 영향을 확인했습니다", { exact: true }).check();
  await page.getByRole("button", { name: "복구 확정", exact: true }).click();
  await page.getByRole("button", { name: "직원 명부", exact: true }).click();
  await expect(table).toContainText("합성가 직원");
  expect(await page.evaluate(() => (window as unknown as StaffWindow).staffFixture.calls.map(item => item.command.type))).toEqual(["archiveStaff", "restoreStaff"]);
});

test("unknown save results keep the exact request and command while drafts stay hidden", async ({ page }) => {
  await setup(page);
  await page.getByRole("table", { name: "내부 직원 기본정보" }).locator("tbody tr").first().getByRole("button", { name: "상세·수정", exact: true }).click();
  await page.getByLabel("성명", { exact: true }).fill("합성 미확인 저장 직원");
  await page.evaluate(() => { (window as unknown as StaffWindow).staffFixture.flags.uncertain = true; });
  await page.getByRole("button", { name: "기본정보 저장", exact: true }).click();
  await expect(page.getByRole("button", { name: "같은 요청으로 결과 확인", exact: true })).toBeVisible();
  await expect(page.getByLabel("성명", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as StaffWindow).staffFixture.workspace.leave())).toBe(false);
  await page.getByRole("button", { name: "같은 요청으로 결과 확인", exact: true }).click();
  await expect(page.getByRole("table", { name: "내부 직원 기본정보" })).toContainText("합성 미확인 저장 직원");
  const calls = await page.evaluate(() => (window as unknown as StaffWindow).staffFixture.calls);
  expect(calls).toHaveLength(2); expect(calls[1]).toEqual(calls[0]);
  expect(await page.evaluate(() => (window as unknown as StaffWindow).staffFixture.snapshot.staff.filter(row => row.data.name === "합성 미확인 저장 직원").length)).toBe(1);
});

test("a late post-save private refresh cannot restore data after an account change", async ({ page }) => {
  await setup(page);
  await page.getByRole("table", { name: "내부 직원 기본정보" }).locator("tbody tr").first().getByRole("button", { name: "상세·수정", exact: true }).click();
  await page.getByLabel("성명", { exact: true }).fill("합성 이전계정 저장 직원");
  await page.evaluate(() => { (window as unknown as StaffWindow).staffFixture.flags.holdPostWriteRead = true; });
  await page.getByRole("button", { name: "기본정보 저장", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as StaffWindow).staffFixture.readReleases.length)).toBe(1);
  await page.evaluate(({ userId, projectId }) => (window as unknown as StaffWindow).staffFixture.workspace.connect({ userId, projectId }), { userId: nextActor, projectId });
  await expect(page.locator("#staff-directory-workspace")).toContainText("합성 신규계정 직원");
  await page.evaluate(() => (window as unknown as StaffWindow).staffFixture.readReleases[0]());
  await expect(page.locator("#staff-directory-workspace")).not.toContainText("합성 이전계정 저장 직원");
  await expect(page.locator("#staff-directory-workspace")).toContainText("합성 신규계정 직원");
  await page.evaluate(() => (window as unknown as StaffWindow).staffFixture.workspace.clearPrivate());
  await expect(page.locator("#staff-directory-workspace")).not.toContainText("합성 신규계정 직원");
});

test("denied private reads clear prior names and never pretend to be an empty roster", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => { (window as unknown as StaffWindow).staffFixture.flags.denyRead = true; });
  await page.getByRole("button", { name: "명부 새로고침", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("합성 인사관리 권한 회수");
  await expect(page.getByRole("table", { name: "내부 직원 기본정보" })).toHaveCount(0);
  await expect(page.locator("#staff-directory-workspace")).not.toContainText("합성가 직원");
});
