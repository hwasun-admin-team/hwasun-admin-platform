import {
  monitoringRank,
  monitoringRanks,
  normalizeMonitoringRank,
} from "./evaluation-ranks";
import { educationProgramTitle } from "./education-order";
import { evaluationSummary, type EvaluationData } from "./evaluation-results";
export type CourseScore = {
  key: string;
  title: string;
  responses: number;
  satisfaction: number | null;
  questions: (number | null)[];
  members: (number | null)[];
  monitoring: number | null;
  total: number | null;
  issue: string;
};
export function evaluationCourseScores(
  satisfaction: EvaluationData | null,
  monitoring: EvaluationData | null,
  sourceRanks: readonly string[] = monitoringRanks(monitoring),
) {
  const ranks = [...new Set(sourceRanks.map(normalizeMonitoringRank))];
  const key = (v: string) =>
    educationProgramTitle(v).normalize("NFC").replace(/\s/g, "");
  const titles = new Map<string, string>();
  for (const data of [satisfaction, monitoring])
    for (const r of data?.rows || [])
      titles.set(key(r[1]), educationProgramTitle(r[1]));
  const rows: CourseScore[] = [...titles].map(([id, title]) => {
    const s = satisfaction
      ? evaluationSummary({
          ...satisfaction,
          rows: satisfaction.rows.filter((r) => key(r[1]) === id),
        })
      : null;
    const sat =
      s && s.complete === s.responses && s.responses > 0 && s.totalMean !== null
        ? s.totalMean / 6
        : null;
    const mr = monitoring?.rows.filter((r) => key(r[1]) === id) || [];
    const members = ranks.map((rank) => {
      const matches = mr.filter((r) => monitoringRank(monitoring!, r) === rank);
      if (!monitoring || matches.length !== 1) return null;
      const sum = evaluationSummary({ ...monitoring, rows: matches });
      return sum.complete === 1 ? sum.totalMean : null;
    });
    const monitored =
      ranks.length > 0 &&
      members.every((n) => n !== null) &&
      mr.length === ranks.length
        ? (members as number[]).reduce((a, b) => a + b, 0) / ranks.length
        : null;
    return {
      key: id,
      title,
      responses: s?.responses || 0,
      satisfaction: sat,
      questions: s?.questions.map((q) => q.mean) || [],
      members,
      monitoring: monitored,
      total:
        sat !== null && monitored !== null ? sat * 10 + monitored / 2 : null,
      issue: !ranks.length
        ? "파일 직급 확인 필요"
        : mr.length !== ranks.length || members.some((n) => n === null)
          ? "직급 누락·중복·점수 확인"
          : sat === null
            ? "만족도 점수 확인"
            : "",
    };
  });
  return rows.sort(
    (a, b) =>
      (b.total ?? -1) - (a.total ?? -1) || a.title.localeCompare(b.title, "ko"),
  );
}
