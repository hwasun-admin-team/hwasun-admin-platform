import { expect, type Page, type Route } from "@playwright/test";
import { accessFixtureIds as ids, mockAccountAccessRoutes } from "./account-access-route-fixture";
import { buildAccessPresetPermissions } from "../src/account-access-presets";
import { fixturePageRoles, rolePageFixtureSnapshot, type FixturePageRole } from "./role-page-fixture";
import type { RolePageAccessCommand, RolePageAccessReceipt, RolePageAssignment, StaffPageRole } from "../src/role-page-access-types";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const copy = <T>(value: T): T => structuredClone(value);

/** Shared synthetic institution policy, with separate Auth/browser fixtures for
 * administrators and staff. It never sends requests to an operating service. */
export function rolePageRouteService(initialStaffRole: StaffPageRole = "education") {
  const policies = new Map<FixturePageRole, string[] | null>(fixturePageRoles.map(role => [role, null]));
  const assignments = new Map<string, StaffPageRole>([[ids.staff, initialStaffRole]]);
  const errors = new Map<string, string>();
  const reads: { actorId: string; projectId: string; role: FixturePageRole; revision: number }[] = [];
  const readAttempts: { actorId: string; projectId: string }[] = [];
  const commands: { actorId: string; projectId: string; requestId: string; command: RolePageAccessCommand }[] = [];
  const receipts = new Map<string, { signature: string; receipt: RolePageAccessReceipt }>();
  let revision = 1;

  async function attach(page: Page) {
    const base = await mockAccountAccessRoutes(page);
    base.accounts.get(ids.staff)!.permissions = buildAccessPresetPermissions("education", "staff");
    let authenticatedActor = "";
    await page.route(`${origin}/auth/v1/token**`, route => {
      const email = route.request().postDataJSON().email;
      if (typeof email === "string") {
        const name = email.split("@")[0] as "operator" | "applicant" | "staff" | "teacher";
        expect(["operator", "applicant", "staff", "teacher"]).toContain(name);
        authenticatedActor = ids[name];
      }
      return route.fallback();
    });
    await page.route(`${origin}/auth/v1/logout*`, route => { authenticatedActor = ""; return route.fallback(); });
    const actor = (route: Route) => {
      const token = route.request().headers().authorization?.replace(/^Bearer /i, "");
      expect(route.request().method()).toBe("POST"); expect(token).toBeTruthy();
      const actorId = JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub as string;
      expect(actorId).toBe(authenticatedActor);
      return actorId;
    };
    const active = (actorId: string) => actorId === ids.operator || base.accounts.get(actorId)?.status === "active";
    const effectiveRole = (actorId: string): FixturePageRole => actorId === ids.operator ? "operator"
      : base.accounts.get(actorId)?.kind === "instructor" ? "instructor" : assignments.get(actorId) ?? "education";
    const respond = (route: Route, body: unknown, status = 200) => route.fulfill({ json: body, status });
    await page.route(`${origin}/rest/v1/rpc/portal_role_page_read`, route => {
      const actorId = actor(route), body = route.request().postDataJSON();
      expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: actorId });
      readAttempts.push({ actorId, projectId: ids.project });
      if (!active(actorId)) return respond(route, { code: "42501" }, 403);
      const role = effectiveRole(actorId), canManage = actorId === ids.operator;
      reads.push({ actorId, projectId: ids.project, role, revision });
      if (errors.has(actorId)) return respond(route, { code: errors.get(actorId), message: "Synthetic page policy failure" }, 403);
      const snapshot = rolePageFixtureSnapshot({ actorId, projectId: ids.project, role, canManage, revision, allowedPages: copy(policies.get(role)!) });
      if (canManage) {
        snapshot.roles = fixturePageRoles.map(role => ({ role, allowedPages: copy(policies.get(role)!) }));
        snapshot.assignments = [
          { userId: ids.operator, role: "operator", source: "default", canAssign: false, accountRevision: 0 },
          ...[...base.accounts.values()].map((account): RolePageAssignment => ({ userId: account.userId, role: effectiveRole(account.userId),
            source: assignments.has(account.userId) ? "assigned" : "default", canAssign: account.kind === "staff" && account.status === "active", accountRevision: account.revision })),
        ];
      }
      return respond(route, snapshot);
    });
    await page.route(`${origin}/rest/v1/rpc/portal_role_page_command`, route => {
      const actorId = actor(route), body = route.request().postDataJSON(), command = body.p_command as RolePageAccessCommand;
      expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: actorId, p_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/), p_command: command });
      if (actorId !== ids.operator) return respond(route, { code: "42501" }, 403);
      commands.push({ actorId, projectId: ids.project, requestId: body.p_request_id, command: copy(command) });
      const signature = JSON.stringify(command), previous = receipts.get(body.p_request_id);
      if (previous) { expect(previous.signature).toBe(signature); return respond(route, previous.receipt); }
      if (command.expectedRevision !== revision) return respond(route, { code: "40001" }, 409);
      let role: FixturePageRole;
      if (command.type === "saveRolePages") {
        expect(Object.keys(command).sort()).toEqual(["allowedPages", "expectedRevision", "role", "type"]);
        expect(fixturePageRoles).toContain(command.role);
        policies.set(command.role, copy(command.allowedPages)); role = command.role;
      } else {
        expect(Object.keys(command).sort()).toEqual(["expectedAccountRevision", "expectedRevision", "role", "type", "userId"]);
        const account = base.accounts.get(command.userId);
        if (account?.kind !== "staff" || account.status !== "active") return respond(route, { code: "42501" }, 403);
        if (account.revision !== command.expectedAccountRevision) return respond(route, { code: "40001" }, 409);
        expect([null, "education", "admin", "staff"]).toContain(command.role);
        if (command.role === null) assignments.delete(command.userId); else assignments.set(command.userId, command.role);
        role = effectiveRole(command.userId);
      }
      revision++;
      const common = { contractVersion: "role-page-1" as const, projectId: ids.project, actorId, requestId: body.p_request_id, revision, role };
      const receipt: RolePageAccessReceipt = command.type === "saveRolePages" ? { ...common, type: command.type }
        : { ...common, type: command.type, userId: command.userId };
      receipts.set(body.p_request_id, { signature, receipt }); return respond(route, receipt);
    });
    return base;
  }
  return { attach, reads, readAttempts, commands, policies, assignments,
    get revision() { return revision; },
    failRead(actorId: string, code: string | null) { if (code === null) errors.delete(actorId); else errors.set(actorId, code); },
  };
}
