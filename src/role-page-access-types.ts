import type { OpsScope } from "./operations-types";

export const rolePageRoles = ["operator", "deputy", "education-lead", "education", "admin", "volunteer", "staff", "instructor"] as const;
export type RolePageAccessRole = typeof rolePageRoles[number];
export const staffAssignablePageRoles = ["operator", "deputy", "education-lead", "education", "admin", "staff"] as const;
export type StaffPageRole = typeof staffAssignablePageRoles[number];
export const rolePageRoleLabels: Readonly<Record<RolePageAccessRole, string>> = {
  operator: "원장", deputy: "부원장", "education-lead": "교육팀장", education: "교육팀",
  admin: "행정팀", volunteer: "자원봉사자", staff: "보조인력", instructor: "외부강사",
};
export type RolePagePolicy = {role: RolePageAccessRole; allowedPages: string[] | null; defaultPages: string[]; roleExceptionPages: string[]; blockedPages: string[]};
export type RolePageAssignment = {
  userId: string; displayName: string; role: RolePageAccessRole; source: "assigned" | "default"; canAssign: boolean; canCustomize: boolean;
  accountRevision: number; extraPages: string[]; eligiblePages: string[]; operatorVersion?: string; extrasSource?: "legacy_v1";
};
export type RolePageAccessSnapshot = {
  contractVersion: "role-page-5"; projectId: string; actorId: string; role: RolePageAccessRole; canManage: boolean; legacyWorkspace: boolean; revision: number;
  workScope?: "library-inventory";
  allowedPages: string[]; personalPages: string[]; roleExceptionPages: string[]; blockedPages: string[]; mandatoryPages: string[]; roles?: RolePagePolicy[]; assignments?: RolePageAssignment[];
};
type PersonPageChange = { userId: string; expectedRevision: number; expectedAccountRevision: number };
export type RolePageAccessCommand =
  | {type: "saveRolePages"; expectedRevision: number; role: RolePageAccessRole; allowedPages: string[] | null; roleExceptionPages: string[]; blockedPages: string[]}
  | ({type: "assignPageRole"; role: StaffPageRole | null} & PersonPageChange)
  | ({type: "savePersonPages"; extraPages: string[]; expectedOperatorVersion?: string} & PersonPageChange);
export type RolePageAccessReceipt = {
  contractVersion: "role-page-5"; projectId: string; actorId: string; requestId: string; revision: number; role: RolePageAccessRole;
} & ({type: "saveRolePages"} | {type: "assignPageRole" | "savePersonPages"; userId: string});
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
