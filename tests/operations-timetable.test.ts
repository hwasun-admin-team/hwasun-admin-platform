import { expect, it } from "vitest";
import { timetableRooms, weeklyTimetable, timetableSubjectLines } from "../src/operations-timetable";
import { spring2027Timetable } from "../src/timetable-2027-spring";

it("spring 2027 source fills the five periods with the supplied room assignments", () => {
  const html = weeklyTimetable(spring2027Timetable);
  expect(html.match(/data-oe-timetable-program=/g)).toHaveLength(75);
  expect(html).toMatch(/data-weekly-day="1" data-weekly-room="강의실 1" data-weekly-period="2"[^]*?aria-label="컴퓨터 활용"/);
  expect(html).toMatch(/data-weekly-day="4" data-weekly-room="강의실 3" data-weekly-period="5"[^<]*<div[^>]*><strong aria-label="자조모임"/);
  expect(html).toMatch(/data-weekly-day="5" data-weekly-room="강의실 3" data-weekly-period="5"[^<]*<div[^>]*><strong aria-label="특화상담-문화예술"/);
  expect(html).not.toContain("data-oe-edit=");
});
import type { OpsProgram } from "../src/operations-types";

const program: OpsProgram = {
  sourceId: "synthetic-source", title: "검증 과목 <표시>", category: "검증",
  academicYear: 2026, semester: 2, weekday: 1, startTime: "10:00", endTime: "11:30",
  room: "강의실1", active: true, scheduleMode: "weekly", sessionDates: [],
  capacity: null, instructorName: "검증 강사", notes: "",
};
const entry = { id: "synthetic-id", data: program, editable: false };
it("normalizes room labels and expands explicit multiple-room schedules", () => {
  expect(timetableRooms("강의실1, 강의실 2,강의실1")).toEqual(["강의실 1", "강의실 2"]);
  expect(timetableRooms("")).toEqual(["강의실 미입력"]);
});
it("projects subject names into the original periods without exposing other fields", () => {
  const html = weeklyTimetable([entry]);
  expect(html.match(/data-oe-timetable-program="synthetic-id"/g)).toHaveLength(2);
  expect(html).toContain("월요일");
  expect(html).toContain("금요일");
  expect(html).toContain("점심시간");
  expect(html).toContain("검증 과목 &lt;표시&gt;");
  expect(html).not.toContain("검증 강사");
  expect(html).not.toContain("정원");
  expect(html).not.toContain("data-oe-edit");
});
it("retains the editable program ID and selected weekday", () => {
  const html = weeklyTimetable([{ ...entry, editable: true }], "1");
  expect(html).toContain('data-oe-id="synthetic-id"');
  expect(html).not.toContain("금요일");
  expect(html).not.toContain('data-weekly-day="5"');
  expect(html).toContain("검증 과목 &lt;표시&gt;");
  expect(weeklyTimetable([entry], "1", "강의실 1 시간표", "강의실 1")).toContain('--oe-weekly-columns:1');
  expect(weeklyTimetable([entry], "", "강의실 1 시간표", "강의실 1")).toContain('--oe-weekly-columns:5');
});
it("keeps the three original room columns and points off-grid programs to the full list", () => {
  const html = weeklyTimetable([{ ...entry, data: { ...program, room: "외부", startTime: "12:00", endTime: "12:30" } }]);
  expect(html).toContain("강의실 1");
  expect(html).toContain("강의실 3");
  expect(html).not.toContain(">외부<");
  expect(html).toContain("범위 밖의 편성 1개");
});

it("formats the requested subject names into deliberate lines without changing the stored title", () => {
  expect(timetableSubjectLines("바리 스타")).toEqual(["바리", "스타"]);
  expect(timetableSubjectLines("생활 체육 기초")).toEqual(["생활", "체육", "기초"]);
  expect(timetableSubjectLines("자조 모임(오전)")).toEqual(["자조", "모임"]);
  expect(timetableSubjectLines("자조 모임(5교시)")).toEqual(["자조", "모임"]);
  expect(timetableSubjectLines("특화상담 디지털 문해(오전)")).toEqual(["특화", "상담", "디지털", "문해"]);
  expect(timetableSubjectLines("특화상담 디지털 문해(오전)", true)).toEqual(["특화상담", "디지털 문해"]);
  expect(timetableSubjectLines("스마트 기기 기초")).toEqual(["스마트", "기기", "기초"]);
  expect(weeklyTimetable([entry], "", "2026-2학기 전체 시간표")).toContain("<caption>2026-2학기 전체 시간표</caption>");
  expect(weeklyTimetable([{ ...entry, data: { ...program, title: '검증 " & <' } }])).toContain('data-print-lines="검증&#10;&quot;&#10;&amp;&#10;&lt;"');
  expect(program.title).toBe("검증 과목 <표시>");
});

it("keeps classroom colors tied to actual room numbers in room-only views",()=>{
 for(const n of [1,2,3]){const html=weeklyTimetable([{...entry,data:{...program,room:`강의실 ${n}`}}],"",`강의실 ${n} 시간표`,`강의실 ${n}`);expect(html).toContain(`class="oe-weekly-room-${n}" data-weekly-day`);}
});
