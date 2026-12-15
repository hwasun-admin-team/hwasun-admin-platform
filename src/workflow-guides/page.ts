import { findScreen } from "../administration-catalog";
import { availableShortcuts } from "../administration-screen";
import { escapePageText as esc } from "../role-page-groups";
import { workflowEntry } from "../workflow-entry";
import { workflowGuides } from "./index";
import { performanceCard } from "./performance";
export { bindPerformance } from "./performance";

export function guideContent(id: string, mayOpen: (page: string) => boolean, showAttendance = false) {
  const screen = findScreen(id);
  const guide = workflowGuides[id];
  if (!screen || !guide || screen.id !== id) throw Error("업무 안내를 찾을 수 없습니다.");
  const destinations = new Map<string, string>();
  for (const [otherId, label] of guide.related) {
    const target = findScreen(otherId);
    if (target && target.id === otherId && target.id !== id && mayOpen(target.page))
      destinations.set(target.page, label);
  }
  const actions = [...destinations].map(([page, label]) =>
    `<button type="button" class="admin-button" data-go="${esc(page)}"${id === "DEV-04" && page === "작업 보드" ? " data-completed-handoff" : ""}>${esc(label)}</button>`).join("");
  const related = actions ? `<div class="workflow-related" role="group" aria-label="관련 업무 열기">${actions}</div>` : "";
  const daily = id === "EVAL-01" && showAttendance;
  const context = `${daily ? performanceCard() : ""}<div class="workflow-context">
    <p><strong>작성 시점</strong> ${esc(guide.sheet.when)} · ${daily ? "기간별 실적과 이수 판정은 아래 기준으로 따로 검토합니다." : "이 화면에서는 작성 안내와 빈 양식만 제공합니다."}</p>
    ${related}</div>`;
  return workflowEntry(screen, guide.plan, context) +
    availableShortcuts(screen, page => !destinations.has(page) && mayOpen(page));
}
