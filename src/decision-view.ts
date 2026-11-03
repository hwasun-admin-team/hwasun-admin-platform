import type { Decision } from "./model";
const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );
export function decisionView(decisions: Decision[]): string {
  return `<h1>결정사항</h1><p>확정된 방향과 함께 결정할 사안을 기록합니다.</p>${decisions.map((d, index) => `<article class="card" aria-labelledby="decision-title-${index}" data-decision-card="${esc(d.id)}" tabindex="-1"><span class="badge">${d.resolved ? "결정 완료" : "결정 요청"}</span><h2 id="decision-title-${index}">${esc(d.title)}</h2><p>${esc(d.detail)}</p><button aria-label="${esc(d.title)}: ${d.resolved ? "다시 논의하기" : "결정 완료로 표시"}" data-decision="${esc(d.id)}">${d.resolved ? "다시 논의하기" : "결정 완료로 표시"}</button></article>`).join("")}${decisions.length ? "" : "<p>등록된 결정사항이 없습니다.</p>"}`;
}
