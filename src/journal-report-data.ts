import { educationAreas } from "./curriculum-presentation";
import { seoulToday } from "./directory-presentation";
import { journalAdminData } from "./journal-admin";
import type { JournalSnapshot } from "./journal-model";
import { plannedProgramSessions } from "./program-session-plan";

type Session = ReturnType<typeof journalAdminData>["sessions"][number];
export type Measure = "count" | "minutes" | "attendance";
export type Group = "area" | "month" | "course" | "day";
export type ReportFilters = {
  term: string;
  month: string;
  area: string;
  basis: "filed" | "approved" | "planned";
  measure: Measure;
  group: Group;
};

export const defaults = (): ReportFilters => ({
  term: "", month: "", area: "", basis: "filed", measure: "count", group: "area",
});
export const undated = "날짜 미정";
const areaOrder = new Map<string, number>(educationAreas.map((item, i) => [item, i]));
export function byArea(a: string, b: string) {
  return (areaOrder.get(a) ?? 6) - (areaOrder.get(b) ?? 6) || a.localeCompare(b, "ko");
}

function minutes(time: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

// This projection is the sole input to the charts, the table and printing.
// Do not retain staff or teacher names, journal text, photos or review reasons.
export function journalReportRows(data: JournalSnapshot, today = seoulToday()) {
  if (!(data.canManage || data.overviewOnly) || !data.actorId || !data.projectId) return [];
  const programs = new Map(data.programs.map(program => {
    const p = program.data;
    const duration = minutes(p.endTime) - minutes(p.startTime);
    return [program.id, {
      area: p.category?.normalize("NFC").trim() || "분야 미입력",
      duration: duration > 0 ? duration : null,
      plan: plannedProgramSessions(p) ?? (p.sessionDates?.length || null),
      attendance: data.overviewOnly ? undefined : program.attendanceByDate,
    }];
  }));
  return journalAdminData(data, today).sessions.map(row => {
    const p = programs.get(row.programId)!;
    const attendance = row.date ? p.attendance?.[row.date] : undefined;
    const day = row.date ? new Date(row.date + "T00:00:00Z").getUTCDay() : NaN;
    return {
      programId: row.programId, course: row.course, term: row.term, area: p.area,
      month: row.date ? row.date.slice(0, 7) : undated,
      day: Number.isFinite(day) ? "일월화수목금토"[day] + "요일" : undated,
      status: row.status, draft: row.draft, staff: row.submittedByStaff,
      planned: p.plan !== null && row.session <= p.plan,
      noPlan: p.plan === null, placeholder: p.plan === null && row.status === "undated",
      duration: p.duration,
      attendanceKey: row.programId + "/" + row.date,
      attendance: attendance !== undefined && Number.isSafeInteger(attendance) && attendance >= 0 ? attendance : null,
    };
  });
}

type Row = ReturnType<typeof journalReportRows>[number];
function filed(status: Session["status"]) {
  return status === "submitted" || status === "reviewed" || status === "approved";
}

function summarize(rows: Row[], basis: ReportFilters["basis"]) {
  const courses = new Set<string>(), included = new Set<string>(), attendanceDates = new Set<string>();
  const s = {
    submitted: 0, reviewed: 0, approved: 0, missing: 0, returned: 0, future: 0, undated: 0,
    planned: 0, drafts: 0, count: 0, minutes: 0, timed: 0, attendance: 0, staff: 0,
  };
  const noPlan = new Set<string>();
  for (const r of rows) {
    courses.add(r.programId);
    // The blank two-lesson paper is not proof of any planned teaching.
    if (r.noPlan) noPlan.add(r.programId);
    if (r.placeholder) continue;
    s[r.status]++;
    if (r.planned) s.planned++;
    if (r.draft) s.drafts++;
    const include = basis === "planned" ? r.planned : basis === "approved" ? r.status === "approved" : filed(r.status);
    if (!include) continue;
    s.count++;
    included.add(r.programId);
    if (basis !== "planned" && r.staff) s.staff++;
    if (r.duration !== null) {
      s.minutes += r.duration;
      s.timed++;
    }
    // A confirmed attendance register is keyed by program and day, not lesson.
    if (basis !== "planned" && r.attendance !== null && !attendanceDates.has(r.attendanceKey)) {
      s.attendance += r.attendance;
      attendanceDates.add(r.attendanceKey);
    }
  }
  const sent = s.submitted + s.reviewed + s.approved;
  return { ...s, sent, due: sent + s.missing + s.returned, records: rows.length,
    unplanned: noPlan.size, courses: courses.size, included: included.size, registers: attendanceDates.size };
}
export type Totals = ReturnType<typeof summarize>;

function groups(rows: Row[], group: Group, basis: ReportFilters["basis"]) {
  const entries = new Map<string, { label: string; rows: Row[] }>();
  for (const r of rows) {
    const key = group === "course" ? r.programId : r[group];
    const label = group === "course" ? r.course + " · " + r.term : r[group];
    const entry = entries.get(key) ?? { label, rows: [] };
    entry.rows.push(r);
    entries.set(key, entry);
  }
  const days = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일", undated];
  return [...entries.values()].map(e => ({ label: e.label, totals: summarize(e.rows, basis) }))
    .sort(({ label: a }, { label: b }) => group === "area" ? byArea(a, b) :
      group === "day" ? days.indexOf(a) - days.indexOf(b) : a.localeCompare(b, "ko", { numeric: true }));
}

export function journalReportStats(rows: Row[], filters = defaults()) {
  const selected = rows.filter(r => (!filters.term || r.term === filters.term) &&
    (!filters.month || r.month === filters.month) && (!filters.area || r.area === filters.area));
  const areas = groups(selected, "area", filters.basis);
  const months = groups(selected, "month", filters.basis);
  return { totals: summarize(selected, filters.basis), areas, months,
    details: filters.group === "area" ? areas : filters.group === "month" ? months : groups(selected, filters.group, filters.basis) };
}
