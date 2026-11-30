import type { RolePageAccessSnapshot } from "./role-page-access-types";

export const staffDutyPage = "통합 업무분장";
export const staffDutyView = "common-staff-duties";
export const staffDutyArchiveHref = "?view=" + staffDutyView + "&dutyPanel=archive";
const internalRoles = new Set(["operator", "deputy", "education-lead", "education", "admin", "staff"]);

type VerifiedStaffProject = {
  userId: string;
  projectId: string;
  mode?: "staff" | "instructor" | "operator";
  approvedVolunteer: boolean;
  legacyRole?: string;
  businessRole?: "staff" | "director" | "instructor";
};

/** Use verified current-project membership, never self-reported signup metadata or a page grant. */
export function staffDutyScope(actor: VerifiedStaffProject, policy: RolePageAccessSnapshot | null | undefined) {
  if (!policy || !actor.userId || !actor.projectId || policy.actorId !== actor.userId || policy.projectId !== actor.projectId ||
      policy.workScope || actor.approvedVolunteer || actor.businessRole === "instructor" || policy.blockedPages.includes(staffDutyView) || !internalRoles.has(policy.role)) return null;
  const managedStaff = actor.mode === "staff";
  const verifiedOperator = policy.canManage && (actor.mode === "operator" || !actor.mode && actor.legacyRole === "coordinator");
  const verifiedLegacyStaff = !actor.mode && (actor.businessRole === "director" || actor.businessRole === "staff");
  return managedStaff || verifiedOperator || verifiedLegacyStaff ? { userId: actor.userId, projectId: actor.projectId } : null;
}
