import { seoulToday } from "./directory-presentation";

export type UpdateEntry = { date: string; title: string; changes: string[] };
export type UpdateDraft = { date: string; title: string; text: string };
export const blankDraft = (): UpdateDraft => ({ date: seoulToday(), title: "", text: "" });

export function validDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= "2000-01-01" &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function line(value: unknown, limit: number): value is string {
  return typeof value === "string" && !!value && value.trim() === value &&
    !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value) && Array.from(value).length <= limit;
}

function issue(entry: UpdateEntry, today: string): string {
  if (!validDay(entry.date) || entry.date > today) return "2000년 1월 1일부터 오늘까지의 올바른 날짜를 입력해 주세요.";
  if (!line(entry.title, 80)) return "제목은 1~80자로 입력해 주세요.";
  if (!Array.isArray(entry.changes) || !entry.changes.length || entry.changes.length > 10)
    return "변경 사항은 회차마다 1~10개를 한 줄에 하나씩 적어 주세요.";
  if (entry.changes.some(item => !line(item, 240))) return "변경 사항은 한 줄에 1~240자로 입력해 주세요.";
  return "";
}

export function readEntries(value: unknown): UpdateEntry[] {
  if (!Array.isArray(value) || !value.every(item => item && typeof item.date === "string" && !issue(item, "9999-12-31")))
    throw new Error("이력 형식을 확인할 수 없습니다.");
  return value.map(({ date, title, changes }) => ({ date, title, changes })).sort((a,b) => b.date.localeCompare(a.date));
}

export function entryKey({date, title, changes}: UpdateEntry) {
  return JSON.stringify([date, title, changes]);
}

// A plain list uses the form defaults. A dated block carries its own date and title.
export function parseUpdates(draft: UpdateDraft, today = seoulToday()) {
  const lines = draft.text.trim().replace(/^```(?:text|txt|markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .split(/\r?\n/).map(item => item.trim()).filter(Boolean);
  const entries: UpdateEntry[] = [];
  let error = "";
  let dated = false;
  for (const item of lines) {
    const header = /^(?:#{1,3}\s*)?(\d{4}-\d{2}-\d{2})\s*\|\s*(.*)$/.exec(item);
    if (header) {
      if (!dated && entries.length) { error = "날짜별 양식은 첫 줄부터 날짜와 제목을 적어 주세요."; break; }
      dated = true;
      entries.push({ date: header[1], title: header[2].trim(), changes: [] });
    } else if (/^(?:#{1,3}\s*)?\d{4}[-./]\d{1,2}[-./]\d{1,2}(?:\s|\||$)/.test(item)) {
      error = "날짜와 제목은 YYYY-MM-DD | 제목 형식으로 입력해 주세요."; break;
    } else {
      if (!entries.length) entries.push({ date: draft.date, title: draft.title.trim() || "행정망 업데이트", changes: [] });
      entries[entries.length-1].changes.push(item.replace(/^(?:[-*•·]|\d+[.)])(?:\s+|$)/, "").trim());
    }
  }
  if (!error && !entries.length) error = "변경 사항을 한 줄 이상 입력해 주세요.";
  if (!error && entries.length > 31) error = "한 번에 최대 31회차까지 등록할 수 있습니다.";
  const seen = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    if (error) break;
    const key = entryKey(entry);
    const reason = issue(entry, today) || (seen.has(key) ? "같은 이력이 두 번 입력됐습니다." : "");
    if (reason) error = (entries.length > 1 ? (index + 1) + "번째 회차 · " : "") + reason;
    seen.add(key);
  }
  return { entries: error ? [] : readEntries(entries), error, dated };
}

export function updatePrompt(latest?: UpdateEntry) {
  const start = latest ? "마지막 등록일은 " + latest.date + "입니다. 그날 추가된 내용도 확인하고 이미 올린 항목은 제외해 주세요." : "확인 가능한 첫 회차부터 정리해 주세요.";
  return [
    "이번 회차까지의 업데이트 이력을 요약해 줘. 행정망 ‘개발·개선 → 업데이트 이력’에 붙여넣을 초안입니다.",
    start,
    "실제 반영된 변경만 배포 기록과 대조하고, 개인정보·계정·코드·작업 번호 없이 사용자가 할 수 있게 된 일을 쉬운 한국어로 적어 주세요.",
    "회차별 첫 줄은 YYYY-MM-DD | 짧은 제목(80자 이내), 다음 줄부터는 - 변경 사항(각 240자 이내, 가급적 1~3줄, 최대 10줄)입니다.",
    "한국 날짜 기준 최신순으로 회차 사이에 한 줄을 비우고 최대 31회차씩 일반 텍스트로만 출력해 주세요. 기록이 없으면 임의로 만들지 마세요. 업로드는 하지 마세요."
  ].join("\n");
}
