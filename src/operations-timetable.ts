import { educationProgramTitle } from "./education-order";
import type { OpsProgram } from "./operations-types";
import { escapeText as escape } from "./practical-workspace";

export const defaultClassCapacity = 7;
export type WeeklyTimetableEntry = {
  id: string;
  data: OpsProgram;
  editable: boolean;
};
const periods = [
  { label: "1교시", start: "10:00", end: "10:40" },
  { label: "2교시", start: "10:50", end: "11:30" },
  { label: "3교시", start: "13:30", end: "14:10" },
  { label: "4교시", start: "14:20", end: "15:00" },
  { label: "5교시", start: "15:10", end: "15:50" },
];
const days = ["월", "화", "수", "목", "금"];

export function timetablePeriodLabels(program: OpsProgram) {
  const numbers = periods.filter(period => overlaps(program, period)).map(period => period.label.replace("교시", ""));
  return numbers.length ? `${numbers.join("·")}교시` : "";
}

export function timetableRooms(value: string): string[] {
  const rooms = value.split(/[,，]/).map(room => room.trim()).filter(Boolean).map(room =>
    room.replace(/^강의실\s*([123])$/, "강의실 $1"));
  return [...new Set(rooms.length ? rooms : ["강의실 미입력"])];
}
const overlaps = (program: OpsProgram, period: { start: string; end: string }) =>
  program.startTime < period.end && program.endTime > period.start;

export function timetableSubjectLines(title: string, roomOnly = false): string[] {
  title = educationProgramTitle(title);
  if(roomOnly && /^특화\s*상담/.test(title)) return ["특화상담",title.replace(/^특화\s*상담\s*/,"").replace(/\((?:오전|오후)\)/g,"").trim()];
  let compact = educationProgramTitle(title).replace(/\((?:오전|오후|\d+\s*교시)\)/g, "").replace(/\s+/g, "");
  if (compact.startsWith("자조모임")) compact = "자조모임";
  return compact.match(/스마트|디지털|컴퓨터|뜨개질|[가-힣]{1,2}[A-Za-z]?|[A-Za-z0-9_]{1,4}|./gu) ?? [];
}

function programCard(entry: WeeklyTimetableEntry, roomOnly = false): string {
  const title = escape(educationProgramTitle(entry.data.title));
  const subjectLines = timetableSubjectLines(entry.data.title, roomOnly);
  const printLines = escape(subjectLines.join("\n")).replace(/\n/g, "&#10;");
  const lines = subjectLines
    .map(line => `<span class="oe-subject-line">${escape(line)}</span>`).join("");
  const subject = entry.editable
    ? `<button type="button" data-oe-edit="program" data-oe-id="${escape(entry.id)}" aria-label="${title} 편성 수정">${lines}</button>`
    : `<strong aria-label="${title}">${lines}</strong>`;
  return `<div class="oe-weekly-program" style="--oe-room-font:${Math.max(9, Math.min(24,70 / Math.max(1, subjectLines.length)) - 5)}pt" data-oe-timetable-program="${escape(entry.id)}" data-print-lines="${printLines}">${subject}</div>`;
}

/** Projects the existing program IDs and their saved times into the original five-period form. */
export function weeklyTimetable(entries: WeeklyTimetableEntry[], selectedDay = "", title = "전체 시간표", selectedRoom = "", preliminary = false, rankControl?: (entry: WeeklyTimetableEntry) => string): string {
  const prepared = entries.map(entry => ({ entry, rooms: timetableRooms(entry.data.room) }));
  const rooms = selectedRoom ? [selectedRoom] : ["강의실 1", "강의실 2", "강의실 3"];

  const weekdays = selectedDay ? [Number(selectedDay)] : [1, 2, 3, 4, 5];
  const columns = weekdays.length * rooms.length;
  const displayPeriods = preliminary
    ? [{ label: "오전", start: periods[0].start, end: periods[1].end },
      { label: "오후", start: periods[2].start, end: periods[3].end }]
    : periods;
  const lunchIndex = preliminary ? 1 : 2;
  const matchingEntries = (day: number, room: string, period: typeof periods[number]) =>
    prepared.filter(row => row.entry.data.weekday === day && row.rooms.includes(room) && overlaps(row.entry.data, period));
  const body = displayPeriods.map((period, periodIndex) => {
    const instructorRow = preliminary && rankControl ? `<tr class="oe-preliminary-instructor"><th scope="row">강사명</th>${weekdays.map(day =>
      rooms.map((room, index) => `<td class="oe-weekly-room-${index + 1}">${matchingEntries(day, room, period)
        .map(({ entry }) => `<div>${escape(entry.data.instructorName)}</div>`).join("")}</td>`).join("")).join("")}</tr>` : "";
    const rankRow = preliminary && rankControl ? `<tr class="oe-preliminary-rank"><th scope="row">희망순위</th>${weekdays.map(day =>
      rooms.map((room, index) => `<td class="oe-weekly-room-${index + 1}">${matchingEntries(day, room, period).map(({ entry }) => rankControl(entry)).join("")}</td>`).join("")).join("")}</tr>` : "";
    const lunch = periodIndex === lunchIndex ? `<tr class="oe-weekly-lunch"><th scope="row">점심시간</th><td colspan="${columns}">점 심 시 간</td></tr>` : "";
    return `${lunch}<tr><th scope="row" class="oe-weekly-period">${period.label}<span>${period.start}<br>~${period.end}</span></th>${weekdays.map(day => rooms.map((room, roomIndex) => {
      const matching = matchingEntries(day, room, period);
      return `<td class="oe-weekly-room-${room.match(/[123]/)?.[0] || roomIndex % 3 + 1}" data-weekly-day="${day}" data-weekly-room="${escape(room)}" data-weekly-period="${periodIndex + 1}">${matching.map(row => programCard(row.entry, !!selectedRoom)).join("") || (preliminary ? "" : '<span class="oe-weekly-empty">—</span>')}</td>`;
    }).join("")).join("")}</tr>${instructorRow}${rankRow}`;
  }).join("");
  const outside = prepared.filter(row => row.rooms.some(room => !rooms.includes(room))
    || row.entry.data.startTime < periods[0].start
    || row.entry.data.endTime > periods[periods.length - 1].end
    || !periods.some(period => overlaps(row.entry.data, period)));
  const unplaced = preliminary ? prepared.filter(({ entry, rooms: entryRooms }) =>
    !weekdays.includes(entry.data.weekday) || !entryRooms.some(room => rooms.includes(room)) ||
    !displayPeriods.some(period => overlaps(entry.data, period))) : [];
  const titleMarkup = rankControl ? escape(title).replace("예비", '<span class="preliminary-title-accent">예비</span>') : escape(title);
  return `<div class="oe-weekly-scroll${selectedRoom ? " oe-room-timetable" : ""}" style="--oe-weekly-columns:${columns}" role="region" aria-label="${selectedDay ? days[Number(selectedDay) - 1] + '요일 강의실별 시간표' : '월요일부터 금요일까지 강의실별 시간표'}" tabindex="0">
    <div class="oe-weekly-print-title" aria-hidden="true">${titleMarkup}</div>
    <table class="oe-weekly-table"><caption>${titleMarkup}</caption>
      <thead><tr><th scope="col" ${selectedRoom ? "" : 'rowspan="2"'} class="oe-weekly-period">교시<br>(시간)</th>${weekdays.map(day => `<th scope="col" colspan="${rooms.length}">${days[day - 1]}요일</th>`).join("")}</tr>
        ${selectedRoom ? "" : `<tr>${weekdays.map(() => rooms.map((room, index) => `<th scope="col" class="oe-weekly-room-${index % 3 + 1}">${escape(room)}</th>`).join("")).join("")}</tr>`}</thead>
      <tbody>${body}</tbody>
    </table>
  </div>${!preliminary && !entries.length ? '<p class="oe-empty">조건에 맞는 활성 프로그램이 없습니다.</p>' : ""}
  ${unplaced.length ? `<p class="oe-footnote">편성 위치 미확인 · ${unplaced.map(({ entry }) => escape(educationProgramTitle(entry.data.title))).join(" · ")}</p>` : ""}
  ${!preliminary && outside.length ? `<p class="oe-footnote">교시·강의실 범위 밖의 편성 ${outside.length}개는 아래 과목별 목록에서 확인할 수 있습니다.</p>` : ""}`;
}
