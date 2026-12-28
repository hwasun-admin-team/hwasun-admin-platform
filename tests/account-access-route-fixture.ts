import { expect, type Page } from "@playwright/test";
import { eligibleFixturePages, replyRolePageRead, isStageHelpSummaryPath, replyEmptyStageHelpSummary } from "./role-page-fixture";
import { blockInventoryFixtureRealtime, inventoryFieldFixtureProjection, inventoryFixtureProjection } from "./inventory-fixture-projection";
import {
  accessCategories,
  type AccessAccount,
  type AccessAdmin,
  type AccessCommand,
  type AccessEntry,
  type AccessPermissions,
  type AccessReceipt,
  type AccessRequest,
  type LifecycleCommand,
  type LifecycleReceipt,
  type LifecycleSnapshot,
  type TeacherPrograms,
} from "../src/account-access-types";
import { emptyPeopleData, parsePeopleCommand } from "../src/people-model";
import { parseOpsCommand, sourcePrograms } from "../src/operations-model";
import type {
  OpsCommand,
  OpsEntity,
  OpsReceipt,
  OpsSnapshot,
} from "../src/operations-types";
import type {
  PeopleCommand,
  PeopleReceipt,
  PeopleSnapshot,
} from "../src/people-types";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const timestamp = "2026-11-12T00:01:00Z";
export const accessFixtureIds = {
  project: "92000000-0000-4000-8000-000000000001",
  otherProject: "92000000-0000-4000-8000-000000000002",
  operator: "91000000-0000-4000-8000-000000000001",
  applicant: "91000000-0000-4000-8000-000000000002",
  staff: "91000000-0000-4000-8000-000000000003",
  teacher: "91000000-0000-4000-8000-000000000004",
  instructor: "93000000-0000-4000-8000-000000000001",
  candidate: "93000000-0000-4000-8000-000000000002",
  learner: "93000000-0000-4000-8000-000000000003",
  inactiveLearner: "93000000-0000-4000-8000-000000000004",
  otherLearner: "93000000-0000-4000-8000-000000000005",
  program: "94000000-0000-4000-8000-000000000001",
  otherProgram: "94000000-0000-4000-8000-000000000002",
  enrollment: "95000000-0000-4000-8000-000000000001",
  otherEnrollment: "95000000-0000-4000-8000-000000000002",
  item: "96000000-0000-4000-8000-000000000001",
  movement: "96000000-0000-4000-8000-000000000002",
  request: "97000000-0000-4000-8000-000000000001",
};
export type AccessFixtureActor = "operator" | "applicant" | "staff" | "teacher";
export function accessFixturePermissions(
  read = false,
  write = false,
  remove = false,
): AccessPermissions {
  return Object.fromEntries(
    accessCategories.map((category) => [
      category,
      { read, write, delete: remove },
    ]),
  ) as AccessPermissions;
}
function user(actor: AccessFixtureActor) {
  return {
    id: accessFixtureIds[actor],
    aud: "authenticated",
    role: "authenticated",
    email: `${actor}@example.invalid`,
    email_confirmed_at: timestamp,
    app_metadata: {},
    user_metadata: {
      role: "coordinator",
      hwasun_admin_roles: { [accessFixtureIds.project]: { role: "director" } },
    },
    created_at: timestamp,
  };
}
function session(actor: AccessFixtureActor) {
  return {
    access_token: `${btoa("{}")}.${btoa(JSON.stringify({ sub: accessFixtureIds[actor], exp: Math.floor(Date.now() / 1000) + 3600 }))}.synthetic`,
    refresh_token: `synthetic-account-${actor}`,
    token_type: "bearer",
    expires_in: 3600,
    user: user(actor),
  };
}
function initialPeople(): PeopleSnapshot {
  const ids = accessFixtureIds;
  const people = [
    {
      id: ids.instructor,
      kind: "instructor" as const,
      data: {
        ...emptyPeopleData(),
        name: "SYNTHETIC_APPROVED_INSTRUCTOR",
        phone: "01000000000",
        email: "private-instructor@example.invalid",
      },
    },
    {
      id: ids.candidate,
      kind: "instructor" as const,
      data: {
        ...emptyPeopleData(),
        name: "SYNTHETIC_NEW_INSTRUCTOR",
        phone: "01000000002",
      },
    },
    {
      id: ids.learner,
      kind: "learner" as const,
      data: {
        ...emptyPeopleData(),
        name: "SYNTHETIC_ASSIGNED_LEARNER",
        phone: "01000000003",
        guardianName: "SYNTHETIC_PRIVATE_GUARDIAN",
        guardianPhone: "01000000009",
        birthDate: "2000-01-02",
        notes: "SYNTHETIC_PRIVATE_SUPPORT_NOTE",
      },
    },
    {
      id: ids.inactiveLearner,
      kind: "learner" as const,
      data: {
        ...emptyPeopleData(),
        name: "SYNTHETIC_INACTIVE_LEARNER",
        status: "inactive" as const,
        phone: "01000000004",
        birthDate: "1990-03-04",
      },
    },
    {
      id: ids.otherLearner,
      kind: "learner" as const,
      data: {
        ...emptyPeopleData(),
        name: "SYNTHETIC_OTHER_PROGRAM_LEARNER",
        phone: "01000000005",
      },
    },
  ].map((record, index) => ({
    ...record,
    revision: 1,
    baseRevision: record.kind === "learner" ? 1 : null,
    institutionNumber:
      record.kind === "learner" ? `HSL-SYNTHETIC-${index}` : null,
    source: null,
    updatedAt: timestamp,
    updatedBy: ids.operator,
  }));
  return {
    contractVersion: "people-directory-1",
    projectId: ids.project,
    people,
    fields: [],
    assignments: [
      {
        programId: ids.program,
        instructorId: ids.instructor,
        revision: 1,
        notes: "",
      },
      {
        programId: ids.otherProgram,
        instructorId: ids.candidate,
        revision: 1,
        notes: "",
      },
    ],
    imports: [],
  };
}
function initialOperations(directory: PeopleSnapshot): OpsSnapshot {
  const ids = accessFixtureIds,
    data = sourcePrograms()[0];
  return {
    contractVersion: "operations-ledger-1",
    projectId: ids.project,
    role: "operator",
    programs: [
      {
        id: ids.program,
        revision: 1,
        data: {
          ...data,
          sourceId: "synthetic-program-a",
          title: "SYNTHETIC_ASSIGNED_PROGRAM",
          instructorName: "SYNTHETIC_APPROVED_INSTRUCTOR",
          active: true,
          capacity: 5,
        },
        updatedAt: timestamp,
        updatedBy: ids.operator,
      },
      {
        id: ids.otherProgram,
        revision: 1,
        data: {
          ...data,
          sourceId: "synthetic-program-b",
          title: "SYNTHETIC_OTHER_PROGRAM",
          instructorName: "SYNTHETIC_NEW_INSTRUCTOR",
          active: true,
          capacity: 5,
        },
        updatedAt: timestamp,
        updatedBy: ids.operator,
      },
    ],
    learners: directory.people
      .filter((person) => person.kind === "learner")
      .map((person) => ({
        id: person.id,
        revision: 1,
        data: {
          institutionNumber: person.institutionNumber!,
          name: person.data.name,
          phone: person.data.phone,
          guardianName: person.data.guardianName,
          guardianPhone: person.data.guardianPhone,
          status: person.data.status,
          notes: person.data.notes,
        },
        updatedAt: timestamp,
        updatedBy: ids.operator,
      })),
    enrollments: [
      {
        id: ids.enrollment,
        revision: 1,
        data: {
          programId: ids.program,
          learnerId: ids.learner,
          assignedFrom: "",
          assignedTo: "",
          status: "active",
          notes: "",
        },
        updatedAt: timestamp,
        updatedBy: ids.operator,
      },
      {
        id: ids.otherEnrollment,
        revision: 1,
        data: {
          programId: ids.otherProgram,
          learnerId: ids.otherLearner,
          assignedFrom: "",
          assignedTo: "",
          status: "active",
          notes: "",
        },
        updatedAt: timestamp,
        updatedBy: ids.operator,
      },
    ],
    items: [
      {
        id: ids.item,
        revision: 1,
        data: {
          name: "SYNTHETIC_LOAN_ITEM",
          spec: "SYNTHETIC_SPEC",
          unit: "개",
          kind: "loan",
          location: "SYNTHETIC_LOCATION",
          minimumQuantity: 0,
          active: true,
          notes: "",
        },
        updatedAt: timestamp,
        updatedBy: ids.operator,
      },
    ],
    purchases: [
      {
        id: "96000000-0000-4000-8000-000000000003",
        revision: 1,
        data: {
          date: "2026-11-12",
          vendor: "SYNTHETIC_VENDOR",
          documentType: "manual",
          evidenceId: null,
          reference: "SYNTHETIC_RECEIPT",
          lines: [{ itemId: ids.item, quantity: 10, unitPrice: 1000 }],
          notes: "",
        },
        updatedAt: timestamp,
        updatedBy: ids.operator,
      },
    ],
    movements: [
      {
        id: ids.movement,
        revision: 1,
        data: {
          date: "2026-11-12",
          itemId: ids.item,
          learnerId: ids.learner,
          kind: "issue",
          quantity: 1,
          reason: "SYNTHETIC_LOAN_HISTORY",
        },
        updatedAt: timestamp,
        updatedBy: ids.operator,
      },
    ],
  };
}

/** Entirely synthetic root-route transport. This tests browser wiring, while SQL tests
 * separately verify the real transaction and authorization implementation. */
export async function mockAccountAccessRoutes(
  page: Pick<Page, "route" | "routeWebSocket">,
  options: { seedRequest?: boolean; effectivePermissions?: (account: AccessAccount) => AccessPermissions } = {},
) {
  await blockInventoryFixtureRealtime(page);
  const ids = accessFixtureIds;
  let active: AccessFixtureActor = "operator";
  const people = initialPeople(),
    operations = initialOperations(people);
  const lifecycle: LifecycleSnapshot = {
    contractVersion: "people-lifecycle-1",
    projectId: ids.project,
    records: [],
  };
  const staffPermissions = accessFixturePermissions();
  staffPermissions.learners.read = true;
  const teacherPermissions = accessFixturePermissions();
  for (const category of ["programs", "enrollments", "documents"] as const)
    teacherPermissions[category].read = true;
  const accounts = new Map<string, AccessAccount>([
    [
      ids.staff,
      {
        userId: ids.staff,
        email: "staff@example.invalid",
        name: "SYNTHETIC_READ_ONLY_STAFF",
        kind: "staff",
        status: "active",
        instructorId: null,
        revision: 1,
        permissions: staffPermissions,
      },
    ],
    [
      ids.teacher,
      {
        userId: ids.teacher,
        email: "teacher@example.invalid",
        name: "SYNTHETIC_APPROVED_INSTRUCTOR",
        kind: "instructor",
        status: "active",
        instructorId: ids.instructor,
        revision: 1,
        permissions: teacherPermissions,
      },
    ],
  ]);
  const requests: (AccessRequest & { userId: string })[] = options.seedRequest
    ? [
        {
          id: ids.request,
          projectId: ids.project,
          name: "SYNTHETIC_NEW_INSTRUCTOR",
          phone: "01000000002",
          status: "pending",
          revision: 1,
          createdAt: timestamp,
          userId: ids.applicant,
        },
      ]
    : [];
  let institution = {
    code: "synthetic-hwasun",
    label: "SYNTHETIC_EDUCATION_INSTITUTE",
    enabled: true,
    revision: 1,
  };
  const unexpected: string[] = [],
    blocked: string[] = [];
  const calls: {
    kind: string;
    actor: string;
    projectId: string | null;
    requestId?: string;
    command?: unknown;
  }[] = [];
  const teacherResponses: TeacherPrograms[] = [],
    entryResponses: AccessEntry[] = [];
  const receipts = new Map<
    string,
    {
      signature: string;
      value: AccessReceipt | PeopleReceipt | OpsReceipt | LifecycleReceipt;
    }
  >();
  let heldTeacherRead: { began: () => void; released: Promise<void> } | null =
    null;
  const deleted = (id: string) =>
    lifecycle.records.some((row) => row.id === id && row.deleted);
  const account = () => accounts.get(ids[active]);
  const usable = () => {
    const row = account();
    return (
      row?.status === "active" &&
      (row.kind !== "instructor" ||
        !!people.people.find(
          (person) =>
            person.id === row.instructorId &&
            person.kind === "instructor" &&
            person.data.status === "active" &&
            !deleted(person.id),
        ))
    );
  };
  const allows = (
    category: keyof AccessPermissions,
    action: "read" | "write" | "delete",
  ) =>
    active === "operator" ||
    (usable() &&
      account()?.kind === "staff" &&
      !!account()?.permissions[category][action]);
  const requestView = (request: (typeof requests)[number]): AccessRequest => {
    const { userId: _userId, ...own } = request;
    return structuredClone(own);
  };
  function entry(): AccessEntry {
    const mode =
      active === "operator" ? "operator" : usable() ? account()!.kind : null;
    const value: AccessEntry = {
      contractVersion: "account-access-1",
      actorId: ids[active],
      institutions: institution.enabled
        ? [
            {
              projectId: ids.project,
              label: institution.label,
              code: institution.code,
            },
          ]
        : [],
      projects: mode
        ? [
            {
              id: ids.project,
              label: institution.label,
              code: institution.code,
              canManage: active === "operator",
              mode,
              permissions:
                active === "operator"
                  ? accessFixturePermissions(true, true, true)
                  : structuredClone(options.effectivePermissions?.(account()!) ?? account()!.permissions),
              accountRevision: active === "operator" ? 0 : account()!.revision,
              instructorId:
                active === "operator" ? null : account()!.instructorId,
            },
          ]
        : [],
      requests: requests
        .filter((request) => request.userId === ids[active])
        .map(requestView),
    };
    entryResponses.push(structuredClone(value));
    return value;
  }
  const normalizeName = (value: string) =>
    value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const normalizePhone = (value: string) =>
    value.replace(/\D/g, "").replace(/^82/, "0");
  const candidates = (request: AccessRequest) =>
    people.people
      .filter(
        (person) =>
          person.kind === "instructor" &&
          person.data.status === "active" &&
          !deleted(person.id) &&
          normalizeName(person.data.name) === normalizeName(request.name) &&
          normalizePhone(person.data.phone) === normalizePhone(request.phone) &&
          !/[*•●]/.test(person.data.phone),
      )
      .map((person) => person.id);
  const admin = (): AccessAdmin => ({
    contractVersion: "account-access-1",
    projectId: ids.project,
    institution: structuredClone(institution),
    requests: requests.map((request) => ({
      ...requestView(request),
      userId: request.userId,
      email: `${Object.keys(ids).find((key) => ids[key as keyof typeof ids] === request.userId) || "applicant"}@example.invalid`,
      candidateIds: candidates(request),
    })),
    accounts: [...accounts.values()].map((value) => structuredClone(value)),
    instructors: people.people
      .filter((person) => person.kind === "instructor" && !deleted(person.id))
      .map((person) => ({
        id: person.id,
        name: person.data.name,
        phone: person.data.phone,
        revision: person.revision,
      })),
  });
  function teacherPrograms(): TeacherPrograms | null {
    if (
      !usable() ||
      account()?.kind !== "instructor" ||
      !account()?.permissions.programs.read
    )
      return null;
    const row = account()!,
      instructor = people.people.find(
        (person) => person.id === row.instructorId,
      )!;
    return {
      contractVersion: "teacher-programs-1",
      projectId: ids.project,
      instructorId: instructor.id,
      instructorName: instructor.data.name,
      programs: operations.programs
        .filter(
          (program) =>
            program.data.active &&
            people.assignments.some(
              (link) =>
                link.programId === program.id &&
                link.instructorId === instructor.id,
            ),
        )
        .map((program) => ({
          id: program.id,
          revision: program.revision,
          data: structuredClone(program.data),
          learners: !row.permissions.enrollments.read
            ? []
            : operations.enrollments
                .filter(
                  (enrollment) =>
                    enrollment.data.programId === program.id &&
                    enrollment.data.status !== "withdrawn",
                )
                .flatMap((enrollment) => {
                  const learner = operations.learners.find(
                    (value) => value.id === enrollment.data.learnerId,
                  );
                  return learner &&
                    learner.data.status === "active" &&
                    !deleted(learner.id)
                    ? [
                        {
                          id: learner.id,
                          institutionNumber: learner.data.institutionNumber,
                          name: learner.data.name,
                          status: learner.data.status,
                          enrollmentStatus: enrollment.data.status,
                        },
                      ]
                    : [];
                }),
        })),
    };
  }
  function scopedPeople(): PeopleSnapshot {
    const result = structuredClone(people);
    result.people = result.people.filter((person) =>
      allows(person.kind === "instructor" ? "instructors" : "learners", "read"),
    );
    result.fields = result.fields.filter((field) =>
      allows(
        field.data.kind === "instructor" ? "instructors" : "learners",
        "read",
      ),
    );
    result.assignments =
      allows("instructors", "read") && allows("programs", "read")
        ? result.assignments
        : [];
    return result;
  }
  function scopedOperations(): OpsSnapshot {
    if (active === "operator") return structuredClone(operations);
    return {
      ...structuredClone(operations),
      programs: allows("programs", "read")
        ? structuredClone(operations.programs)
        : [],
      learners: allows("learners", "read")
        ? structuredClone(operations.learners)
        : [],
      enrollments: allows("enrollments", "read")
        ? structuredClone(operations.enrollments)
        : [],
      items: allows("inventory", "read")
        ? structuredClone(operations.items)
        : [],
      purchases: allows("inventory", "read")
        ? structuredClone(operations.purchases)
        : [],
      movements: allows("inventory", "read")
        ? structuredClone(operations.movements)
        : [],
    };
  }
  await page.route(`${origin}/**`, async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    const ok = (value: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(value),
      });
    const denied = () => {
      blocked.push(path);
      return ok(
        { code: "42501", message: "synthetic scoped authorization denied" },
        403,
      );
    };
    const conflict = () =>
      ok({ code: "40001", message: "synthetic revision conflict" }, 409);
    const invalid = () =>
      ok({ code: "23514", message: "synthetic command constraint" }, 400);
    if (path === "/auth/v1/token") {
      const email = String(request.postDataJSON().email || "").split("@")[0];
      if (!["operator", "applicant", "staff", "teacher"].includes(email))
        return denied();
      active = email as AccessFixtureActor;
      return ok(session(active));
    }
    if (path === "/auth/v1/user") return ok(user(active));
    if (path === "/auth/v1/logout") return route.fulfill({ status: 204 });
    if (path === "/rest/v1/portal_memberships")
      return ok(
        active === "operator"
          ? [{ project_id: ids.project, role: "coordinator" }]
          : [],
      );
    if (path === "/rest/v1/portal_projects")
      return active === "operator"
        ? ok([{ id: ids.project, name: institution.label }])
        : denied();
    if (
      [
        "portal_tasks",
        "portal_feedback",
        "portal_decisions",
        "portal_reviews",
        "portal_replies",
        "portal_phases",
        "portal_documents",
        "portal_document_versions",
      ].some((table) => path === `/rest/v1/${table}`)
    )
      return active === "operator"
        ? ok(
            path.endsWith("portal_phases")
              ? [{ name: "개발", sort_order: 1 }]
              : [],
          )
        : denied();
    if (!path.startsWith("/rest/v1/rpc/")) {
      unexpected.push(`${request.method()} ${path}`);
      return route.abort();
    }
    const body = request.postDataJSON() as Record<string, unknown>,
      projectId = body.p_project_id == null ? null : String(body.p_project_id);
    const token = request.headers().authorization?.replace(/^Bearer\s+/i, "");
    let actor: string | null = null;
    try { actor = JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub; } catch { /* Synthetic unauthenticated request is denied below. */ }
    if (actor !== ids[active]) return denied();
    if (path.endsWith("portal_attendance_today_count")) {
      return active === "operator" && projectId === ids.project && body.p_actor_id === actor ? ok(0) : denied();
    }
    if (body.p_expected_actor_id !== ids[active]) return denied();
    if (projectId !== null && projectId !== ids.project) return denied();
    if (path.endsWith("portal_journal_notifications")) {
      if (projectId !== ids.project || active !== "operator" && !usable()) return denied();
      return ok({ projectId, actorId: actor, items: [] });
    }
    if (isStageHelpSummaryPath(path)) {
      if (projectId !== ids.project || active !== "operator" && (!usable() || account()?.kind !== "staff")) return denied();
      return replyEmptyStageHelpSummary(route, ids[active], projectId);
    }
    if (path.endsWith("portal_role_page_read_v5")) {
      if (projectId !== ids.project || active !== "operator" && !usable()) return denied();
      const row = account(), role = active === "operator" ? "operator" : row?.kind === "instructor" ? "instructor"
        : row?.permissions.programs.write || row?.permissions.learners.write ? "education" : row?.permissions.inventory.write ? "admin" : "staff";
      return replyRolePageRead(route, { actorId: ids[active], projectId, role, canManage: active === "operator", legacyWorkspace: active === "operator",
        allowedPages: row ? eligibleFixturePages(row) : undefined });
    }
    if (body.p_include_signups === true && ["portal_account_entry", "portal_account_admin"].includes(path.split("/").at(-1)!)) {
      return ok({ code: "PGRST202", message: "Synthetic legacy RPC signature" }, 404);
    }
    if (path.endsWith("portal_access_request_registered")) return ok(false);
    if (path.endsWith("portal_account_entry")) {
      calls.push({ kind: "entry", actor: ids[active], projectId });
      return ok(entry());
    }
    if (path.endsWith("portal_account_admin")) {
      calls.push({ kind: "admin", actor: ids[active], projectId });
      return active === "operator" && projectId === ids.project
        ? ok(admin())
        : denied();
    }
    if (path.endsWith("portal_operator_admin")) {
      return active === "operator" && projectId === ids.project
        ? ok({ contractVersion: "operator-admin-1", projectId: ids.project, operators: [{ userId: ids.operator, email: "operator@example.invalid", name: "SYNTHETIC_OPERATOR", revision: 0 }], candidates: [] })
        : denied();
    }
    if (path.endsWith("portal_teacher_programs")) {
      calls.push({ kind: "teacher", actor: ids[active], projectId });
      const value = teacherPrograms();
      if (!value || projectId !== ids.project) return denied();
      teacherResponses.push(structuredClone(value));
      const captured = structuredClone(value);
      if (heldTeacherRead) {
        const hold = heldTeacherRead;
        heldTeacherRead = null;
        hold.began();
        await hold.released;
      }
      return ok(captured).catch(() => {});
    }
    if (path.endsWith("portal_foundation_read")) {
      if (
        active !== "operator" &&
        !(usable() && account()?.permissions.documents.read)
      )
        return denied();
      return ok({
        contractVersion: "foundation-library-1",
        projectId: ids.project,
        role: active === "operator" ? "operator" : "teacher",
        canApprove: active === "operator",
        items: [],
        versions: [],
        operators:
          active === "operator"
            ? [
                {
                  userId: ids.operator,
                  canApprove: true,
                  grantedBy: ids.operator,
                  createdAt: timestamp,
                },
              ]
            : [],
      });
    }
    const lifecycleRPC =
      path.endsWith("portal_people_lifecycle_read") ||
      path.endsWith("portal_people_lifecycle_command");
    if (path.endsWith("portal_people_read")) {
      calls.push({ kind: "peopleRead", actor: ids[active], projectId });
      return allows("learners", "read") || allows("instructors", "read")
        ? ok(scopedPeople())
        : denied();
    }
    if (path.endsWith("portal_operations_read")) {
      calls.push({ kind: "operationsRead", actor: ids[active], projectId });
      return active === "operator" || (usable() && account()?.kind === "staff")
        ? ok(scopedOperations())
        : denied();
    }
    if (path.endsWith("portal_inventory_read_v1") || path.endsWith("portal_inventory_field_read_v1")) {
      expect(request.method()).toBe("POST");
      expect(body).toEqual({ ...(path.endsWith("portal_inventory_field_read_v1") ? { p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true, p_include_audit_methods: true, p_include_actor_labels: true, p_include_item_purposes: true, p_include_receiving: true, p_include_receiving_revocations: true, p_include_dispatch_batch: true, p_include_shortage_alerts: true, p_include_item_trash: true, p_include_alert_trash: true } : {}), p_project_id: ids.project, p_expected_actor_id: ids[active] });
      calls.push({ kind: "inventoryRead", actor: ids[active], projectId });
      return projectId === ids.project && allows("inventory", "read")
        ? ok((path.endsWith("portal_inventory_field_read_v1") ? inventoryFieldFixtureProjection : inventoryFixtureProjection)(operations, ids[active], { write: allows("inventory", "write"), recipients: allows("inventory", "write") && allows("learners", "read") }, deleted))
        : denied();
    }
    if (lifecycleRPC && path.endsWith("_read")) {
      calls.push({ kind: "lifecycleRead", actor: ids[active], projectId });
      return allows("learners", "read") || allows("instructors", "read")
        ? ok({
            ...lifecycle,
            records: lifecycle.records.filter((record) =>
              allows(
                record.kind === "learner" ? "learners" : "instructors",
                "read",
              ),
            ),
          })
        : denied();
    }
    const requestId = String(body.p_request_id || ""),
      command = body.p_command as
        | AccessCommand
        | LifecycleCommand
        | PeopleCommand
        | OpsCommand;
    if (
      !/^[0-9a-f-]{36}$/i.test(requestId) ||
      !command ||
      typeof command !== "object"
    )
      return invalid();
    const signature = JSON.stringify({
      actor: ids[active],
      projectId,
      command,
    });
    if (receipts.has(requestId))
      return receipts.get(requestId)!.signature === signature
        ? ok(receipts.get(requestId)!.value)
        : conflict();
    let value: AccessReceipt | LifecycleReceipt | PeopleReceipt | OpsReceipt;
    if (path.endsWith("portal_account_command")) {
      const input = command as AccessCommand;
      calls.push({
        kind: "accountCommand",
        actor: ids[active],
        projectId,
        requestId,
        command: structuredClone(input),
      });
      let resultId: string | null = null,
        revision: number | null = null;
      if (input.type === "requestLink") {
        if (
          !institution.enabled ||
          input.institutionCode !== institution.code ||
          !input.name.trim() ||
          !/^0\d{9,10}$/.test(normalizePhone(input.phone)) ||
          requests.some(
            (record) =>
              record.userId === ids[active] && record.status === "pending",
          )
        )
          return invalid();
        const next = {
          id: ids.request,
          projectId: ids.project,
          userId: ids[active],
          name: input.name,
          phone: input.phone,
          status: "pending" as const,
          revision:
            (requests.find((record) => record.id === ids.request)?.revision ||
              0) + 1,
          createdAt: timestamp,
        };
        requests.splice(
          0,
          requests.length,
          ...requests.filter((record) => record.id !== next.id),
          next,
        );
        resultId = next.id;
        revision = next.revision;
      } else if (input.type === "cancelRequest") {
        const existing = requests.find(
          (record) => record.id === input.id && record.userId === ids[active],
        );
        if (
          !existing ||
          existing.revision !== input.expectedRevision ||
          existing.status !== "pending"
        )
          return conflict();
        existing.status = "cancelled";
        resultId = existing.id;
        revision = ++existing.revision;
      } else {
        if (active !== "operator" || projectId !== ids.project) return denied();
        if (input.type === "approveLink" || input.type === "rejectLink") {
          const existing = requests.find(
            (record) => record.id === input.requestId,
          );
          if (
            !existing ||
            existing.revision !== input.expectedRevision ||
            existing.status !== "pending"
          )
            return conflict();
          if (input.type === "approveLink") {
            const person = people.people.find(
                (record) => record.id === input.instructorId,
              ),
              old = accounts.get(existing.userId);
            if (
              !person ||
              person.revision !== input.expectedInstructorRevision ||
              (old?.revision || 0) !== input.expectedAccountRevision
            )
              return conflict();
            if (
              candidates(existing).length !== 1 ||
              candidates(existing)[0] !== person.id ||
              [...accounts.values()].some(
                (record) =>
                  record.status === "active" &&
                  record.instructorId === person.id &&
                  record.userId !== existing.userId,
              )
            )
              return invalid();
            accounts.set(existing.userId, {
              userId: existing.userId,
              email: "applicant@example.invalid",
              name: person.data.name,
              kind: "instructor",
              status: "active",
              instructorId: person.id,
              revision: (old?.revision || 0) + 1,
              permissions: structuredClone(teacherPermissions),
            });
            existing.status = "approved";
          } else existing.status = "rejected";
          resultId = existing.id;
          revision = ++existing.revision;
        } else if (input.type === "saveAccount") {
          const existing = accounts.get(input.userId);
          if ((existing?.revision || 0) !== input.expectedRevision)
            return conflict();
          if (existing?.kind === "instructor" && existing.status === "revoked") return invalid();
          if (input.kind === "staff" && input.instructorId !== null) return invalid();
          if (input.kind === "instructor") {
            const linked = people.people.find(person => person.id === input.instructorId && person.kind === "instructor");
            if (!existing || existing.kind !== "instructor" || !existing.instructorId || input.instructorId !== existing.instructorId || input.status === "active" && (!linked || linked.data.status !== "active" || deleted(linked.id)) || accessCategories.some(category => input.permissions[category].write || input.permissions[category].delete || input.permissions[category].read && !["programs", "enrollments", "documents"].includes(category))) return invalid();
          }
          if (
            input.userId === ids.operator ||
            input.permissions.documents.write ||
            input.permissions.documents.delete ||
            ["programs", "enrollments", "inventory"].some(
              (category) =>
                input.permissions[category as keyof AccessPermissions].delete,
            ) ||
            accessCategories.some(
              (category) =>
                (input.permissions[category].write ||
                  input.permissions[category].delete) &&
                !input.permissions[category].read,
            ) ||
            (input.kind === "staff" && (input.permissions.enrollments.read ||
              input.permissions.enrollments.write) &&
              (!input.permissions.programs.read ||
                !input.permissions.learners.read))
          )
            return invalid();
          const next = {
            userId: input.userId,
            email: existing?.email || "staff@example.invalid",
            name: input.name,
            kind: input.kind,
            status: input.status,
            instructorId: input.instructorId,
            revision: input.expectedRevision + 1,
            permissions: structuredClone(input.permissions),
          };
          accounts.set(input.userId, next);
          resultId = next.userId;
          revision = next.revision;
        } else if (input.type === "unlinkAccount") {
          const existing = accounts.get(input.userId);
          if (!existing || existing.revision !== input.expectedRevision)
            return conflict();
          existing.status = "revoked";
          resultId = existing.userId;
          revision = ++existing.revision;
        } else if (input.type === "configureInstitution") {
          if (institution.revision !== input.expectedRevision)
            return conflict();
          institution = {
            code: input.code,
            label: input.label,
            enabled: input.enabled,
            revision: institution.revision + 1,
          };
          resultId = ids.project;
          revision = institution.revision;
        } else return invalid();
      }
      value = {
        contractVersion: "account-access-1",
        requestId,
        id: resultId,
        revision,
      };
    } else if (lifecycleRPC) {
      const input = command as LifecycleCommand;
      calls.push({
        kind: "lifecycleCommand",
        actor: ids[active],
        projectId,
        requestId,
        command: structuredClone(input),
      });
      if (
        !allows(input.kind === "learner" ? "learners" : "instructors", "delete")
      )
        return denied();
      const person = people.people.find(
          (record) => record.id === input.id && record.kind === input.kind,
        ),
        base = operations.learners.find((record) => record.id === input.id),
        previous = lifecycle.records.find((record) => record.id === input.id);
      if (
        !person ||
        person.revision !== input.expectedPersonRevision ||
        (previous?.revision || 0) !== input.expectedRevision ||
        (input.kind === "learner" ? base?.revision || 0 : null) !==
          input.expectedBaseRevision ||
        (input.type === "delete" ? previous?.deleted : !previous?.deleted)
      )
        return conflict();
      const previousStatus =
        input.type === "delete" ? person.data.status : previous!.previousStatus;
      let endedEnrollments = 0,
        revokedAccounts = 0;
      person.data.status =
        input.type === "delete" ? "inactive" : previousStatus;
      person.revision++;
      if (base) {
        base.data.status = person.data.status;
        base.revision++;
        person.baseRevision = base.revision;
      }
      if (input.type === "delete") {
        for (const enrollment of operations.enrollments.filter(
          (record) =>
            record.data.learnerId === input.id &&
            record.data.status !== "withdrawn",
        )) {
          enrollment.data.status = "withdrawn";
          enrollment.revision++;
          endedEnrollments++;
        }
        for (const linked of [...accounts.values()].filter(
          (record) =>
            record.instructorId === input.id && record.status !== "revoked",
        )) {
          linked.status = "revoked";
          linked.revision++;
          revokedAccounts++;
        }
      }
      const next = {
        id: input.id,
        kind: input.kind,
        deleted: input.type === "delete",
        previousStatus,
        reason: input.reason,
        revision: input.expectedRevision + 1,
        changedAt: timestamp,
        changedBy: ids[active],
      };
      lifecycle.records = [
        ...lifecycle.records.filter((record) => record.id !== input.id),
        next,
      ];
      value = {
        contractVersion: "people-lifecycle-1",
        requestId,
        id: input.id,
        revision: next.revision,
        endedEnrollments,
        revokedAccounts,
      };
    } else if (path.endsWith("portal_people_command")) {
      const input = parsePeopleCommand(command);
      calls.push({
        kind: "peopleCommand",
        actor: ids[active],
        projectId,
        requestId,
        command: structuredClone(input),
      });
      const category =
        input.type === "savePerson"
          ? input.kind === "instructor"
            ? "instructors"
            : "learners"
          : input.type === "saveField"
            ? input.data.kind === "instructor"
              ? "instructors"
              : "learners"
            : "instructors";
      if (!allows(category, "write")) return denied();
      if (input.type !== "savePerson") return invalid();
      const person = people.people.find((record) => record.id === input.id),
        base = operations.learners.find((record) => record.id === input.id);
      if (deleted(input.id)) return invalid();
      if (
        (person?.revision || 0) !== input.expectedRevision ||
        (input.kind === "learner" ? base?.revision || 0 : null) !==
          input.expectedBaseRevision
      )
        return conflict();
      if (!person) return invalid();
      person.data = structuredClone(input.data);
      person.revision++;
      if (base) {
        const { name, phone, guardianName, guardianPhone, status, notes } =
          input.data;
        base.data = {
          ...base.data,
          name,
          phone,
          guardianName,
          guardianPhone,
          status,
          notes,
        };
        base.revision++;
        person.baseRevision = base.revision;
      }
      value = {
        contractVersion: "people-directory-1",
        requestId,
        id: input.id,
        revision: person.revision,
        imported: 0,
        skipped: 0,
        unresolved: 0,
      };
    } else if (path.endsWith("portal_operations_command")) {
      const input = parseOpsCommand(command);
      calls.push({
        kind: "operationsCommand",
        actor: ids[active],
        projectId,
        requestId,
        command: structuredClone(input),
      });
      const category =
        input.type !== "save" || input.entity === "program"
          ? "programs"
          : input.entity === "learner"
            ? "learners"
            : input.entity === "enrollment"
              ? "enrollments"
              : "inventory";
      if (!allows(category, "write")) return denied();
      if (input.type !== "save") return invalid();
      const names: Record<
        OpsEntity,
        keyof Pick<
          OpsSnapshot,
          | "programs"
          | "learners"
          | "enrollments"
          | "items"
          | "purchases"
          | "movements"
        >
      > = {
        program: "programs",
        learner: "learners",
        enrollment: "enrollments",
        item: "items",
        purchase: "purchases",
        movement: "movements",
      };
      const rows = operations[names[input.entity]],
        existing = rows.find((record) => record.id === input.id);
      if (!existing || existing.revision !== input.expectedRevision)
        return conflict();
      Object.assign(existing, {
        data: structuredClone(input.data),
        revision: existing.revision + 1,
      });
      value = {
        contractVersion: "operations-ledger-1",
        requestId,
        id: existing.id,
        revision: existing.revision,
        importedCount: 0,
      };
    } else {
      unexpected.push(`${request.method()} ${path}`);
      return route.abort();
    }
    receipts.set(requestId, { signature, value: structuredClone(value) });
    return ok(value);
  });
  return {
    people,
    operations,
    lifecycle,
    accounts,
    requests,
    calls,
    blocked,
    unexpected,
    teacherResponses,
    entryResponses,
    revokeTeacher() {
      const row = accounts.get(ids.teacher)!;
      row.status = "revoked";
      row.revision++;
    },
    holdNextTeacherRead() {
      let began!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
          began = resolve;
        }),
        released = new Promise<void>((resolve) => {
          release = resolve;
        });
      heldTeacherRead = { began, released };
      return { began: started, release };
    },
  };
}

export async function loginAccessActor(page: Page, actor: AccessFixtureActor) {
  await page.goto("/?view=account");
  await page
    .getByLabel("이메일", { exact: true })
    .fill(`${actor}@example.invalid`);
  await page
    .getByLabel("비밀번호", { exact: true })
    .fill("synthetic-only-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(async () => {
    if (!(await page.locator(".account-center").isVisible()))
      await page.locator('.account-nav [data-go="내 계정"]').click({timeout: 500});
    await expect(page.locator(".account-center")).toBeVisible({ timeout: 500 });
    await expect(page.locator("#portal-logout")).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 10000, intervals: [100, 250, 500] });
  // Account-connection reads finish independently and may still block leaving.
  const accountEntry = page.locator("#account-entry-workspace");
  if (await accountEntry.isVisible()) await expect(accountEntry.locator("#ae-refresh")).toBeEnabled();
}
