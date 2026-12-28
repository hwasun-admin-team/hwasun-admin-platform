import { expect, test, type Page } from "@playwright/test";
import type { JournalSnapshot } from "../../src/journal-model";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";
import { educationOrigin } from "./education-shared-fixture";

async function journalAccount(page: Page, actor: "teacher" | "staff") {
  const service = rolePageRouteService();
  service.policies.set("instructor", ["dashboard-instructor", "education-programs", "education-journal"]);
  service.policies.set("education", ["dashboard-staff", "documents-library", "education-journal"]);
  const api = await service.attach(page);
  const assigned = api.operations.programs.find(p => p.id === ids.program)!;
  const snapshot: JournalSnapshot = {
    projectId: ids.project, actorId: ids[actor], canManage: actor === "staff", canReview: false, canApprove: false,
    instructors: actor === "teacher" ? [] : [{ id: ids.instructor, name: assigned.data.instructorName, linked: true }],
    programs: [{
      id: assigned.id, instructorId: ids.instructor, assignmentRevision: 1, revision: 1, canWrite: actor === "teacher",
      data: { ...assigned.data, scheduleMode: "specific_dates", sessionDates: ["2025-09-01", "2025-09-08"], notes: "" },
    }],
    journals: [],
  };
  const requests: string[] = [];
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_journal_snapshot`, route => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    const token = request.headers().authorization.replace(/^Bearer /i, "");
    expect(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub).toBe(ids[actor]);
    expect(request.postDataJSON()).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids[actor] });
    requests.push(ids[actor]);
    return route.fulfill({ json: snapshot });
  });
  await loginAccessActor(page, actor);
  const unrelated: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (/\/rest\/v1\/(?:rpc\/)?portal_(?:people|operations|documents?|foundation|account_admin|operator_admin|inventory)/.test(path)) unrelated.push(path);
  });
  return { service, requests, unrelated, api };
}

test("a linked instructor opens the assigned journal from the dashboard and loses access when blocked", async ({ page }) => {
  const { service, requests, unrelated, api } = await journalAccount(page, "teacher");
  await goTo(page, "안내");
  const link = page.getByRole("button", { name: "교육일지 작성·이어쓰기", exact: true });
  await expect(link).toBeVisible();
  expect(requests).toHaveLength(0);
  await link.click();
  await expect(page).toHaveURL(/view=education-journal/);
  const journal = page.locator("#structured-journal");
  await expect(journal.getByRole("heading", { name: "교육일지", exact: true })).toBeVisible();
  await expect(journal).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
  await expect(journal.locator("[data-jp-week]")).toBeVisible();
  await journal.locator("[data-jp-suggest]").first().click();
  await expect(journal.locator('[data-sj-field="content"]').first()).toBeEditable();
  await expect(journal.locator('[data-photo="0"]')).toHaveCount(1);
  await expect(journal.locator('[data-admin-only], [data-mode="status"], [data-mode="report"], [data-mode="instructors"]')).toHaveCount(0);
  await expect(journal.locator("[data-journal-guide]")).toHaveAccessibleName("교육일지 사용법");
  await expect(journal).not.toContainText(/SYNTHETIC_OTHER_PROGRAM|SYNTHETIC_ASSIGNED_LEARNER/);
  await expect(page.locator("#foundation-library, #document-upload, #teacher-programs-workspace")).toHaveCount(0);
  expect(requests.length).toBeGreaterThan(0);
  await goTo(page, "안내");
  await expect(link).toBeVisible();
  const count = requests.length;
  service.blockedPages.set("instructor", ["education-journal"]);
  await link.click();
  await expect(page.locator("#role-page-access-gate")).toContainText("차단");
  await expect(page.locator('#structured-journal, [data-go="교육일지 작업실"], option[value="교육일지 작업실"]')).toHaveCount(0);
  expect(requests).toHaveLength(count);
  expect(unrelated).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

test("education staff access the journal through its own menu without loading the protected library", async ({ page }) => {
  const { requests, unrelated, api } = await journalAccount(page, "staff");
  await page.locator('#admin-sidebar [data-go="교육일지 작업실"]').first().click();
  await expect(page.locator("#structured-journal").getByRole("heading", { name: "교육일지", exact: true })).toBeVisible();
  await expect(page.locator("#foundation-intake, #foundation-library, #document-upload")).toHaveCount(0);
  expect(requests.length).toBeGreaterThan(0);
  expect(unrelated).toEqual([]);
  expect(api.unexpected).toEqual([]);
});
