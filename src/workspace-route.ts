import { removeJournalLink } from "./journal-link";
import { authCallbackContext } from "./auth-callback";
import { administrationRoutes } from "./administration-catalog";
export const viewRoutes: Record<string, string> = {
  home: "안내",
  "academic-schedule": "학사일정",
  "monthly-planner": "학사일정",
  "monthly-plan": "학사일정",
  budget: "예산 업무실",
  "budget-workspace": "예산 작업실",
  "education-journal": "교육일지 작업실",
  timetable: "시간표",
  curriculum: "교육과정",
  "education-shared": "공동 교육일지 DEV",
  instructors: "강사 업무실",
  meals: "급간식 업무실",
  evaluation: "평가 업무실",
  enrollment: "교육생·배정",
  documents: "결재·공문",
  travel: "출장·복무",
  "ai-development": "AI 공동개발 시작",
  account: "내 계정",
  signup: "계정 생성",
  permissions: "프로젝트 권한 안내",
  control: "관리 업무실",
  development: "개발 업무실",
  approvals: "결재 업무실",
  education: "교육 업무실",
  inventory: "물품 업무실",
  "inventory-workroom": "물품 업무실",
  participation: "참여 업무실",
  dashboard: "책임자 대시보드",
  decisions: "결정사항",
  foundation: "사업 설계 · start.md",
  roadmap: "로드맵",
  tasks: "작업 보드",
  feedback: "제안·검수",
  "approval-demo": "전자결재 체험",
  "lesson-review": "샘플 검토",
  briefing: "설명회 · 참여 분야",
  "collaboration-demo": "분야별 공동개발",
};
// Existing canonical URLs keep their precedence; the design adds aliases.
for (const [route, page] of Object.entries(administrationRoutes)) {
  if (!Object.hasOwn(viewRoutes, route)) viewRoutes[route] = page;
}
export function pageFromUrl(href: string): string {
  const value = new URL(href).searchParams.get("view") || "home";
  return Object.hasOwn(viewRoutes, value) ? viewRoutes[value] : "안내";
}

export function normalizeScheduleUrl(href: string): string {
  const url = new URL(href);
  if (!["monthly-planner", "monthly-plan"].includes(url.searchParams.get("view") || "")) return href;
  url.searchParams.set("view", "academic-schedule");
  return url.href;
}

export function normalizeLegacyInventoryUrl(href: string, operationalInventory: boolean): string {
  if (!operationalInventory) return href;
  const url = new URL(href);
  if (url.searchParams.get("view") !== "inventory") return href;
  url.searchParams.set("view", "operations-inventory");
  return url.href;
}

export function pageUrl(href: string, page: string, operationalInventory = false): string {
  if (page === "월중행사표") page = "학사일정";
  const view = operationalInventory && page === viewRoutes.inventory
    ? "inventory-workroom"
    : Object.keys(viewRoutes).find((key) => viewRoutes[key] === page);
  if (!view) throw new Error("알 수 없는 업무 화면입니다.");
  const url = new URL(authCallbackContext(href).cleanHref);
  if (pageFromUrl(href) === "학사일정" && view !== "academic-schedule") url.searchParams.delete("date");
  url.searchParams.set("view", view);
  removeJournalLink(url.searchParams);
  if (view !== "documents-templates") url.searchParams.delete("formSource");
  url.searchParams.delete("inventory");
  url.searchParams.delete("returnPage");
  if (page !== "시간표") url.searchParams.delete("term");
  if (view !== "settings-access") {
    url.searchParams.delete("permissionTab");
    url.searchParams.delete("reviewQueue");
  }
  if (view !== "common-staff-duties") {
    for (const key of ["dutyWindow", "dutyView", "dutyRole", "calendarDate", "calendarMode", "calendarRange", "calendarPersonal", "calendarPrefs"])
      url.searchParams.delete(key);
    url.searchParams.delete("dutyPanel");
    url.searchParams.delete("dutyCase");
    url.searchParams.delete("dutyMapFocus");
    url.searchParams.delete("purchaseExecution");
    url.searchParams.delete("stageHelp");
    url.searchParams.delete("dotAssignment");
    url.searchParams.delete("resultDuty");
    url.searchParams.delete("stageDirection");
    url.searchParams.delete("stageInbox");
    url.searchParams.delete("dutyStep");
    url.searchParams.delete("dutyDot");
  }
  if (view !== "operations-inventory") {
    url.searchParams.delete("workflowCase");
    url.searchParams.delete("purchaseOrder");
  }
  url.hash = "";
  return url.href;
}
