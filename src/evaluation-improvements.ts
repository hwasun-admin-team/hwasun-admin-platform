import type { EvaluationData } from "./evaluation-results";
import { educationProgramTitle } from "./education-order";

export const improvementCategories = [
  {
    title: "보조인력",
    suggestion: "개별 실습 및 학습 진도 지원을 위한 보조강사 배치",
  },
  {
    title: "장애 특성 반영",
    suggestion: "보조공학기기, 실시간 자막, 개별 난이도 조정",
  },
  { title: "교육환경", suggestion: "강의 공간, 책상, 교구 및 실습기기 개선" },
  {
    title: "교수학습 방법",
    suggestion: "수준별 지도, 흥미 유발 및 학습자료 개선",
  },
  { title: "교육생 배치", suggestion: "교육생의 학습 수준을 고려한 수강 배치" },
];
export function environmentSelections(value: string): string[] {
  const selections: string[] = [];
  let depth = 0,
    cell = "";
  for (const c of value) {
    if ("([（［".includes(c)) depth++;
    if (")]）］".includes(c)) depth = Math.max(0, depth - 1);
    if ((c === "," || c === ";" || c === "\n") && depth === 0) {
      if (cell.trim()) selections.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  if (cell.trim()) selections.push(cell.trim());
  return [...new Set(selections)];
}
export const isNoImprovement = (v: string) =>
  /^(없음|해당\s*없음|개선\s*필요\s*없음|필요\s*없음|개선이\s*필요한\s*사항\s*없음)$/.test(
    v.trim(),
  );
function suggestedCategory(option: string) {
  if (/안전관리\s*및\s*교육생\s*이동[·ㆍ\s]*활동\s*환경\s*개선/.test(option))
    return "보조인력";
  if (/교육생\s*인원\s*및\s*강의실\s*배치\s*조정/.test(option))
    return "교육생 배치";
  if (
    /교육\s*기자재\s*및\s*수업매체\s*보완|교재\s*및\s*교육활동\s*재료\s*지원\s*확대/.test(
      option,
    )
  )
    return "교육환경";
  if (/수업시간\s*및\s*교육과정\s*운영\s*조정/.test(option))
    return "교수학습 방법";
  if (/보조\s*(인력|강사)|지원\s*인력/.test(option)) return "보조인력";
  if (/보조공학|자막|장애\s*특성|개별\s*난이도/.test(option))
    return "장애 특성 반영";
  if (/교육생\s*배치|수강\s*배치/.test(option)) return "교육생 배치";
  if (/교수|수준별|흥미|학습자료|지도\s*방법/.test(option))
    return "교수학습 방법";
  if (/공간|책상|교구|실습기기|교육환경/.test(option)) return "교육환경";
  return "분류 확인";
}
export function environmentSummary(
  data: EvaluationData | null,
  overrides: ReadonlyMap<string, string> = new Map(),
) {
  const index = data?.headers.findIndex((h) => /^11\s*\./.test(h.trim())) ?? -1;
  const responses =
    index >= 0
      ? (data?.rows || []).map((r) => ({
          course: educationProgramTitle(r[1]),
          options: environmentSelections(r[index] || ""),
        }))
      : [];
  const answered = responses.filter((r) => r.options.length);
  const options = [...new Set(answered.flatMap((r) => r.options))]
    .sort((a, b) => a.localeCompare(b, "ko"))
    .map((label) => {
      const matches = answered.filter((r) => r.options.includes(label));
      return {
        label,
        count: matches.length,
        percent: (matches.length / answered.length) * 100,
        category: isNoImprovement(label)
          ? "개선 없음"
          : overrides.get(label) || suggestedCategory(label),
        courses: [...new Set(matches.map((r) => r.course))].sort((a, b) =>
          a.localeCompare(b, "ko"),
        ),
      };
    })
    .sort(
      (a, b) =>
        Number(isNoImprovement(a.label)) - Number(isNoImprovement(b.label)) ||
        b.count - a.count ||
        a.label.localeCompare(b.label, "ko"),
    );
  const groups = [
    ...improvementCategories.map((c) => c.title),
    "분류 확인",
  ].map((category) => {
    const items = options.filter((o) => o.category === category);
    const matches = answered.filter((r) =>
      r.options.some((o) => items.some((item) => item.label === o)),
    );
    return {
      category,
      items,
      count: matches.length,
      percent: answered.length
        ? (matches.length / answered.length) * 100
        : null,
      courses: [...new Set(matches.map((r) => r.course))].sort((a, b) =>
        a.localeCompare(b, "ko"),
      ),
    };
  });
  return {
    answered: answered.length,
    blank: responses.length - answered.length,
    options,
    groups,
  };
}
