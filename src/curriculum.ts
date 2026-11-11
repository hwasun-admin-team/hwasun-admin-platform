export const curriculumStorageKey = "hwasun-curriculum-v1";
export const curriculumDays = ["월", "화", "수", "목", "금"] as const;
export type Instructor = { id: string; name: string };
export type Course = {
  id: string;
  year: number;
  semester: number;
  name: string;
  instructorId: string;
  category: "external" | "internal";
  weekday: number;
  start: string;
  end: string;
  room: string;
  sessionCount: number;
  plannedHours: string;
  firstDate: string;
  lastDate: string;
  paymentEvery: number;
};
export type Curriculum = { schemaVersion: 1; instructors: Instructor[]; courses: Course[] };
export type PaymentRange = { installment: number; first: number; last: number };
export const emptyCurriculum = (): Curriculum => ({ schemaVersion: 1, instructors: [], courses: [] });

export function paymentRanges(count: number, every: number): PaymentRange[] {
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(every) || count < 1 || count > 500 || every < 1 || every > 500) {
    throw new Error("강의횟수와 지급 구간은 1~500 사이의 정수로 입력하세요.");
  }
  return Array.from({ length: Math.ceil(count / every) }, (_, index) => ({
    installment: index + 1,
    first: index * every + 1,
    last: Math.min((index + 1) * every, count),
  }));
}

export function sortCourses(courses: Course[], instructors: Instructor[]) {
  const names = new Map(instructors.map(instructor => [instructor.id, instructor.name]));
  return [...courses].sort((a, b) => a.weekday - b.weekday
    || a.start.localeCompare(b.start)
    || (names.get(a.instructorId) ?? "").localeCompare(names.get(b.instructorId) ?? "", "ko")
    || a.name.localeCompare(b.name, "ko")
    || a.id.localeCompare(b.id));
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function only(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).every(key => keys.includes(key));
}
function text(value: unknown, max: number, required = false): value is string {
  return typeof value === "string" && value.length <= max && (!required || value.trim().length > 0);
}
function integer(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
}
function date(value: unknown): value is string {
  if (value === "") return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function time(value: unknown): value is string {
  return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}
const courseKeys = ["id", "year", "semester", "name", "instructorId", "category", "weekday", "start", "end", "room", "sessionCount", "plannedHours", "firstDate", "lastDate", "paymentEvery"];

export function validateCurriculum(value: unknown): asserts value is Curriculum {
  if (!record(value) || !only(value, ["schemaVersion", "instructors", "courses"])
    || value.schemaVersion !== 1 || !Array.isArray(value.instructors) || !Array.isArray(value.courses)) {
    throw new Error("교육과정 저장 형식을 확인해 주세요.");
  }
  const instructorIds = new Set<string>();
  for (const instructor of value.instructors) {
    if (!record(instructor) || !only(instructor, ["id", "name"])
      || !text(instructor.id, 64, true) || !text(instructor.name, 80, true)
      || instructorIds.has(instructor.id)) throw new Error("강사 연결 정보를 확인해 주세요.");
    instructorIds.add(instructor.id);
  }
  const courseIds = new Set<string>();
  for (const course of value.courses) {
    if (!record(course) || !only(course, courseKeys)
      || !text(course.id, 64, true) || courseIds.has(course.id)
      || !integer(course.year, 1900, 9999) || !integer(course.semester, 1, 2)
      || !text(course.name, 100, true) || !text(course.instructorId, 64, true)
      || !instructorIds.has(course.instructorId)
      || !["external", "internal"].includes(String(course.category))
      || !integer(course.weekday, 0, 4) || !time(course.start) || !time(course.end) || course.start >= course.end
      || !text(course.room, 60) || !integer(course.sessionCount, 1, 500)
      || !integer(course.paymentEvery, 1, 500) || !text(course.plannedHours, 8)
      || (course.plannedHours !== "" && (!/^\d+(?:\.\d{1,2})?$/.test(course.plannedHours) || Number(course.plannedHours) <= 0))
      || !date(course.firstDate) || !date(course.lastDate)
      || (course.firstDate !== "" && course.lastDate !== "" && course.firstDate > course.lastDate)) {
      throw new Error("과목명·강사·수업시간·강의횟수와 학기 날짜를 확인해 주세요.");
    }
    courseIds.add(course.id);
  }
}

export class BrowserCurriculumRepository {
  load() {
    const raw = localStorage.getItem(curriculumStorageKey);
    const value: unknown = raw === null ? emptyCurriculum() : JSON.parse(raw);
    validateCurriculum(value);
    return { raw, value };
  }

  async save(value: Curriculum, baseline: string | null) {
    validateCurriculum(value);
    // Serialize before waiting for another tab's lock.
    const raw = JSON.stringify(value);
    const commit = () => {
      if (localStorage.getItem(curriculumStorageKey) !== baseline) {
        throw new Error("다른 탭에서 교육과정을 변경했습니다. 저장본 다시 읽기로 확인해 주세요. 작성 중인 입력은 유지됩니다.");
      }
      localStorage.setItem(curriculumStorageKey, raw);
    };
    if (navigator.locks) await navigator.locks.request(curriculumStorageKey, commit);
    else commit();
    return { raw, value: JSON.parse(raw) as Curriculum };
  }
}
