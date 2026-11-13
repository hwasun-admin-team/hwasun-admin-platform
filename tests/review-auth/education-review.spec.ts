import { test, expect } from "@playwright/test";
import {
  mockPeopleOperations,
  login,
  projects,
  actors,
} from "../people-route-fixture";
import { chooseProject, goTo } from "../ui-navigation";
import { emptyPeopleData } from "../../src/people-model";
import type { PersonRecord } from "../../src/people-types";
test("authenticated direct curriculum hydration loads linked types and learner charts filter actual records", async ({
  page,
}, info) => {
  const api = await mockPeopleOperations(page),
    directory = api.peopleSnapshots.get(projects.a)!,
    ops = api.snapshots.get(projects.a)!;
  const stamp = {
    revision: 1,
    updatedAt: "2026-11-13T00:00:00Z",
    updatedBy: actors.a,
  };
  const person = (
    n: number,
    kind: "instructor" | "learner",
    status: "active" | "inactive" = "active",
    engagementType: "internal" | "external" | "unspecified" = "unspecified",
  ): PersonRecord => ({
    id: `85000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    ...stamp,
    kind,
    baseRevision: kind === "learner" ? 1 : null,
    institutionNumber: kind === "learner" ? `SYNTHETIC-${n}` : null,
    source: null,
    data: {
      ...emptyPeopleData(),
      name: `SYNTHETIC_${n}`,
      status,
      engagementType,
    },
  });
  const internal = person(1, "instructor", "active", "internal"),
    external = person(2, "instructor", "active", "external"),
    active = person(3, "learner"),
    inactive = person(4, "learner", "inactive");
  directory.people.push(internal, external, active, inactive);
  const field = "86000000-0000-4000-8000-000000000001";
  directory.fields.push({
    id: field,
    revision: 1,
    data: {
      kind: "learner",
      label: "장애유형",
      type: "text",
      choices: [],
      active: true,
    },
  });
  active.data.extraValues[field] = "SYNTHETIC_TYPE";
  directory.assignments.push(
    {
      programId: ops.programs[0].id,
      instructorId: internal.id,
      revision: 1,
      notes: "",
    },
    {
      programId: ops.programs[1].id,
      instructorId: external.id,
      revision: 1,
      notes: "",
    },
  );
  await page.goto("/?view=account");
  await login(page);
  await goTo(page, "교육과정");
  await expect(page.locator(".oe-day-stat").first()).toContainText("내부 1");
  await expect(page.locator(".oe-day-stat").first()).toContainText("외부 1");
  await page.reload();
  await chooseProject(page, projects.a);
  await expect(page.locator(".oe-day-stat").first()).toContainText("내부 1");
  await expect(page.locator(".oe-day-stat").first()).toContainText("외부 1");
  await goTo(page, "교육생");
  await page.locator("#pw-status").selectOption("all");
  await expect(page.locator(".pw-summary strong")).toHaveText([
    "2명",
    "1명",
    "1명",
  ]);
  await expect(page.locator(".pw-disability-chart")).toContainText(
    "SYNTHETIC_TYPE",
  );
  await expect(page.locator(".pw-disability-chart")).toContainText("50.0%");
  await page.locator("#pw-status").selectOption("active");
  await expect(page.locator(".pw-summary strong").first()).toHaveText("2명");
  await expect(page.locator(".pw-disability-chart")).toContainText("100.0%");
  await expect(page.locator("[data-pw-person]")).toHaveCount(1);
  await page.screenshot({
    path: `test-results/education-review-auth/learners-${info.project.name}.png`,
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
  await goTo(page, "강사·계약");
  await page.locator(`[data-pw-edit="${internal.id}"]`).click();
  await page.locator("#pw-person-engagementType").selectOption("external");
  await page.locator("#pw-person-form button[type=submit]").click();
  await expect(page.locator("#pw-person-form")).toHaveCount(0);
  await goTo(page, "교육과정");
  await expect(page.locator(".oe-day-stat").first()).toContainText("내부 0");
  await expect(page.locator(".oe-day-stat").first()).toContainText("외부 2");
  expect(api.unexpected).toEqual([]);
});
