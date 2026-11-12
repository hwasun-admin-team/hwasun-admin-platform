import type { AccessCategory, AccessPermissions, AccessProject } from "./account-access-types";

export const categoryForPage = (page: string): AccessCategory | null => ({ "교육과정": "programs", "시간표": "programs", "교육생": "learners", "수강배정": "enrollments", "강사·계약": "instructors", "구매·물품": "inventory", "기초자료 연결": "documents", "교육일지 작업실": "documents", "공동 교육일지 DEV": "documents" } as Record<string, AccessCategory>)[page] ?? null;
export function accessRouteAllowed(project: AccessProject, page: string): boolean {
  if (["안내", "내 계정", "계정 생성"].includes(page)) return true;
  if (project.mode === "operator") return true;
  if (page === (project.mode === "instructor" ? "외부강사 대시보드" : "직원 대시보드")) return true;
  const category = categoryForPage(page);
  if (!category || !project.permissions[category].read) return false;
  return project.mode !== "instructor" || ["programs", "enrollments", "documents"].includes(category);
}
export function fullAccessPermissions(): AccessPermissions {
  return Object.fromEntries(["programs", "learners", "enrollments", "instructors", "inventory", "documents"].map(category => [category, { read: true, write: true, delete: true }])) as AccessPermissions;
}
