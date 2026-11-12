import { expect, it } from "vitest";
import { accessRouteAllowed, categoryForPage } from "../src/account-routing";
import { emptyAccessPermissions } from "../src/account-access-model";
import type { AccessProject } from "../src/account-access-types";
const base = (mode: "staff" | "instructor" = "staff"): AccessProject => ({ id: "97000000-0000-4000-8000-000000000001", label: "합성 기관", code: "synthetic", canManage: false, mode, permissions: emptyAccessPermissions(), accountRevision: 1, instructorId: mode === "instructor" ? "97000000-0000-4000-8000-000000000002" : null });
it("maps sidebar destinations to the actual data permission categories", () => {
  expect(categoryForPage("교육과정")).toBe("programs"); expect(categoryForPage("시간표")).toBe("programs");
  expect(categoryForPage("강사·계약")).toBe("instructors"); expect(categoryForPage("기초자료 연결")).toBe("documents");
  expect(categoryForPage("사용자·권한")).toBeNull();
});
it("lets staff open only granted categories and their own dashboard", () => {
  const scope = base(); scope.permissions.learners.read = true;
  expect(accessRouteAllowed(scope, "교육생")).toBe(true); expect(accessRouteAllowed(scope, "교육과정")).toBe(false);
  expect(accessRouteAllowed(scope, "직원 대시보드")).toBe(true); expect(accessRouteAllowed(scope, "기관·기준정보")).toBe(false);
  expect(accessRouteAllowed(scope, "사용자·권한")).toBe(false);
});
it("limits teachers to the dedicated assigned-program and document views", () => {
  const scope = base("instructor"); scope.permissions.programs.read = scope.permissions.enrollments.read = scope.permissions.documents.read = true;
  expect(accessRouteAllowed(scope, "외부강사 대시보드")).toBe(true); expect(accessRouteAllowed(scope, "교육과정")).toBe(true);
  expect(accessRouteAllowed(scope, "교육생")).toBe(false); expect(accessRouteAllowed(scope, "구매·물품")).toBe(false);
  expect(accessRouteAllowed(scope, "기초자료 연결")).toBe(true);
});
it("keeps unsupported or unapproved areas closed even if a presentation role changes", () => {
  const scope = base(); expect(accessRouteAllowed(scope, "교육과정")).toBe(false); expect(accessRouteAllowed(scope, "출결")).toBe(false);
  scope.permissions.programs.read = true; expect(accessRouteAllowed(scope, "출결")).toBe(false);
  expect(accessRouteAllowed(scope, "내 계정")).toBe(true);
});
