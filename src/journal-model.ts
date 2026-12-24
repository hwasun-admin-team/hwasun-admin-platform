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
  instructors: { id: string; name: string; linked: boolean }[];
}
export function journalSessions(program: JournalProgramRow) {
  return plannedProgramSessions(program.data) || program.data.sessionDates?.length || 2;
}
export type JournalCommand = Pick<JournalRecord, "programId" | "instructorId" | "session"> & {
  expectedRevision: number;
  assignmentRevision: number;
  programRevision: number;
} & (
  | { type: "save" } & Pick<JournalRecord, "topic" | "content" | "photos">
  | { type: "submit" | "review" | "approve" }
  | { type: "return"; reason: string }
);
