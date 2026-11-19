import { expect, test } from "vitest";
import { catalog } from "../src/administration-catalog";
import { categoryForPage } from "../src/account-routing";
import { rolePageAvailability, rolePageRequirement } from "../src/role-page-presentation";

const screen = (view: string) => catalog.find(row => row.view === view)!;

test("managed role settings reflect the existing account data categories", () => {
  for (const role of ["education", "education-lead", "deputy", "admin", "instructor", "volunteer"] as const) {
    const reachable = catalog.filter(row => rolePageAvailability(role, row) !== "unavailable");
    for (const row of reachable) {
      if (row.menu === "dashboard" || ["account", "help", "profile"].includes(row.view)) continue;
      const category = categoryForPage(row.page);
      expect(category, role + " " + row.view).toBeTruthy();
      if (role === "instructor") expect(["programs", "enrollments", "documents"]).toContain(category);
      if (role === "volunteer") expect(category).toBe("programs");
    }
  }
  expect(rolePageAvailability("education", screen("education-programs"))).toBe("standard");
  expect(rolePageAvailability("education", screen("operations-inventory"))).toBe("conditional");
  expect(rolePageAvailability("admin", screen("operations-inventory"))).toBe("standard");
  for (const view of ["people-staff", "finance-budgets", "people-leave", "roadmap", "dashboard-director"]) {
    expect(rolePageAvailability("education", screen(view)), view).toBe("unavailable");
  }
});

test("manager recovery and legacy shared membership are distinct page requirements", () => {
  expect(rolePageRequirement("operator", screen("settings-access"))).toContain("기관 권한 관리자");
  expect(rolePageRequirement("operator", screen("settings-audit"))).toBe("기관 관리 권한 필요");
  for (const view of ["roadmap", "tasks", "feedback", "handoff"]) {
    expect(rolePageRequirement("staff", screen(view))).toBe("공동개발 회원 권한 필요");
  }
  expect(rolePageAvailability("staff", screen("finance-budgets"))).toBe("unavailable");
  expect(rolePageAvailability("instructor", screen("education-students"))).toBe("unavailable");
  expect(rolePageAvailability("instructor", screen("people-instructors"))).toBe("unavailable");
});

test("classifies common work by page and keeps restricted common documents out of volunteer and external instructor settings", () => {
  for (const view of ["operations-meetings", "evaluation-reports", "documents-library"]) {
    expect(rolePageAvailability("education-lead", screen(view))).toBe("conditional");
    expect(rolePageAvailability("instructor", screen(view))).toBe("unavailable");
    expect(rolePageAvailability("volunteer", screen(view))).toBe("unavailable");
  }
  expect(rolePageAvailability("deputy", screen("operations-meetings"))).toBe("standard");
  expect(rolePageAvailability("deputy", screen("settings-access"))).toBe("unavailable");
});
