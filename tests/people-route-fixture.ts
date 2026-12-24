import { expect, type Page } from "@playwright/test";
import { replyRolePageRead, isStageHelpSummaryPath, replyEmptyStageHelpSummary } from "./role-page-fixture";
import { blockInventoryFixtureRealtime, inventoryFieldFixtureProjection, inventoryFixtureProjection } from "./inventory-fixture-projection";
import { chooseProject, revealAccount } from "./ui-navigation";
import { parseOpsCommand, sourcePrograms } from "../src/operations-model";
import { parsePeopleCommand } from "../src/people-model";
import {
  accessCategories,
  type AccessEntry,
  type AccessPermissions,
} from "../src/account-access-types";
import type {
  OpsCommand,
  OpsEntity,
  OpsLearner,
  OpsReceipt,
  OpsRecord,
  OpsSnapshot,
} from "../src/operations-types";
import type {
  PeopleCommand,
  PeopleReceipt,
  PeopleSnapshot,
} from "../src/people-types";
import type { InventorySnapshot } from "../src/smart-inventory-types";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
export const actors = {
  a: "81000000-0000-4000-8000-000000000001",
  b: "81000000-0000-4000-8000-000000000002",
};
export const projects = {
  a: "82000000-0000-4000-8000-000000000001",
  other: "82000000-0000-4000-8000-000000000002",
  b: "82000000-0000-4000-8000-000000000003",
};
export const firstProgramId = "83000000-0000-4000-8000-000000000001";
export const inventoryLoanItemId = "84000000-0000-4000-8000-000000000001";
export type Actor = keyof typeof actors;
const arrayName: Record<
  OpsEntity,
  "programs" | "learners" | "enrollments" | "items" | "purchases" | "movements"
> = {
  program: "programs",
  learner: "learners",
  enrollment: "enrollments",
  item: "items",
  purchase: "purchases",
  movement: "movements",
};
const timestamp = "2026-11-11T00:01:00Z";
function fixtureUser(actor: Actor) {
  return {
    id: actors[actor],
    aud: "authenticated",
    role: "authenticated",
    email: `${actor}@example.invalid`,
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  };
}
function fixtureSession(actor: Actor) {
  return {
    access_token: `${btoa("{}")}.${btoa(JSON.stringify({ sub: actors[actor], exp: Math.floor(Date.now() / 1000) + 3600 }))}.fixture`,
    refresh_token: `operations-fixture-${actor}`,
    token_type: "bearer",
    expires_in: 3600,
    user: fixtureUser(actor),
  };
}
function emptySnapshot(projectId: string, seeded = false): OpsSnapshot {
  return {
    contractVersion: "operations-ledger-1",
    projectId,
    role: "operator",
    programs: seeded
      ? sourcePrograms().map((data, index) => ({
          id: `83000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
          revision: 1,
          data,
          updatedAt: timestamp,
          updatedBy: actors.a,
        }))
      : [],
    learners: [],
    enrollments: [],
    items: [],
    purchases: [],
    movements: [],
  };
}
function emptyPeople(projectId: string): PeopleSnapshot {
  return {
    contractVersion: "people-directory-1",
    projectId,
    people: [],
    fields: [],
    assignments: [],
    imports: [],
  };
}

/** Intercepts every remote request. All people, identities and projects are synthetic.
 * The fixture shares the two RPC states only to test actual page integration;
 * PostgreSQL tests separately verify the authoritative transaction semantics. */
export async function mockPeopleOperations(page: Page) {
  await blockInventoryFixtureRealtime(page);
  let active: Actor = "a",
    denied = false;
  const snapshots = new Map<string, OpsSnapshot>([
    [projects.a, emptySnapshot(projects.a, true)],
    [projects.other, emptySnapshot(projects.other)],
    [projects.b, emptySnapshot(projects.b)],
  ]);
  const peopleSnapshots = new Map(
    [...snapshots.keys()].map((id) => [id, emptyPeople(id)]),
  );
  const unexpected: string[] = [],
    calls: { projectId: string; requestId: string; command: OpsCommand }[] = [],
    peopleCalls: {
      projectId: string;
      requestId: string;
      command: PeopleCommand;
    }[] = [];
  const reads: { kind: "people" | "operations" | "inventory"; projectId: string }[] = [];
  const inventoryReads: {
    actorId: string;
    projectId: string;
    recipients: InventorySnapshot["recipients"];
  }[] = [];
  const receipts = new Map<
    string,
    { signature: string; receipt: OpsReceipt | PeopleReceipt }
  >();
  let heldRead: {
    projectId: string;
    started: () => void;
    released: Promise<void>;
  } | null = null;
  await page.route(`${origin}/**`, async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    const ok = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(data),
      });
    if (path === "/auth/v1/token") {
      active = String(request.postDataJSON().email).startsWith("b@")
        ? "b"
        : "a";
      return ok(fixtureSession(active));
    }
    if (path === "/auth/v1/user") return ok(fixtureUser(active));
    if (path === "/auth/v1/logout") return route.fulfill({ status: 204 });
    if (path === "/rest/v1/portal_memberships")
      return ok(
        (active === "a" ? [projects.a, projects.other] : [projects.b]).map(
          (project_id) => ({ project_id, role: "coordinator" }),
        ),
      );
    if (path === "/rest/v1/portal_projects") {
      const ids = (url.searchParams.get("id") || "").slice(4, -1).split(",");
      return ok(
        [
          { id: projects.a, name: "SYNTHETIC_EDUCATION_PROJECT" },
          { id: projects.other, name: "SYNTHETIC_SECOND_PROJECT" },
          { id: projects.b, name: "SYNTHETIC_OTHER_ACTOR_PROJECT" },
        ].filter((row) => ids.includes(row.id)),
      );
    }
    if (path === "/rest/v1/portal_phases")
      return ok([{ name: "개발", sort_order: 1 }]);
    if (
      [
        "portal_tasks",
        "portal_feedback",
        "portal_decisions",
        "portal_reviews",
        "portal_replies",
      ].some((table) => path === `/rest/v1/${table}`)
    )
      return ok([]);
    if (path === "/rest/v1/rpc/portal_attendance_today_count" || path === "/rest/v1/rpc/portal_leave_read_v4") {
      const body = request.postDataJSON(), projectId = String(body.p_project_id);
      const visible = active === "a" ? [projects.a, projects.other] : [projects.b];
      const attendance = path.endsWith("portal_attendance_today_count");
      if (denied || (attendance ? body.p_actor_id : body.p_expected_actor_id) !== actors[active] || !visible.includes(projectId)) return ok({ code: "42501" }, 403);
      return ok(attendance ? 0 : {
        contractVersion: "leave-2", directoryApplicant: null, directoryContact: null, projectId, actorId: actors[active], initialized: true,
        canInitialize: false, canManage: false, canReview: false, approvers: [], managerIds: [], profiles: [], grants: [], requests: [], events: [],
      });
    }
    if (path === "/rest/v1/rpc/portal_role_page_read_v5" || isStageHelpSummaryPath(path)) {
      const body = request.postDataJSON(), projectId = String(body.p_project_id);
      const visible = active === "a" ? [projects.a, projects.other] : [projects.b];
      if (denied || body.p_expected_actor_id !== actors[active] || !visible.includes(projectId)) return ok({ code: "42501" }, 403);
      if (isStageHelpSummaryPath(path)) return replyEmptyStageHelpSummary(route, actors[active], projectId);
      return replyRolePageRead(route, { actorId: actors[active], projectId, role: "operator", canManage: true, legacyWorkspace: true });
    }
    if (path === "/rest/v1/rpc/portal_account_entry") {
      const body = request.postDataJSON();
      if (denied || body.p_expected_actor_id !== actors[active])
        return ok(
          { code: "42501", message: "synthetic account access denied" },
          403,
        );
      const visible =
        active === "a" ? [projects.a, projects.other] : [projects.b];
      const names: Record<string, string> = {
        [projects.a]: "SYNTHETIC_EDUCATION_PROJECT",
        [projects.other]: "SYNTHETIC_SECOND_PROJECT",
        [projects.b]: "SYNTHETIC_OTHER_ACTOR_PROJECT",
      };
      const permissions = Object.fromEntries(
        accessCategories.map((category) => [
          category,
          { read: true, write: true, delete: true },
        ]),
      ) as AccessPermissions;
      const value: AccessEntry = {
        contractVersion: "account-access-1",
        actorId: actors[active],
        institutions: [],
        requests: [],
        projects: visible.map((id) => ({
          id,
          label: names[id],
          code: `synthetic-${id.slice(-1)}`,
          canManage: true,
          mode: "operator",
          permissions: structuredClone(permissions),
          accountRevision: 0,
          instructorId: null,
        })),
      };
      return ok(value);
    }
    if (path === "/rest/v1/rpc/portal_people_lifecycle_read") {
      const body = request.postDataJSON(),
        projectId = String(body.p_project_id);
      if (
        denied ||
        body.p_expected_actor_id !== actors[active] ||
        !(
          active === "a" ? [projects.a, projects.other] : [projects.b]
        ).includes(projectId)
      )
        return ok(
          { code: "42501", message: "synthetic lifecycle access denied" },
          403,
        );
      return ok({
        contractVersion: "people-lifecycle-1",
        projectId,
        records: [],
      });
    }
    if (path === "/rest/v1/rpc/portal_inventory_read_v1" || path === "/rest/v1/rpc/portal_inventory_field_read_v1") {
      const body = request.postDataJSON(), projectId = String(body.p_project_id);
      const token = request.headers().authorization?.replace(/^Bearer\s+/i, "");
      let actor: string | null = null;
      try { actor = JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub; } catch { /* Denied below. */ }
      if (denied || actor !== actors[active] || body.p_expected_actor_id !== actor || !(active === "a" ? [projects.a, projects.other] : [projects.b]).includes(projectId))
        return ok({ code: "42501", message: "synthetic inventory access denied" }, 403);
      expect(request.method()).toBe("POST");
      expect(body).toEqual({ ...(path.endsWith("portal_inventory_field_read_v1") ? { p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true, p_include_audit_methods: true, p_include_actor_labels: true, p_include_item_purposes: true, p_include_receiving: true, p_include_receiving_revocations: true, p_include_dispatch_batch: true, p_include_shortage_alerts: true, p_include_item_trash: true, p_include_alert_trash: true } : {}), p_project_id: projectId, p_expected_actor_id: actor });
      reads.push({ kind: "inventory", projectId });
      const result = (path.endsWith("portal_inventory_field_read_v1") ? inventoryFieldFixtureProjection : inventoryFixtureProjection)(snapshots.get(projectId)!, actor!, { write: true, recipients: true });
      inventoryReads.push({
        actorId: actor!,
        projectId,
        recipients: structuredClone(result.recipients),
      });
      return ok(result).catch(() => {});
    }
    const peopleRPC =
      path === "/rest/v1/rpc/portal_people_read" ||
      path === "/rest/v1/rpc/portal_people_command";
    const opsRPC =
      path === "/rest/v1/rpc/portal_operations_read" ||
      path === "/rest/v1/rpc/portal_operations_command";
    if (peopleRPC || opsRPC) {
      const body = request.postDataJSON(),
        projectId = String(body.p_project_id),
        actor = String(body.p_expected_actor_id);
      if (
        denied ||
        actor !== actors[active] ||
        !(
          active === "a" ? [projects.a, projects.other] : [projects.b]
        ).includes(projectId)
      )
        return ok(
          { code: "42501", message: "synthetic operating access denied" },
          403,
        );
      const snapshot = snapshots.get(projectId)!,
        directory = peopleSnapshots.get(projectId)!;
      if (path.endsWith("_read")) {
        reads.push({ kind: peopleRPC ? "people" : "operations", projectId });
        const result = structuredClone(peopleRPC ? directory : snapshot);
        if (peopleRPC && heldRead?.projectId === projectId) {
          const hold = heldRead;
          heldRead = null;
          hold.started();
          await hold.released;
        }
        // A cancelled stale read must never make the fixture fail during identity fencing.
        return ok(result).catch(() => {});
      }
      const requestId = String(body.p_request_id),
        command = peopleRPC
          ? parsePeopleCommand(body.p_command)
          : parseOpsCommand(body.p_command),
        signature = JSON.stringify({ projectId, actor, command });
      if (peopleRPC)
        peopleCalls.push({
          projectId,
          requestId,
          command: structuredClone(command) as PeopleCommand,
        });
      else
        calls.push({
          projectId,
          requestId,
          command: structuredClone(command) as OpsCommand,
        });
      if (receipts.has(requestId))
        return receipts.get(requestId)!.signature === signature
          ? ok(receipts.get(requestId)!.receipt)
          : ok({ code: "40001", message: "synthetic replay mismatch" }, 409);
      const conflict = () =>
        ok({ code: "40001", message: "synthetic revision conflict" }, 409);
      let receipt: PeopleReceipt | OpsReceipt;
      if (command.type === "save") {
        const key = arrayName[command.entity],
          rows = snapshot[key] as OpsRecord[],
          old = rows.find((row) => row.id === command.id);
        if ((old?.revision || 0) !== command.expectedRevision)
          return conflict();
        const data = structuredClone(command.data);
        if (
          command.entity === "learner" &&
          !(data as OpsLearner).institutionNumber
        )
          (data as OpsLearner).institutionNumber =
            `HSL-${command.id.slice(0, 8).toUpperCase()}`;
        const next = {
          id: command.id,
          revision: command.expectedRevision + 1,
          data,
          updatedAt: timestamp,
          updatedBy: actors[active],
        };
        (snapshot as unknown as Record<string, unknown>)[key] = [
          next,
          ...rows.filter((row) => row.id !== command.id),
        ];
        receipt = {
          contractVersion: "operations-ledger-1",
          requestId,
          id: command.id,
          revision: next.revision,
          importedCount: 0,
        };
      } else if (command.type === "savePerson") {
        const old = directory.people.find((row) => row.id === command.id),
          base = snapshot.learners.find((row) => row.id === command.id);
        if (
          (old?.revision || 0) !== command.expectedRevision ||
          (command.kind === "learner" ? base?.revision || 0 : null) !==
            command.expectedBaseRevision
        )
          return conflict();
        const data = structuredClone(command.data),
          institutionNumber =
            command.kind === "learner"
              ? base?.data.institutionNumber ||
                `HSL-${command.id.slice(0, 8).toUpperCase()}`
              : null;
        if (command.kind === "learner") {
          const { name, phone, guardianName, guardianPhone, status, notes } =
            data;
          snapshot.learners = [
            {
              id: command.id,
              revision: (base?.revision || 0) + 1,
              data: {
                institutionNumber: institutionNumber!,
                name,
                phone,
                guardianName,
                guardianPhone,
                status,
                notes,
              },
              updatedAt: timestamp,
              updatedBy: actors[active],
            },
            ...snapshot.learners.filter((row) => row.id !== command.id),
          ];
        } else if (old && old.data.name !== data.name) {
          for (const link of directory.assignments.filter(
            (row) => row.instructorId === command.id,
          )) {
            const program = snapshot.programs.find(
              (row) => row.id === link.programId,
            );
            if (program?.data.instructorName === old.data.name) {
              program.data.instructorName = data.name;
              program.revision++;
            }
          }
        }
        const next = {
          id: command.id,
          kind: command.kind,
          revision: command.expectedRevision + 1,
          baseRevision:
            command.kind === "learner" ? (base?.revision || 0) + 1 : null,
          institutionNumber,
          data,
          source: old?.source || null,
          updatedAt: timestamp,
          updatedBy: actors[active],
        };
        directory.people = [
          next,
          ...directory.people.filter((row) => row.id !== command.id),
        ];
        receipt = {
          contractVersion: "people-directory-1",
          requestId,
          id: command.id,
          revision: next.revision,
          imported: 0,
          skipped: 0,
          unresolved: 0,
        };
      } else if (command.type === "saveField") {
        const old = directory.fields.find((row) => row.id === command.id);
        if ((old?.revision || 0) !== command.expectedRevision)
          return conflict();
        const next = {
          id: command.id,
          revision: command.expectedRevision + 1,
          data: structuredClone(command.data),
        };
        directory.fields = [
          next,
          ...directory.fields.filter((row) => row.id !== command.id),
        ];
        receipt = {
          contractVersion: "people-directory-1",
          requestId,
          id: command.id,
          revision: next.revision,
          imported: 0,
          skipped: 0,
          unresolved: 0,
        };
      } else if (command.type === "assignInstructor") {
        const program = snapshot.programs.find(
            (row) => row.id === command.programId,
          ),
          old = directory.assignments.find(
            (row) => row.programId === command.programId,
          ),
          instructor = directory.people.find(
            (row) =>
              row.id === command.instructorId && row.kind === "instructor",
          );
        if (
          !program ||
          program.revision !== command.expectedProgramRevision ||
          (old?.revision || 0) !== command.expectedRevision
        )
          return conflict();
        program.data.instructorName = instructor?.data.name || "";
        program.revision++;
        const next = {
          programId: command.programId,
          instructorId: command.instructorId,
          revision: command.expectedRevision + 1,
          notes: command.notes,
        };
        directory.assignments = [
          next,
          ...directory.assignments.filter(
            (row) => row.programId !== command.programId,
          ),
        ];
        receipt = {
          contractVersion: "people-directory-1",
          requestId,
          id: command.programId,
          revision: next.revision,
          imported: 0,
          skipped: 0,
          unresolved: 0,
        };
      } else
        return ok(
          {
            code: "22023",
            message: "synthetic import not part of this fixture",
          },
          400,
        );
      receipts.set(requestId, { signature, receipt });
      return ok(receipt);
    }
    unexpected.push(`${request.method()} ${path}`);
    return route.abort();
  });
  return {
    snapshots,
    peopleSnapshots,
    calls,
    peopleCalls,
    reads,
    inventoryReads,
    unexpected,
    seedInventoryLoan(learnerId: string, projectId = projects.a) {
      const snapshot = snapshots.get(projectId)!;
      expect(snapshot.learners.some(row => row.id === learnerId)).toBe(true);
      const stamp = { revision: 1, updatedAt: timestamp, updatedBy: actors[active] };
      snapshot.items.push({ id: inventoryLoanItemId, ...stamp, data: { name: "SYNTHETIC_RETURNABLE_LOAN", spec: "시험 대여품", unit: "개", kind: "loan", location: "시험 선반", minimumQuantity: 0, active: true, notes: "" } });
      snapshot.purchases.push({ id: "84000000-0000-4000-8000-000000000002", ...stamp, data: { date: "2026-11-11", vendor: "SYNTHETIC_VENDOR", documentType: "manual", evidenceId: null, reference: "", notes: "", lines: [{ itemId: inventoryLoanItemId, quantity: 2, unitPrice: 100 }] } });
      snapshot.movements.push({ id: "84000000-0000-4000-8000-000000000003", ...stamp, data: { date: "2026-11-11", itemId: inventoryLoanItemId, learnerId, kind: "issue", quantity: 1, reason: "SYNTHETIC_EXISTING_LOAN" } });
    },
    deny() {
      denied = true;
    },
    holdNextPeopleRead(projectId: string) {
      let started!: () => void, release!: () => void;
      const began = new Promise<void>((resolve) => {
          started = resolve;
        }),
        released = new Promise<void>((resolve) => {
          release = resolve;
        });
      heldRead = { projectId, started, released };
      return { began, release };
    },
  };
}
export async function login(page: Page, actor: Actor = "a") {
  await revealAccount(page);
  await page
    .getByLabel("이메일", { exact: true })
    .fill(`${actor}@example.invalid`);
  await page
    .getByLabel("비밀번호", { exact: true })
    .fill("synthetic-test-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.locator("#project-select")).toBeVisible();
  await chooseProject(page, actor === "a" ? projects.a : projects.b);
}

export async function registerPerson(page: Page, name: string) {
  await expect(page.locator("#pw-new")).toBeEnabled();
  await page.locator("#pw-new").click();
  await page.locator("#pw-person-name").fill(name);
  await page.locator('#pw-person-form button[type="submit"]').click();
  await expect(
    page.locator("[data-pw-person]").filter({ hasText: name }),
  ).toHaveCount(1);
  await expect(page.locator("#pw-person-form")).toHaveCount(0);
  return (await page
    .locator("[data-pw-person]")
    .filter({ hasText: name })
    .getAttribute("data-pw-person"))!;
}
