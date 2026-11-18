import { sharedPortalTables, type SharedPortalTable } from "./repository";
import { findScreen } from "./administration-catalog";
import { rolePageAllowed } from "./role-page-access-model";
import type { RolePageAccessSnapshot } from "./role-page-access-types";

export function rolePageView(page: string): string | null {
  if (page === "안내") return "home";
  if (page === "계정 생성") return "account";
  if (page === "프로젝트 권한 안내") return "settings-access";
  return findScreen(page)?.view ?? null;
}

/** No signed-in project uses an unsigned preview role to resolve these settings. */
export function policyShowsPage(snapshot: RolePageAccessSnapshot | null | undefined, page: string): boolean {
  if (snapshot === undefined) return true;
  const view = rolePageView(page);
  if (!snapshot) return view === "account" || view === "home" || view === "profile" || view === "help";
  return view ? rolePageAllowed(snapshot, view) : snapshot.allowedPages === null;
}

/** A configured page fetches just the collaboration collections its own view renders. */
export function sharedTablesForPage(snapshot: RolePageAccessSnapshot | null, page: string): readonly SharedPortalTable[] {
  if (!snapshot || !policyShowsPage(snapshot, page)) return [];
  if (snapshot.allowedPages === null) return sharedPortalTables;
  switch (rolePageView(page)) {
    case "tasks": return ["tasks"];
    case "roadmap": return ["tasks", "phases"];
    case "feedback": return ["feedback", "reviews", "replies"];
    default: return [];
  }
}
