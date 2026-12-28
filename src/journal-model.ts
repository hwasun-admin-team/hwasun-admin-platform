import { plannedProgramSessions } from "./program-session-plan";
import type { OpsProgram } from "./operations-types";

export interface JournalProgramRow {
  id: string;
  instructorId: string | null;
  instructorName?: string;
  assignmentRevision: number;
  revision: number;
  data: OpsProgram;
  canWrite: boolean;
  assignedToMe?: boolean;
  attendanceByDate?: Record<string, number>;
  topicsBySession?: Record<string, string>;
}
export type JournalRecord = {
  programId: string;
  instructorId: string;
  session: number;
  revision: number;
  status: "draft" | "submitted" | "reviewed" | "returned" | "approved";
  topic: string;
  content: string;
  photos: [string | null, string | null];
  sessionDate?: string | null;
  submittedByStaff?: boolean;
  notes?: string;
  canReview?: boolean;
  canApprove?: boolean;
  reason: string | null;
  updatedAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  approvedAt: string | null;
};
export interface JournalSnapshot {
  projectId: string;
  actorId: string;
  canManage: boolean;
  canReview: boolean;
  canApprove?: boolean;
  programs: JournalProgramRow[];
  journals: JournalRecord[];
  overviewOnly?: boolean;
  canAssignManagers?: boolean;
  managers?: { id: string; name: string; role: string }[];
  instructors: {
    id: string; name: string; linked: boolean;
    managerId?: string | null; managerName?: string | null;
    managerRevision?: number; managerUnavailable?: boolean;
  }[];
}
// Build a fresh index for a batch (never cache a previous user's snapshot).
// Include the instructor so a history from a different assignment can't match.
export function journalIndex(journals: readonly JournalRecord[]) {
  const records = new Map<string, Map<number, JournalRecord>>();
  for (const item of journals) {
    const key = `${item.programId}:${item.instructorId}`;
    let group = records.get(key);
    if (!group) { group = new Map(); records.set(key, group); }
    group.set(item.session, item);
  }
  const empty: ReadonlyMap<number, JournalRecord> = new Map();
  return (p: JournalProgramRow) => (p.instructorId && records.get(`${p.id}:${p.instructorId}`)) || empty;
}
export function weeklyJournal(program: JournalProgramRow) {
  return program.data.scheduleMode==="weekly" && !program.data.sessionDates.length;
}
export function openEndedJournal(program: JournalProgramRow) {
  return weeklyJournal(program) && plannedProgramSessions(program.data)===null;
}
export function journalSessions(program: JournalProgramRow) {
  return plannedProgramSessions(program.data) || program.data.sessionDates?.length || 2;
}
export type JournalCommand = Pick<JournalRecord, "programId" | "instructorId" | "session"> & {
  expectedRevision: number;
  assignmentRevision: number;
  programRevision: number;
} & (
  | { type: "save" | "save_submit"; sessionDate?: string } & Pick<JournalRecord, "topic" | "content" | "photos">
  | { type: "submit" | "review" | "approve" }
  | { type: "return"; reason: string }
);
