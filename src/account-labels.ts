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
