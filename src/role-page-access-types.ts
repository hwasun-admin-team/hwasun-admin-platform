import type { OpsScope } from "./operations-types";

export const rolePageRoles = ["operator", "education", "admin", "staff", "volunteer", "instructor"] as const;
export type RolePageAccessRole = typeof rolePageRoles[number];
export type StaffPageRole = "education" | "admin" | "staff";
export const rolePageRoleLabels: Readonly<Record<RolePageAccessRole, string>> = {
  operator: "전체관리자", education: "교육팀", admin: "행정팀", staff: "일반·맞춤 직원", volunteer: "자원봉사자", instructor: "외부강사",
};
export type RolePagePolicy = {role: RolePageAccessRole; allowedPages: string[] | null};
export type RolePageAssignment = {userId: string; role: RolePageAccessRole; source: "assigned" | "default"; canAssign: boolean; accountRevision: number};
export type RolePageAccessSnapshot = RolePagePolicy & {
  contractVersion: "role-page-1"; projectId: string; actorId: string; canManage: boolean; revision: number;
  mandatoryPages: string[]; roles?: RolePagePolicy[]; assignments?: RolePageAssignment[];
};
export type RolePageAccessCommand =
  | ({type: "saveRolePages"; expectedRevision: number} & RolePagePolicy)
  | {type: "assignPageRole"; expectedRevision: number; userId: string; role: StaffPageRole | null; expectedAccountRevision: number};
export type RolePageAccessReceipt = {
  contractVersion: "role-page-1"; projectId: string; actorId: string; requestId: string; revision: number; role: RolePageAccessRole;
} & ({type: "saveRolePages"} | {type: "assignPageRole"; userId: string});
export type RolePageAccessState = {
  phase: "disconnected" | "loading" | "ready" | "denied" | "unavailable"; scope: OpsScope | null;
  snapshot: RolePageAccessSnapshot | null; busy: boolean; message: string;
  mutationOutcome: "none" | "saved" | "invalid" | "access" | "uncertain" | "conflict";
  pendingRequestId?: string;
};
export interface RolePageAccessPort {
  state(): RolePageAccessState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<boolean>;
  save(command: RolePageAccessCommand, requestId?: string): Promise<boolean>;
  retry(): Promise<boolean>;
}
