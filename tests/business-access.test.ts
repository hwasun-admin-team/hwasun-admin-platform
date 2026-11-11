import { describe, expect, it, vi } from "vitest";
import { resolveBusinessAccess } from "../src/business-access";

const projectId = "project-fixture";

function userWith(assignment: unknown) {
  return {
    id: "user-fixture",
    app_metadata: { hwasun_admin_roles: { [projectId]: assignment } },
  };
}

describe("project-scoped business presentation access", () => {
  it.each(["director", "instructor"] as const)(
    "resolves the explicit %s assignment without adding staff permissions",
    (role) => {
      expect(resolveBusinessAccess(userWith({ role }), projectId)).toEqual({
        role,
      });
    },
  );

  it.each([undefined, "", " \t\n", "education"])(
    "defaults staff focus %j to education",
    (staff_focus) => {
      expect(
        resolveBusinessAccess(
          userWith({ role: "staff", staff_focus }),
          projectId,
        ),
      ).toEqual({ role: "staff", staffFocus: "education" });
    },
  );

  it("requires an explicit finance focus on the current project's staff assignment", () => {
    const user = {
      id: "user-fixture",
      app_metadata: {
        hwasun_admin_roles: {
          [projectId]: { role: "staff", staff_focus: "finance" },
          "another-project": { role: "instructor" },
        },
      },
    };
    expect(resolveBusinessAccess(user, projectId)).toEqual({
      role: "staff",
      staffFocus: "finance",
    });
    expect(resolveBusinessAccess(user, "another-project")).toEqual({
      role: "instructor",
    });
    expect(resolveBusinessAccess(user, "missing-project")).toBeNull();
  });

  it("does not reuse any previous role when the project or user changes", () => {
    const user = userWith({ role: "director" });
    expect(resolveBusinessAccess(user, projectId)).toEqual({
      role: "director",
    });
    expect(resolveBusinessAccess(user, "different-project")).toBeNull();
    expect(resolveBusinessAccess(null, projectId)).toBeNull();
    expect(
      resolveBusinessAccess(
        { id: "different-user", app_metadata: {} },
        projectId,
      ),
    ).toBeNull();
  });

  it.each(["coordinator", "developer", "reviewer", "admin", "authenticated"])(
    "never promotes development/auth role %s into a business role",
    (role) => {
      const user = {
        id: "user-fixture",
        role,
        app_metadata: { role },
        user_metadata: {
          role: "director",
          hwasun_admin_roles: { [projectId]: { role: "director" } },
        },
      };
      expect(resolveBusinessAccess(user, projectId)).toBeNull();
      expect(resolveBusinessAccess(userWith({ role }), projectId)).toBeNull();
    },
  );

  it("does not inspect client-controlled metadata or browser globals", () => {
    const untrustedRead = vi.fn(() => {
      throw new Error("Untrusted source was read");
    });
    const user = userWith({ role: "instructor" });
    Object.defineProperty(user, "user_metadata", { get: untrustedRead });
    vi.stubGlobal("localStorage", { getItem: untrustedRead });
    vi.stubGlobal("location", {
      search: "?role=director&staff_focus=finance",
      hash: "#director",
    });
    try {
      expect(resolveBusinessAccess(user, projectId)).toEqual({
        role: "instructor",
      });
      expect(
        resolveBusinessAccess(
          { id: "user-fixture", app_metadata: {} },
          projectId,
        ),
      ).toBeNull();
      expect(untrustedRead).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([null, true, 1, [], {}, "Finance", " finance ", "operations"])(
    "fails closed for malformed staff focus %j",
    (staff_focus) => {
      expect(
        resolveBusinessAccess(
          userWith({ role: "staff", staff_focus }),
          projectId,
        ),
      ).toBeNull();
    },
  );

  it.each([null, undefined, "director", [], {}, { role: ["director"] }])(
    "fails closed for malformed project assignment %j",
    (assignment) => {
      expect(resolveBusinessAccess(userWith(assignment), projectId)).toBeNull();
    },
  );

  it("requires a user identity and correctly shaped metadata at every level", () => {
    const metadata = userWith({ role: "director" }).app_metadata;
    const malformedUsers: unknown[] = [
      null,
      undefined,
      [],
      { app_metadata: metadata },
      { id: "", app_metadata: metadata },
      { id: " \n", app_metadata: metadata },
      { id: 1, app_metadata: metadata },
      { id: "user-fixture", app_metadata: null },
      { id: "user-fixture", app_metadata: [metadata] },
      { id: "user-fixture", app_metadata: { hwasun_admin_roles: [] } },
      { id: "user-fixture", app_metadata: { hwasun_admin_roles: "director" } },
    ];
    for (const user of malformedUsers) {
      expect(resolveBusinessAccess(user, projectId)).toBeNull();
    }
  });

  it.each([
    "",
    " ",
    " project-fixture",
    "project-fixture ",
    "__proto__",
    "prototype",
    "constructor",
  ])(
    "rejects invalid project identifiers %j even if a matching key exists",
    (key) => {
      const user = {
        id: "user-fixture",
        app_metadata: {
          hwasun_admin_roles: { [key]: { role: "director" } },
        },
      };
      expect(resolveBusinessAccess(user, key)).toBeNull();
    },
  );

  it("rejects prototype-derived user, metadata, project and role assignments", () => {
    const assignment = { role: "director" };
    const assignments = { [projectId]: assignment };
    const metadata = { hwasun_admin_roles: assignments };
    const inheritedValues = [
      Object.create({ id: "user-fixture", app_metadata: metadata }),
      { id: "user-fixture", app_metadata: Object.create(metadata) },
      {
        id: "user-fixture",
        app_metadata: { hwasun_admin_roles: Object.create(assignments) },
      },
      userWith(Object.create(assignment)),
    ];
    for (const user of inheritedValues) {
      expect(resolveBusinessAccess(user, projectId)).toBeNull();
    }
  });

  it("rejects accessor claims without evaluating them", () => {
    const readClaim = vi.fn(() => ({ role: "director" }));
    const user = userWith({ role: "staff" });
    Object.defineProperty(user.app_metadata.hwasun_admin_roles, projectId, {
      get: readClaim,
    });
    expect(resolveBusinessAccess(user, projectId)).toBeNull();
    const assignment = Object.defineProperty({ role: "staff" }, "staff_focus", {
      get: readClaim,
    });
    expect(resolveBusinessAccess(userWith(assignment), projectId)).toBeNull();
    expect(readClaim).not.toHaveBeenCalled();
  });

  it("fails closed when an unexpected proxy throws during inspection", () => {
    const malformedUser = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error("Invalid object");
        },
      },
    );
    expect(resolveBusinessAccess(malformedUser, projectId)).toBeNull();
  });

  it("supports JSON dictionaries with null prototypes without mutating metadata", () => {
    const assignment = Object.freeze({ role: "staff", staff_focus: "finance" });
    const assignments = Object.freeze(
      Object.assign(Object.create(null), { [projectId]: assignment }),
    );
    const user = Object.freeze({
      id: "user-fixture",
      app_metadata: Object.freeze({ hwasun_admin_roles: assignments }),
    });
    expect(resolveBusinessAccess(user, projectId)).toEqual({
      role: "staff",
      staffFocus: "finance",
    });
    expect(assignments[projectId]).toBe(assignment);
  });
});
