import { expect, type Route } from "@playwright/test";
import type { AccessAccount } from "../src/account-access-types";
import { accessRouteAllowed } from "../src/account-routing";
import { catalog } from "../src/administration-catalog";
import { rolePageRoles, type RolePageAccessSnapshot } from "../src/role-page-access-types";

export const fixturePageRoles = rolePageRoles;
export type FixturePageRole = typeof fixturePageRoles[number];
export type RolePageFixtureOptions = {
  actorId: string;
  projectId: string;
  role?: FixturePageRole;
  canManage?: boolean;
  revision?: number;
  allowedPages?: string[];
  legacyWorkspace?: boolean;
  personalPages?: string[];
  roleExceptionPages?: string[];
  blockedPages?: string[];
};

// Explicit synthetic baselines for the policy editor and the two-account tests.
export const fixtureRoleDefaults: Record<FixturePageRole, string[]> = {
  operator: catalog.map(screen => screen.view),
  deputy: ["dashboard-staff", "operations-meetings"],
  "education-lead": ["dashboard-staff", "education-calendar", "education-programs", "education-enrollments"],
  education: ["dashboard-staff", "education-calendar", "education-programs", "education-enrollments"],
  admin: ["dashboard-staff", "operations-inventory"],
  staff: ["dashboard-staff"],
  volunteer: ["dashboard-staff"],
  instructor: ["dashboard-instructor", "education-programs", "education-calendar"],
};

/** Independent business fixtures can supply a configured menu matching the synthetic account's data rights. */
export function eligibleFixturePages(account: AccessAccount): string[] {
  return catalog.filter(screen => accessRouteAllowed({ mode: account.kind, permissions: account.permissions, instructorId: account.instructorId }, screen.page))
    .map(screen => screen.view);
}

export function rolePageFixtureSnapshot({ actorId, projectId, role = "staff", canManage = false, revision = 0, allowedPages = fixtureRoleDefaults[role], legacyWorkspace = false, personalPages = [], roleExceptionPages = [], blockedPages = [] }: RolePageFixtureOptions): RolePageAccessSnapshot {
  const mandatoryPages = ["home", "account", "profile", "help", ...(canManage ? ["settings-access"] : [])];
  const effectiveBlocks = blockedPages.filter(view => !mandatoryPages.includes(view));
  const optional = (view: string) => !mandatoryPages.includes(view) && !effectiveBlocks.includes(view);
  const roleGrants = roleExceptionPages.filter(optional);
  const personGrants = personalPages.filter(view => optional(view) && !roleGrants.includes(view));
  return { contractVersion: "role-page-5", actorId, projectId, role, canManage, revision, legacyWorkspace,
    personalPages: [...personGrants], roleExceptionPages: [...roleGrants], allowedPages: [...new Set([...allowedPages.filter(view => !effectiveBlocks.includes(view)), ...personGrants, ...roleGrants])], mandatoryPages, blockedPages: effectiveBlocks,
    ...(canManage ? { roles: fixturePageRoles.map(role => ({ role, allowedPages: null, roleExceptionPages: [], blockedPages: [], defaultPages: [...fixtureRoleDefaults[role]] })), assignments: [] } : {}),
  };
}

/** Strict local transport for approved, already authenticated fixture scopes.
 * Callers must first check the current actor's membership in projectId. */
export async function replyRolePageRead(route: Route, scope: RolePageFixtureOptions): Promise<void> {
  verifyScopedRead(route, scope, "/rest/v1/rpc/portal_role_page_read_v5");
  await route.fulfill({ json: rolePageFixtureSnapshot(scope) });
}

const stageHelpCountPath = "/rest/v1/rpc/portal_staff_workflow_help_count_v1";
const stageHelpAlertsPath = "/rest/v1/rpc/portal_staff_workflow_help_alerts_v1";
const staffResultsPath = "/rest/v1/rpc/portal_staff_results_v1";
const staffRemindersPath = "/rest/v1/rpc/portal_staff_request_reminders_v1";

export function isStageHelpSummaryPath(path: string) {
  return path === stageHelpCountPath || path === stageHelpAlertsPath || path === staffResultsPath || path === staffRemindersPath;
}

export async function replyEmptyStageHelpSummary(route: Route, actorId: string, projectId: string) {
  const path = new URL(route.request().url()).pathname;
  if (path === staffResultsPath || path === staffRemindersPath) {
    verifyScopedRead(route, { actorId, projectId }, path);
    return route.fulfill({ json: { rows: [] } });
  }
  const alerts = new URL(route.request().url()).pathname === stageHelpAlertsPath;
  verifyScopedRead(route, { actorId, projectId }, alerts ? stageHelpAlertsPath : stageHelpCountPath);
  await route.fulfill({ json: alerts ? { count: 0, alerts: [] } : 0 });
}

function verifyScopedRead(route: Route, scope: Pick<RolePageFixtureOptions, "actorId" | "projectId">, path: string) {
  const request = route.request();
  expect(new URL(request.url()).pathname).toBe(path);
  expect(request.method()).toBe("POST");
  expect(request.postDataJSON()).toEqual({ p_project_id: scope.projectId, p_expected_actor_id: scope.actorId,
    ...(path === staffResultsPath ? { p_include_read: expect.any(Boolean) } : {}) });
  const token = request.headers().authorization?.replace(/^Bearer /i, "");
  expect(token).toBeTruthy();
  expect(JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub).toBe(scope.actorId);
}
