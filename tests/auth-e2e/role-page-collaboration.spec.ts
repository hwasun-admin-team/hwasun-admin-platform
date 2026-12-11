import { expect, test } from "@playwright/test";
import { actors, educationOrigin, mockSharedEducation, projects } from "./education-shared-fixture";
import { replyRolePageRead } from "../role-page-fixture";
import { chooseProject, goTo } from "../ui-navigation";

test("checked collaboration pages read only the current page's collections when switching pages or refreshing a denied URL", async ({ page }) => {
  const api = await mockSharedEducation(page, "developer");
  const reads: string[] = [], collections = new Set(["tasks", "phases", "decisions", "feedback", "reviews", "replies"]);
  page.on("request", req => {
    const match = new URL(req.url()).pathname.match(/^\/rest\/v1\/portal_([a-z]+)$/);
    if (match && collections.has(match[1])) reads.push(match[1]);
  });
  await page.route(educationOrigin + "/rest/v1/rpc/portal_account_entry", route => {
    expect(route.request().postDataJSON()).toEqual({ p_expected_actor_id: actors.a, p_include_signups: true, p_include_receiving: true });
    return route.fulfill({ json: { contractVersion: "account-access-1", actorId: actors.a, projects: [], requests: [], institutions: [] } });
  });
  let policyReads = 0;
  await page.route(educationOrigin + "/rest/v1/rpc/portal_role_page_read_v5", route => {
    policyReads++;
    return replyRolePageRead(route, {
      actorId: actors.a, projectId: projects.first, role: "staff", allowedPages: ["tasks", "feedback", "roadmap"],
    });
  });
  await page.goto("/?view=account");
  await page.locator("#login-form [name=email]").fill("a@example.invalid");
  await page.locator("#auth-password").fill("synthetic-document-fixture-password");
  await page.locator("#login-form button[type=submit]").click();
  await chooseProject(page, projects.first);
  expect(reads).toEqual([]);

  await goTo(page, "작업 보드");
  await expect(page.locator("#task-filters")).toBeVisible();
  await expect.poll(() => [...reads]).toEqual(["tasks"]);
  reads.length = 0;
  const beforeFeedback = policyReads;
  await goTo(page, "제안·검수");
  await expect(page.locator("#feedback-count")).toBeVisible();
  await expect.poll(() => [...reads].sort()).toEqual(["feedback", "replies", "reviews"]);
  expect(policyReads - beforeFeedback).toBe(1);
  reads.length = 0;
  await goTo(page, "로드맵");
  await expect(page.getByRole("heading", { name: "프로젝트 나무 · 작업 로드맵" })).toBeVisible();
  await expect.poll(() => [...reads].sort()).toEqual(["phases", "tasks"]);
  reads.length = 0;

  await page.goto("/?view=decisions");
  await chooseProject(page, projects.first);
  await expect(page.locator("#role-page-access-gate")).toBeVisible();
  expect(reads).toEqual([]);
  expect(api.unexpected).toEqual([]);
});
