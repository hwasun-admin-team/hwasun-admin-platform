export const leaveKinds = {
  annual: "연차(1일)",
  half: "반차(0.5일)",
  quarter: "반반차(0.25일)",
  hourly: "시차(1시간, 0.125일)",
  sick: "병가(진단서 제출)",
  family: "경조휴가",
  other: "기타(사유: )",
} as const;
export type LeaveKind = keyof typeof leaveKinds;
export type Profile = {
  userId: string;
  name: string;
  department: string;
  position: string;
  hireDate: string;
  phone: string;
  revision: number;
};
export type DirectoryPerson = Pick<
  Profile,
  "userId" | "name" | "department" | "position"
>;
export type Grant = { userId: string; year: number; days: number };
export type Leave = {
  id: string;
  userId: string;
  profile: Profile;
  kind: LeaveKind;
  otherReason: string;
  start: string;
  end: string;
  days: number;
  charge: number;
  status: "submitted" | "approved" | "rejected";
  createdDate: string;
  revision: number;
  reviewNote: string;
};
export type TripPerson = DirectoryPerson & { eligible: boolean };
export type Trip = {
  id: string;
  userId: string;
  people: TripPerson[];
  content: string;
  destination: string;
  start: string;
  end: string;
  notes: string;
  createdDate: string;
  attachments: { id: string; name: string; size: number }[];
};
export type HrSnapshot = {
  projectId: string;
  actorId: string;
  hr: boolean;
  admin: boolean;
  coordinator: boolean;
  profiles: Profile[];
  directory: DirectoryPerson[];
  directoryFilters?: { department: string; position: string }[];
  grants: Grant[];
  leaves: Leave[];
  trips: Trip[];
  roles: { userId: string; hr: boolean; admin: boolean }[];
};
export function seoulDate(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    now,
  );
}
export function formatHrDate(value: string): string {
  if (!value) return "";
  const date = new Date(value.slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(date.getTime())) return "";
  return `${value.slice(0, 4)}. ${value.slice(5, 7)}. ${value.slice(8, 10)}. (${"일월화수목금토"[date.getUTCDay()]})${value.length > 10 ? " " + value.slice(11, 16) : ""}`;
}
export function workDays(start: string, end: string): number {
  const a = new Date(start.slice(0, 10) + "T00:00:00Z"),
    b = new Date(end.slice(0, 10) + "T00:00:00Z");
  if (
    !Number.isFinite(+a) ||
    !Number.isFinite(+b) ||
    b < a ||
    +b - +a > 366 * 86400000
  )
    throw new Error("기간은 시작일부터 1년 이내로 선택하세요.");
  let n = 0;
  for (let d = +a; d <= +b; d += 86400000)
    if (![0, 6].includes(new Date(d).getUTCDay())) n++;
  return n;
}
export function leaveDays(start: string, end: string, kind: LeaveKind): number {
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(end) ||
    end <= start ||
    start.slice(0, 4) !== end.slice(0, 4)
  )
    throw new Error("같은 연도의 시작·종료 일시를 확인하세요.");
  const weekdays = workDays(start, end);
  if (["annual", "sick", "family", "other"].includes(kind)) {
    if (!weekdays) throw new Error("평일을 선택하세요.");
    return weekdays;
  }
  if (start.slice(0, 10) !== end.slice(0, 10) || !weekdays)
    throw new Error("시간 단위 휴가는 같은 평일 안에서 선택하세요.");
  const minutes = (v: string) =>
    Number(v.slice(11, 13)) * 60 + Number(v.slice(14, 16));
  const diff = minutes(end) - minutes(start),
    unit = { half: 240, quarter: 120, hourly: 60 }[
      kind as "half" | "quarter" | "hourly"
    ];
  if (diff !== unit)
    throw new Error(`${leaveKinds[kind]}는 ${unit / 60}시간으로 선택하세요.`);
  return diff / 480;
}
export const annualKind = (kind: LeaveKind) =>
  ["annual", "half", "quarter", "hourly"].includes(kind);
export function usedDays(
  leaves: Leave[],
  userId: string,
  year: number,
): number {
  return leaves
    .filter(
      (l) =>
        l.userId === userId &&
        l.status === "approved" &&
        Number(l.start.slice(0, 4)) === year,
    )
    .reduce((a, l) => a + l.charge, 0);
}
export function monthlyUsage(
  leaves: Leave[],
  userId: string,
  year: number,
  draft?: Pick<Leave, "start" | "end" | "charge">,
): number[] {
  const months = Array<number>(12).fill(0);
  const add = (l: Pick<Leave, "start" | "end" | "charge">) => {
    if (!l.charge || Number(l.start.slice(0, 4)) !== year) return;
    if (l.start.slice(0, 10) === l.end.slice(0, 10)) {
      months[Number(l.start.slice(5, 7)) - 1] += l.charge;
      return;
    }
    for (
      let d = +new Date(l.start.slice(0, 10) + "T00:00:00Z");
      d <= +new Date(l.end.slice(0, 10) + "T00:00:00Z");
      d += 86400000
    ) {
      const date = new Date(d);
      if (![0, 6].includes(date.getUTCDay())) months[date.getUTCMonth()]++;
    }
  };
  leaves
    .filter((l) => l.userId === userId && l.status === "approved")
    .forEach(add);
  if (draft) add(draft);
  return months;
}
export const hrEscape = (s: unknown): string =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
