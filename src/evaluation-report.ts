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
  committee: readonly string[],
) {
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
    const members = committee.map((name) => {
      const matches = mr.filter((r) => r[6] === name);
      if (!monitoring || matches.length !== 1) return null;
      const sum = evaluationSummary({ ...monitoring, rows: matches });
      return sum.complete === 1 ? sum.totalMean : null;
    });
    const monitored =
      committee.length === 3 &&
      members.every((n) => n !== null) &&
      mr.length === 3
        ? (members as number[]).reduce((a, b) => a + b, 0) / 3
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
      issue:
        committee.length !== 3
          ? "위원 3명 대조 필요"
          : mr.length !== 3 || members.some((n) => n === null)
            ? "위원 누락·중복·점수 확인"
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
