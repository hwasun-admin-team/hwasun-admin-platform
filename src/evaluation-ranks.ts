import type { EvaluationData } from "./evaluation-results";
export const normalizeMonitoringRank = (rank: string) =>
  rank.trim() === "원장" ? "교육원장" : rank.trim();

/** Only explicit source titles are used; names never identify staff accounts. */
export function monitoringRank(
  data: EvaluationData,
  row: string[],
): string | null {
  const column = data.headers.findIndex((h) =>
    /^(직급|직위|직책)$/.test(h.trim()),
  );
  if (column >= 0) return normalizeMonitoringRank(row[column] || "") || null;
  const value = (row[6] || "").trim();
  const ranks = [
    "교육원장",
    "부원장",
    "교육팀장",
    "행정팀장",
    "평생교육사",
    "사회복지사",
    "교육팀 팀장",
    "행정팀 팀장",
    "팀장",
    "원장",
    "교사",
    "강사",
  ];
  // Longer titles first: 부원장 must never be recognized as 원장.
  for (const rank of ranks) {
    const escaped = rank.replace(/\s+/g, "\\s*");
    if (
      new RegExp(
        `^(?:\\(${escaped}\\)|\\[${escaped}\\]|${escaped}(?=$|[\\s:：/·(]))`,
      ).test(value)
    )
      return normalizeMonitoringRank(rank.replace(/\s+/g, ""));
    if (new RegExp(`(?:\\(${escaped}\\)|\\[${escaped}\\])$`).test(value))
      return normalizeMonitoringRank(rank.replace(/\s+/g, ""));
  }
  return null;
}

export function monitoringRanks(data: EvaluationData | null): string[] {
  return [
    ...new Set(
      data?.rows
        .map((r) => monitoringRank(data, r))
        .filter((r): r is string => !!r) || [],
    ),
  ].sort((a, b) => a.localeCompare(b, "ko"));
}
