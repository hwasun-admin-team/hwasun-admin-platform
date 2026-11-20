/** One unit remains 0.25 day. With the confirmed 8h day, 0.5 unit is 1h. */
export type LeaveScope = { userId: string; projectId: string };
export type LeaveKind = "annual" | "sick" | "family" | "other";
export type LeaveSheetCategory = LeaveKind | "half" | "quarter" | "hourly";
export type LeaveSheetRange = { category: LeaveSheetCategory; categories?: LeaveSheetCategory[]; start: string; end: string };
export type LeaveStatus = "draft" | "submitted" | "approved" | "rejected" | "cancelRequested" | "cancelled" | "used";
export type LeaveAllocation = { date: string; units: number; startTime?: string; endTime?: string; category?: LeaveSheetCategory };
export type LeaveProfile = { userId: string; displayName: string; affiliation: string; jobTitle: string; hiredOn: string; defaultContact?: string; verified: boolean; revision: number };
export type LeaveGrant = { revision: number; basis: { asOf: string; attendance80: boolean; confirmedFullMonths: number }; id: string; userId: string; periodStart: string; periodEnd: string; totalUnits: number; openingUsage: { month: string; units: number }[]; note: string; confirmedBy: string; confirmedAt: string };
export type LeaveForm = { sheetRange?: LeaveSheetRange; kind: LeaveKind; reason: string; contact: string; startTime: string; endTime: string; appliedOn: string; grantId: string | null };
export type LeaveApprovalRecord = { userId: string; displayName: string; at: string; note: string };
export type LeaveApproval = { stage: "author" | "vice" | "director" | "complete" | "legacy"; viceApproverId: string | null; directorApproverId: string | null; author: LeaveApprovalRecord | null; vice: LeaveApprovalRecord | null; director: LeaveApprovalRecord | null };
export type LeaveApprover = { userId: string; displayName: string; stage: "vice" | "director" };
export type LeaveSheetTotals = { totalUnits: number | null; remainingUnits: number | null; months: { month: string; units: number }[] };
export type LeaveRequest = { sheetProjection?: LeaveSheetTotals; id: string; userId: string; applicant: Pick<LeaveProfile, "displayName" | "affiliation" | "jobTitle" | "hiredOn">; form: LeaveForm; allocations: LeaveAllocation[]; units: number; status: LeaveStatus; cancellationFrom: "approved" | "used" | null; approval?: LeaveApproval; revision: number; submittedAt: string | null; decidedBy: string | null; decidedAt: string | null; decisionNote: string; createdAt: string; updatedAt: string };
export type LeaveEvent = { id: string; requestId: string | null; userId: string; action: string; note: string; createdAt: string };
export type LeaveSnapshot = { directoryContact?: string | null; directoryApplicant?: LeaveRequest["applicant"] | null; contractVersion: "leave-1" | "leave-2"; projectId: string; actorId: string; initialized: boolean; canInitialize: boolean; canManage: boolean; canReview?: boolean; approvers?: LeaveApprover[]; managerIds: string[]; profiles: LeaveProfile[]; grants: LeaveGrant[]; requests: LeaveRequest[]; events: LeaveEvent[] };
export type LeaveTransition = "submit" | "approve" | "reject" | "cancel" | "requestCancel" | "confirmCancel" | "denyCancel" | "markUsed";
export type LeaveCommand =
  | { type: "initialize" }
  | { type: "setManager"; userId: string; enabled: boolean }
  | { type: "setApprover"; userId: string; stage: "vice" | "director"; enabled: boolean }
  | { type: "saveProfile"; expectedRevision: number; profile: Omit<LeaveProfile, "userId" | "verified" | "revision"> }
  | { type: "verifyProfile"; userId: string; expectedRevision: number }
  | { type: "grant"; expectedRevision: number; basis: { asOf: string; attendance80: boolean; confirmedFullMonths: number }; id: string; userId: string; periodStart: string; periodEnd: string; totalUnits: number; openingUsage: { month: string; units: number }[]; note: string }
  | { type: "saveRequest"; id: string; expectedRevision: number; form: LeaveForm; allocations: LeaveAllocation[] }
  | { type: "transition"; id: string; expectedRevision: number; action: LeaveTransition; comment: string; viceApproverId?: string; directorApproverId?: string };
export interface LeaveRepository {
  load(scope: LeaveScope): Promise<LeaveSnapshot>;
  command(scope: LeaveScope, command: LeaveCommand, operationId: string): Promise<LeaveSnapshot>;
  invalidate(): void;
}
