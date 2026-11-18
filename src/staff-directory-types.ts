/** Staff records do not create or authorize login accounts. Unknown facts stay empty. */
export type StaffDirectoryScope = { userId: string; projectId: string };
export type StaffData = {
  employeeNumber: string;
  name: string;
  department: string;
  position: string;
  hireDate: string | null;
  email: string;
  phone: string;
  notes: string;
  status: "unknown" | "active" | "inactive";
};
/** sourceKey is an opaque SHA-256 row identity; it must not contain personal values. */
export type StaffSource = {
  sourceName: string;
  sourceSha256: string;
  sheet: string;
  row: number;
  sourceKey: string;
};
export type StaffRecord = {
  id: string;
  revision: number;
  data: StaffData;
  source: StaffSource | null;
  accountUserId: string | null;
  archivedAt: string | null;
  updatedAt: string;
  updatedBy: string;
};
export type StaffDirectorySnapshot = {
  contractVersion: "staff-directory-1";
  projectId: string;
  actorId: string;
  staff: StaffRecord[];
  accounts?: { userId: string; email: string }[];
};
export type StaffDirectoryCommand =
  | { type: "linkStaffAccount"; id: string; expectedRevision: number; accountUserId: string }
  | { type: "saveStaff"; id: string; expectedRevision: number; data: StaffData }
  | { type: "archiveStaff" | "restoreStaff"; id: string; expectedRevision: number; reason: string }
  | { type: "importStaff"; rows: { id: string; data: StaffData; source: StaffSource }[] };
export type StaffDirectoryReceipt = {
  contractVersion: "staff-directory-1";
  requestId: string;
  saved: true;
  id: string | null;
  revision: number | null;
  imported: number;
  skipped: number;
};
export interface StaffDirectoryRepository {
  read(scope: StaffDirectoryScope): Promise<StaffDirectorySnapshot>;
  command(scope: StaffDirectoryScope, command: StaffDirectoryCommand, requestId: string): Promise<StaffDirectoryReceipt>;
}
