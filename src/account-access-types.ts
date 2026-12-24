import type { SignupKind } from "./signup-profile";
import type { OpsProgram } from "./operations-types";
export const accessCategories = ["programs", "learners", "enrollments", "instructors", "inventory", "documents"] as const;
export type AccessCategory = typeof accessCategories[number];
export type AccessActions = { read: boolean; write: boolean; delete: boolean };
export type AccessPermissions = Record<AccessCategory, AccessActions> & { inventory: AccessActions & { receive?: boolean } };
export type AccountKind = "staff" | "instructor";
export type AccessProject = { id: string; label: string; code: string; canManage: boolean; mode: "operator" | AccountKind; permissions: AccessPermissions; accountRevision: number; instructorId: string | null; workScope?: "library-inventory" };
export type AccessInstitution = { projectId: string; label: string; code: string };
export type SignupApprovalPreset = "education" | "admin" | "instructor" | "volunteer";
export type AccessRequest = { signupKind?: SignupKind; source?: "manual" | "verified_signup"; id: string; projectId: string; name: string; phone: string; status: "pending" | "approved" | "rejected" | "cancelled"; revision: number; createdAt: string };
export type AccessEntry = { supportsVerifiedSignups?: true; contractVersion: "account-access-1"; actorId: string; institutions: AccessInstitution[]; projects: AccessProject[]; requests: AccessRequest[] };
export type AccessAccount = { userId: string; email: string; name: string; kind: AccountKind; status: "active" | "suspended" | "revoked"; instructorId: string | null; revision: number; permissions: AccessPermissions; inventoryReceiveEligible?: boolean; inventoryReceiveDefault?: boolean; inventoryReceiveEffective?: boolean };
export type AccessAlertStatus = "unrequested" | "pending" | "sent" | "failed" | "unconfirmed";
export type AccessAdmin = { supportsVerifiedSignups?: true; inventoryReceiveDefaults?: boolean; contractVersion: "account-access-1"; projectId: string; institution: { code: string; label: string; enabled: boolean; revision: number } | null; requests: (AccessRequest & { userId: string; email: string; candidateIds: string[]; alertStatus?: AccessAlertStatus })[]; accounts: AccessAccount[]; instructors: { id: string; name: string; phone: string; revision: number }[] };
export type TeacherPrograms = { contractVersion: "teacher-programs-1"; projectId: string; instructorId: string; instructorName: string; programs: { id: string; revision: number; data: OpsProgram; learners: { id: string; institutionNumber: string; name: string; status: "active" | "inactive"; enrollmentStatus: "active" | "waitlisted" | "withdrawn" }[] }[] };
export type AccessCommand =
 | { type: "requestSignup"; institutionCode: string; name: string; phone: string; kind: SignupKind }
 | { type: "approveSignup"; requestId: string; expectedRevision: number; preset: SignupApprovalPreset; instructorId: string | null; expectedInstructorRevision: number | null; expectedAccountRevision: number }
 | { type: "rejectSignup"; requestId: string; expectedRevision: number; reason: string }
 | { type: "requestLink"; institutionCode: string; name: string; phone: string }
 | { type: "cancelRequest"; id: string; expectedRevision: number }
 | { type: "approveLink"; requestId: string; expectedRevision: number; instructorId: string; expectedInstructorRevision: number; expectedAccountRevision: number }
 | { type: "rejectLink"; requestId: string; expectedRevision: number; reason: string }
 | { type: "saveAccount"; userId: string; expectedRevision: number; name: string; kind: AccountKind; status: "active" | "suspended"; instructorId: string | null; permissions: AccessPermissions; inheritInventoryReceiving?: true }
 | { type: "unlinkAccount"; userId: string; expectedRevision: number }
 | { type: "configureInstitution"; expectedRevision: number; code: string; label: string; enabled: boolean };
export type AccessReceipt = { contractVersion: "account-access-1"; requestId: string; id: string | null; revision: number | null };
export type AccessState = { phase: "disconnected" | "loading" | "ready" | "denied" | "unavailable"; actorId: string | null; entry: AccessEntry | null; admin: AccessAdmin | null; programs: TeacherPrograms | null; busy: boolean; message: string; mutationOutcome: "none" | "saved" | "conflict" | "invalid" | "uncertain" | "access"; pendingRequestId?: string };
export interface AccessPort { state(): AccessState; subscribe(listener: () => void): () => void; refresh(): Promise<boolean>; loadAdmin(projectId: string): Promise<boolean>; loadPrograms(projectId: string): Promise<boolean>; execute(command: AccessCommand, projectId: string | null, requestId?: string): Promise<boolean>; }
export type LifecycleRecord = { id: string; kind: "instructor" | "learner"; revision: number; deleted: boolean; previousStatus: "active" | "inactive"; reason: string; changedBy: string; changedAt: string };
export type LifecycleSnapshot = { contractVersion: "people-lifecycle-1"; projectId: string; records: LifecycleRecord[] };
export type LifecycleCommand = { type: "delete" | "restore"; id: string; kind: "instructor" | "learner"; expectedRevision: number; expectedPersonRevision: number; expectedBaseRevision: number | null; reason: string };
export type LifecycleReceipt = { contractVersion: "people-lifecycle-1"; requestId: string; id: string; revision: number; endedEnrollments: number; revokedAccounts: number };
export interface LifecyclePort { state(): { phase: "disconnected" | "loading" | "ready" | "denied" | "unavailable"; snapshot: LifecycleSnapshot | null; busy: boolean; message: string; mutationOutcome: "none" | "saved" | "conflict" | "invalid" | "uncertain" | "access"; pendingRequestId?: string }; subscribe(listener: () => void): () => void; refresh(): Promise<boolean>; execute(command: LifecycleCommand, requestId?: string): Promise<boolean>; }
