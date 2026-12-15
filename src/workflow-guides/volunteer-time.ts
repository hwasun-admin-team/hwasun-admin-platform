/** Temporary arithmetic only. Do not return person codes, activity dates or raw fields to an output. */
export type TimeLine =
  | { line: number; kind: "included"; minutes: number }
  | { line: number; kind: "held" | "excluded"; reason: string };
export type TimeReview = { rows: TimeLine[]; included: number; held: number; excluded: number; minutes: number | null };
type Slot = { start: number; end: number; row: number };

function clock(value: string) {
  const fields = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);
  return fields ? Number(fields[1]) * 60 + Number(fields[2]) : null;
}

function realDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function checkLine(text: string, line: number, today: string, groups: Map<string, Slot[]>): TimeLine {
  const hold = (reason: string): TimeLine => ({ line, kind: "held", reason });
  const cells = text.split("\t").map(text => text.trim());
  if (cells.length !== 6) return hold("임시 코드부터 제외 시간까지 여섯 칸을 확인하세요.");
  const [code, day, state, from, to, rest] = cells;
  if (!/^[a-z]{1,6}-?\d{1,6}$/i.test(code)) return hold("이름 대신 A01 같은 임시 코드를 사용하세요.");
  if (!realDay(day)) return hold("활동일을 연-월-일로 확인하세요.");
  if (state === "예정" || state === "취소") return { kind: "excluded", line, reason: state };
  if (state === "보류") return hold("현장 확인 보류");
  if (state !== "확인") return hold("확인, 예정, 보류, 취소 중 어느 상태인지 확인하세요.");
  if (day > today) return hold("아직 지나지 않은 활동일입니다.");
  const start = clock(from), end = clock(to);
  if (start === null || end === null) return hold("시작과 종료 시각을 시:분으로 확인하세요.");
  if (end <= start) return hold("같은 날의 시작과 종료 순서를 확인하세요.");
  // A missing break does not disprove a collision with another checked activity.
  const key = code.toUpperCase() + "/" + day;
  const slots = groups.get(key) ?? [];
  slots.push({ start, end, row: line - 1 });
  groups.set(key, slots);
  if (!/^\d{1,4}$/.test(rest) || Number(rest) >= end - start)
    return hold("제외 시간을 분으로 확인하세요. 휴게가 없으면 0을 적으세요.");
  return { kind: "included", line, minutes: end - start - Number(rest) };
}

/** Compare one pasted C:H block. Each nonblank line has exactly one result.
 * Intervals are half-open. Sorting is exclusively for overlap detection. */
export function reviewVolunteerTime(value: string, today: string): TimeReview | null {
  if (!value.trim()) return null;
  const lines = value.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  if (lines.length > 1000 || value.length > 100000 || !realDay(today)) return null;
  const groups = new Map<string, Slot[]>();
  const byLine = lines.map((text, index) => text.trim() ? checkLine(text, index + 1, today, groups) : null);
  for (const slots of groups.values()) {
    slots.sort((a, b) => a.start - b.start || b.end - a.end);
    let latest: Slot | undefined;
    for (const slot of slots) {
      if (latest && slot.start < latest.end) {
        for (const [id, other] of [[slot.row, latest.row], [latest.row, slot.row]]) {
          if (byLine[id]?.kind === "included")
            byLine[id] = { line: id + 1, kind: "held", reason: `${other + 1}번째 줄과 시간이 겹칩니다.` };
        }
      }
      if (!latest || slot.end > latest.end) latest = slot;
    }
  }
  const rows = byLine.filter((row): row is TimeLine => row !== null);
  const totals: TimeReview = { rows, included: 0, held: 0, excluded: 0, minutes: null };
  for (const row of rows) {
    totals[row.kind]++;
    if (row.kind === "included") totals.minutes = (totals.minutes ?? 0) + row.minutes;
  }
  return totals;
}

export function timeSummary(review: TimeReview) {
  const sum = review.minutes === null ? "합산할 시간 없음"
    : `합산 ${review.included}줄 ${review.minutes.toLocaleString("ko-KR")}분`;
  return `${sum} · ${review.held}줄 보류 · ${review.excluded}줄 제외`;
}
