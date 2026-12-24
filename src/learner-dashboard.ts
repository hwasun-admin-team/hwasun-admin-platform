import type { PeopleField, PersonRecord } from "./people-types";
import { escapeText as esc } from "./practical-workspace";
const colors = [
  "#23836d",
  "#5279b8",
  "#ae6b9b",
  "#d48c34",
  "#7d9149",
  "#548e9d",
  "#986c50",
  "#87948e",
];
export function learnerDisability(
  person: PersonRecord,
  fields: PeopleField[],
): string {
  return [
    ...new Set(
      fields
        .filter(
          (f) =>
            f.data.kind === "learner" &&
            /장애.*(?:유형|종류)|disability[ _-]?type/i.test(f.data.label),
        )
        .map((f) => person.data.extraValues[f.id])
        .filter((v): v is string => typeof v === "string" && !!v.trim())
        .map((v) => v.trim()),
    ),
  ].join(" · ");
}
export function learnerStats(rows: PersonRecord[], fields: PeopleField[]) {
  const counts = new Map<string, number>();
  for (const p of rows) {
    const key = learnerDisability(p, fields) || "미입력";
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return {
    total: rows.length,
    active: rows.filter((p) => p.data.status === "active").length,
    inactive: rows.filter((p) => p.data.status === "inactive").length,
    disabilities: [...counts]
      .sort(
        ([a], [b]) =>
          Number(a === "미입력") - Number(b === "미입력") ||
          a.localeCompare(b, "ko"),
      )
      .map(([label, count]) => ({
        label,
        count,
        percent: rows.length ? (count / rows.length) * 100 : 0,
      })),
  };
}
export function learnerDashboard(
  all: PersonRecord[],
  visible: PersonRecord[],
  fields: PeopleField[],
): string {
  const stats = learnerStats(all, fields),
    filtered = learnerStats(visible, fields);
  let angle = 0;
  const slices = filtered.disabilities.map((d, i) => {
    const start = angle;
    angle += d.percent * 3.6;
    return `${colors[i % colors.length]} ${start}deg ${angle}deg`;
  });
  return `<section class="pw-dashboard" aria-label="교육생 명부 통계"><div class="pw-summary">${[
    ["전체 등록", stats.total],
    ["재원생", stats.active],
    ["휴원생", stats.inactive],
  ]
    .map(
      ([label, count]) =>
        `<div><span>${label}</span><strong>${count}<small>명</small></strong></div>`,
    )
    .join(
      "",
    )}</div><h3>장애유형별 인원·비율</h3><div class="pw-disability-chart"><div class="pw-disability-pie" role="img" aria-label="${esc(filtered.disabilities.map((d) => `${d.label} ${d.count}명 ${d.percent.toFixed(1)}%`).join(", ") || "조회 결과 없음")}" style="background:${slices.length ? `conic-gradient(${slices.join(",")})` : "#e3e8e6"}"></div><ul>${filtered.disabilities.map((d, i) => `<li><i style="background:${colors[i % colors.length]}"></i><span>${esc(d.label)}</span><strong>${d.count}명</strong><span>${d.percent.toFixed(1)}%</span></li>`).join("") || "<li>조건에 맞는 교육생이 없습니다.</li>"}</ul></div><p class="pw-help">상단 인원은 현재 프로젝트의 삭제함을 제외한 전체 명부 기준입니다. 원형 그래프는 검색·상태·장애유형 조건에 맞는 ${filtered.total}명 기준이며 미입력을 포함합니다. 복수 유형이 저장된 경우 해당 조합으로 한 번만 집계합니다.</p></section>`;
}
