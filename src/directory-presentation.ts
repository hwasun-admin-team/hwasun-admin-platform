/** Display-only helpers for real directory values. No date or age is inferred. */
export type DirectorySort = "name-asc" | "name-desc" | "age-young" | "age-old" | "status" | "updated-new" | "updated-old" | "imported-new" | "imported-old";
export type DirectorySortable = { id: string; data: { name: string; birthDate?: string | null; status?: string | null }; updatedAt?: string | null; source?: { importedAt?: string | null } | null };
export const directorySortOptions: readonly { value: DirectorySort; label: string }[] = [
  { value: "name-asc", label: "가나다순" }, { value: "name-desc", label: "가나다 역순" },
  { value: "age-young", label: "나이 어린순" }, { value: "age-old", label: "나이 많은순" },
  { value: "status", label: "명부 상태순" }, { value: "updated-new", label: "수정일 최신순" },
  { value: "updated-old", label: "수정일 오래된순" }, { value: "imported-new", label: "원본 반입일 최신순" },
  { value: "imported-old", label: "원본 반입일 오래된순" },
];
export const staffDirectorySortOptions = directorySortOptions.filter(option => option.value !== "age-young" && option.value !== "age-old");
const nameOrder = new Intl.Collator("ko-KR", { numeric: true, sensitivity: "base" });
const civilDate = (value: string | null | undefined): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) && value >= "1900-01-01" && value <= "2200-12-31" && Number.isFinite(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;

export function seoulToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Completed years, using the birthday's month/day in the Seoul civil calendar. */
export function ageOnDate(birthDate: string | null | undefined, today = seoulToday()): number | null {
  if (!civilDate(birthDate) || !civilDate(today) || birthDate > today) return null;
  return Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4)) - (today.slice(5) < birthDate.slice(5) ? 1 : 0);
}

export function directoryAgeLabel(birthDate: string | null | undefined, today = seoulToday()): string {
  if (!birthDate) return "생년월일 미입력";
  const age = ageOnDate(birthDate, today);
  return age === null ? "생년월일 확인 필요" : `만 ${age}세`;
}

const timestamp = (value: string | null | undefined): number | null => {
  if (!value || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !civilDate(value.slice(0, 10))) return null;
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : null;
};
function knownFirst(a: number | null, b: number | null, descending = false): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return descending ? b - a : a - b;
}

export function sortDirectoryRows<T extends DirectorySortable>(rows: readonly T[], order: DirectorySort, today = seoulToday()): T[] {
  return [...rows].sort((a, b) => {
    let result = 0;
    if (order === "name-asc" || order === "name-desc") result = nameOrder.compare(a.data.name.trim(), b.data.name.trim()) * (order === "name-desc" ? -1 : 1);
    else if (order === "age-young" || order === "age-old") result = knownFirst(ageOnDate(a.data.birthDate, today), ageOnDate(b.data.birthDate, today), order === "age-old");
    else if (order === "status") result = (a.data.status === "active" ? 0 : a.data.status === "inactive" ? 1 : 2) - (b.data.status === "active" ? 0 : b.data.status === "inactive" ? 1 : 2);
    else if (order === "updated-new" || order === "updated-old") result = knownFirst(timestamp(a.updatedAt), timestamp(b.updatedAt), order === "updated-new");
    else result = knownFirst(timestamp(a.source?.importedAt), timestamp(b.source?.importedAt), order === "imported-new");
    return result || nameOrder.compare(a.data.name.trim(), b.data.name.trim()) || a.id.localeCompare(b.id);
  });
}
