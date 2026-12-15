import { findScreen } from "../administration-catalog";
import { availableShortcuts } from "../administration-screen";
import { escapePageText as esc } from "../role-page-groups";
import { staffDutyPage } from "../staff-duty-access";
import { workflowEntry } from "../workflow-entry";
import { workflowGuides } from "./index";
import { performanceCard } from "./performance";
export { bindPerformance } from "./performance";

type Sources = { showAttendance?: boolean; issuedNumbers?: boolean; templateKeyword?: "시설" | "봉사" };

export function guideContent(id: string, mayOpen: (page: string) => boolean,
  { showAttendance, issuedNumbers, templateKeyword }: Sources = {}) {
  const screen = findScreen(id);
  const guide = workflowGuides[id];
  if (!screen || !guide || screen.id !== id) throw Error("업무 안내를 찾을 수 없습니다.");
  const destinations = new Map<string, string>();
  for (const [otherId, label] of guide.related) {
    const target = findScreen(otherId);
    if (target && target.id === otherId && target.id !== id && mayOpen(target.page))
      destinations.set(target.page, label);
  }
  const purchase = (id === "FIN-03" || id === "FIN-04") && mayOpen(staffDutyPage);
  const queue = purchase ? `<button type="button" class="admin-button" data-go="${esc(staffDutyPage)}" data-purchase-queue>행정팀 구매 확인 열기</button>` : "";
  const numbers = issuedNumbers && (id === "DOC-02" || id === "DOC-04") && mayOpen("기안하기")
    ? '<button type="button" class="admin-button" data-go="기안하기" data-issued-numbers>발급 문서번호 찾기</button>' : "";
  const forms = templateKeyword && (id === "OPS-04" || id === "OPS-05") && mayOpen("문서양식")
    ? `<button type="button" class="admin-button" data-go="문서양식" data-find-template>승인 양식에서 ‘${esc(templateKeyword)}’ 찾기</button>` : "";
  const actions = forms + numbers + queue + [...destinations].map(([page, label]) =>
    `<button type="button" class="admin-button" data-go="${esc(page)}"${id === "DEV-04" && page === "작업 보드" ? " data-completed-handoff" : ""}>${esc(label)}</button>`).join("");
  const related = actions ? `<div class="workflow-related" role="group" aria-label="관련 업무 열기">${actions}</div>` : "";
  const daily = id === "EVAL-01" && showAttendance;
  const context = `${daily ? performanceCard() : ""}<div class="workflow-context">
    ${id === "FIN-02" ? '<div data-budget-review><p role="status">검산 도구를 불러오고 있습니다.</p></div>' : ""}
    ${id === "OPS-05" ? '<div data-time-review><p role="status">활동 시간 대조를 준비하고 있습니다.</p></div>' : ""}
    <p><strong>작성 시점</strong> ${esc(guide.sheet.when)} · ${daily ? "기간별 실적과 이수 판정은 아래 기준으로 따로 검토합니다."
      : id === "FIN-02" ? "변경안의 금액을 먼저 검산하고 근거와 적용일을 확인하세요."
      : id === "OPS-05" ? "시간 대조는 이 화면에서만 진행합니다. 아래 빈 양식은 검토안입니다."
      : forms ? "승인된 양식은 문서양식에서 찾으세요. 아래 빈 양식은 검토안입니다."
      : numbers ? "기안하기에서 부여한 번호를 대조하세요. 실제 발송과 접수는 별도 확인이 필요합니다."
      : purchase ? "결제일을 기록할 건과 내게 제출된 증빙은 공유 업무 보관함에서 확인하세요. 아래 양식은 검토용입니다."
      : "이 화면에서는 작성 안내와 빈 양식만 제공합니다."}</p>
    ${related}</div>`;
  return workflowEntry(screen, guide.plan, context) +
    availableShortcuts(screen, page => !destinations.has(page) && mayOpen(page));
}
