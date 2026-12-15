import { findScreen } from "./administration-catalog";
import type { AttendanceBinding } from "./workflow-guides/performance";
import { bindAdministrationScreen } from "./administration-screen";
import { escapePageText as esc } from "./role-page-groups";

// Only replace empty screens for authenticated, business-authorized users.
// Other routes keep their live controllers and can offer a blank form separately.
const proposed = new Set([
  "DEV-04", "DOC-02", "DOC-04", "EVAL-01", "EVAL-04", "OPS-04", "OPS-05",
  "SET-03", "SET-04", "FIN-01", "FIN-02", "FIN-03", "FIN-04", "FIN-06",
  "APR-02", "APR-03", "APR-04", "APR-05", "HR-03",
]);

export function pendingWorkflowGuide(page: string) {
  const screen = findScreen(page);
  if (!screen || !proposed.has(screen.id)) return null;
  return `<div data-guide-page="${esc(screen.id)}"><h1>${esc(screen.title)}</h1>
    <p role="status">작성 안내를 불러오고 있습니다.</p></div>`;
}

type Binding = {
  current: () => boolean;
  attendance?: AttendanceBinding;
  issuedNumbers?: boolean;
  takeIssuedStep?: () => string | undefined;
  templateKeyword?: "시설" | "봉사";
  mayOpen: (page: string) => boolean;
  bindLinks: (host: HTMLElement) => void;
};

function bindPreview(root: HTMLElement, current: () => boolean) {
  const opener = root.querySelector<HTMLButtonElement>("[data-workflow-form]");
  const issue = root.querySelector<HTMLElement>("[data-workflow-error]");
  const id = opener?.dataset.workflowForm;
  if (!opener || !issue || !id) return;
  const valid = () => current() && opener.isConnected;
  opener.onclick = async () => {
    if (!valid() || opener.getAttribute("aria-busy") === "true") return;
    issue.textContent = "";
    opener.setAttribute("aria-busy", "true");
    try {
      const [{ workflowGuides }, { showWorksheet }] = await Promise.all([
        import("./workflow-guides"), import("./workflow-guides/worksheet"),
      ]);
      if (!valid()) return;
      const guide = workflowGuides[id];
      if (!guide) throw Error();
      showWorksheet(opener, guide, valid);
    } catch {
      if (valid()) issue.textContent = "빈 양식을 열 수 없습니다. 연결 상태를 확인한 뒤 다시 시도하세요.";
    } finally {
      if (opener.isConnected) opener.removeAttribute("aria-busy");
    }
  };
}

/** Load the guide text when the corresponding page opens, never at login. */
export function bindWorkflowGuide(root: HTMLElement, { current, mayOpen, bindLinks, attendance, issuedNumbers, templateKeyword, takeIssuedStep }: Binding) {
  const host = root.querySelector<HTMLElement>("[data-guide-page]");
  if (!host) {
    bindPreview(root, current);
    return;
  }
  const id = host.dataset.guidePage!;
  const live = () => host.isConnected && current();
  const load = async () => {
    if (!live() || host.getAttribute("aria-busy") === "true") return;
    host.setAttribute("aria-busy", "true");
    try {
      const { guideContent, bindPerformance } = await import("./workflow-guides/page");
      if (!live()) return;
      host.innerHTML = guideContent(id, mayOpen, { showAttendance: !!attendance && attendance.current(), issuedNumbers, templateKeyword });
      const budget = host.querySelector<HTMLElement>("[data-budget-review]");
      if (budget) {
        void import("./workflow-guides/budget-review").then(({ budgetReviewCard, bindBudgetReview }) => {
          if (!live() || !budget.isConnected) return;
          budget.innerHTML = budgetReviewCard();
          bindBudgetReview(budget, live);
        }).catch(() => {
          if (live() && budget.isConnected) budget.textContent = "검산 도구를 열지 못했습니다. 아래 빈 양식은 계속 사용할 수 있습니다.";
        });
      }
      const times = host.querySelector<HTMLElement>("[data-time-review]");
      if (times) {
        void import("./workflow-guides/volunteer-review").then(({ volunteerTimeCard, bindVolunteerTime }) => {
          if (!live() || !times.isConnected) return;
          times.innerHTML = volunteerTimeCard();
          bindVolunteerTime(times, live);
        }).catch(() => {
          if (live() && times.isConnected) times.textContent = "시간 대조 도구를 열지 못했습니다. 아래 빈 양식은 계속 사용할 수 있습니다.";
        });
      }
      if (attendance) bindPerformance(host, attendance);
      const step = issuedNumbers ? takeIssuedStep?.() : undefined;
      bindAdministrationScreen(host, step);
      bindLinks(host);
      bindPreview(host, live);
      // Return to a selected subtask, or to the opener when starting from the default tab.
      if (step && live() && (document.activeElement === document.body || document.activeElement?.id === "main")) {
        const selected = host.querySelector<HTMLElement>('[data-admin-tab][aria-selected="true"]');
        if (selected?.dataset.adminTab !== step) return;
        const target = selected === host.querySelector("[data-admin-tab]") ?
          host.querySelector<HTMLElement>("[data-issued-numbers]") : selected;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: "center", behavior: "instant" });
      }
    } catch {
      if (!live()) return;
      host.innerHTML = `<h1>${esc(findScreen(id)?.title ?? "업무 안내")}</h1>
        <p role="alert">작성 안내를 불러올 수 없습니다. 연결 상태를 확인하세요.</p>
        <button type="button" class="admin-button">다시 불러오기</button>`;
      host.querySelector("button")!.onclick = () => void load();
    } finally {
      host.removeAttribute("aria-busy");
    }
  };
  void load();
}
