import { openLegacyWorkroom } from "../ui-navigation";
import { expect, test } from "@playwright/test";
import type { LeaveCommand, LeaveRequest, LeaveSnapshot } from "../../src/leave-types";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

// Synthetic service only: real main -> account/project -> v2 repository -> UI.
test("main keeps fixed account fields, hourly same-date rows and nominated two-stage pending totals", async ({ page }) => {
  const docs = await mockDocuments(page, "developer");
  const accountReads: string[] = [];
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_account_entry`, route => {
    const request = route.request();
    const token = request.headers().authorization?.replace(/^Bearer /i, "");
    expect(request.method()).toBe("POST");
    expect(token).toBeTruthy();
    expect(JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub).toBe(actors.a);
    expect(request.postDataJSON()).toEqual({ p_expected_actor_id: actors.a, p_include_signups: true });
    accountReads.push(actors.a);
    // Collaboration membership grants no managed business account or operator role.
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({
      contractVersion: "account-access-1", actorId: actors.a, institutions: [], projects: [], requests: [],
    }) });
  });
  const stamp = "2026-11-11T01:00:00.000Z", grantId = "81000000-0000-4000-8000-000000000001";
  const profile = { userId: actors.a, displayName: "합성 연차 신청자", affiliation: "합성 소속", jobTitle: "합성 직원", hiredOn: "2024-01-01", defaultContact: "010-0000-0000", verified: true, revision: 1 };
  const applicant = { displayName: profile.displayName, affiliation: profile.affiliation, jobTitle: profile.jobTitle, hiredOn: profile.hiredOn };
  const historical = (id: string, date: string, units: number, status: "approved" | "used"): LeaveRequest => ({
    id, userId: actors.a, applicant, form: { kind: "annual", reason: "합성 과거 기록", contact: "", startTime: "", endTime: "", appliedOn: "2026-09-01", grantId },
    allocations: [{ date, units }], units, status, cancellationFrom: null, revision: 3, submittedAt: stamp, decidedBy: actors.b, decidedAt: stamp, decisionNote: "합성 이전 처리", createdAt: stamp, updatedAt: stamp,
    approval: { stage: "legacy", viceApproverId: null, directorApproverId: null, author: null, vice: null, director: null },
  });
  const state: LeaveSnapshot = {
    contractVersion: "leave-2", projectId: projects.first, actorId: actors.a, initialized: true, canInitialize: false, canManage: false, canReview: false,
    approvers: [{ userId: actors.b, displayName: "합성 부원장", stage: "vice" }, { userId: actors.n, displayName: "합성 원장", stage: "director" }], managerIds: [], profiles: [profile],
    grants: [{ id: grantId, userId: actors.a, periodStart: "2026-01-01", periodEnd: "2026-12-31", totalUnits: 60, openingUsage: [{ month: "2026-09", units: 8 }], note: "합성 출근율 및 기존 원장 대조", confirmedBy: actors.b, confirmedAt: stamp, revision: 1, basis: { asOf: "2026-11-01", attendance80: true, confirmedFullMonths: 10 } }],
    requests: [historical("82000000-0000-4000-8000-000000000001", "2026-10-12", 1, "used"), historical("82000000-0000-4000-8000-000000000002", "2026-11-20", 2, "approved")], events: [],
  };
  const reads: unknown[] = [], writes: { actor: string; project: string; operationId: string; command: LeaveCommand }[] = [], errors: string[] = [];
  const receipts = new Map<string, string>();
  page.on("pageerror", error => errors.push(error.message));
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_leave_*`, async route => {
    const body = route.request().postDataJSON();
    const respond = (value: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
    if (body.p_expected_actor_id !== actors.a || body.p_project_id !== projects.first) return respond({ code: "42501" }, 403);
    if (new URL(route.request().url()).pathname.endsWith("portal_leave_read_v2")) { reads.push(body); return respond(structuredClone(state)); }
    expect(route.request().url()).toContain("portal_leave_command_v2");
    const command = structuredClone(body.p_command) as LeaveCommand;
    writes.push({ actor: body.p_expected_actor_id, project: body.p_project_id, operationId: body.p_request_id, command });
    const signature = JSON.stringify(command), previous = receipts.get(body.p_request_id);
    if (previous) return previous === signature ? respond(structuredClone(state)) : respond({ code: "40001" }, 409);
    if (command.type === "saveRequest" && command.expectedRevision === 0) {
      state.requests.push({ id: command.id, userId: actors.a, applicant, form: command.form, allocations: command.allocations, units: command.allocations.reduce((sum, row) => sum + row.units, 0), status: "draft", cancellationFrom: null, revision: 1, submittedAt: null, decidedBy: null, decidedAt: null, decisionNote: "", createdAt: stamp, updatedAt: stamp,
        approval: { stage: "author", viceApproverId: null, directorApproverId: null, author: null, vice: null, director: null } });
    } else if (command.type === "transition" && command.action === "submit") {
      const request = state.requests.find(row => row.id === command.id);
      if (!request || request.revision !== command.expectedRevision || request.status !== "draft") return respond({ code: "40001" }, 409);
      expect(command.viceApproverId).toBe(actors.b); expect(command.directorApproverId).toBe(actors.n);
      request.status = "submitted"; request.revision++; request.submittedAt = stamp; request.updatedAt = stamp;
      request.approval = { stage: "vice", viceApproverId: actors.b, directorApproverId: actors.n, author: { userId: actors.a, displayName: profile.displayName, at: stamp, note: "" }, vice: null, director: null };
    } else return respond({ code: "22023" }, 400);
    receipts.set(body.p_request_id, signature); return respond(structuredClone(state));
  });
  await page.goto("/?view=education-journal");
  await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
  await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-document-fixture-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await chooseProject(page, projects.first); await goTo(page, "공동 교육일지 DEV");
  if (await page.locator(".document-raw-files > summary").isVisible()) await openLegacyWorkroom(page);
  await expect(page.locator("#document-library-status")).toContainText("공동 보관함 ·");
  await page.locator("#document-refresh").click(); await expect.poll(() => docs.reads.length).toBeGreaterThan(0);
  expect(reads).toEqual([]); expect(writes).toEqual([]);
  await goTo(page, "연차·복무");
  const workspace = page.locator("#leave-workspace");
  await expect(workspace).toContainText("본인 기록 · 서버 권한 확인");
  await workspace.locator('[data-leave-action="new"]').click();
  const form = workspace.locator("#leave-request-form");
  await expect(form).toContainText(profile.displayName); await expect(form).toContainText(profile.hiredOn);
  await expect(form.locator('[name="displayName"], [name="hiredOn"]')).toHaveCount(0);
  await expect(form.locator('[name="contact"]')).toHaveValue(profile.defaultContact);
  await form.locator('[name="start"]').fill("2026-12-07"); await form.locator('[name="end"]').fill("2026-12-07");
  await form.locator('[name="reason"]').fill("합성 개인 사유 — 통계 미노출");
  await form.locator('[name="contact"]').fill("010-1111-1111");
  await workspace.locator('[data-leave-action="generate"]').click();
  await workspace.locator('[data-row-field="preset"]').first().selectOption("hour");
  await workspace.locator('[data-row-action="duplicate"]').first().click();
  const second = workspace.locator('[data-row-index]').nth(1);
  await second.locator('[data-row-field="startTime"]').fill("15:00");
  await second.locator('[data-row-field="endTime"]').fill("16:00");
  await expect(workspace.locator("#leave-live-units")).toContainText("0.25");
  await expect(workspace.locator("#leave-live-hours")).toContainText("2");
  await expect(workspace.locator("#leave-vice-approver")).toHaveValue(actors.b);
  await expect(workspace.locator("#leave-director-approver")).toHaveValue(actors.n);
  await form.getByRole("button", { name: "작성본 서버 저장", exact: true }).click();
  await expect(workspace.locator('[data-leave-transition="submit"]')).toBeEnabled();
  expect(writes).toHaveLength(1);
  const saved = writes[0].command;
  if (saved.type !== "saveRequest") throw new Error("Expected saveRequest");
  expect(saved.allocations).toEqual([{ date: "2026-12-07", units: 0.5, startTime: "09:00", endTime: "10:00" }, { date: "2026-12-07", units: 0.5, startTime: "15:00", endTime: "16:00" }]);
  expect(saved.form.contact).toBe("010-1111-1111"); expect(state.profiles[0].defaultContact).toBe("010-0000-0000");
  page.once("dialog", dialog => dialog.accept()); await workspace.locator('[data-leave-transition="submit"]').click();
  await expect.poll(() => writes.length).toBe(2);
  await expect(workspace).toContainText("부원장");
  expect(state.requests.at(-1)?.status).toBe("submitted"); expect(state.requests.at(-1)?.approval?.stage).toBe("vice");
  await workspace.getByRole("tab", { name: "통계·원장", exact: true }).click();
  const table = workspace.locator("table").first(), december = table.locator("tbody tr").nth(11);
  await expect(december.locator("td").nth(3)).toContainText("0.25");
  await expect(table).not.toContainText("합성 개인 사유"); await expect(table).not.toContainText("010-1111-1111");
  expect(new Set(writes.map(row => row.operationId)).size).toBe(2);
  expect(accountReads.length).toBeGreaterThan(0);
  expect(docs.portal.unexpected).toEqual([]); expect(docs.unexpected).toEqual([]); expect(errors).toEqual([]);
});
