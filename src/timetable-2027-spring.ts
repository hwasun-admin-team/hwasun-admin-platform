import type { WeeklyTimetableEntry } from "./operations-timetable";

// 2026-12-14 한글 원본의 2027년 1학기 예정 편성. 연속 교시는 하나의 편성으로 표시한다.
const morning = [
  ["컴퓨터 활용", "음악교실", "창의미술"],
  ["놀이체육 A", "생활체육 기초", "생활배움"],
  ["기초영어 B", "스마트 기기 기초", "창의미술"],
  ["실용독서", "생활체육 심화", "생활배움"],
];
const afternoon = [
  ["서예", "기초영어 A", "생활배움"],
  ["문해교실 중급", "바리스타", "창의미술"],
  ["놀이체육 B", "뜨개질 기초", "생활배움"],
  ["문해교실 기초", "뜨개질 중급", "창의미술"],
];
const friday = ["특화상담-디지털문해", "특화상담-영상교양", "특화상담-문화예술"];
const rooms = ["강의실 1", "강의실 2", "강의실 3"];

function entry(title: string, weekday: number, room: string, startTime: string, endTime: string): WeeklyTimetableEntry {
  return {
    id: `spring-2027-${weekday}-${startTime}-${room}`,
    editable: false,
    data: { title, weekday, room, startTime, endTime, sourceId: null, category: "", academicYear: 2027,
      semester: 1, active: true, scheduleMode: "weekly", sessionDates: [], capacity: null, instructorName: "", notes: "" },
  };
}

export const spring2027Timetable = [
  ...morning.flatMap((day, index) => day.map((title, room) => entry(title, index + 1, rooms[room], "10:00", "11:30"))),
  ...afternoon.flatMap((day, index) => day.map((title, room) => entry(title, index + 1, rooms[room], "13:30", "15:00"))),
  ...morning.map((_, index) => entry("자조모임", index + 1, rooms.join(", "), "15:10", "15:50")),
  ...friday.map((title, room) => entry(title, 5, rooms[room], "10:00", "15:50")),
];
