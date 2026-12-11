import { expect, type Page, type Route } from "@playwright/test";
import { accessFixtureIds as ids, mockAccountAccessRoutes } from "./account-access-route-fixture";
import { buildAccessPresetPermissions } from "../src/account-access-presets";
import type { AccessAccount, AccessPermissions } from "../src/account-access-types";
import { staffAssignablePageRoles } from "../src/role-page-access-types";
import { eligibleFixturePages, fixtureRoleDefaults, fixturePageRoles, rolePageFixtureSnapshot, type FixturePageRole } from "./role-page-fixture";
import type { RolePageAccessCommand, RolePageAccessReceipt, RolePageAssignment, StaffPageRole } from "../src/role-page-access-types";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const copy = <T>(value: T): T => structuredClone(value);

/** Shared synthetic institution policy, with separate Auth/browser fixtures for
 * administrators and staff. It never sends requests to an operating service. */
export function rolePageRouteService(initialStaffRole: StaffPageRole = "education", includeStaffPeer = false,
  options: { verifiedReceivingStaff?: readonly string[] } = {}) {
  const policies = new Map<FixturePageRole, string[] | null>(fixturePageRoles.map(role => [role, null]));
  const roleExceptions = new Map<FixturePageRole, string[]>(fixturePageRoles.map(role => [role, []]));
  const blockedPages = new Map<FixturePageRole, string[]>(fixturePageRoles.map(role => [role, []]));
  const extras = new Map<string, string[]>();
  const assignments = new Map<string, StaffPageRole>([[ids.staff, initialStaffRole]]);
  const errors = new Map<string, string>();
  const reads: { actorId: string; projectId: string; role: FixturePageRole; revision: number }[] = [];
  const readAttempts: { actorId: string; projectId: string }[] = [];
  const commands: { actorId: string; projectId: string; requestId: string; command: RolePageAccessCommand }[] = [];
  const receipts = new Map<string, { signature: string; receipt: RolePageAccessReceipt }>();
  let revision = 1;
  function canReceive(account: AccessAccount) {
    const role = assignments.get(account.userId) ?? "education";
    return account.kind === "staff" && account.status === "active" &&
      !blockedPages.get(role)!.includes("operations-inventory") &&
      (account.permissions.inventory.receive === true || account.permissions.inventory.receive !== false &&
        options.verifiedReceivingStaff?.includes(account.userId) === true && ["education", "education-lead", "admin"].includes(role));
  }
  function effectivePermissions(account: AccessAccount): AccessPermissions {
    const permissions = copy(account.permissions);
    if (canReceive(account)) permissions.inventory.receive = true;
    else delete permissions.inventory.receive;
    return permissions;
  }

  async function attach(page: Pick<Page, "route" | "routeWebSocket">) {
    const base = await mockAccountAccessRoutes(page, { effectivePermissions });
    const staff = base.accounts.get(ids.staff)!;
    staff.permissions = buildAccessPresetPermissions("education", "staff");
    if (includeStaffPeer) base.accounts.set(ids.applicant, { ...copy(staff), userId: ids.applicant, name: "SYNTHETIC_STAFF_PEER", email: "applicant@example.invalid" });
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
    function eligible(actorId: string): string[] {
      if (actorId === ids.operator) return fixtureRoleDefaults.operator;
      const account = base.accounts.get(actorId);
      return account?.status === "active" ? eligibleFixturePages({ ...account, permissions: effectivePermissions(account) }) : [];
    }
    function baseFor(actorId: string): string[] {
      const role = effectiveRole(actorId), eligiblePages = eligible(actorId);
      const existing = (policies.get(role) ?? fixtureRoleDefaults[role]).filter(view => eligiblePages.includes(view));
      const receiveView = "operations-inventory";
      const account = base.accounts.get(actorId);
      return account && canReceive(account) && eligiblePages.includes(receiveView)
        ? [...new Set([...existing, receiveView])] : existing;
    }
    function personalFor(actorId: string): string[] {
      const role = effectiveRole(actorId);
      const hidden = new Set([...baseFor(actorId), ...roleExceptions.get(role)!, ...blockedPages.get(role)!]);
      return (extras.get(actorId) ?? []).filter(view => !hidden.has(view));
    }
    const respond = (route: Route, body: unknown, status = 200) => route.fulfill({ json: body, status });
    await page.route(`${origin}/rest/v1/rpc/portal_role_page_read_v5`, route => {
      const actorId = actor(route), body = route.request().postDataJSON();
      expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: actorId });
      readAttempts.push({ actorId, projectId: ids.project });
      if (!active(actorId)) return respond(route, { code: "42501" }, 403);
      const role = effectiveRole(actorId), canManage = actorId === ids.operator;
      reads.push({ actorId, projectId: ids.project, role, revision });
      if (errors.has(actorId)) return respond(route, { code: errors.get(actorId), message: "Synthetic page policy failure" }, 403);
      const snapshot = rolePageFixtureSnapshot({ actorId, projectId: ids.project, role, canManage, revision,
        allowedPages: baseFor(actorId), personalPages: personalFor(actorId), roleExceptionPages: roleExceptions.get(role)!, blockedPages: blockedPages.get(role)! });
      if (canManage) {
        snapshot.roles = fixturePageRoles.map(role => ({ role, defaultPages: [...fixtureRoleDefaults[role]], roleExceptionPages: copy(roleExceptions.get(role)!), blockedPages: copy(blockedPages.get(role)!), allowedPages: copy(policies.get(role)!) }));
        snapshot.assignments = [
          { userId: ids.operator, displayName: "SYNTHETIC_DIRECTOR", role: "operator", source: "default", canAssign: false, canCustomize: true, accountRevision: 0, operatorVersion: "synthetic-operator-v1", eligiblePages: eligible(ids.operator), extraPages: personalFor(ids.operator) },
          ...[...base.accounts.values()].map((account): RolePageAssignment => ({ userId: account.userId, role: effectiveRole(account.userId),
            displayName: account.name, canCustomize: account.status === "active", eligiblePages: eligible(account.userId), extraPages: personalFor(account.userId),
            source: assignments.has(account.userId) ? "assigned" : "default", canAssign: account.kind === "staff" && account.status === "active", accountRevision: account.revision })),
        ];
      }
      return respond(route, snapshot);
    });
    await page.route(`${origin}/rest/v1/rpc/portal_role_page_command_v5`, route => {
      const actorId = actor(route), body = route.request().postDataJSON(), command = body.p_command as RolePageAccessCommand;
      expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: actorId, p_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/), p_command: command });
      if (actorId !== ids.operator) return respond(route, { code: "42501" }, 403);
      commands.push({ actorId, projectId: ids.project, requestId: body.p_request_id, command: copy(command) });
      const signature = JSON.stringify(command), previous = receipts.get(body.p_request_id);
      if (previous) { expect(previous.signature).toBe(signature); return respond(route, previous.receipt); }
      if (command.expectedRevision !== revision) return respond(route, { code: "40001" }, 409);
      let role: FixturePageRole;
      if (command.type === "saveRolePages") {
        expect(Object.keys(command).sort()).toEqual(["allowedPages", "blockedPages", "expectedRevision", "role", "roleExceptionPages", "type"]);
        expect(fixturePageRoles).toContain(command.role);
        if (command.roleExceptionPages.some(view => !command.allowedPages?.includes(view) || ["account", "help", "profile"].includes(view))) return respond(route, { code: "22023" }, 400);
        if (command.blockedPages.some(view => command.allowedPages?.includes(view) || ["account", "help", "profile"].includes(view))) return respond(route, { code: "22023" }, 400);
        blockedPages.set(command.role, copy(command.blockedPages));
        policies.set(command.role, copy(command.allowedPages));
        roleExceptions.set(command.role, copy(command.roleExceptionPages));
        role = command.role;
      } else {
        const account = base.accounts.get(command.userId);
        if (command.userId !== ids.operator && account?.status !== "active") return respond(route, { code: "42501" }, 403);
        if ((account?.revision ?? 0) !== command.expectedAccountRevision) return respond(route, { code: "40001" }, 409);
        if (command.type === "savePersonPages") {
          const fields = ["expectedAccountRevision", "expectedRevision", "extraPages", "type", "userId"];
          if (command.userId === ids.operator) {
            fields.push("expectedOperatorVersion");
            expect(command.expectedOperatorVersion).toBe("synthetic-operator-v1");
          }
          expect(Object.keys(command).sort()).toEqual(fields.sort());
          if (command.extraPages.some(page => !fixtureRoleDefaults.operator.includes(page) || ["account", "help", "profile"].includes(page))) return respond(route, { code: "22023" }, 400);
          const blocked = blockedPages.get(effectiveRole(command.userId))!;
          if (command.extraPages.some(view => blocked.includes(view))) return respond(route, { code: "23514" }, 400);
          const visible = new Set(personalFor(command.userId));
          const latent = (extras.get(command.userId) ?? []).filter(view => !visible.has(view));
          extras.set(command.userId, [...new Set([...latent, ...command.extraPages])]);
        } else {
          expect(Object.keys(command).sort()).toEqual(["expectedAccountRevision", "expectedRevision", "role", "type", "userId"]);
          if (account?.kind !== "staff") return respond(route, { code: "42501" }, 403);
          expect([null, ...staffAssignablePageRoles]).toContain(command.role);
          if (command.role === null) assignments.delete(command.userId); else assignments.set(command.userId, command.role);
        }
        role = effectiveRole(command.userId);
      }
      revision++;
      const common = { contractVersion: "role-page-5" as const, projectId: ids.project, actorId, requestId: body.p_request_id, revision, role };
      const receipt: RolePageAccessReceipt = command.type === "saveRolePages" ? { ...common, type: command.type }
        : { ...common, type: command.type, userId: command.userId };
      receipts.set(body.p_request_id, { signature, receipt }); return respond(route, receipt);
    });
    return base;
  }
  return { attach, canReceive, reads, readAttempts, commands, policies, roleExceptions, blockedPages, assignments, extras,
    get revision() { return revision; },
    failRead(actorId: string, code: string | null) { if (code === null) errors.delete(actorId); else errors.set(actorId, code); },
  };
}
