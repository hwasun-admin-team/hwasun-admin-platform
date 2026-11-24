import { describe, expect, it } from "vitest";
import { staffDutyScope, staffDutyView } from "../src/staff-duty-access";
import type { RolePageAccessSnapshot, RolePageAccessRole } from "../src/role-page-access-types";

const actor = { userId: "synthetic-actor", projectId: "synthetic-project", approvedVolunteer: false };
const snapshot = (role: RolePageAccessRole, options: Partial<RolePageAccessSnapshot> = {}): RolePageAccessSnapshot =>
  ({ contractVersion: "role-page-5", actorId: actor.userId, projectId: actor.projectId,
    role, legacyWorkspace: false, canManage: false, revision: 1, allowedPages: [], personalPages: [],
    roleExceptionPages: [], blockedPages: [], mandatoryPages: [], ...options });
const scope = { userId: actor.userId, projectId: actor.projectId };

describe("통합 업무분장 internal pilot access", () => {
  it.each(["deputy", "education-lead", "education", "admin", "staff"] as const)("opens for approved %s without a personnel or document permission", role => {
    expect(staffDutyScope({ ...actor, mode: "staff" }, snapshot(role))).toEqual(scope);
  });
  it("opens for checked operators and legacy employees, not generic collaborators", () => {
    const operator = snapshot("operator", { canManage: true });
    expect(staffDutyScope({ ...actor, mode: "operator" }, operator)).toEqual(scope);
    expect(staffDutyScope({ ...actor, legacyRole: "coordinator" }, operator)).toEqual(scope);
    expect(staffDutyScope({ ...actor, businessRole: "staff" }, snapshot("staff"))).toEqual(scope);
    expect(staffDutyScope({ ...actor, legacyRole: "developer" }, snapshot("staff"))).toBeNull();
    expect(staffDutyScope({ ...actor, legacyRole: "coordinator" }, snapshot("staff"))).toBeNull();
  });
  it("denies outsiders and never substitutes an explicit page grant", () => {
    expect(staffDutyScope({ ...actor, mode: "staff" }, snapshot("staff", { workScope: "library-inventory" }))).toBeNull();
    expect(staffDutyScope({ ...actor, mode: "staff", approvedVolunteer: true }, snapshot("staff"))).toBeNull();
    expect(staffDutyScope({ ...actor, mode: "staff" }, snapshot("volunteer"))).toBeNull();
    expect(staffDutyScope({ ...actor, mode: "instructor" }, snapshot("instructor", { personalPages: [staffDutyView], allowedPages: [staffDutyView] }))).toBeNull();
    expect(staffDutyScope(actor, snapshot("staff", { roleExceptionPages: [staffDutyView], allowedPages: [staffDutyView] }))).toBeNull();
  });
  it("fails closed for unavailable, mismatched or blocked membership", () => {
    const staff = { ...actor, mode: "staff" as const };
    expect(staffDutyScope(staff, null)).toBeNull();
    expect(staffDutyScope(staff, snapshot("staff", { actorId: "other-user" }))).toBeNull();
    expect(staffDutyScope(staff, snapshot("staff", { projectId: "other-institution" }))).toBeNull();
    expect(staffDutyScope(staff, snapshot("staff", { blockedPages: [staffDutyView] }))).toBeNull();
  });
});
