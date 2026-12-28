import { describe, expect, it } from "vitest";
import { journalAdminData, managerMatches, journalAdminSearch, journalTeacherTotals, matchesJournalState } from "../src/journal-admin";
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

describe("강사별 교육일지 담당자", () => {
  it("동명이인인 강사와 담당자를 ID로 구분하고 두 회차에 같은 담당자를 연결한다", () => {
    const data = snapshot([record(1, "submitted"), record(2, "returned")]);
    data.managers = [
      { id: data.actorId, name: "같은 이름", role: "education" },
      { id: "another", name: "같은 이름", role: "education" },
    ];
    Object.assign(data.instructors[0], { managerId: data.actorId, managerName: "같은 이름", managerRevision: 4 });
    Object.assign(data.instructors[1], { managerId: "another", managerName: "같은 이름", managerRevision: 2 });
    const { teachers, sessions } = journalAdminData(data, today);
    expect(teachers[0].name).not.toBe(teachers[1].name);
    expect(teachers[0].managerName).not.toBe(teachers[1].managerName);
    expect(teachers[0]).toMatchObject({ id: "teacher", managerId: data.actorId, managerRevision: 4 });
    expect(teachers.filter(row => managerMatches(row, "mine", data.actorId))).toEqual([teachers[0]]);
    expect(sessions.every(row => row.managerName === teachers[0].managerName && managerMatches(row, "mine", data.actorId))).toBe(true);
    expect(sessions.some(row => managerMatches(row, "unassigned", data.actorId))).toBe(false);
  });

  it("강사 명부 조회 권한이 없는 담당자에게도 자신의 수업만 구분해 준다", () => {
    const data = snapshot();
    data.instructors = [];
    data.programs = [{...program, assignedToMe:true}, {...program, id:"other", assignedToMe:false}];
    const { sessions, teachers } = journalAdminData(data, today);
    expect(teachers).toEqual([]);
    const mine = sessions.filter(row => managerMatches(row, "mine", data.actorId));
    expect(mine).toHaveLength(4);
    expect(mine.every(row => row.programId === program.id && row.managerName === "내 담당")).toBe(true);
  });

  it("해제 이력을 유지하고 권한을 잃은 담당자의 강사도 미지정 필터에 표시한다", () => {
    const data = snapshot();
    Object.assign(data.instructors[0], { managerId: null, managerUnavailable: true, managerRevision: 3 });
    Object.assign(data.instructors[1], { managerId: null, managerRevision: 2 });
    const { teachers, sessions } = journalAdminData(data, today);
    expect(teachers[0]).toMatchObject({ managerName: "재지정 필요", managerRevision: 3 });
    expect(teachers[1]).toMatchObject({ managerName: "미지정", managerRevision: 2 });
    expect(teachers.every(row => managerMatches(row, "unassigned", data.actorId))).toBe(true);
    expect(sessions.every(row => managerMatches(row, "unassigned", data.actorId))).toBe(true);
    expect(sessions.some(row => managerMatches(row, "mine", data.actorId))).toBe(false);
  });

  it("전체 조회 전용이면 담당자 이름과 현황만 보이고 명부·본문·검토 동작을 제공하지 않는다", () => {
    const data = snapshot([record(1, "submitted"), record(2, "reviewed")]);
    data.overviewOnly = true;
    data.canManage = false;
    data.instructors[0].managerName = "제출 담당";
    const { teachers, sessions } = journalAdminData(data, today);
    expect(teachers).toEqual([]);
    expect(sessions).toHaveLength(4);
    expect(sessions.every(row => row.action === null && row.managerName === "제출 담당")).toBe(true);
    expect(sessions.some(row => managerMatches(row, "unassigned", data.actorId))).toBe(false);
    expect(JSON.stringify(sessions)).not.toMatch(/본문 시험|사진 경로|보완 원문/);
    data.instructors[0].managerName = null;
    expect(journalAdminData(data, today).sessions.every(row => managerMatches(row, "unassigned", data.actorId))).toBe(true);
  });
});

describe("강사별 진행 현황", () => {
  it("제출·검토·승인을 한 번씩 세고 미작성과 임시저장, 보완 요청을 분리한다", () => {
    const data = snapshot([record(1, "draft"), record(2, "returned"), record(3, "submitted"),
      record(4, "reviewed"), {...record(5, "approved"), submittedByStaff: true}]);
    data.programs = [{...program, data: {...program.data, notes: "", sessionDates: [
      "2026-11-19","2026-11-26","2026-12-03","2026-12-10","2026-12-17",today,"2026-12-31"]}}];
    const { sessions } = journalAdminData(data, today);
    const totals = journalTeacherTotals(sessions, today);
    expect(totals).toMatchObject([{
      id: "teacher", due: 6, written: 5, filed: 3, staff: 1, onRecord: 3, unwritten: 1, returned: 1, draft: 1, future: 1,
    }]);
    for (const key of ["written", "filed", "draft", "unwritten", "returned", "future"] as const) {
      expect(sessions.filter(row => matchesJournalState(row, key))).toHaveLength(totals[0][key]);
    }
    expect(sessions.filter(row => matchesJournalState(row, "attention")).map(row => row.session)).toEqual([2, 6]);
    expect(sessions.filter(row => matchesJournalState(row, "missing"))).toHaveLength(2);
    expect(JSON.stringify(totals)).not.toMatch(/원문|사진 경로|입력 내용/);
  });

  it("조회 전용 명부와 동명이인을 식별자로 구분하고 미배정·날짜 미정은 제출률에 넣지 않는다", () => {
    const data = snapshot([record(1, "submitted")]);
    data.overviewOnly = true;
    data.canManage = false;
    data.programs = [program, {...program, id:"other-program", instructorId:"other",
      data:{...program.data, sessionDates:[], notes:"", scheduleMode:"weekly"}},
      {...program, id:"unassigned", instructorId:null}];
    const { sessions } = journalAdminData(data, today);
    const totals = journalTeacherTotals(sessions, today);
    expect(totals).toHaveLength(2);
    expect(totals.find(t => t.id === "teacher")).toMatchObject({due:2, written:1, filed:1, unwritten:1});
    expect(totals.find(t => t.id === "other")).toMatchObject({due:0, written:0, filed:0, unwritten:0});
    expect(totals[0].name).not.toBe(totals[1].name);
    expect(sessions.every(row => !row.action)).toBe(true);
    expect(journalTeacherTotals(sessions.filter(r => r.instructorId === "other"), today)).toHaveLength(1);
  });

  it("담당 범위 안에서만 초성과 혼합 입력을 검색하고 정확한 이름부터 정렬한다", () => {
    const data = snapshot();
    data.instructors[0].name = "가상강사";
    data.instructors[1].name = "강사";
    data.programs.push({...program,id:"other-program",instructorId:"other"});
    const rows = journalAdminData(data,today).sessions;
    expect(journalAdminSearch(rows,"강사")[0].instructorId).toBe("other");
    expect(journalAdminSearch(rows,"ㄱ상ㄱㅅ")).toHaveLength(4);
    expect(journalAdminSearch(rows,"ㅅㅎ 수ㅇ")).toHaveLength(8);
    expect(journalAdminSearch(rows.filter(r => r.instructorId==="other"),"가상강사")).toHaveLength(0);
    expect(journalAdminSearch(rows,"관련없는 사람")).toHaveLength(0);
  });
});
