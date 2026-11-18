import { expect, type Route } from "@playwright/test";
import type { RolePageAccessSnapshot } from "../src/role-page-access-types";

export const fixturePageRoles = ["operator", "education", "admin", "staff", "volunteer", "instructor"] as const;
export type FixturePageRole = typeof fixturePageRoles[number];
export type RolePageFixtureOptions = {
  actorId: string;
  projectId: string;
  role?: FixturePageRole;
  canManage?: boolean;
  revision?: number;
  allowedPages?: string[] | null;
};

/** A missing policy preserves the existing page defaults; it grants no data rights. */
export function rolePageFixtureSnapshot({ actorId, projectId, role = "staff", canManage = false, revision = 0, allowedPages = null }: RolePageFixtureOptions): RolePageAccessSnapshot {
  return { contractVersion: "role-page-1" as const, actorId, projectId, role, canManage, revision, allowedPages,
    mandatoryPages: ["home", "account", "profile", "help", ...(canManage ? ["settings-access"] : [])],
    ...(canManage ? { roles: fixturePageRoles.map(role => ({ role, allowedPages: null as string[] | null })), assignments: [] } : {}),
  };
}

/** Strict local transport for approved, already authenticated fixture scopes.
 * Callers must first check the current actor's membership in projectId. */
export async function replyRolePageRead(route: Route, scope: RolePageFixtureOptions): Promise<void> {
  const request = route.request();
  expect(new URL(request.url()).pathname).toBe("/rest/v1/rpc/portal_role_page_read");
  expect(request.method()).toBe("POST");
  expect(request.postDataJSON()).toEqual({ p_project_id: scope.projectId, p_expected_actor_id: scope.actorId });
  const token = request.headers().authorization?.replace(/^Bearer /i, "");
  expect(token).toBeTruthy();
  expect(JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub).toBe(scope.actorId);
  await route.fulfill({ json: rolePageFixtureSnapshot(scope) });
}
