import { describe, expect, it } from "vitest";
import { defaults, journalReportRows, journalReportStats, undated } from "../src/journal-report-data";
import type { JournalProgramRow, JournalRecord, JournalSnapshot } from "../src/journal-model";

const today = "2026-12-24";
const course = (id: string, category = "문화예술"): JournalProgramRow => ({
  id, instructorId: "instructor", instructorName: "강사 이름", canWrite: true, assignmentRevision: 1, revision: 1,
  data: {
    sourceId: null, title: "합성 과목", category, academicYear: 2026, semester: 2, weekday: 4, startTime: "09:40",
    endTime: "11:10", room: "강의실", active: true, scheduleMode: "specific_dates", capacity: null, instructorName: "강사 이름",
    sessionDates: ["2026-12-31", "2026-12-17", "2026-11-26", today, "2026-12-03", "2026-12-10"],
    notes: "학기 계획 강의 수: 7강",
  },
  attendanceByDate: { "2026-11-26": 0, "2026-12-03": 8, "2026-12-17": 6 },
});
function record(session: number, status: JournalRecord["status"], programId = "p"): JournalRecord {
  return {
    programId, instructorId: "instructor", session, status, revision: 1, topic: "민감한 주제", content: "본문",
    photos: ["사진 경로", null], reason: "보완 사유", updatedAt: today, submittedAt: "2026-12-23T09:00:00Z",
    reviewedAt: null, approvedAt: null,
  };
}
const sample = (): JournalSnapshot => ({
  projectId: "project", actorId: "actor", canManage: true, canReview: true, programs: [course("p")],
  instructors: [{ id: "instructor", name: "강사 이름", linked: true, managerName: "직원 이름" }],
  journals: [record(1, "approved"), { ...record(2, "reviewed"), submittedByStaff: true },
    record(3, "submitted"), record(4, "returned"), record(5, "draft")],
});

describe("교육 프로그램 운영 보고서", () => {
  it("인쇄 장수가 아닌 강의 단위로 세고, 검토·승인을 제출 건수에 한 번씩만 포함한다", () => {
    const rows = journalReportRows(sample(), today);
    const result = journalReportStats(rows);
    expect(result.totals).toMatchObject({
      records: 7, planned: 7, due: 5, sent: 3, count: 3, submitted: 1, reviewed: 1, approved: 1, staff: 1,
      missing: 1, drafts: 1, returned: 1, future: 1, undated: 1,
      minutes: 270, timed: 3, attendance: 8, registers: 2,
    });
    expect(result.months.map(({ label, totals }) => [label, totals.count])).toEqual([
      ["2026-11", 1], ["2026-12", 2], [undated, 0],
    ]);
    expect(JSON.stringify([rows, result])).not.toMatch(/강사 이름|직원 이름|주제|본문|경로|사유/);
  });

  it("최종 승인분만 집계해도 제출률 분모와 상태는 바뀌지 않으며 확정 출석 0명도 구분한다", () => {
    const rows = journalReportRows(sample(), today);
    const { totals } = journalReportStats(rows, { ...defaults(), basis: "approved" });
    expect(totals).toMatchObject({ due: 5, sent: 3, count: 1, staff: 0, minutes: 90, attendance: 0, registers: 1 });
  });

  it("계획 기준에서는 예정과 일정 미정 회차도 포함하고 출석이나 대리 제출을 실적으로 표시하지 않는다", () => {
    const rows = journalReportRows(sample(), today);
    const stats = journalReportStats(rows, { ...defaults(), basis: "planned" });
    expect(stats.totals).toMatchObject({ count: 7, minutes: 630, registers: 0, attendance: 0, staff: 0, due: 5, sent: 3 });
    expect(stats.months.find(group => group.label === undated)?.totals.count).toBe(1);
  });

  it("동일 과목명도 편성별로 세고 학기·수업 월·분야 조건을 함께 적용한다", () => {
    const data = sample();
    const another = course("q", " 기초문해 ");
    another.data.semester = 1;
    data.programs.push(another);
    data.journals.push(record(1, "approved", "q"));
    const rows = journalReportRows(data, today);
    const overall = journalReportStats(rows, { ...defaults(), group: "course" });
    expect(overall.details).toHaveLength(2);
    expect(overall.areas.map(row => row.label)).toEqual(["기초문해", "문화예술"]);
    const filters = { ...defaults(), area: "기초문해", month: "2026-11", term: "2026년 1학기" };
    expect(journalReportStats(rows, filters).totals).toMatchObject({ records: 1, count: 1, courses: 1 });
    expect(journalReportStats(rows, { ...filters, term: "2026년 2학기" }).totals.records).toBe(0);
  });

  it("계획이 축소되어도 기존 일지의 수업일을 따르고, 같은 과목·날짜의 출석부를 중복 합산하지 않는다", () => {
    const data = sample();
    data.programs[0].data.notes = "학기 계획 강의 수: 1강";
    data.journals = [1, 8].map(n => ({ ...record(n, "approved"), sessionDate: "2026-12-03" }));
    const rows = journalReportRows(data, today);
    const result = journalReportStats(rows, { ...defaults(), group: "day" });
    expect(result.totals).toMatchObject({ records: 2, planned: 1, due: 2, count: 2, registers: 1, attendance: 8 });
    expect(result.details.map(group => group.label)).toEqual(["목요일"]);
    expect(result.months.map(group => group.label)).toEqual(["2026-12"]);
  });

  it("계획·날짜·시각 미입력 상태에서 임시 양식 두 칸을 실제 계획이나 시간으로 간주하지 않는다", () => {
    const data = sample();
    Object.assign(data.programs[0].data, { notes: "", sessionDates: [], endTime: undefined, category: "" });
    data.journals = [record(1, "submitted")];
    const stats = journalReportStats(journalReportRows(data, today));
    expect(stats.totals).toMatchObject({ planned: 0, records: 2, due: 1, undated: 0, unplanned: 1, timed: 0, minutes: 0 });
    expect(stats.areas[0].label).toBe("분야 미입력");
  });

  it("강사·식별 불가 계정은 차단하고 요약 전용 계정의 통계에 출석부를 포함하지 않는다", () => {
    const data = sample();
    for (const update of [{ canManage: false }, { actorId: "" }, { projectId: "" }]) {
      expect(journalReportRows({ ...data, ...update }, today)).toEqual([]);
    }
    const rows = journalReportRows({ ...data, canManage: false, overviewOnly: true }, today);
    expect(rows.every(row => row.attendance === null)).toBe(true);
    expect(journalReportStats(rows).totals).toMatchObject({ due: 5, count: 3, registers: 0, attendance: 0 });
  });
});
