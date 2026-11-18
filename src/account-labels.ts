import type { AccessProject, AccessRequest } from "./account-access-types";

// Presentation only. Permission checks continue to use database role enums and UUIDs.
export function roleLabel(role: string): string {
  switch (role) {
    case "coordinator":
      return "전체 관리자";
    case "developer":
      return "개발 담당자";
    case "reviewer":
      return "검토 참여자";
    case "staff":
      return "업무 담당자";
    case "instructor":
      return "연결된 외부강사";
    default:
      return "미확인";
  }
}
export function ownAccountLabel(userId: string, verifiedEmail: string): string {
  if (!userId) return "미로그인";
  return verifiedEmail || "내 계정";
}


/** Only a same-institution approval and its current permission scope describe a volunteer workspace. */
export function isApprovedVolunteer(project: AccessProject, requests: readonly AccessRequest[]): boolean {
  if (project.mode !== "staff" || !project.permissions.programs.read) return false;
  const approvals = requests.filter(request => request.projectId === project.id && request.status === "approved");
  return approvals.some(request => request.signupKind === "volunteer") &&
    approvals.every(request => request.signupKind === "volunteer") &&
    Object.entries(project.permissions).every(([category, access]) =>
      !access.write && !access.delete && (category === "programs" || !access.read));
}
