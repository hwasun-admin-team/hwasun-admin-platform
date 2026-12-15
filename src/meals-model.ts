export type MealTab = "applications" | "photos" | "menu";
export type MealDestination = MealTab | "archive";
export const mealFormLabels: Record<MealTab, string> = {
  applications: "급간식 신청 현황",
  photos: "월별 급식 사진",
  menu: "급식 식단표",
};
export function validMealMonth(value: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= "2000-01" && value <= "2200-12";
}
/** Only records created by the monthly PDF archive writer belong here.
 * A reference prefix alone could also describe source photos or a different bundle. */
export function isMealsArchive(month: string, meta: { bundleId: string; documentKind: string; referenceLocation?: string }) {
  if (!validMealMonth(month) || meta.bundleId !== "operations") return false;
  const prefix = "meals/v1/" + month + "/";
  return meta.documentKind === "personalRecord" && meta.referenceLocation === prefix + "applications" ||
    meta.documentKind === "evidence" && (meta.referenceLocation === prefix + "photos" || meta.referenceLocation === prefix + "menu");
}
export type MealApplicant = {
  id: string;
  name: string;
  group: "existing" | "new" | "unconfirmed";
  days: boolean[];
  consent: "yes" | "no" | "unconfirmed";
  note: string;
};
export type MealDay = {
  closed: boolean;
  note: string;
  photos: string[];
  menuImage: string;
  menuText: string;
  menuMode: "photo" | "text" | "both";
};
export type MealState = {
  version: 1;
  month: string;
  academicYear: number;
  semester: 1 | 2;
  asOf: string;
  serviceDays: number[];
  fit: "contain" | "cover";
  applicants: MealApplicant[];
  days: Record<string, MealDay>;
};
export function newMealState(month: string): MealState {
  return {
    version: 1,
    month,
    academicYear: Number(month.slice(0, 4)),
    semester: Number(month.slice(5)) < 7 ? 1 : 2,
    asOf: month + "-01",
    serviceDays: [1, 2, 3, 4],
    fit: "contain",
    applicants: [],
    days: {},
  };
}
export const emptyMealDay = (): MealDay => ({
  closed: false,
  note: "",
  photos: [],
  menuImage: "",
  menuText: "",
  menuMode: "photo",
});
export function mealWeeks(month: string, weekdays: number[]) {
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    !weekdays.length ||
    weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 5) ||
    new Set(weekdays).size !== weekdays.length
  )
    throw Error("월과 운영 요일을 확인하세요.");
  const [y, m] = month.split("-").map(Number),
    first = new Date(Date.UTC(y, m - 1, 1)),
    last = new Date(Date.UTC(y, m, 0));
  const start = new Date(first);
  start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const weeks: string[][] = [];
  for (let offset = 0; offset < 42; offset += 7) {
    const row = weekdays.map((day) => {
      const d = new Date(start);
      d.setUTCDate(start.getUTCDate() + offset + day - 1);
      return d.getUTCMonth() === m - 1 ? d.toISOString().slice(0, 10) : "";
    });
    if (row.some(Boolean)) weeks.push(row);
    if (new Date(start.getTime() + (offset + 7) * 86400000) > last) break;
  }
  return weeks;
}
export function mealTotals(rows: MealApplicant[]) {
  return [0, 1, 2, 3, 4].map((i) => rows.filter((r) => r.days[i]).length);
}
export function parseMealState(v: unknown): MealState {
  const s = v as MealState;
  if (
    !s ||
    s.version !== 1 ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(s.month) ||
    !Number.isInteger(s.academicYear) ||
    s.academicYear < 2000 ||
    s.academicYear > 2200 ||
    ![1, 2].includes(s.semester) ||
    !/^\d{4}-\d\d-\d\d$/.test(s.asOf) ||
    !["contain", "cover"].includes(s.fit) ||
    !Array.isArray(s.applicants) ||
    s.applicants.length > 1000 ||
    !s.days ||
    typeof s.days !== "object" ||
    Array.isArray(s.days)
  )
    throw Error("급간식 보관 형식을 확인하세요.");
  mealWeeks(s.month, s.serviceDays);
  const ids = new Set<string>();
  for (const r of s.applicants) {
    if (
      !r.id ||
      ids.has(r.id) ||
      typeof r.name !== "string" ||
      r.name.length > 80 ||
      !["existing", "new", "unconfirmed"].includes(r.group) ||
      !["yes", "no", "unconfirmed"].includes(r.consent) ||
      !Array.isArray(r.days) ||
      r.days.length !== 5 ||
      r.days.some((d) => typeof d !== "boolean") ||
      typeof r.note !== "string" ||
      r.note.length > 40
    )
      throw Error("신청 현황의 이름·요일·비고를 확인하세요.");
    ids.add(r.id);
  }
  for (const [date, d] of Object.entries(s.days)) {
    if (
      !date.startsWith(s.month + "-") ||
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      new Date(date + "T12:00:00Z").toISOString().slice(0, 10) !== date ||
      typeof d.closed !== "boolean" ||
      typeof d.note !== "string" ||
      d.note.length > 80 ||
      !Array.isArray(d.photos) ||
      d.photos.length > 2 ||
      d.photos.some((id) => typeof id !== "string") ||
      typeof d.menuImage !== "string" ||
      typeof d.menuText !== "string" ||
      d.menuText.length > 220 ||
      !["photo", "text", "both"].includes(d.menuMode)
    )
      throw Error("날짜별 사진·식단 내용을 확인하세요.");
  }
  return structuredClone(s);
}
