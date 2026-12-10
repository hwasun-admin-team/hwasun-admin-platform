import { expect, type Page, type Request } from "@playwright/test";
import { eligibleFixturePages, replyRolePageRead, isStageHelpSummaryPath, replyEmptyStageHelpSummary } from "./role-page-fixture";
import { inventoryFieldFixtureProjection, inventoryFixtureProjection } from "./inventory-fixture-projection";
import type { AccessAccount, AccessAdmin, AccessEntry, AccessPermissions } from "../src/account-access-types";
import { parseOperatorCommand } from "../src/operator-access-model";
import type { OperatorAdmin, OperatorCommand, OperatorReceipt } from "../src/operator-access-types";
import {
  accessFixtureIds as ids,
  accessFixturePermissions,
  mockAccountAccessRoutes,
} from "./account-access-route-fixture";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const timestamp = "2026-11-12T00:01:00Z";
const institution = { code: "synthetic-hwasun", label: "SYNTHETIC_EDUCATION_INSTITUTE", enabled: true, revision: 1 };
export const operatorRouteIds = {
  legacy: ids.applicant,
  nonmember: "91000000-0000-4000-8000-000000000005",
  otherProjectMember: "91000000-0000-4000-8000-000000000006",
};

function requestActor(request: Request): string | null {
  try {
    const token = request.headers().authorization?.replace(/^Bearer\s+/i, "");
    return JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub || null;
  } catch { return null; }
}

/** Synthetic transport for the actual authenticated root route. The existing fixture
 * supplies the shared roster and login; this wrapper models current operator grants. */
export async function mockOperatorAccessRoutes(page: Page) {
  const base = await mockAccountAccessRoutes(page);
  const fullOperators = new Set<string>([ids.operator]);
  const legacyMemberships = new Set<string>([ids.operator, operatorRouteIds.legacy]);
  const legacyRoles = new Map<string, string>([[ids.operator, "coordinator"], [operatorRouteIds.legacy, "developer"]]);
  const otherProjectMemberships = new Set<string>([operatorRouteIds.otherProjectMember]);
  const foundationOperators = new Set<string>([ids.operator]);
  const authAccounts = new Set<string>([ids.operator, ids.staff, ids.teacher, ids.applicant, operatorRouteIds.nonmember, operatorRouteIds.otherProjectMember]);
  const archivedAccounts = new Map<string, AccessAccount>();
  const operatorRevisions = new Map<string, number>([[ids.operator, 0]]);
  const commands: { actor: string; projectId: string; requestId: string; command: OperatorCommand }[] = [];
  const reads: { kind: string; actor: string; projectId: string | null }[] = [];
  const entryResponses: AccessEntry[] = [];
  let pendingAdminResponse: (() => Promise<void>) | undefined;
  function holdNextAdminRead() {
    let began!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    const released = new Promise<void>(resolve => { release = resolve; });
    pendingAdminResponse = () => { began(); return released; };
    return { started, release };
  }
  const blocked: string[] = [];
  const authDeletes: string[] = [];
  const receipts = new Map<string, { signature: string; value: OperatorReceipt }>();

  const legacyProfiles = new Map([
    [ids.operator, { userId: ids.operator, name: "SYNTHETIC_ORIGINAL_OPERATOR", email: "operator@example.invalid" }],
    [operatorRouteIds.legacy, { userId: operatorRouteIds.legacy, name: "SYNTHETIC_LEGACY_PROJECT_MEMBER", email: "applicant@example.invalid" }],
  ]);
  const profile = (userId: string) => base.accounts.get(userId) || archivedAccounts.get(userId) || legacyProfiles.get(userId) || {
    userId, name: "SYNTHETIC_UNKNOWN_REGISTERED_ACCOUNT", email: "unknown@example.invalid",
  };
  const activeAccount = (userId: string) => {
    const row = base.accounts.get(userId);
    return row?.status === "active" ? row : null;
  };
  const permits = (userId: string, category: keyof AccessPermissions, action: "read" | "write" | "delete") =>
    fullOperators.has(userId) || !!(activeAccount(userId)?.kind === "staff" && activeAccount(userId)?.permissions[category][action]);

  function entry(actor: string): AccessEntry {
    const operator = fullOperators.has(actor), account = activeAccount(actor);
    const value: AccessEntry = {
      contractVersion: "account-access-1", actorId: actor,
      institutions: [{ projectId: ids.project, label: institution.label, code: institution.code }],
      projects: operator || account ? [{
        id: ids.project, label: institution.label, code: institution.code,
        mode: operator ? "operator" : account!.kind, canManage: operator,
        permissions: operator ? accessFixturePermissions(true, true, true) : structuredClone(account!.permissions),
        accountRevision: operator ? 0 : account!.revision, instructorId: operator ? null : account!.instructorId,
      }] : [],
      requests: base.requests.filter(row => row.userId === actor).map(({ userId: _actor, ...row }) => structuredClone(row)),
    };
    entryResponses.push(structuredClone(value));
    return value;
  }

  function admin(): OperatorAdmin {
    return {
      contractVersion: "operator-admin-1", projectId: ids.project,
      operators: [...fullOperators].map(userId => ({
        userId, email: profile(userId).email, name: profile(userId).name,
        revision: operatorRevisions.get(userId) || 0,
      })),
      candidates: [
        ...[...base.accounts.values()].filter(row => row.kind === "staff" && row.status === "active" && !fullOperators.has(row.userId)).map(row => ({
          userId: row.userId, email: row.email, name: row.name, kind: "staff" as const, status: "active" as const, source: "managed" as const,
          revision: row.revision, operatorRevision: operatorRevisions.get(row.userId) || 0,
        })),
        ...[...legacyMemberships].filter(userId => !fullOperators.has(userId) && !base.accounts.has(userId) && authAccounts.has(userId)).map(userId => ({
          userId, email: profile(userId).email, name: profile(userId).name, kind: "staff" as const, status: "active" as const, source: "legacy" as const,
          revision: 0, operatorRevision: operatorRevisions.get(userId) || 0,
        })),
      ],
    };
  }

  function accountAdmin(): AccessAdmin {
    return {
      contractVersion: "account-access-1", projectId: ids.project,
      institution: structuredClone(institution), requests: [],
      accounts: [...base.accounts.values()].filter(row => !fullOperators.has(row.userId)).map(row => structuredClone(row)),
      instructors: base.people.people.filter(row => row.kind === "instructor").map(row => ({ id: row.id, name: row.data.name, phone: row.data.phone, revision: row.revision })),
    };
  }

  function appointOperator(userId: string) {
    const account = base.accounts.get(userId);
    if (account) { archivedAccounts.set(userId, structuredClone(account)); base.accounts.delete(userId); }
    fullOperators.add(userId); legacyMemberships.add(userId); legacyRoles.set(userId, "coordinator"); foundationOperators.add(userId);
    operatorRevisions.set(userId, (operatorRevisions.get(userId) || 0) + 1);
  }
  function appointStaff() { appointOperator(ids.staff); }
  function appointLegacy() { appointOperator(operatorRouteIds.legacy); }

  function revokeOperator(userId: string) {
    if (!fullOperators.has(userId) || fullOperators.size < 2) return false;
    const current = profile(userId), previous = base.accounts.get(userId), archived = archivedAccounts.get(userId);
    fullOperators.delete(userId); legacyMemberships.delete(userId); legacyRoles.delete(userId); foundationOperators.delete(userId);
    operatorRevisions.set(userId, (operatorRevisions.get(userId) || 0) + 1);
    base.accounts.set(userId, {
      userId, name: current.name, email: current.email, kind: "staff", status: "active", instructorId: null,
      revision: Math.max(previous?.revision || 0, archived?.revision || 0) + 1, permissions: accessFixturePermissions(),
    });
    return true;
  }

  // Playwright invokes the most recently registered matching route first.
  await page.route(`${origin}/**`, async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const ok = (value: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
    const denied = () => { blocked.push(path); return ok({ code: "42501", message: "synthetic current institution authorization denied" }, 403); };
    const conflict = () => ok({ code: "40001", message: "synthetic operator revision conflict" }, 409);
    const invalid = () => ok({ code: "23514", message: "synthetic operator constraint" }, 400);
    if (request.method() === "DELETE" && path.startsWith("/auth/")) { authDeletes.push(path); return denied(); }
    if (path.startsWith("/auth/")) return route.fallback();
    const actor = requestActor(request);
    if (!actor || !authAccounts.has(actor)) return denied();
    if (path === "/rest/v1/portal_memberships") {
      if (url.searchParams.get("user_id") !== `eq.${actor}`) return denied();
      reads.push({ kind: "memberships", actor, projectId: ids.project });
      return ok(legacyMemberships.has(actor) ? [{ project_id: ids.project, role: legacyRoles.get(actor) || "coordinator" }] : []);
    }
    if (path === "/rest/v1/portal_projects") {
      if (!legacyMemberships.has(actor) || [...url.searchParams.values()].some(value => value.includes(ids.otherProject))) return denied();
      return ok([{ id: ids.project, name: institution.label }]);
    }
    if (!path.startsWith("/rest/v1/rpc/")) {
      if (!legacyMemberships.has(actor) || url.searchParams.get("project_id") !== `eq.${ids.project}`) return denied();
      const table = path.split("/").at(-1);
      if (!["portal_tasks", "portal_feedback", "portal_decisions", "portal_reviews", "portal_replies", "portal_phases", "portal_documents", "portal_document_versions"].includes(table!)) return route.fallback();
      return ok(table === "portal_phases" ? [{ name: "개발", sort_order: 1 }] : []);
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    const projectId = body.p_project_id == null ? null : String(body.p_project_id);
    if (body.p_expected_actor_id !== actor || projectId !== null && projectId !== ids.project) return denied();
    const kind = path.split("/").at(-1)!;
    if (isStageHelpSummaryPath(path)) {
      if (projectId !== ids.project || !(fullOperators.has(actor) || legacyMemberships.has(actor) || activeAccount(actor)?.kind === "staff")) return denied();
      return replyEmptyStageHelpSummary(route, actor, projectId);
    }
    reads.push({ kind, actor, projectId });
    if (kind === "portal_account_entry") return ok(entry(actor));
    if (projectId !== ids.project) return denied();
    if (kind === "portal_role_page_read_v5") {
      const account = activeAccount(actor), canManage = fullOperators.has(actor);
      if (!canManage && !account && !legacyMemberships.has(actor)) return denied();
      return replyRolePageRead(route, { actorId: actor, projectId, role: canManage ? "operator" : account?.kind === "instructor" ? "instructor" : "staff", canManage, legacyWorkspace: canManage || !account && legacyMemberships.has(actor),
        allowedPages: canManage ? undefined : account ? eligibleFixturePages(account) : ["tasks", "feedback", "roadmap", "handoff", "dashboard-staff"] });
    }
    if (kind === "portal_operator_admin") return fullOperators.has(actor) ? ok(admin()) : denied();
    if (kind === "portal_account_admin") {
      if (!fullOperators.has(actor)) return denied();
      const snapshot = accountAdmin();
      const hold = pendingAdminResponse;
      pendingAdminResponse = undefined;
      if (hold) await hold();
      return ok(snapshot);
    }
    if (kind === "portal_operator_command") {
      let command: OperatorCommand;
      try { command = parseOperatorCommand(body.p_command); } catch { return invalid(); }
      const requestId = String(body.p_request_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(requestId)) return invalid();
      commands.push({ actor, projectId, requestId, command: structuredClone(command) });
      const signature = JSON.stringify({ actor, projectId, command }), prior = receipts.get(requestId);
      if (prior) return prior.signature === signature ? ok(prior.value) : conflict();
      if (!fullOperators.has(actor)) return denied();
      if (!command.reason.trim()) return invalid();
      if (command.type === "appointOperator") {
        const candidate = admin().candidates.find(row => row.userId === command.userId);
        if (!candidate || fullOperators.has(command.userId)) return invalid();
        if (candidate.operatorRevision !== command.expectedOperatorRevision || candidate.revision !== command.expectedAccountRevision) return conflict();
        appointOperator(command.userId);
      } else {
        if ((operatorRevisions.get(command.userId) || 0) !== command.expectedRevision) return conflict();
        if (!revokeOperator(command.userId)) return invalid();
      }
      const value: OperatorReceipt = {
        contractVersion: "operator-admin-1", projectId, requestId, userId: command.userId,
        revision: operatorRevisions.get(command.userId)!, type: command.type,
        status: command.type === "appointOperator" ? "active" : "revoked",
      };
      receipts.set(requestId, { signature, value }); return ok(value);
    }
    if (kind === "portal_foundation_read") {
      if (!foundationOperators.has(actor) && !permits(actor, "documents", "read")) return denied();
      return ok({
        contractVersion: "foundation-library-1", projectId, role: foundationOperators.has(actor) ? "operator" : "teacher",
        canApprove: foundationOperators.has(actor), items: [], versions: [],
        operators: foundationOperators.has(actor) ? [...foundationOperators].map(userId => ({ userId, canApprove: true, grantedBy: ids.operator, createdAt: timestamp })) : [],
      });
    }
    if (kind === "portal_people_read") {
      if (!permits(actor, "learners", "read") && !permits(actor, "instructors", "read")) return denied();
      return ok({ ...structuredClone(base.people), people: base.people.people.filter(row => permits(actor, row.kind === "learner" ? "learners" : "instructors", "read")), assignments: permits(actor, "instructors", "read") && permits(actor, "programs", "read") ? base.people.assignments : [] });
    }
    if (kind === "portal_people_lifecycle_read") {
      if (!permits(actor, "learners", "read") && !permits(actor, "instructors", "read")) return denied();
      return ok({ ...structuredClone(base.lifecycle), records: base.lifecycle.records.filter(row => permits(actor, row.kind === "learner" ? "learners" : "instructors", "read")) });
    }
    if (kind === "portal_operations_read") {
      if (!fullOperators.has(actor) && activeAccount(actor)?.kind !== "staff") return denied();
      const value = structuredClone(base.operations);
      value.programs = permits(actor, "programs", "read") ? value.programs : [];
      value.learners = permits(actor, "learners", "read") ? value.learners : [];
      value.enrollments = permits(actor, "enrollments", "read") ? value.enrollments : [];
      value.items = permits(actor, "inventory", "read") ? value.items : [];
      value.purchases = permits(actor, "inventory", "read") ? value.purchases : [];
      value.movements = permits(actor, "inventory", "read") ? value.movements : [];
      return ok(value);
    }
    if (kind === "portal_inventory_read_v1" || kind === "portal_inventory_field_read_v1") {
      expect(request.method()).toBe("POST");
      expect(body).toEqual({ ...(kind === "portal_inventory_field_read_v1" ? { p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true, p_include_audit_methods: true, p_include_actor_labels: true, p_include_item_purposes: true } : {}), p_project_id: ids.project, p_expected_actor_id: actor });
      // The wrapper owns current grants: an externally revoked operator must
      // never fall back to the base fixture's original operator authority.
      if (!permits(actor, "inventory", "read")) return denied();
      return ok((kind === "portal_inventory_field_read_v1" ? inventoryFieldFixtureProjection : inventoryFixtureProjection)(base.operations, actor, {
        write: permits(actor, "inventory", "write"), recipients: permits(actor, "inventory", "write") && permits(actor, "learners", "read"),
      }, id => base.lifecycle.records.some(row => row.id === id && row.deleted)));
    }
    if (kind === "portal_inventory_item_support_read_v1") {
      expect(request.method()).toBe("POST");
      expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: actor });
      return permits(actor, "inventory", "read") ? ok({ code: "PGRST202", message: "Synthetic legacy inventory support RPC" }, 404) : denied();
    }
    if (kind.startsWith("portal_inventory_")) return denied();
    // The shared fixture still owns detailed roster and partial-account commands.
    // A revoked legacy operator must never fall through to its old broad authority.
    if (actor === ids.operator && !fullOperators.has(actor)) return denied();
    return route.fallback();
  });

  return { ...base, fullOperators, legacyMemberships, legacyRoles, otherProjectMemberships, foundationOperators, authAccounts, archivedAccounts, operatorRevisions, commands, reads, entryResponses, holdNextAdminRead, blocked, authDeletes, appointStaff, appointLegacy, revokeOperator };
}
