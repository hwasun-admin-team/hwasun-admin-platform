import { describe, expect, it } from "vitest";
import { journalAdminData } from "../src/journal-admin";
import type { JournalProgramRow, JournalRecord, JournalSnapshot } from "../src/journal-model";

const today = "2026-12-24";
const program: JournalProgramRow = {
  id: "course", instructorId: "teacher", assignmentRevision: 1, revision: 1, canWrite: false,
  data: {
    sourceId: null, title: "시험 수업", category: "", academicYear: 2026, semester: 2, weekday: 4,
    startTime: "10:00", endTime: "11:00", room: "", active: true, scheduleMode: "specific_dates",
    sessionDates: [today, "2026-12-17", "2026-12-31"], capacity: null, instructorName: "동명 강사",
    notes: "학기 계획 강의 수: 4강",
  },
};
function record(session: number, status: JournalRecord["status"]): JournalRecord {
  return {
    programId: program.id, instructorId: "teacher", session, revision: 1, status, topic: "본문 시험",
    content: "입력 내용", photos: ["사진 경로", null], reason: "보완 원문", updatedAt: today,
    canReview: true, canApprove: true,
    submittedAt: status === "draft" ? null : "2026-12-23T15:01:00Z", reviewedAt: null, approvedAt: null,
  };
}
function snapshot(journals: JournalRecord[] = []): JournalSnapshot {
  return {
    actorId: "admin", projectId: "project", canManage: true, canReview: true, canApprove: true,
    programs: [program], journals, instructors: [
      { id: "teacher", name: "동명 강사", linked: true },
      { id: "other", name: "동명 강사", linked: false },
    ],
  };
}

describe("교육일지 관리자 현황과 명부", () => {
  it("같은 종이의 1강과 2강을 구분하고 수업 예정·날짜 미정은 미제출에 합산하지 않는다", () => {
    const { sessions, teachers } = journalAdminData(snapshot([record(1, "submitted")]), today);
    expect(sessions).toMatchObject([
      { session: 1, date: "2026-12-17", status: "submitted", action: "검토" },
      { session: 2, date: today, status: "missing", draft: false, action: null },
      { session: 3, date: "2026-12-31", status: "future", action: null },
      { session: 4, date: "", status: "undated", action: null },
    ]);
    expect(teachers[0]).toMatchObject({ submitted: 1, missing: 1, returned: 0, linked: true });
    expect(teachers[1]).toMatchObject({ submitted: 0, missing: 0, linked: false, courses: [] });
    expect(program.data.sessionDates[0]).toBe(today);
  });

  it("보완 요청과 임시저장을 구분하고 목록에 원문과 사진을 보관하지 않는다", () => {
    const data = journalAdminData(snapshot([record(1, "draft"), record(2, "returned")]), today);
    expect(data.sessions[0]).toMatchObject({ session: 2, status: "returned", action: "보기" });
    expect(data.sessions[1]).toMatchObject({ session: 1, status: "missing", draft: true, action: null });
    expect(data.teachers[0]).toMatchObject({ submitted: 0, missing: 1, returned: 1 });
    expect(JSON.stringify(data)).not.toMatch(/본문 시험|입력 내용|사진 경로|보완 원문/);
  });

  it("검토·승인 권한과 일지별 본인 처리 제한을 모두 반영한다", () => {
    const data = snapshot([record(1, "reviewed"), record(2, "approved")]);
    expect(journalAdminData(data, today).sessions[0].action).toBe("승인 검토");
    data.journals[0].canApprove = false;
    expect(journalAdminData(data, today).sessions[0].action).toBe("보기");
    expect(journalAdminData(data, today).teachers[0].submitted).toBe(2);
    data.journals[0] = { ...record(1, "submitted"), canReview: false };
    expect(journalAdminData(data, today).sessions[0].action).toBe("보기");
    data.journals[0].canReview = undefined;
    expect(journalAdminData(data, today).sessions[0].action).toBe("보기");
    data.canReview = false;
    data.journals[0].canReview = true;
    expect(journalAdminData(data, today).sessions[0].action).toBe("보기");
  });

  it("계획 축소 뒤 남은 기록의 기존 날짜와 대리 제출을 보존하되 중간의 없는 회차를 만들지 않는다", () => {
    const data = snapshot([
      { ...record(1, "submitted"), sessionDate: "2026-12-10" },
      { ...record(7, "approved"), sessionDate: "2026-12-23", submittedByStaff: true },
      { ...record(9, "draft"), sessionDate: today },
    ]);
    const { sessions, teachers } = journalAdminData(data, today);
    expect(sessions.map(row => row.session).sort()).toEqual([1, 2, 3, 4, 7, 9]);
    expect(sessions.find(row => row.session === 1)).toMatchObject({
      date: "2026-12-10", rescheduled: true, submittedByStaff: false, action: "검토",
    });
    expect(sessions.find(row => row.session === 7)).toMatchObject({
      date: "2026-12-23", rescheduled: true, submittedByStaff: true, action: "보기",
    });
    expect(sessions.find(row => row.session === 9)).toMatchObject({ rescheduled: true, action: "보기" });
    expect(teachers[0]).toMatchObject({ submitted: 2, staffSubmissions: 1 });
  });

  it("일자가 없는 수업에서 작성이 시작된 강의만 미제출로 집계한다", () => {
    const data = snapshot([record(1, "draft")]);
    data.programs = [{ ...program, data: { ...program.data, sessionDates: [] } }];
    const { sessions, teachers } = journalAdminData(data, today);
    expect(sessions.filter(row => row.status === "undated")).toHaveLength(3);
    expect(teachers[0].missing).toBe(1);
  });

  it("명부 동명이인과 이전 배정의 일지를 재사용하지 않는다", () => {
    const data = snapshot([record(1, "approved")]);
    data.programs = [{ ...program, instructorId: "other" }];
    const current = journalAdminData(data, today);
    expect(current.teachers[0]).toMatchObject({ submitted: 0, missing: 0, courses: [] });
    expect(current.teachers[1]).toMatchObject({ submitted: 0, missing: 2 });
    data.programs = [{ ...program, instructorId: null }];
    expect(journalAdminData(data, today).sessions[0].name).toBe("미배정");
    expect(journalAdminData(data, today).teachers.every(teacher => !teacher.courses.length)).toBe(true);
  });

  it("관리 권한이나 사용자·기관 식별자가 없으면 명부 및 일지를 반환하지 않는다", () => {
    for (const change of [{ canManage: false }, { actorId: "" }, { projectId: "" }]) {
      expect(journalAdminData({ ...snapshot([record(1, "submitted")]), ...change }, today))
        .toEqual({ sessions: [], teachers: [] });
    }
  });
});
