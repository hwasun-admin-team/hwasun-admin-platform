import type { EvaluationData } from "./evaluation-results";
import { escapeText as esc } from "./practical-workspace";
import { isNoImprovement } from "./evaluation-improvements";
export const satisfactionKeywords = [
  "친절도",
  "이해도",
  "진행속도",
  "수업 도움도",
  "참여도",
  "전반적 만족도",
];
const colors = [
  "#197565",
  "#4585b5",
  "#e1a43b",
  "#8667ae",
  "#cf7160",
  "#529c94",
  "#7b8872",
  "#b875a1",
  "#677db3",
  "#a88758",
];
export function responseDistribution(
  data: EvaluationData | null,
  index: number,
) {
  const counts = new Map<string, number>();
  for (const row of data?.rows || []) {
    const label = row[index]?.trim() || "미입력";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) =>
      a.label === "미입력"
        ? 1
        : b.label === "미입력"
          ? -1
          : a.label.localeCompare(b.label, "ko", { numeric: true }),
    );
}
/** SVG keeps the chart visible in print with backgrounds disabled. */
export function evaluationDonut(
  title: string,
  items: { label: string; count: number }[],
  center: string,
  responseBase?: number,
  rankedEnvironment = false,
) {
  const rainbow = [
    "#e53935",
    "#fb8c00",
    "#fdd835",
    "#43a047",
    "#1e88e5",
    "#303f9f",
    "#8e24aa",
    "#212121",
  ];
  if (rankedEnvironment)
    items = [...items].sort(
      (a, b) =>
        Number(isNoImprovement(a.label)) - Number(isNoImprovement(b.label)) ||
        b.count - a.count ||
        a.label.localeCompare(b.label, "ko"),
    );
  const color = (item: { label: string }, i: number) =>
    rankedEnvironment
      ? isNoImprovement(item.label)
        ? "#9e9e9e"
        : rainbow[Math.min(i, rainbow.length - 1)]
      : colors[i % colors.length];
  const total = items.reduce((sum, item) => sum + item.count, 0);
  let offset = 0;
  const slices = items
    .map((item, i) => {
      const share = total ? (item.count / total) * 100 : 0;
      const circle = `<circle cx="50" cy="50" r="36" fill="none" stroke="${color(item, i)}" stroke-width="16" pathLength="100" stroke-dasharray="${share} ${100 - share}" stroke-dashoffset="${-offset}" transform="rotate(-90 50 50)"/>`;
      offset += share;
      return circle;
    })
    .join("");
  return `<section class="ew-chart"><h3>${esc(title)}</h3>${total ? `<div class="ew-chart-body"><svg viewBox="0 0 100 100" role="img" aria-label="${esc(title)} · ${total}건"><circle cx="50" cy="50" r="36" fill="none" stroke="#e4e9e7" stroke-width="16"/>${slices}<text x="50" y="48" text-anchor="middle" font-size="12" fill="#193b46">${total}건</text><text x="50" y="61" text-anchor="middle" font-size="7" fill="#193b46">${esc(center)}</text></svg><ul>${items.map((item, i) => `<li><span class="ew-chart-key" style="background:${color(item, i)}"></span><span>${esc(item.label)}</span><b>${item.count}건 · ${((item.count / (responseBase || total)) * 100).toFixed(1)}%</b></li>`).join("")}</ul></div>` : "<p>가져온 응답 없음</p>"}</section>`;
}
