import { type AdministrationScreen } from "./administration-catalog";
import { businessHomePages } from "./administration-shell";
import { categoryForPage } from "./account-routing";
import { buildAccessPresetPermissions } from "./account-access-presets";
import { rolePageMandatoryPages } from "./role-page-access-model";
import type { RolePageAccessRole } from "./role-page-access-types";

const teamAccess = {
  education: buildAccessPresetPermissions("education", "staff"),
  admin: buildAccessPresetPermissions("admin", "staff"),
  instructor: buildAccessPresetPermissions("instructor", "instructor"),
};
export type PageAvailability = "standard" | "conditional" | "unavailable";

/** Describes a role's usual menu for the editor. Runtime authorization uses the signed-in account. */
export function rolePageAvailability(role: RolePageAccessRole, screen: AdministrationScreen): PageAvailability {
  if (rolePageMandatoryPages(role).includes(screen.view)) return "standard";
  const baseRole = role === "operator" ? "director" : role === "instructor" ? "instructor" : "staff";
  if (screen.menu === "dashboard") return screen.page === businessHomePages[baseRole] ? "standard" : "unavailable";
  if (screen.menu === "settings") return role === "operator" ? "conditional" : "unavailable";
  if (role === "operator") return screen.menu === "development" ? "conditional" : "standard";
  const category = categoryForPage(screen.page);
  if (role === "volunteer") return category === "programs" ? "standard" : "unavailable";
  if (category && role !== "staff" && teamAccess[role][category].read) return "standard";
  if (category && role !== "instructor") return "conditional";
  if (role === "staff" && ["roadmap", "tasks", "feedback", "handoff"].includes(screen.view)) return "conditional";
  return "unavailable";
}

export function rolePageRequirement(role: RolePageAccessRole, screen: AdministrationScreen): string {
  if (rolePageMandatoryPages(role).includes(screen.view)) return screen.view === "settings-access" ? "기관 권한 관리자에게 항상 표시" : "항상 표시";
  const availability = rolePageAvailability(role, screen);
  if (availability === "unavailable") return "이 역할에서 열 수 없음";
  if (availability === "standard") return "";
  if (screen.menu === "settings") return "기관 관리 권한 필요";
  if (screen.menu === "development" || ["roadmap", "tasks", "feedback", "handoff"].includes(screen.view)) return "공동개발 회원 권한 필요";
  return "별도 업무 권한 필요";
}
