import type { ScheduleData, ScheduleEvent } from "./academic-schedule";
import { academic2027Events, academic2027Notes, academic2027TeachingDays } from "./academic-schedule-2027-seed";
// 2026년 화순장평 학사일정(수정10.16.).hwp 연간표와 대조함.
// 종강식은 원문의 날짜 12.18.을 사용하며 요일은 달력에서 계산합니다.
// 휴일·수업일수는 원문 값이며 법정휴일 조회나 자동 산정 결과가 아닙니다.
export const academicScheduleSeed: ScheduleData = {
  "schema": 1,
  "seedVersion": "2026-12-24",
  "revision": 0,
  "events": [
    {
      "id": "source-2026-1",
      "start": "2026-01-01",
      "end": "2026-01-01",
      "text": "새해(신정)",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-2",
      "start": "2026-01-02",
      "end": "2026-01-02",
      "text": "겨울 방학",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-3",
      "start": "2026-01-02",
      "end": "2026-01-16",
      "text": "교육원 시설 개선",
      "color": "#087f5b",
      "category": "counsel",
      "academic": true
    },
    {
      "id": "source-2026-4",
      "start": "2026-01-19",
      "end": "2026-01-30",
      "text": "1학기 강사 모집",
      "color": "#1d4ed8",
      "category": "recruitment",
      "academic": true
    },
    {
      "id": "source-2026-5",
      "start": "2026-01-26",
      "end": "2026-01-26",
      "text": "교육원 개원일 휴무",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-6",
      "start": "2026-01-30",
      "end": "2026-01-30",
      "text": "전남장애인체력측정",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-7",
      "start": "2026-02-02",
      "end": "2026-02-06",
      "text": "강사교육 및 계약",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-8",
      "start": "2026-02-02",
      "end": "2026-02-13",
      "text": "교육생 과목상담",
      "color": "#087f5b",
      "category": "counsel",
      "academic": true
    },
    {
      "id": "source-2026-9",
      "start": "2026-02-16",
      "end": "2026-02-18",
      "text": "설날 연휴",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-10",
      "start": "2026-02-19",
      "end": "2026-02-19",
      "text": "임시 개학",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-11",
      "start": "2026-02-19",
      "end": "2026-02-26",
      "text": "교재교구 구입",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-12",
      "start": "2026-02-27",
      "end": "2026-02-27",
      "text": "1학기 개학식(월별행사)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-13",
      "start": "2026-03-01",
      "end": "2026-03-01",
      "text": "삼일절",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-14",
      "start": "2026-03-02",
      "end": "2026-03-02",
      "text": "대체 휴일",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-15",
      "start": "2026-03-03",
      "end": "2026-03-03",
      "text": "1학기 시업식(개강)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-16",
      "start": "2026-03-20",
      "end": "2026-03-20",
      "text": "보호자간담회(1차)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-17",
      "start": "2026-03-27",
      "end": "2026-03-27",
      "text": "건강교육(1차)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-18",
      "start": "2026-04-17",
      "end": "2026-04-17",
      "text": "장애인의날 행사",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-19",
      "start": "2026-04-20",
      "end": "2026-04-20",
      "text": "장애인의날",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-20",
      "start": "2026-05-01",
      "end": "2026-05-01",
      "text": "노동절",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-21",
      "start": "2026-05-05",
      "end": "2026-05-05",
      "text": "어린이날",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-22",
      "start": "2026-05-08",
      "end": "2026-05-08",
      "text": "스승의날 행사",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-23",
      "start": "2026-05-11",
      "end": "2026-05-15",
      "text": "1학기 모니터링",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-24",
      "start": "2026-05-24",
      "end": "2026-05-24",
      "text": "석가탄신일",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-25",
      "start": "2026-05-25",
      "end": "2026-05-25",
      "text": "대체 휴일",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-26",
      "start": "2026-05-28",
      "end": "2026-05-29",
      "text": "보조기기 박람회",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-27",
      "start": "2026-06-03",
      "end": "2026-06-03",
      "text": "2026지방선거",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-28",
      "start": "2026-06-06",
      "end": "2026-06-06",
      "text": "현충일",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-29",
      "start": "2026-06-12",
      "end": "2026-06-12",
      "text": "소방안전교육 (14:00~15:30)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-30",
      "start": "2026-06-19",
      "end": "2026-06-19",
      "text": "지체장애인 법교육 (13:30~15:30)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-31",
      "start": "2026-06-22",
      "end": "2026-06-25",
      "text": "1학기 만족도 조사",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-32",
      "start": "2026-07-01",
      "end": "2026-07-09",
      "text": "2학기 강사 모집",
      "color": "#1d4ed8",
      "category": "recruitment",
      "academic": true
    },
    {
      "id": "source-2026-33",
      "start": "2026-07-13",
      "end": "2026-07-23",
      "text": "2학기 상담",
      "color": "#087f5b",
      "category": "counsel",
      "academic": true
    },
    {
      "id": "source-2026-34",
      "start": "2026-07-17",
      "end": "2026-07-17",
      "text": "제헌절",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-35",
      "start": "2026-07-27",
      "end": "2026-07-27",
      "text": "1학기 수업 종료 예정일",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-36",
      "start": "2026-07-29",
      "end": "2026-07-29",
      "text": "발표회&전시회",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-37",
      "start": "2026-07-31",
      "end": "2026-07-31",
      "text": "건강교육(2차)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-38",
      "start": "2026-08-03",
      "end": "2026-08-03",
      "text": "여름 방학",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-39",
      "start": "2026-08-03",
      "end": "2026-08-21",
      "text": "교육원 시설 개선",
      "color": "#087f5b",
      "category": "counsel",
      "academic": true
    },
    {
      "id": "source-2026-40",
      "start": "2026-08-10",
      "end": "2026-08-14",
      "text": "교재교구 구입",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-41",
      "start": "2026-08-15",
      "end": "2026-08-15",
      "text": "광복절",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-42",
      "start": "2026-08-17",
      "end": "2026-08-17",
      "text": "대체휴일",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-43",
      "start": "2026-09-01",
      "end": "2026-09-01",
      "text": "2학기 개학식(월별행사)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-44",
      "start": "2026-09-03",
      "end": "2026-09-03",
      "text": "2학기 시업식(개강)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-45",
      "start": "2026-09-11",
      "end": "2026-09-11",
      "text": "보호자간담회(2차)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-46",
      "start": "2026-09-18",
      "end": "2026-09-18",
      "text": "체력측정(2차) (10:30/13:30)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-47",
      "start": "2026-09-24",
      "end": "2026-09-26",
      "text": "추석 연휴",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-48",
      "start": "2026-10-03",
      "end": "2026-10-03",
      "text": "개천절",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-49",
      "start": "2026-10-05",
      "end": "2026-10-05",
      "text": "대체 휴일",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-50",
      "start": "2026-10-09",
      "end": "2026-10-09",
      "text": "한글날",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-56",
      "start": "2026-10-30",
      "end": "2026-10-30",
      "text": "교육원어플평가회",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-57",
      "start": "2026-11-02",
      "end": "2026-11-05",
      "text": "2학기 모니터링",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-51",
      "start": "2026-11-06",
      "end": "2026-11-06",
      "text": "현장체험학습",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-58",
      "start": "2026-11-09",
      "end": "2026-11-12",
      "text": "2학기 만족도 조사",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-59",
      "start": "2026-11-20",
      "end": "2026-11-20",
      "text": "학습경험나눔(필락동행전)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-52",
      "start": "2026-11-27",
      "end": "2026-11-27",
      "text": "운영위원회",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-53",
      "start": "2026-12-14",
      "end": "2026-12-14",
      "text": "외부 수업 종료 예정일",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-60",
      "start": "2026-12-18",
      "end": "2026-12-18",
      "text": "종강식(급간식 종료)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    {
      "id": "source-2026-61",
      "start": "2026-12-21",
      "end": "2026-12-24",
      "text": "보강 기간",
      "color": "#213b36",
      "category": "plan",
      "academic": true
    },
    {
      "id": "source-2026-54",
      "start": "2026-12-25",
      "end": "2026-12-25",
      "text": "성탄절",
      "color": "#b91c1c",
      "category": "holiday",
      "academic": true
    },
    {
      "id": "source-2026-55",
      "start": "2026-12-28",
      "end": "2026-12-28",
      "text": "겨울 방학 (종료일 미정)",
      "color": "#213b36",
      "category": "event",
      "academic": true
    },
    ...academic2027Events,
  ],
  "notes": {
    "2026-07": "1학기 수업일수: 111일",
    "2026-12": "1학기 수업일수: 111일\n2학기 수업일수: 79일\n수업일수 총계: 190일",
    ...academic2027Notes,
  },
  "teachingDays": {
    "2026-01": "0일",
    "2026-02": "7일",
    "2026-03": "21일(28일)",
    "2026-04": "22일(50일)",
    "2026-05": "18일(68일)",
    "2026-06": "21일(89일)",
    "2026-07": "22일(111일)",
    "2026-08": "0일(111일)",
    "2026-09": "20일(131일)",
    "2026-10": "20일(151일)",
    "2026-11": "21일(172일)",
    "2026-12": "18일(190일)",
    ...academic2027TeachingDays,
  }
};

// Upgrade only saved copies of the July table. Never re-seed deleted entries or
// overwrite edits. The next explicit save records the version, even after a deletion.
function update2026Seed(data: ScheduleData): ScheduleData {
  if (data.seedVersion || !data.events.some(e => /^source-2026-([1-9]|[1-4]\d|5[0-5])$/.test(e.id))) return data;
  const events = data.events.slice();
  const exists = (entry: ScheduleEvent) => events.some(e =>
    e.start === entry.start && e.end === entry.end && e.text.trim() === entry.text);
  const trip = academicScheduleSeed.events.find(e => e.id === 'source-2026-51')!;
  const index = events.findIndex(e => e.id === trip.id && e.start === '2026-10-16' && e.end === e.start &&
    e.text === trip.text && e.category === trip.category && e.color === trip.color && e.academic === trip.academic);
  if (index >= 0) {
    if (exists(trip)) events.splice(index, 1);
    else events[index] = { ...trip };
  }
  for (const entry of academicScheduleSeed.events) {
    if (!/^source-2026-(5[6-9]|6[01])$/.test(entry.id)) continue;
    if (!events.some(e => e.id === entry.id) && !exists(entry)) events.push({ ...entry });
  }
  if (events.length > 10000) return data;
  return { ...data, events, seedVersion: "2026-10-16" };
}

export function updateAcademicSeed(data: ScheduleData): ScheduleData {
  const previous = update2026Seed(data);
  if (previous.seedVersion !== "2026-10-16") return previous;
  const additions = academic2027Events.filter(entry => !previous.events.some(event =>
    event.id === entry.id || (event.start === entry.start && event.end === entry.end && event.text.trim() === entry.text)));
  if (previous.events.length + additions.length > 10000) return previous;
  return {
    ...previous,
    seedVersion: academicScheduleSeed.seedVersion,
    events: [...previous.events, ...additions.map(entry => ({ ...entry }))],
    notes: { ...academic2027Notes, ...previous.notes },
    teachingDays: { ...academic2027TeachingDays, ...previous.teachingDays },
  };
}
