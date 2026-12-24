import type { InstitutionEvent } from "./institution-calendar-data";

const dayMilliseconds = 86_400_000;

// 대한민국 월력요항 및 후속 공휴일 지정. 연간 자료는 발표 후 검증한 연도만 추가한다.
// https://astro.kasi.re.kr/life/post/calendarData?year=2026
// 2025 임시공휴일 https://www.korea.kr/news/policyNewsView.do?newsId=156670159
// https://www.korea.kr/news/policyNewsView.do?newsId=148941443
// 2026 노동절·제헌절 https://www.law.go.kr/lsInfoP.do?lsiSeq=285779
// 2027 https://www.kasa.go.kr/prog/plcyBrf/brief/kor/sub01_01_04/view.do?plcyBrfNo=431
const fixed: Readonly<Record<string, string>> = {
  "01-01": "신정", "03-01": "삼일절", "05-05": "어린이날", "06-06": "현충일",
  "08-15": "광복절", "10-03": "개천절", "10-09": "한글날", "12-25": "성탄절",
};
const fixedFrom2026: Readonly<Record<string, string>> = { ...fixed, "05-01": "노동절", "07-17": "제헌절" };
const annual: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "2025": {
    "01-27": "임시공휴일", "01-28": "설 연휴", "01-29": "설날", "01-30": "설 연휴",
    "03-03": "삼일절 대체공휴일", "05-05": "부처님오신날", "05-06": "어린이날·부처님오신날 대체공휴일",
    "06-03": "대통령선거일 임시공휴일", "10-05": "추석 연휴", "10-06": "추석", "10-07": "추석 연휴",
    "10-08": "추석 대체공휴일",
  },
  "2026": {
    "02-16": "설 연휴", "02-17": "설날", "02-18": "설 연휴", "03-02": "삼일절 대체공휴일",
    "05-24": "부처님오신날", "05-25": "부처님오신날 대체공휴일", "06-03": "전국동시지방선거일",
    "08-17": "광복절 대체공휴일", "09-24": "추석 연휴", "09-25": "추석", "09-26": "추석 연휴",
    "10-05": "개천절 대체공휴일",
  },
  "2027": {
    "02-06": "설 연휴", "02-07": "설날", "02-08": "설 연휴", "02-09": "설날 대체공휴일",
    "05-03": "노동절 대체공휴일", "05-13": "부처님오신날", "07-19": "제헌절 대체공휴일",
    "08-16": "광복절 대체공휴일", "09-14": "추석 연휴", "09-15": "추석", "09-16": "추석 연휴",
    "10-04": "개천절 대체공휴일", "10-11": "한글날 대체공휴일", "12-27": "성탄절 대체공휴일",
  },
};

// A single authenticated calendar response owns this snapshot. Never share
// corrections across institutions or persist them in browser settings.
export type HolidayData = {
  years: {
    year: number;
    days: Record<string, string[]>;
    checkedAt: string | null;
    updatedAt: string | null;
    status: "ok" | "failed" | "pending";
    provider: string;
  }[];
  overrides: { date: string; title: string | null; revision: number; active: boolean }[];
};

export function holidayOverride(iso: string, data?: HolidayData) {
  return data?.overrides.find(o => o.active && o.date === iso);
}

function publicYear(iso: string, data?: HolidayData) {
  return data?.years.find(y => y.year === Number(iso.slice(0, 4)) && y.updatedAt);
}

export function hasHolidayYear(iso: string, data?: HolidayData): boolean {
  return !!publicYear(iso, data) || Object.hasOwn(annual, iso.slice(0, 4));
}

function builtInHoliday(iso: string): string {
  const year = iso.slice(0, 4);
  const key = iso.slice(5);
  const regular = (year >= "2026" ? fixedFrom2026 : fixed)[key];
  const special = annual[year]?.[key];
  return regular && special ? regular + " · " + special : regular || special || "";
}

// Match whole holiday names only. These aliases never apply to tasks, classes,
// leave, events, or a different date. A substitute is distinct from the day itself.
const holidayAliases = new Map([
  ["크리스마스", "성탄절"], ["기독탄신일", "성탄절"], ["성탄일", "성탄절"], ["christmas", "성탄절"],
  ["성탄절(크리스마스)", "성탄절"], ["크리스마스(성탄절)", "성탄절"], ["성탄절(기독탄신일)", "성탄절"],
  ["새해(신정)", "신정"], ["신정(새해)", "신정"], ["새해첫날", "신정"], ["1월1일", "신정"],
  ["3·1절", "삼일절"], ["3.1절", "삼일절"], ["3ㆍ1절", "삼일절"],
  ["석가탄신일", "부처님오신날"], ["근로자의날", "노동절"],
  ["설날연휴", "설날"], ["설연휴", "설날"], ["추석연휴", "추석"],
  ["임시휴일", "임시공휴일"], ["대체휴일", "대체공휴일"],
]);

function holidayToken(title: string, year: string): string {
  const token = title.normalize("NFKC").toLowerCase().replace(/\s+/gu, "").replace(/\((?:공휴일|휴일|휴무)\)$/u, "");
  if (token === year + "지방선거" || /^(?:전국동시)?지방선거일?$/.test(token)) return "지방선거일";
  const substitute = token.match(/^(.+?)대체(?:공)?휴일$/) ?? token.match(/^대체(?:공)?휴일\((.+)\)$/);
  if (substitute) return (holidayAliases.get(substitute[1]) ?? substitute[1]) + "대체공휴일";
  return holidayAliases.get(token) ?? token;
}

// Retain the reviewed wording for known aliases. Public data can return
// 기독탄신일 and 대체공휴일(기독탄신일) for the same two dates across years.
function publicTitle(iso: string, title: string) {
  const year = iso.slice(0, 4);
  const standard = title.replace(/^대체공휴일\s*\((.+)\)$/u, "$1 대체공휴일")
    .replace(/기독탄신일/gu, "성탄절").replace(/석가탄신일/gu, "부처님오신날")
    .replace(/^1월\s*1일$/u, "신정").replace(/^전국동시지방선거$/u, "전국동시지방선거일");
  const token = holidayToken(standard, year);
  return builtInHoliday(iso).split(" · ").find(name => holidayToken(name, year) === token) || standard;
}

export function nationalHoliday(iso: string, data?: HolidayData): string {
  // A disabled override is a reset, while an active null is an explicit removal.
  const override = holidayOverride(iso, data);
  if (override) return override.title ?? "";
  const year = publicYear(iso, data);
  if (!year) return builtInHoliday(iso);
  const titles = year.days[iso] ?? [];
  return [...new Set(titles.map(name => publicTitle(iso, name)))].join(" · ");
}

export function holidayKey(iso: string, title: string, data?: HolidayData): string {
  const key = holidayToken(title, iso.slice(0, 4));
  if (key === "대체공휴일") {
    const official = nationalHoliday(iso, data);
    if (official.endsWith("대체공휴일")) return holidayToken(official, iso.slice(0, 4));
  }
  return key;
}

// On a rare double holiday a single imported row may name both days.
// Require an exact match of the full set. Never split ordinary event names.
export function holidayKeysForDay(iso: string, title: string, data?: HolidayData): string[] {
  const official = nationalHoliday(iso, data);
  if (official.includes(" · ")) {
    const expected = official.split(" · ").map(name => holidayKey(iso, name, data));
    const given = title.split(/[·,/+]/u).map(name => holidayKey(iso, name, data));
    if (given.length === expected.length && expected.every(key => given.includes(key))) return expected;
  }
  return [holidayKey(iso, title, data)];
}

export function matchesNationalHoliday(iso: string, title: string, data?: HolidayData): boolean {
  const national = nationalHoliday(iso, data);
  if (!national || !title.trim()) return false;
  const official = national.split(" · ").map(name => holidayKey(iso, name, data));
  return holidayKeysForDay(iso, title, data).every(key => official.includes(key));
}

// One notice for both registration forms. A same-name event could still be
// a separate duty, so help the user choose a category without changing it.
export function calendarEntryHint(start: string, end: string, title: string, holiday: boolean, shared: boolean, data?: HolidayData) {
  const sameDay = !!start && start === end && matchesNationalHoliday(start, title, data);
  if (!holiday) return sameDay
    ? "전국 공휴일과 이름이 같습니다. 별도 일정은 그대로 두고, 휴일만 기록하려면 구분에서 공휴일을 선택하세요."
    : "";
  if (!shared) return sameDay
    ? "같은 공휴일은 한 번만 표시합니다. 초안은 업무일 계산에 영향을 주지 않습니다."
    : "초안은 업무일 계산에 영향을 주지 않습니다.";
  if (start !== end) return "기간 전체가 교육원 휴일로 반영됩니다. 같은 공휴일은 한 번만 표시합니다.";
  return sameDay
    ? "이미 전국 공휴일입니다. 같은 휴일은 한 번만 표시합니다. 별도 행사라면 ‘행사’를 선택하세요."
    : "교육원 휴일로 확정하면 업무일 계산에 반영됩니다. 기존 업무 날짜는 유지됩니다.";
}

export type InstitutionHolidays = {
  start: string;
  end: string;
  days: ReadonlyMap<string, ReadonlySet<string>>;
  holidayData?: HolidayData;
};

// Keep published holidays independent of the optional academic overlay. The scope
// and revision are validated by readCalendar. Bound multi-day expansion to the read.
export function institutionHolidays(events: readonly InstitutionEvent[], start: string, end: string, holidayData?: HolidayData): InstitutionHolidays {
  const grouped = new Map<string, Map<string, string>>();
  for (const event of events) {
    if (event.source !== "academic" || event.kind !== "holiday" || event.revision < 1) continue;
    const title = event.title.trim() || "기관 휴일";
    const last = Date.parse(event.end < end ? event.end : end);
    for (let t = Date.parse(event.start > start ? event.start : start); t <= last; t += dayMilliseconds) {
      const date = new Date(t).toISOString().slice(0, 10);
      const names = grouped.get(date) ?? new Map<string, string>();
      const key = holidayKey(date, title, holidayData);
      if (!names.has(key)) names.set(key, title);
      grouped.set(date, names);
    }
  }
  const days = new Map<string, ReadonlySet<string>>();
  for (const [date, names] of grouped) days.set(date, new Set(names.values()));
  return { start, end, days, holidayData };
}

export function holidayName(iso: string, institution?: InstitutionHolidays, includeSource = false): string {
  const data = institution?.holidayData;
  const national = nationalHoliday(iso, data);
  const official = national && includeSource
    ? (holidayOverride(iso, data) ? "공휴일(관리자 정정) · " : "공휴일 · ") + national : national;
  const extra = institution?.days.get(iso);
  if (!extra?.size) return official;
  const titles = [...extra].filter(name => name !== national && !matchesNationalHoliday(iso, name, data));
  if (!titles.length) return official;
  const confirmed = (includeSource ? "기관 확정 휴일 · " : "") + titles.join(" · ");
  return [official, confirmed].filter(Boolean).join(includeSource ? " / " : " · ");
}

export function dutyHolidayNotice(start?: string | null, due?: string | null, institution?: InstitutionHolidays): string {
  const first = start && start !== due ? holidayName(start, institution) : "";
  const last = due ? holidayName(due, institution) : "";
  return [first && "시작일은 휴일입니다 · " + first, last && "마감일은 휴일입니다 · " + last].filter(Boolean).join(" / ");
}

export function holidayCaption(name: string): string {
  if (name.includes("대체공휴일")) return "대체공휴일";
  if (name.includes("임시공휴일")) return "임시공휴일";
  if (name === "전국동시지방선거일") return "지방선거일";
  if (name.includes(" · ")) {
    const first = name.split(" · ")[0];
    return first.length <= 4 ? first + " 외" : "공휴일";
  }
  return name.length <= 6 ? name : "기관 휴일";
}

export function remainingKoreanBusinessDays(today: string, dueOn: string, institution?: InstitutionHolidays): number | null {
  if (dueOn <= today) return 0;
  const end = Date.parse(dueOn);
  const start = Date.parse(today) + dayMilliseconds;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;

  let remaining = 0;
  for (let day = start; day <= end; day += dayMilliseconds) {
    const date = new Date(day);
    const iso = date.toISOString().slice(0, 10);
    if (!hasHolidayYear(iso, institution?.holidayData)) return null;
    const weekday = date.getUTCDay();
    if (weekday >= 1 && weekday <= 5 && !nationalHoliday(iso, institution?.holidayData) && !institution?.days.has(iso)) remaining++;
  }
  return remaining;
}
