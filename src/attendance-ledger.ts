export type AttendanceSession = {
  id: string;
  programId: string;
  date: string;
  status: "scheduled" | "held" | "cancelled";
};

export type AttendanceEnrollment = {
  id: string;
  programId: string;
  startsOn: string;
  endsBefore?: string;
};

export type AttendanceMark = {
  enrollmentId: string;
  sessionId: string;
  status: "present" | "absent" | "unexcused";
  confirmed: boolean;
};

export type AttendanceNotice = {
  enrollmentId: string;
  threshold: 2 | 3;
  recipient: "education-team" | "administrator";
  status: "active" | "corrected";
  sessionIds: string[];
};

export function summarizeAttendance(
  enrollment: AttendanceEnrollment,
  sessions: readonly AttendanceSession[],
  marks: readonly AttendanceMark[],
  termClosed: boolean,
) {
  const eligible = sessions.filter(
    (session) =>
      session.programId === enrollment.programId &&
      session.status === "held" &&
      session.date >= enrollment.startsOn &&
      (!enrollment.endsBefore || session.date < enrollment.endsBefore),
  );
  const bySession = new Map(
    marks.filter((mark) => mark.enrollmentId === enrollment.id)
      .map((mark) => [mark.sessionId, mark]),
  );
  let present = 0;
  let pending = 0;
  const unexcusedSessions: string[] = [];
  for (const session of eligible) {
    const mark = bySession.get(session.id);
    if (!mark?.confirmed) pending++;
    else if (mark.status === "present") present++;
    else if (mark.status === "unexcused") unexcusedSessions.push(session.id);
  }
  const total = eligible.length;
  const rate = total && !pending ? present / total : null;
  const completion = termClosed && rate !== null
    ? (present * 5 >= total * 3 ? "completed" : "not-completed")
    : "pending";
  return { total, present, pending, rate, completion, unexcusedSessions };
}

export function reconcileAttendanceNotices(
  enrollmentId: string,
  unexcusedSessions: readonly string[],
  previous: readonly AttendanceNotice[],
): AttendanceNotice[] {
  const notices: AttendanceNotice[] = [];
  const sessionIds = [...new Set(unexcusedSessions)];
  for (const threshold of [2, 3] as const) {
    const existing = previous.find(
      (notice) => notice.enrollmentId === enrollmentId && notice.threshold === threshold,
    );
    if (sessionIds.length >= threshold) {
      notices.push({
        enrollmentId,
        threshold,
        recipient: threshold === 2 ? "education-team" : "administrator",
        status: "active",
        sessionIds,
      });
    } else if (existing) {
      notices.push({ ...existing, status: "corrected", sessionIds });
    }
  }
  return notices;
}
