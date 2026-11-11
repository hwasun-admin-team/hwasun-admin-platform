/** One unit is 0.25 day. No inferred hourly conversion. */
export type LeaveScope = { userId: string; projectId: string };
export type LeaveKind = "annual" | "sick" | "family" | "other";
export type LeaveStatus = "draft" | "submitted" | "approved" | "rejected" | "cancelRequested" | "cancelled" | "used";
export type LeaveAllocation = { date: string; units: number };
export type LeaveProfile = { userId: string; displayName: string; affiliation: string; jobTitle: string; hiredOn: string; verified: boolean; revision: number };
export type LeaveGrant = { revision: number; basis: { asOf: string; attendance80: boolean; confirmedFullMonths: number }; id: string; userId: string; periodStart: string; periodEnd: string; totalUnits: number; openingUsage: { month: string; units: number }[]; note: string; confirmedBy: string; confirmedAt: string };
export type LeaveForm = { kind: LeaveKind; reason: string; contact: string; startTime: string; endTime: string; appliedOn: string; grantId: string | null };
export type LeaveRequest = { id: string; userId: string; applicant: Pick<LeaveProfile, "displayName" | "affiliation" | "jobTitle" | "hiredOn">; form: LeaveForm; allocations: LeaveAllocation[]; units: number; status: LeaveStatus; cancellationFrom: "approved" | "used" | null; revision: number; submittedAt: string | null; decidedBy: string | null; decidedAt: string | null; decisionNote: string; createdAt: string; updatedAt: string };
export type LeaveEvent = { id: string; requestId: string | null; userId: string; action: string; note: string; createdAt: string };
export type LeaveSnapshot = { contractVersion: "leave-1"; projectId: string; actorId: string; initialized: boolean; canInitialize: boolean; canManage: boolean; managerIds: string[]; profiles: LeaveProfile[]; grants: LeaveGrant[]; requests: LeaveRequest[]; events: LeaveEvent[] };
export type LeaveTransition = "submit" | "approve" | "reject" | "cancel" | "requestCancel" | "confirmCancel" | "denyCancel" | "markUsed";
export type LeaveCommand =
  | { type: "initialize" }
  | { type: "setManager"; userId: string; enabled: boolean }
  | { type: "saveProfile"; expectedRevision: number; profile: Omit<LeaveProfile, "userId" | "verified" | "revision"> }
  | { type: "verifyProfile"; userId: string; expectedRevision: number }
  | { type: "grant"; expectedRevision: number; basis: { asOf: string; attendance80: boolean; confirmedFullMonths: number }; id: string; userId: string; periodStart: string; periodEnd: string; totalUnits: number; openingUsage: { month: string; units: number }[]; note: string }
  | { type: "saveRequest"; id: string; expectedRevision: number; form: LeaveForm; allocations: LeaveAllocation[] }
  | { type: "transition"; id: string; expectedRevision: number; action: LeaveTransition; comment: string };
export interface LeaveRepository {
  load(scope: LeaveScope): Promise<LeaveSnapshot>;
  command(scope: LeaveScope, command: LeaveCommand, operationId: string): Promise<LeaveSnapshot>;
  invalidate(): void;
}
