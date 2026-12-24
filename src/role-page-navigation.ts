import type { SharedPortalTable } from "./repository";
import { isWorkflowPage } from "./practical-workspace";
import { departments } from "./workspace-navigation";
import { viewRoutes } from "./workspace-route";
import { findScreen } from "./administration-catalog";
import { rolePageAllowed } from "./role-page-access-model";
import type { RolePageAccessSnapshot } from "./role-page-access-types";

const knownPages = new Set(Object.values(viewRoutes));

export function rolePageView(page: string): string | null {
  // Preliminary enrollment combines three permissions. A single personal grant cannot open it.
  if (page === "예비수강신청") return null;
  if (page === "안내") return "home";
  if (page === "계정 생성") return "account";
  if (page === "프로젝트 권한 안내") return "settings-access";
  const screen = findScreen(page);
  return screen?.accessPolicy === "application" ? null : screen?.policyView ?? screen?.view ?? null;
}

/** Only an explicit grant in the verified actor snapshot can open a personal page exception. */
export function personallyGrantedPage(snapshot: RolePageAccessSnapshot | null | undefined, page: string): boolean {
  const view = rolePageView(page);
  return !!snapshot && view !== null && rolePageAllowed(snapshot, view) && snapshot.personalPages.includes(view);
}

/** Either explicit page grant permits navigation. Data capabilities are checked separately by the page. */
export function pageAccessException(snapshot: RolePageAccessSnapshot | null | undefined, page: string): boolean {
  const view = rolePageView(page);
  return !!snapshot && view !== null && rolePageAllowed(snapshot, view) &&
    (snapshot.personalPages.includes(view) || snapshot.roleExceptionPages.includes(view));
}

/** No signed-in project uses an unsigned preview role to resolve these settings. */
export function policyShowsPage(snapshot: RolePageAccessSnapshot | null | undefined, page: string): boolean {
  // The legacy document editor shares the journal's catalog entry, but is
  // outside an external instructor's assigned lesson workspace.
  if (page === "공동 교육일지 DEV" && snapshot?.role === "instructor") return false;
  if (page === "예비수강신청") return ["수강배정", "교육생", "교육과정"].every(required => policyShowsPage(snapshot, required));
  if (findScreen(page)?.accessPolicy === "application") return false;
  if (snapshot === undefined) return true;
  const view = rolePageView(page);
  if (!snapshot) return view === "account" || view === "home" || view === "profile" || view === "help";
  return view ? rolePageAllowed(snapshot, view) : snapshot.legacyWorkspace && knownPages.has(page);
}

/** Legacy summaries may display only the collections still allowed by the current page policy. */
function legacyTablesForPage(snapshot: RolePageAccessSnapshot, page: string): SharedPortalTable[] {
  let collections: SharedPortalTable[];
  if (page === "책임자 대시보드") collections = ["tasks", "phases", "feedback", "decisions"];
  else if (page === "결정사항") collections = ["decisions"];
  else if (page === "AI 공동개발 시작") collections = ["tasks", "feedback"];
  else if (page === "사업 설계 · start.md" || page === "설명회 · 참여 분야" || isWorkflowPage(page) || departments.some(item => item.home === page)) collections = ["tasks"];
  else return [];
  return collections.filter(table => {
    if (table === "decisions") return rolePageAllowed(snapshot, "handoff");
    if (table === "phases") return rolePageAllowed(snapshot, "roadmap");
    if (table === "tasks") return rolePageAllowed(snapshot, "tasks") || rolePageAllowed(snapshot, "roadmap");
    return rolePageAllowed(snapshot, "feedback");
  });
}

/** Each verified page reads only the shared collections its renderer uses. */
export function sharedTablesForPage(snapshot: RolePageAccessSnapshot | null, page: string): readonly SharedPortalTable[] {
  if (!snapshot || !policyShowsPage(snapshot, page)) return [];
  switch (rolePageView(page)) {
    case "tasks": return ["tasks"];
    case "roadmap": return ["tasks", "phases"];
    case "feedback": return ["feedback", "reviews", "replies"];
    case null: return legacyTablesForPage(snapshot, page);
    default: return [];
  }
}
