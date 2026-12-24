import { staffDutyPage } from "./staff-duty-access";
import type { AccessCategory, AccessPermissions, AccessProject } from "./account-access-types";
import { findScreen, isCommonWorkGroup } from "./administration-catalog";

const existingCategories: Readonly<Record<string, AccessCategory>> = {
  "교육과정": "programs", "시간표": "programs", "학사일정": "programs", "교육생": "learners", "수강배정": "enrollments", "예비수강신청": "enrollments",
  "강사·계약": "instructors", "구매·물품": "inventory", "도서관리": "inventory", "기초자료 연결": "documents",
  "교육일지 작업실": "documents", "공동 교육일지 DEV": "documents",
};

/** Shared internal work pages, excluding inventory and foundation which have dedicated access paths. */
export function isCommonDocumentPage(page: string): boolean {
  const screen = findScreen(page);
  return page !== staffDutyPage && !!screen && isCommonWorkGroup(screen.menu) && screen.view !== "operations-inventory" && screen.policyView !== "operations-inventory" && screen.view !== "foundation-data";
}

export function categoryForPage(page: string): AccessCategory | null {
  if (Object.hasOwn(existingCategories, page)) return existingCategories[page];
  return isCommonDocumentPage(page) ? "documents" : null;
}

type PageAccessScope = { mode: AccessProject["mode"]; permissions?: AccessPermissions; instructorId?: string | null };

export function accessRouteAllowed(project: PageAccessScope, page: string, approvedVolunteer = false): boolean {
  if (page === "예비수강신청") return project.mode !== "instructor" && ["수강배정", "교육생", "교육과정"].every(name => accessRouteAllowed(project, name, approvedVolunteer));
  if (page === staffDutyPage) return false; // Separately gated by the verified staff workspace.
  if (["안내", "내 계정", "계정 생성", "내정보", "도움말"].includes(page)) return true;
  if (project.mode === "operator") return true;
  // A journal reads a program and its lesson records. A teacher never needs
  // general document write access. The journal RPC verifies each assignment.
  if (page === "교육일지 작업실") {
    const grants = project.permissions;
    if (approvedVolunteer || !grants?.programs.read || !grants.documents.read) return false;
    return project.mode === "instructor" ? !!project.instructorId : grants.programs.write || grants.documents.write;
  }
  if (page === "공동 교육일지 DEV" && project.mode === "instructor") return false;
  if (page === (project.mode === "instructor" ? "외부강사 대시보드" : "직원 대시보드")) return true;
  if (page === "구매·물품" && project.mode === "staff" && !approvedVolunteer && project.permissions?.inventory.receive === true) return true;
  if (isCommonDocumentPage(page) && (project.mode !== "staff" || approvedVolunteer)) return false;
  const category = categoryForPage(page);
  if (!category || !project.permissions?.[category]?.read) return false;
  return project.mode !== "instructor" || ["programs", "enrollments", "documents"].includes(category);
}
export function fullAccessPermissions(): AccessPermissions {
  return Object.fromEntries(["programs", "learners", "enrollments", "instructors", "inventory", "documents"].map(category => [category, { read: true, write: true, delete: true }])) as AccessPermissions;
}
