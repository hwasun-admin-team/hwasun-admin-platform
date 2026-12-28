import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { journalMatches, journalProgress, journalWeek, plannerRows, suggestedSession, weekView } from "../src/journal-planner";
import type { JournalProgramRow, JournalRecord, JournalSnapshot } from "../src/journal-model";

const today = "2026-12-27"; // Sunday in Seoul.
function course(id: string, title: string, dates: string[]): JournalProgramRow {
  return {
    id, instructorId: "teacher", revision: 3, assignmentRevision: 1, canWrite: true,
    data: {
      sourceId: null, title, room: "강의실 A", category: "미술", academicYear: 2026, semester: 2, weekday: 1,
      startTime: "10:00", endTime: "11:00", active: true, scheduleMode: dates.length ? "specific_dates" : "weekly",
      sessionDates: dates, capacity: null, instructorName: "합성 강사", notes: "",
    },
  };
}
function lesson(session: number, status: JournalRecord["status"]): JournalRecord {
  return { programId: "a", instructorId: "teacher", session, revision: 1, status, topic: "작품 감상", content: "비공개 본문",
    photos: ["비공개 사진", null], reason: "비공개 사유", updatedAt: "2026-12-26T15:01:00Z", submittedAt: null, reviewedAt: null, approvedAt: null };
}
function data(journals: JournalRecord[] = []): JournalSnapshot {
  return {
    actorId: "account", projectId: "project", canManage: false, canReview: false, journals, instructors: [],
    programs: [course("a", "시간표", [today, "2026-12-21", "2026-12-28"])],
  };
}

describe("외부강사 주간 시간표와 내 일지", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-26T15:01:00Z")); });
  afterEach(() => { vi.useRealTimers(); });

  it("오늘 수업까지의 제출률은 제출·검토·승인만 포함하고 대리 제출을 구분한다", () => {
    const input = data([lesson(1, "submitted"), lesson(2, "reviewed"), { ...lesson(3, "approved"), submittedByStaff:true },
      lesson(4, "returned"), lesson(5, "draft")]);
    input.programs[0].data.sessionDates = ["2026-12-03","2026-12-04","2026-12-05","2026-12-06","2026-12-07",today,"2027-01-03"];
    input.programs.push(course("weekly","매주",[]));
    const rows = plannerRows(input);
    expect(journalProgress(rows)).toEqual({total:6,submitted:3,staff:1,percent:50,draft:1,returned:1,unwritten:1,scheduled:1});
    expect(journalMatches(rows,"unwritten","")).toMatchObject([{id:"a",n:6}]);
    expect(journalMatches(rows,"draft","ㅅㄱㅍ")).toMatchObject([{id:"a",n:5}]);
    expect(journalProgress(plannerRows({...input,canManage:true})).total).toBe(0);
    expect(journalProgress(plannerRows({...input,overviewOnly:true})).total).toBe(0);
  });

  it("주간 시간표의 빈 회차와 미래 수업은 분모에서 빼고 이전에 저장한 실제 수업일을 사용한다", () => {
    const input = data();
    input.programs = [course("a","매주",[]), course("b","다음 학기",["2027-03-08"])];
    const rows = plannerRows(input);
    expect(journalWeek(rows,today).count).toBe(1);
    expect(journalProgress(rows)).toMatchObject({percent:null,total:0,unwritten:0,scheduled:1});
    input.journals.push({...lesson(1,"submitted"),sessionDate:today});
    expect(journalProgress(plannerRows(input))).toMatchObject({percent:100,submitted:1,total:1,unwritten:0});
    input.journals[0].status = "returned";
    expect(journalProgress(plannerRows(input))).toMatchObject({percent:0,submitted:0,returned:1});
  });

  it("서울 날짜 기준 월요일부터 일요일까지 배정된 시간만 정렬하고 연도를 넘긴다", () => {
    const input = data();
    const early = course("b", "일일 특강", [today]);
    early.data.startTime = "08:00";
    input.programs.push(early);
    const rows = plannerRows(input);
    const { week, monday, sunday, count } = journalWeek(rows, today);
    expect({ monday, sunday, count }).toEqual({ monday: "2026-12-21", sunday: today, count: 3 });
    expect(week).toHaveLength(7);
    expect(week[0].lessons).toMatchObject([{ id: "a", n: 1 }]);
    expect(week[6].lessons).toMatchObject([{ id: "b", n: 1 }, { id: "a", n: 2, status: "missing" }]);
    expect(journalWeek(rows, "2027-01-01")).toMatchObject({ monday: "2026-12-28", sunday: "2027-01-03", count: 1 });
    expect(journalWeek(rows, "2027-01-04")).toMatchObject({ count: 0, nearest: "2026-12-28" });
    expect(input.programs[0].data.sessionDates[0]).toBe(today);
  });

  it("명시한 날짜와 자동 추천을 구분하고 이전 저장을 이어 쓸 수 있다", () => {
    const input = data([lesson(1, "draft")]);
    const view = weekView(plannerRows(input), today, today);
    expect(suggestedSession(input, "a")).toBe(2);
    expect(view).toContain('data-jp-suggest="a" data-jp-session="2"');
    expect(view).toContain('data-jp-resume="a" data-jp-session="1"');
    expect(view).toContain('data-jp-open="a" data-jp-session="1"');
    expect(view).toContain('data-jp-open="a" data-jp-session="2"');
    expect(view).not.toContain('data-jp-open="a" data-jp-session="3"');
    input.journals = [lesson(2, "submitted"), lesson(1, "returned")];
    expect(suggestedSession(input, "a")).toBe(3);
    input.journals.push(lesson(3, "draft"));
    expect(suggestedSession(input, "a")).toBe(1);
    expect(suggestedSession(input, "unknown")).toBe(0);
  });

  it("작성·보완·미작성·예정·미정 상태를 섞지 않고 보완 요청을 우선한다", () => {
    const input = data([lesson(1, "draft"), lesson(2, "returned")]);
    input.programs.push(course("b", "개별 수업", [today]), course("c", "정기 미술", []));
    const rows = plannerRows(input);
    expect(journalMatches(rows, "all", "").map(r => r.status))
      .toEqual(["returned", "draft", "missing", "scheduled", "undated", "undated"]);
    expect(journalMatches(rows, "saved", "")).toHaveLength(2);
    expect(journalMatches(rows, "missing", "")).toMatchObject([
      { id: "b", date: today }, { id: "c", n: 1, status: "undated" }, { id: "c", n: 2, status: "undated" },
    ]);
    expect(journalMatches(rows, "scheduled", "")).toMatchObject([{ id: "a", n: 3, editable: false }]);
    expect(journalMatches(rows, "undated", "")).toHaveLength(2);
    expect(journalWeek(rows, today).count).toBe(4);
    expect(JSON.stringify(rows)).not.toContain("비공개");
  });

  it("날짜 없는 정기 수업은 배정한 요일에 한 번만 제안하고 학기와 시간을 구분한다", () => {
    const input = data();
    const previous = course("b", "정기 수업", []);
    previous.data.academicYear = 2025;
    previous.data.semester = 1;
    previous.data.weekday = 0;
    input.programs = [course("a", "정기 수업", []), previous];
    const rows = plannerRows(input);
    const { week, count } = journalWeek(rows, today);
    expect(count).toBe(2);
    expect(week[0].lessons).toMatchObject([{ id: "a", n: 1, date: "", proposedDate: "2026-12-21" }]);
    expect(week[6].lessons).toMatchObject([{ id: "b", n: 1, date: "", proposedDate: today }]);
    const html = weekView(rows, today, today);
    expect(html).toContain('data-other-term="false">매주 · 2026년 2학기</span>10:00–11:00');
    expect(html).toContain('data-other-term="true">매주 · 2025년 1학기');
    expect(html.match(/data-jp-proposed=/g)).toHaveLength(2);
    expect(weekView(rows, "2027-01-01", today)).toContain('data-jp-proposed="2026-12-28"');
    expect(weekView(rows, today, "2027-02-28")).toContain('data-other-term="false">매주 · 2026년 2학기');
    expect(weekView(rows, today, "2027-03-01")).toContain('data-other-term="true">매주 · 2026년 2학기');
    expect(rows.every(row => !row.date && row.status === "undated")).toBe(true);
  });

  it("정기 수업의 같은 날짜에는 기존 일지를 열고 다음 주에는 자동으로 3강을 제안한다", () => {
    const input = data([{ ...lesson(1, "submitted"), sessionDate: "2026-12-14" },
      { ...lesson(2, "draft"), sessionDate: "2026-12-21" }]);
    input.programs = [course("a", "정기 수업", []), course("b", "같은 시간 다른 수업", [])];
    const rows = plannerRows(input);
    const monday = journalWeek(rows, today).week[0];
    expect(monday.lessons).toHaveLength(2);
    const saved = monday.lessons.find(row => row.id === "a");
    expect(saved).toMatchObject({ n: 2, date: "2026-12-21", editable: true, changed: false });
    expect(saved).not.toHaveProperty("proposedDate");
    expect(monday.lessons.find(row => row.id === "b")).toMatchObject({ n: 1, proposedDate: "2026-12-21" });
    expect(suggestedSession(input, "a")).toBe(3);
    expect(journalMatches(rows, "missing", "정기")).toMatchObject([{ id: "a", n: 3, status: "undated", editable: true }]);
    expect(weekView(rows, "2026-12-28", today)).toContain('data-jp-open="a" data-jp-session="3" data-jp-proposed="2026-12-28"');
    expect(weekView(rows, today, today)).not.toContain('data-jp-open="a" data-jp-session="3"');
    input.programs[0].data.notes = "학기 계획 강의 수: 2강";
    const limited = plannerRows(input).filter(row => row.id === "a");
    expect(journalWeek(limited, "2026-12-28").count).toBe(0);
    expect(journalMatches(limited, "missing", "")).toHaveLength(0);
  });

  it("주간 수업에 확정 날짜가 있으면 배정 요일과 달라도 확정일에만 표시한다", () => {
    const input = data();
    input.programs = [course("a", "목요일 수업", ["2026-12-24"])];
    input.programs[0].data.scheduleMode = "weekly";
    const rows = plannerRows(input);
    const { week, count } = journalWeek(rows, today);
    expect(count).toBe(1);
    expect(week[3].lessons).toMatchObject([{ id: "a", n: 1, date: "2026-12-24", weekly: false }]);
    expect(weekView(rows, today, today)).not.toContain("data-jp-proposed");
    expect(journalWeek(rows, "2026-12-28").count).toBe(0);
  });

  it("허용된 항목만 초성·혼합·여러 단어로 찾고 과목 이름의 정확한 일치를 우선한다", () => {
    const input = data([lesson(1, "draft")]);
    input.programs.push(course("b", "나의 시간표", [today]), course("c", "시간표 꾸미기", [today]));
    const rows = plannerRows(input);
    for (const query of ["시간표", "시ㄱ표", "ㅅㄱㅍ", "ᄉᄀᄑ", " 시 간 표 "]) {
      expect(journalMatches(rows, "all", query)).toHaveLength(5);
    }
    expect(journalMatches(rows, "all", "시간표").map(r => r.id)).toEqual(["a","a","a","c","b"]);
    expect(journalMatches(rows, "draft", "ㅅㄱㅍ 감ㅅ")).toMatchObject([{ id: "a", n: 1 }]);
    expect(journalMatches(rows, "all", "ㄲ미기 강의실 a")).toMatchObject([{ id: "c" }]);
    expect(journalMatches(rows, "all", "2026-12-28 3강")).toMatchObject([{ id: "a", n: 3 }]);
    expect(journalMatches(rows, "all", "[.*(")).toEqual([]);
    expect(journalMatches(rows, "draft", "ㄲ미기")).toEqual([]);
  });

  it("변경된 계획은 실제 작성된 날짜를 보존하며 공백 회차를 만들지 않는다", () => {
    const input = data([{ ...lesson(7, "approved"), sessionDate: "2026-12-22" }]);
    const rows = plannerRows(input);
    expect(rows.map(r => r.n)).toEqual([1, 2, 3, 7]);
    expect(rows.at(-1)).toMatchObject({ changed: true, editable: false, date: "2026-12-22" });
    expect(suggestedSession(input, "a")).toBe(1);
  });

  it("미배정·비활성·다른 강사의 자료와 관리자 스냅샷을 표시하지 않고 제목을 이스케이프한다", () => {
    const input = data([{ ...lesson(1, "draft"), instructorId: "previous" }]);
    input.programs[0].data.title = '수업 <img src=x> & "그림"';
    input.programs.push({ ...course("b", "미배정", [today]), instructorId: null });
    const inactive = course("c", "폐강", [today]);
    inactive.data.active = false;
    input.programs.push(inactive);
    const rows = plannerRows(input);
    expect(rows).toHaveLength(3);
    expect(rows.every(r => !r.topic && r.id === "a")).toBe(true);
    const page = weekView(rows, today, today);
    expect(page).toContain("&lt;img src=x&gt; &amp; &quot;그림&quot;");
    expect(page).not.toContain("<img");
    for (const change of [{ canManage: true }, { overviewOnly: true }, { actorId: "" }, { projectId: "" }, { instructorId: "another" }]) {
      expect(plannerRows({ ...input, ...change })).toEqual([]);
    }
  });
});
