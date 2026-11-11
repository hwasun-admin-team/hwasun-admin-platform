import { escapeText as esc } from "./practical-workspace";
import "./timetable.css";

const weekdays = ["월", "화", "수", "목", "금"];
const rooms = ["강의실 1", "강의실 2", "강의실 3"];
const referencePeriods = [
  { start: "10:00", end: "10:40" },
  { start: "10:50", end: "11:30" },
  { start: "13:30", end: "14:10" },
  { start: "14:20", end: "15:00" },
  { start: "15:10", end: "15:50" },
];

type Lesson = { subject: string; instructor: string };
type Timetable = {
  startDate: string;
  periods: typeof referencePeriods;
  lessons: Record<string, Lesson>;
};
type Draft = {
  value: Timetable;
  baseline: string | null;
  initial: string;
  readError: boolean;
};

const today = new Date();
let year = today.getFullYear();
let semester = today.getMonth() >= 7 ? 2 : 1;
// Keep an explicit choice while moving between terms. On a narrow first visit,
// show one readable weekday instead of shrinking fifteen room columns.
let visibleDay: string | null = null;
const drafts = new Map<string, Draft>();

function storageKey() {
  return `hwasun-timetable-v1-${year}-${semester}`;
}

function isDirty(draft: Draft) {
  return JSON.stringify(draft.value) !== draft.initial;
}

export function hasUnsavedTimetable() {
  return [...drafts.values()].some(isDirty);
}

function getDraft(key: string): Draft {
  const existing = drafts.get(key);
  if (existing) return existing;
  const empty: Timetable = { startDate: "", periods: referencePeriods, lessons: {} };
  let value = empty;
  let baseline: string | null = null;
  let readError = false;
  try {
    baseline = localStorage.getItem(key);
    if (baseline !== null) {
      const stored = JSON.parse(baseline) as Timetable;
      if (typeof stored.startDate !== "string"
        || !Array.isArray(stored.periods) || stored.periods.length !== referencePeriods.length
        || !stored.periods.every(period => typeof period?.start === "string" && typeof period.end === "string")
        || !stored.lessons || typeof stored.lessons !== "object" || Array.isArray(stored.lessons)
        || !Object.values(stored.lessons).every(lesson => typeof lesson?.subject === "string" && typeof lesson.instructor === "string")) {
        throw new Error("Invalid timetable");
      }
      value = stored;
    }
  } catch {
    readError = true;
  }
  const draft = { value, baseline, initial: JSON.stringify(value), readError };
  drafts.set(key, draft);
  return draft;
}

const slots = weekdays.flatMap((day, dayIndex) => rooms.map((room, roomIndex) => ({
  day, room, roomIndex, dayIndex,
})));

function slotKey(day: number, room: number, period: number) {
  return `${day}-${room}-${period}`;
}

function periodRows(timetable: Timetable) {
  return timetable.periods.map((period, index) => {
    const number = index + 1;
    const cells = slots.map(({ day, room, roomIndex, dayIndex }) => {
      const key = slotKey(dayIndex, roomIndex, index);
      const label = `${day}요일 ${room} ${number}교시`;
      const lesson = timetable.lessons[key];
      return `<td data-day="${dayIndex}" class="timetable-room-${roomIndex + 1}">
        <input name="subject-${key}" aria-label="${label} 과목명" placeholder="과목명" maxlength="100" value="${esc(lesson?.subject ?? "")}">
        <input name="instructor-${key}" aria-label="${label} 강사명" placeholder="강사명" maxlength="80" value="${esc(lesson?.instructor ?? "")}">
      </td>`;
    }).join("");
    const lunch = index === 2 ? `<tr class="timetable-lunch"><th scope="row">점심시간</th><td colspan="${slots.length}" data-timetable-lunch></td></tr>` : "";
    return `${lunch}<tr><th scope="row" class="timetable-period">
      <span>${number}교시</span>
      <input type="time" name="start-${index}" aria-label="${number}교시 시작 시각" value="${esc(period.start)}" required>
      <input type="time" name="end-${index}" aria-label="${number}교시 종료 시각" value="${esc(period.end)}" required>
    </th>${cells}</tr>`;
  }).join("");
}

function draftStatus(draft: Draft) {
  if (draft.readError) return "저장된 시간표를 읽지 못했습니다. 기존 기록을 보호하기 위해 저장을 중지했습니다.";
  if (isDirty(draft)) return "저장하지 않은 변경이 있습니다.";
  return draft.baseline === null ? "" : "이 브라우저에 저장된 시간표입니다.";
}

export function timetableView() {
  const draft = getDraft(storageKey());
  return `<section class="timetable" aria-labelledby="timetable-title">
    <h1 id="timetable-title">시간표</h1>
    <form id="timetable-semester" class="timetable-controls">
      <label>학년도 <input name="year" type="number" min="1900" max="9999" step="1" value="${year}" required></label>
      <label>학기 <select name="semester" aria-label="학기"><option value="1" ${semester === 1 ? "selected" : ""}>1학기</option><option value="2" ${semester === 2 ? "selected" : ""}>2학기</option></select></label>
      <button type="submit">학기 열기</button>
    </form>
    <form id="timetable-edit">
      <div class="timetable-heading">
        <h2>${year}학년도 ${semester}학기</h2>
        <div class="timetable-controls">
          <label>학기 시작일 <input name="startDate" type="date" value="${esc(draft.value.startDate)}"></label>
          <label>표시 요일 <select id="timetable-day" aria-label="표시 요일"><option value="">월–금 전체</option>${weekdays.map((day, index) => `<option value="${index}">${day}요일</option>`).join("")}</select></label>
        </div>
      </div>
      <div class="timetable-scroll" role="region" aria-label="학기 시간표 입력 표" tabindex="0">
        <table aria-label="${year}학년도 ${semester}학기 주간 시간표">
          <thead>
            <tr><th rowspan="2" scope="col">교시 · 시간</th>${weekdays.map((day, index) => `<th colspan="${rooms.length}" data-day="${index}" class="timetable-weekday">${day}요일</th>`).join("")}</tr>
            <tr>${slots.map(({ room, roomIndex, dayIndex }) => `<th scope="col" data-day="${dayIndex}" class="timetable-room-${roomIndex + 1}">${room}</th>`).join("")}</tr>
          </thead>
          <tbody>${periodRows(draft.value)}</tbody>
        </table>
      </div>
      <div class="timetable-save">
        <button class="primary" type="submit" ${draft.readError ? "disabled" : ""}>시간표 저장</button>
        <p>이 브라우저에 학기별로 저장됩니다.</p>
      </div>
      <p id="timetable-status" role="status" aria-live="polite">${draftStatus(draft)}</p>
    </form>
  </section>`;
}

function readTimetable(form: HTMLFormElement): Timetable {
  const data = new FormData(form);
  const text = (name: string) => String(data.get(name) ?? "");
  const lessons: Timetable["lessons"] = {};
  const periods = referencePeriods.map((_, index) => {
    for (const { dayIndex, roomIndex } of slots) {
      const key = slotKey(dayIndex, roomIndex, index);
      const subject = text(`subject-${key}`);
      const instructor = text(`instructor-${key}`);
      if (subject || instructor) lessons[key] = { subject, instructor };
    }
    return { start: text(`start-${index}`), end: text(`end-${index}`) };
  });
  return { startDate: text("startDate"), periods, lessons };
}

export function bindTimetable(render: () => void) {
  const semesterForm = document.querySelector<HTMLFormElement>("#timetable-semester")!;
  const form = document.querySelector<HTMLFormElement>("#timetable-edit")!;
  const status = form.querySelector<HTMLParagraphElement>("#timetable-status")!;
  const daySelect = form.querySelector<HTMLSelectElement>("#timetable-day")!;
  const key = storageKey();
  const draft = getDraft(key);

  semesterForm.onsubmit = event => {
    event.preventDefault();
    const data = new FormData(semesterForm);
    year = Number(data.get("year"));
    semester = Number(data.get("semester"));
    render();
    document.querySelector<HTMLElement>("#timetable-edit h2")?.scrollIntoView({ block: "nearest" });
    document.querySelector<HTMLButtonElement>("#timetable-semester button")?.focus({ preventScroll: true });
  };

  const filterDay = () => {
    visibleDay = daySelect.value;
    form.querySelectorAll<HTMLElement>("[data-day]").forEach(cell => {
      cell.hidden = visibleDay !== "" && cell.dataset.day !== visibleDay;
    });
    form.querySelector<HTMLTableCellElement>("[data-timetable-lunch]")!.colSpan = visibleDay === "" ? slots.length : rooms.length;
    form.querySelector("table")!.classList.toggle("timetable-one-day", visibleDay !== "");
    form.querySelector<HTMLElement>(".timetable-scroll")!.scrollLeft = 0;
  };
  if (visibleDay === null) {
    const weekday = today.getDay() - 1;
    visibleDay = window.matchMedia("(max-width: 600px)").matches
      ? String(weekday >= 0 && weekday < weekdays.length ? weekday : 0)
      : "";
  }
  daySelect.value = visibleDay;
  daySelect.onchange = filterDay;
  filterDay();

  form.oninput = event => {
    if (event.target === daySelect) return;
    draft.value = readTimetable(form);
    status.textContent = draftStatus(draft);
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (draft.readError) return;
    const timetable = readTimetable(form);
    const invalidPeriod = timetable.periods.findIndex(({ start, end }) => start >= end);
    if (invalidPeriod !== -1) {
      status.textContent = `${invalidPeriod + 1}교시 종료 시각을 시작 시각보다 늦게 입력하세요.`;
      form.querySelector<HTMLInputElement>(`[name="end-${invalidPeriod}"]`)?.focus();
      return;
    }
    draft.value = timetable;
    const next = JSON.stringify(timetable);
    const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    button.disabled = true;
    const commit = () => {
      if (localStorage.getItem(key) !== draft.baseline) {
        throw new Error("다른 탭에서 이 학기 시간표를 변경했습니다. 현재 입력은 저장되지 않았습니다.");
      }
      localStorage.setItem(key, next);
      draft.baseline = next;
      draft.initial = next;
    };
    try {
      if (navigator.locks) await navigator.locks.request(key, commit);
      else commit();
      status.textContent = isDirty(draft) ? draftStatus(draft) : "시간표를 이 브라우저에 저장했습니다.";
    } catch (error) {
      status.textContent = error instanceof Error && error.message.startsWith("다른 탭")
        ? error.message : "시간표를 저장하지 못했습니다. 입력은 이 창에 남아 있습니다.";
    } finally {
      button.disabled = false;
    }
  };
}

export function selectedTimetableTerm() {
  return { year, semester };
}

export function selectTimetableTerm(nextYear: number, nextSemester: number) {
  year = nextYear;
  semester = nextSemester;
}
