import { expect, test } from "@playwright/test";
import type { LeaveCommand, LeaveRequest, LeaveSnapshot } from "../../src/leave-types";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

/** Synthetic HTTP service exercises main.ts -> authenticated repository -> UI.
 * No live account, personal document or actual database is used. */
test("main lazily connects HR after navigation and saves a scoped full/quarter-day request into pending statistics", async ({ page }) => {
  const docs = await mockDocuments(page, "developer");
  const stamp = "2026-11-11T01:00:00.000Z";
  const grantId = "81000000-0000-4000-8000-000000000001";
  const profile = { userId: actors.a, displayName: "합성 연차 신청자", affiliation: "합성 소속", jobTitle: "합성 직원", hiredOn: "2024-01-01", verified: true, revision: 1 };
  const applicant = { displayName: profile.displayName, affiliation: profile.affiliation, jobTitle: profile.jobTitle, hiredOn: profile.hiredOn };
  const historical = (id: string, date: string, units: number, status: "approved" | "used"): LeaveRequest => ({
    id, userId: actors.a, applicant, form: { kind: "annual", reason: "합성 기존 신청", contact: "", startTime: "09:00", endTime: "13:00", appliedOn: "2026-09-01", grantId },
    allocations: [{ date, units }], units, status, cancellationFrom: null, revision: 3, submittedAt: stamp, decidedBy: actors.b, decidedAt: stamp, decisionNote: "합성 처리 근거", createdAt: stamp, updatedAt: stamp,
  });
  const state: LeaveSnapshot = {
    contractVersion: "leave-1", projectId: projects.first, actorId: actors.a, initialized: true, canInitialize: false, canManage: false, managerIds: [], profiles: [profile],
    grants: [{ id: grantId, userId: actors.a, periodStart: "2026-01-01", periodEnd: "2026-12-31", totalUnits: 60, openingUsage: [{ month: "2026-09", units: 8 }], note: "합성 출근율80% 및 이전 원장 대조", confirmedBy: actors.b, confirmedAt: stamp, revision: 1, basis: { asOf: "2026-11-01", attendance80: true, confirmedFullMonths: 10 } }],
    requests: [historical("82000000-0000-4000-8000-000000000001", "2026-10-12", 1, "used"), historical("82000000-0000-4000-8000-000000000002", "2026-11-20", 2, "approved")], events: [],
  };
  const reads: { actor: string; project: string }[] = [];
  const writes: { actor: string; project: string; operationId: string; command: LeaveCommand }[] = [];
  const receiptSignatures = new Map<string, string>();
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_leave_*`, async route => {
    const body = route.request().postDataJSON();
    const respond = (value: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
    if (body.p_expected_actor_id !== actors.a || body.p_project_id !== projects.first) return respond({ code: "42501", message: "synthetic scope denied" }, 403);
    if (new URL(route.request().url()).pathname.endsWith("portal_leave_read")) {
      reads.push({ actor: body.p_expected_actor_id, project: body.p_project_id });
      return respond(structuredClone(state));
    }
    const command = structuredClone(body.p_command) as LeaveCommand;
    writes.push({ actor: body.p_expected_actor_id, project: body.p_project_id, operationId: body.p_request_id, command });
    const signature = JSON.stringify(command), previous = receiptSignatures.get(body.p_request_id);
    if (previous) return previous === signature ? respond(structuredClone(state)) : respond({ code: "40001", message: "synthetic receipt mismatch" }, 409);
    if (command.type === "saveRequest" && command.expectedRevision === 0) {
      const request: LeaveRequest = { id: command.id, userId: actors.a, applicant, form: command.form, allocations: command.allocations, units: command.allocations.reduce((sum, allocation) => sum + allocation.units, 0), status: "draft", cancellationFrom: null, revision: 1, submittedAt: null, decidedBy: null, decidedAt: null, decisionNote: "", createdAt: stamp, updatedAt: stamp };
      state.requests.push(request);
    } else if (command.type === "transition" && command.action === "submit") {
      const request = state.requests.find(request => request.id === command.id);
      if (!request || request.revision !== command.expectedRevision || request.status !== "draft") return respond({ code: "40001", message: "synthetic revision mismatch" }, 409);
      request.status = "submitted"; request.revision++; request.submittedAt = stamp; request.updatedAt = stamp;
    } else return respond({ code: "22023", message: "synthetic command not supported" }, 400);
    receiptSignatures.set(body.p_request_id, signature);
    return respond(structuredClone(state));
  });

  await page.goto("/?view=education-journal");
  await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
  await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-document-fixture-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await chooseProject(page, projects.first);
  await goTo(page, "교육일지 작업실");
  await expect(page.locator("#document-library-status")).toContainText("공동 보관함 ·");
  await page.locator("#document-refresh").click();
  await expect.poll(() => docs.reads.length).toBeGreaterThan(0);
  // A completed authenticated unrelated workflow must not fetch HR records.
  expect(reads).toEqual([]);
  expect(writes).toEqual([]);

  await goTo(page, "연차·복무");
  const workspace = page.locator("#leave-workspace");
  await expect(workspace).toContainText("본인 기록 · 서버 권한 확인");
  await expect(workspace.locator('#leave-profile-form [name="displayName"]')).toHaveValue(profile.displayName);
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.every(read => read.actor === actors.a && read.project === projects.first)).toBe(true);
  await workspace.locator('[data-leave-action="new"]').click();
  const form = workspace.locator("#leave-request-form");
  await form.locator('[name="start"]').fill("2026-12-07");
  await form.locator('[name="end"]').fill("2026-12-08");
  await form.locator('[name="startTime"]').fill("09:00");
  await form.locator('[name="endTime"]').fill("11:00");
  await form.locator('[name="reason"]').fill("합성 개인 사유 — 통계 미노출 확인");
  await form.locator('[name="contact"]').fill("010-0000-0000");
  await workspace.locator('[data-leave-action="generate"]').click();
  await workspace.locator("[data-allocation]").nth(1).selectOption("1");
  await expect(workspace.locator("#leave-live-units")).toContainText("1.25");
  await form.getByRole("button", { name: "작성본 서버 저장", exact: true }).click();
  await expect(workspace.locator('[data-leave-transition="submit"]')).toBeEnabled();
  expect(writes).toHaveLength(1);
  const saved = writes[0].command;
  expect(saved.type).toBe("saveRequest");
  if (saved.type !== "saveRequest") throw new Error("Expected synthetic saveRequest");
  expect(saved.allocations).toEqual([{ date: "2026-12-07", units: 4 }, { date: "2026-12-08", units: 1 }]);
  expect(saved.form.grantId).toBe(grantId);
  page.once("dialog", dialog => dialog.accept());
  await workspace.locator('[data-leave-transition="submit"]').click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].command).toMatchObject({ type: "transition", id: saved.id, action: "submit", expectedRevision: 1 });
  await expect(workspace.locator(".leave-badge").filter({ hasText: "승인 요청" })).toBeVisible();

  await workspace.getByRole("tab", { name: "통계·원장", exact: true }).click();
  const table = workspace.locator("table").first();
  const december = table.locator("tbody tr").nth(11);
  await expect(december.locator("td").nth(3)).toHaveText("1.25");
  await expect(table.locator("tfoot td").nth(0)).toHaveText("2");
  await expect(table.locator("tfoot td").nth(1)).toHaveText("0.25");
  await expect(table.locator("tfoot td").nth(2)).toHaveText("0.5");
  await expect(table).not.toContainText("합성 개인 사유");
  await expect(table).not.toContainText("010-0000-0000");
  expect(writes.every(write => write.actor === actors.a && write.project === projects.first)).toBe(true);
  expect(new Set(writes.map(write => write.operationId)).size).toBe(2);
  expect(docs.portal.unexpected).toEqual([]);
  expect(docs.unexpected).toEqual([]);
  expect(pageErrors).toEqual([]);
});
