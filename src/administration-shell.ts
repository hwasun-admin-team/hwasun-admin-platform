import { staffDutyPage } from "./staff-duty-access";
import { navigationArt } from "./admin-navigation-art";
import "./admin-navigation.css";
import { bindShortcuts, orderShortcuts, shortcutButtons } from "./mobile-shortcuts";
import { pageAccessException, policyShowsPage } from "./role-page-navigation";
import type { RolePageAccessSnapshot } from "./role-page-access-types";
import { institutionLogoUrl } from "./institution-brand";
import { educationTabGroups, navigationCatalog, navigationGroups, findScreen, groupForPage, sidebarGroupCaption, sidebarPageTitle, type AdministrationScreen } from "./administration-catalog";
import { mealTabLabels } from "./meals-model";
import { practicalAreas } from "./practical-workspace";
import type { BusinessRole, StaffFocus } from "./business-access";
import { accessRouteAllowed } from "./account-routing";
import type { AccessPermissions, AccountKind } from "./account-access-types";

export type AdministrationContext = {
  role: BusinessRole;
  staffFocus: StaffFocus;
  verified: boolean;
  localPreview?: boolean;
  staffDutyAccess?: boolean;
  /** Live route and workspace permissions, stricter than showing a page-only overview. */
  shortcutAllowed?: (page: string) => boolean;
  developmentAccess: boolean;
  pagePolicy?: RolePageAccessSnapshot | null;
  accountMode?: AccountKind;
  instructorId?: string | null;
  approvedVolunteer?: boolean;
  accountPermissions?: AccessPermissions;
};

const esc = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
export const businessHomePages: Record<BusinessRole, string> = {
  director: "원장 대시보드", staff: "직원 대시보드", instructor: "외부강사 대시보드",
};
export const businessRoleNames: Record<BusinessRole, string> = { director: "원장", staff: "직원", instructor: "외부강사" };
export function roleForDashboard(page: string): BusinessRole | null {
  return (Object.entries(businessHomePages).find(([, title]) => title === page)?.[0] as BusinessRole) || null;
}

const instructorScreens = new Set(["AUTH-01", "DASH-03", "EDU-01", "EDU-03", "EDU-05", "EDU-06", "EDU-08", "EDU-09", "APR-01", "APR-03", "APR-04", "APR-05", "FIN-05", "HR-02", "HR-03", "OPS-03", "DOC-01", "DOC-03", "DOC-05", "MY-01", "MY-02", "MY-03"]);
/** Presentation visibility only. This never grants database, file or mutation access. */
export function administrationVisible(screen: AdministrationScreen, context: AdministrationContext): boolean {
  if (screen.page === staffDutyPage) return context.staffDutyAccess === true;
  if (!policyShowsPage(context.pagePolicy, screen.page)) return false;
  if ((screen.page === "알림" || screen.page === "학사일정") && context.staffDutyAccess) return true;
  const inventory = context.accountPermissions?.inventory;
  if (screen.page === "도서관리" && inventory?.receive && !inventory.read) return false;
  return pageAccessException(context.pagePolicy, screen.page) || administrationBusinessVisible(screen, context);
}

/** Account scope for the underlying workspace. A personal menu exception does not extend it. */
export function administrationBusinessVisible(screen: AdministrationScreen, context: AdministrationContext): boolean {
  if (screen.page === staffDutyPage) return context.staffDutyAccess === true;
  if (screen.page === "학사일정" && context.staffDutyAccess) return true;
  if (context.accountMode) {
    return accessRouteAllowed({ mode: context.accountMode, permissions: context.accountPermissions, instructorId: context.instructorId }, screen.page, context.approvedVolunteer || context.pagePolicy?.role === "volunteer");
  }
  if (screen.menu === "dashboard") return screen.page === businessHomePages[context.role];
  if (screen.menu === "development") return context.developmentAccess || screen.id === "DEV-01";
  if (screen.menu === "settings") return context.role === "director";
  if (context.role === "director") return true;
  if (context.role === "staff") {
    if (screen.menu === "finance") return context.staffFocus === "finance";
    if (["HR-01"].includes(screen.id)) return context.staffFocus === "finance";
    return true;
  }
  return instructorScreens.has(screen.id);
}

const instructorTitles: Record<string, string> = {
  "EDU-01": "내 수업 일정", "EDU-03": "내 수업계획", "EDU-05": "내 수업 출결",
  "FIN-05": "내 강사비", "HR-02": "내 계약·서류", "HR-03": "내 출강·변경", "OPS-03": "교재·교구 신청",
  "DOC-01": "수업 양식", "DOC-03": "수업 자료", "APR-01": "신청서 작성", "APR-03": "내 신청 현황", "APR-04": "내 완료문서",
};
const instructorGroups: Record<string, string> = {
  dashboard: "오늘 수업", approval: "내 신청·문서", education: "내 수업 관리", finance: "내 강사비",
  instructors: "내 계약·출강", learners: "교육생 관리", people: "내 계약·출강", hr: "내 계약·출강", operations: "교재·교구 신청", documents: "수업 자료",
};
const shapes: Record<string, string> = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  approval: '<path d="M7 3h10v18H7zM10 7h4M10 11h4M10 15l2 2 4-4"/>',
  education: '<path d="m3 7 9-4 9 4-9 4-9-4Zm4 2v7c3 3 7 3 10 0V9M21 8v9"/>',
  finance: '<path d="M4 5h16v15H4zM4 9h16M8 13h2M14 13h2M8 16h2M14 16h2"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5"/>',
  operations: '<path d="M3 21V7l9-4 9 4v14M8 21v-6h8v6M7 8h2M15 8h2M7 11h2M15 11h2"/>',
  documents: '<path d="M3 7V4h7l2 3h9v14H3V7Z"/>',
  evaluation: '<path d="M4 20V4M4 20h17M8 16v-5M13 16V7M18 16V3"/>',
  development: '<path d="M6 3v10a5 5 0 0 0 5 5h5M6 8h10M16 4l4 4-4 4M16 14l4 4-4 4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m10 2-1 3-3 1-3-1-2 4 2 3-1 3 2 4h3l3 3h4l1-3 3-1 3 1 2-4-2-3 1-3-2-4h-3l-3-3Z"/>',
  pin: '<path d="M8 3h8M9 3v7l-3 4v2h12v-2l-3-4V3M12 16v5"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0v5l-2 4h16l-2-4V8ZM10 21h4M12 2v1"/>',
};
export const adminIcon = (name: string) => `<svg class="admin-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[["hr","instructors","learners"].includes(name) ? "people" : name] || shapes.documents}</svg>`;
function screenTitle(screen: AdministrationScreen, context: AdministrationContext): string {
  if (context.approvedVolunteer && screen.page === businessHomePages.staff) return "내 업무 홈";
  if (screen.id === "EDU-02") return "교육생 명부";
  if (screen.id === "EDU-05") return "출석부";
  if (screen.id === "EDU-10") return "학력인정 검토";
  if (pageAccessException(context.pagePolicy, screen.page) && !administrationBusinessVisible(screen, context)) return screen.title;
  return context.role === "instructor" ? instructorTitles[screen.id] || screen.title : screen.title;
}
function groupTitle(key: string, label: string, context: AdministrationContext): string {
  // Instructor aliases describe assigned classes, not additional institutional work.
  if (context.role !== "instructor" || !instructorGroups[key]) return label;
  return groupScreens(key, context).some(screen => pageAccessException(context.pagePolicy, screen.page))
    ? label : instructorGroups[key];
}
function groupScreens(key: string, context: AdministrationContext): AdministrationScreen[] {
  return (navigationGroups.find(group=>group.key===key)?.screenIds || []).map(id=>navigationCatalog.find(screen=>screen.id===id)!).filter(screen=>administrationVisible(screen,context));
}
const sidebarGroups = navigationGroups.filter(group => !["personal", "auth"].includes(group.key));
export function sidebarMenuPreview(context: AdministrationContext) {
  return sidebarGroups.flatMap(group => {
    const screens = groupScreens(group.key, context);
    const titles = screens.flatMap(screen => screen.accessPolicy === "application"
      ? [...screen.tabs] : [sidebarPageTitle(screen, screenTitle(screen, context))]);
    return titles.length ? [{ label: groupTitle(group.key, group.label, context), titles }] : [];
  });
}
function currentGroup(page: string) {
  const found = groupForPage(page);
  if (found) return found.key;
  if (page === "안내") return "dashboard";
  const legacy = practicalAreas.find(area => area.home === page || area.children.includes(page));
  return ({ budget: "finance", instructors: "people", meals: "operations", inventory: "operations", internal: "approval" } as Record<string, string>)[legacy?.id || ""] || legacy?.id || "";
}

function plannedTimetablePage(page: string) {
  const params = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
  return page === "시간표" && params.get("term") === "2027-1" && params.get("tool") !== "browser";
}

function educationSections(screens: AdministrationScreen[]) {
  return educationTabGroups.map(section => ({
    title: section.title,
    screens: screens.filter(screen => section.screenIds.includes(screen.id)),
    plannedTimetable: section.title === "학기 준비" && screens.some(screen => screen.id === "EDU-01"),
  })).filter(section => section.screens.length || section.plannedTimetable);
}

function activeEducationSection(section: ReturnType<typeof educationSections>[number], page: string, planned: boolean) {
  return planned ? section.plannedTimetable : section.screens.some(screen => screen.page === page);
}

export function administrationNavigation(page: string, context: AdministrationContext, allPages: readonly string[] = []): string {
  const active = currentGroup(page);
  const planned = plannedTimetablePage(page);
  const precontract = page === "강사·계약" && new URLSearchParams(typeof location === "undefined" ? "" : location.search).get("directory") === "precontract";
  let lastCaption = "";
  const menu = (section: "work" | "extra") => sidebarGroups.filter(group => section === "work" ? !["development", "settings"].includes(group.key) : ["development", "settings"].includes(group.key)).map(group => {
    const screens = groupScreens(group.key, context);
    if (!screens.length) return "";
    // A restricted account may only have access to the second menu of a team.
    const title = sidebarGroupCaption(group.key);
    const caption = title === lastCaption ? "" : `<p class="admin-nav-caption">${esc(title)}</p>`;
    lastCaption = title;
    const extraDashboards = group.key === "dashboard" && screens.some(screen => pageAccessException(context.pagePolicy, screen.page));
    const defaultScreen = group.key === "education" ? screens.find(screen => screen.id === "EDU-01") || screens[0] : screens[0];
    const destination = group.key === "dashboard" && !extraDashboards ? "안내" : defaultScreen.page;
    const children = group.key === "duty" && page === staffDutyPage
      ? '<div id="admin-duty-submenu"></div>'
      : (group.key !== "dashboard" || extraDashboards) && !["duty", "education"].includes(group.key) && active === group.key ? `<div class="admin-nav-submenu" role="group" aria-label="${esc(group.label)} 하위 메뉴">${screens.map(screen => {
        const label = esc(sidebarPageTitle(screen, screenTitle(screen, context)));
        if (group.key === "instructors" && screen.id === "HR-02") {
          return `<a href="?view=people-instructors&amp;directory=precontract" ${precontract ? 'aria-current="page"' : ""}>2027-1 배정 예정</a><a href="?view=people-instructors" ${page === screen.page && !precontract ? 'aria-current="page"' : ""}>${esc(screenTitle(screen, context))}</a>`;
        }
        return `<button type="button" data-go="${esc(screen.page)}" ${page === screen.page ? 'aria-current="page"' : ""}>${label}</button>`;
      }).join("")}</div>` : "";
    const educationMenu = group.key === "education" && active === group.key
      ? `<div class="admin-nav-submenu" id="admin-education-submenu" role="group" aria-label="교육운영 하위 메뉴">${educationSections(screens).map(section => {
        const first = section.screens[0]?.page;
        const term = first === "시간표" ? ' data-term="current"' : !first ? ' data-term="2027-1"' : "";
        return `<button type="button" data-go="${esc(first ?? "시간표")}"${term} aria-pressed="${activeEducationSection(section, page, planned)}">${esc(section.title)}</button>`;
      }).join("")}</div>` : "";
    return `${caption}<button type="button" class="admin-nav-item${active === group.key ? " is-active" : ""}" data-go="${esc(destination)}" ${destination === "시간표" ? 'data-term="current"' : ""} ${page === destination && !planned ? 'aria-current="page"' : ""} ${group.key === "education" ? `aria-expanded="${!!educationMenu}"${educationMenu ? ' aria-controls="admin-education-submenu"' : ""}` : ""}>${navigationArt(group.key)}<span>${esc(groupTitle(group.key, group.label, context))}</span></button>${educationMenu}${children}`;
  }).join("");
  const legacyLink = (destination: string, label: string) => policyShowsPage(context.pagePolicy, destination)
    ? `<button type="button" data-go="${esc(destination)}" ${page === destination ? 'aria-current="page"' : ""}>${esc(label)}</button>` : "";
  const legacy = context.developmentAccess && (context.pagePolicy === undefined || context.pagePolicy?.legacyWorkspace === true)
    ? `<details class="admin-legacy-menu"><summary>업무 흐름·개발 도구</summary><div>${practicalAreas.map(area => {
        const links = legacyLink(area.home, area.name + " 안내") + area.children.map(child => legacyLink(child, child)).join("");
        return links ? `<section class="practical-nav">${links}</section>` : "";
      }).join("")}${legacyLink("공동 교육일지 DEV", "이전 파일 편집·보관")}${legacyLink("관리 업무실", "전체 관리 업무실")}${legacyLink("참여 업무실", "참여 안내 업무실")}${legacyLink("책임자 대시보드", "개발 책임자 대시보드")}</div></details>` : "";
  const help = findScreen("MY-03")!;
  return `<aside id="admin-sidebar" class="admin-sidebar" aria-label="업무 탐색">${mobilePagePicker(page, context, allPages)}<nav aria-label="실무 업무 메뉴">${menu("work")}</nav><nav aria-label="개발 및 설정 메뉴">${menu("extra")}</nav>${legacy}<div class="admin-sidebar-bottom"><button type="button" data-go="${esc(help.page)}">${navigationArt("help")} ${esc(sidebarPageTitle(help))}</button><span>HEDU · ADMINISTRATION</span></div></aside>`;
}

const topbarPreferenceKey = "hwasun.admin.topbar-pinned";
let topbarPinFallback: boolean | undefined;
function topbarPinned() {
  if (topbarPinFallback !== undefined) return topbarPinFallback;
  try { return localStorage.getItem(topbarPreferenceKey) !== "off"; }
  catch { return true; }
}

function pinTopbar(pinned: boolean) {
  try {
    if (pinned) localStorage.removeItem(topbarPreferenceKey);
    else localStorage.setItem(topbarPreferenceKey, "off");
    topbarPinFallback = undefined;
  } catch { topbarPinFallback = pinned; }
}

const pinTopbarTitle = (pinned: boolean) => pinned ? "상단 제목줄 고정 해제" : "상단 제목줄 고정";

export const mobileMenuButton = '<button type="button" class="admin-menu-toggle" id="admin-menu-toggle" aria-label="전체 메뉴 열기" aria-controls="admin-sidebar" aria-expanded="false"><svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-width="2.2" aria-hidden="true"><path d="M3 5h18M3 12h18M3 19h18"/></svg>메뉴</button>';

export function administrationTopbar(accountHtml: string, context: AdministrationContext): string {
  const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "long" }).format(new Date());
  const pinned = topbarPinned();
  return `<header class="site-header admin-topbar"><div class="admin-topbar-brand"><button type="button" class="admin-topbar-pin" aria-label="상단 제목줄 고정" aria-pressed="${pinned}" title="${pinTopbarTitle(pinned)}">${adminIcon("pin")}</button><a class="brand admin-brand" href="?view=home" aria-label="화순장애인평생교육원 행정망 시작 화면"><img class="admin-institution-logo" src="${esc(institutionLogoUrl)}" width="1134" height="227" alt="화순장애인평생교육원"></a></div><div class="admin-search" role="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg><input id="admin-menu-search" type="search" autocomplete="off" maxlength="80" placeholder="메뉴와 업무 찾기" aria-label="메뉴와 업무 찾기" aria-controls="admin-search-results" aria-expanded="false"><kbd>/</kbd><div id="admin-search-results" class="admin-search-results" hidden></div></div><div class="admin-topbar-actions"><time>${esc(date)}</time><button type="button" class="admin-notification" data-go="알림" aria-label="내 알림">${adminIcon("bell")}</button>${accountHtml}</div></header>`;
}

export function administrationTabs(page: string, context: AdministrationContext): string {
  if (page === staffDutyPage) return "";
  if (page === "안내" || roleForDashboard(page)) {
    if (context.verified) {
      const screens = groupScreens("dashboard", context);
      if (screens.length < 2) return "";
      return `<nav class="admin-tabs" aria-label="이용 가능한 대시보드">${screens.map(screen => `<button type="button" data-go="${esc(screen.page)}" ${page === screen.page ? 'aria-current="page"' : ""}>${esc(screen.title)}</button>`).join("")}</nav>`;
    }
    return `<nav class="admin-tabs admin-role-tabs" aria-label="역할별 업무 화면 미리보기">${Object.entries(businessHomePages).map(([role, destination]) => `<button type="button" data-go="${destination}" ${context.role === role ? 'aria-current="page"' : ""}>${businessRoleNames[role as BusinessRole]} 대시보드</button>`).join("")}</nav>${context.role === "staff" ? `<div class="admin-view-options"><label for="admin-staff-focus">직원 업무 화면</label><select id="admin-staff-focus"><option value="education" ${context.staffFocus === "education" ? "selected" : ""}>교육 담당</option><option value="finance" ${context.staffFocus === "finance" ? "selected" : ""}>행정·회계 담당</option></select><small>화면 구성만 바뀌며 계정 권한은 바뀌지 않습니다.</small></div>` : ""}`;
  }
  const group = groupForPage(page);
  if (!group || ["auth", "personal"].includes(group.key)) return "";
  if (["operations", "learners", "instructors"].includes(group.key)) return "";
  const screens = groupScreens(group.key, context);
  const planned = plannedTimetablePage(page);
  const tabs = (items: AdministrationScreen[], label: string, plannedTab = "") => {
    const firstReviewTab = items.findIndex(screen => screen.id === "EDU-12" || screen.id === "EDU-10");
    const plannedTabIndex = firstReviewTab < 0 ? items.length : firstReviewTab;
    const buttons = items.map(screen => `<button type="button" data-go="${esc(screen.page)}" ${screen.page === page && !planned ? 'aria-current="page"' : ""}>${esc(screenTitle(screen, context))}</button>`);
    buttons.splice(plannedTabIndex, 0, plannedTab);
    return `<nav class="admin-tabs" aria-label="${esc(label)}">${buttons.join("")}</nav>`;
  };
  if (group.key !== "education") return tabs(screens, `${group.label} 세부 탭`);

  const selected = educationSections(screens).find(section => activeEducationSection(section, page, planned));
  const mealTabs = `<nav class="admin-tabs" aria-label="급간식 세부 탭">${Object.entries(mealTabLabels).map(([id, label]) => `<button type="button" data-ml-tab="${id}" aria-controls="meals-workspace" disabled>${label}</button>`).join("")}</nav>`;
  const plannedTab = selected?.plannedTimetable ? `<a data-go="시간표" data-term="2027-1" href="?view=timetable&amp;term=2027-1" ${planned ? 'aria-current="page"' : ""}>예정 시간표</a>` : "";
  const detail = page === "급간식 기록" ? mealTabs : selected && (selected.screens.length > 1 || selected.screens[0]?.id === "EDU-01" || plannedTab)
    ? tabs(selected.screens, `${selected.title} 세부 탭`, plannedTab)
    : "";
  return detail ? `<div class="admin-education-navigation">${detail}</div>` : "";
}

function mobileOptions(context: AdministrationContext, allPages: readonly string[]) {
  const screens = navigationCatalog.filter(screen => administrationVisible(screen, context));
  const legacy = context.developmentAccess ? allPages.filter(page => !findScreen(page) || page === "공동 교육일지 DEV") : [];
  return [...new Set(["안내", ...screens.map(screen => screen.page), "내 계정", "계정 생성", ...legacy])]
    .filter(page => page !== "월중행사표" && (page === staffDutyPage ? context.staffDutyAccess : policyShowsPage(context.pagePolicy, page)))
    .map(page => {
      const screen = findScreen(page);
      const title = page === "안내" ? (context.role === "instructor" ? "오늘 수업" : "업무 홈")
        : page === "내 계정" ? page : page === "공동 교육일지 DEV" ? "이전 파일 편집·보관"
        : screen ? screenTitle(screen, context) : page;
      return { page, title };
    });
}
function mobilePagePicker(page: string, context: AdministrationContext, allPages: readonly string[]) {
  const options = mobileOptions(context, allPages).map(item =>
    `<option value="${esc(item.page)}"${item.page === page ? " selected" : ""}>${esc(item.title)}</option>`).join("");
  return `<div class="admin-mobile-picker"><select id="workspace-route" aria-label="업무 메뉴">${options}</select><button type="button" id="workspace-go">이동</button></div>`;
}

function shortcutBar(context: AdministrationContext) {
  const policy = context.pagePolicy;
  const scope = policy ? policy.projectId + "." + policy.actorId : context.localPreview ? "preview." + context.role : null;
  const inventory = context.accountPermissions?.inventory;
  const inventoryShortcut = inventory?.receive && !inventory.read
    ? { title: "물품 입고", shortTitle: "물품 입고" } : { title: "물품관리 홈" };
  // The full menu includes legacy aliases and development routes. Only offer
  // canonical destinations that both the page policy and workspace can open.
  const options = mobileOptions(context, [])
    .filter(({page}) => page !== "계정 생성" && page !== businessHomePages[context.role])
    .filter(({page}) => scope || page === "안내" || page === "내 계정")
    .filter(({page}) => context.shortcutAllowed?.(page) ?? true)
    .map(item => item.page === staffDutyPage ? { ...item, title: "내 캘린더" } :
      item.page === "구매·물품" ? { ...item, ...inventoryShortcut } : item);
  const defaults = context.role === "instructor"
    ? ["안내", "출결", "교육일지 작업실", "내 계정"]
    : ["안내", "구매·물품", context.staffDutyAccess ? staffDutyPage : "학사일정", "알림"];
  return { options: orderShortcuts(options, defaults), scope: scope && "hwasun.shortcuts.v1." + scope, defaults };
}
function currentShortcut(page: string, context: AdministrationContext) {
  return page === businessHomePages[context.role] ? "안내" : page;
}
export function administrationMobileNavigation(page: string, context: AdministrationContext, _availablePages?: readonly string[]): string {
  const bar = shortcutBar(context);
  return `<nav class="admin-mobile-nav" aria-label="빠른 업무 메뉴">${shortcutButtons(bar, currentShortcut(page, context))}</nav>`;
}

export function administrationAccessNotice(context: AdministrationContext): string {
  return `<section class="admin-card admin-access-notice"><p class="admin-eyebrow">접근 범위 확인</p><h1>담당 업무에서 이용할 수 있는 화면을 확인해 주세요.</h1><p>현재 확인된 ${(context.approvedVolunteer ? "자원봉사자" : businessRoleNames[context.role])} 업무 범위에 포함되지 않는 화면입니다.</p><button class="admin-button is-primary" data-go="${businessHomePages[context.role]}">내 업무 홈</button><button class="admin-button" data-go="내 계정">내 계정 확인</button></section>`;
}

export function bindAdministrationShell(root: HTMLElement, context: AdministrationContext, allPages: readonly string[], navigate: (page: string, shortcut?: boolean) => void, changeStaffFocus: (focus: StaffFocus) => void, page = "안내"): void {
  bindShortcuts(root, () => shortcutBar(context), currentShortcut(page, context), destination => navigate(destination, true));
  const input = root.querySelector<HTMLInputElement>("#admin-menu-search");
  const result = root.querySelector<HTMLElement>("#admin-search-results");
  if (input && result) {
    const close = () => { result.hidden = true; input.setAttribute("aria-expanded", "false"); };
    const candidates = navigationCatalog.filter(screen => administrationVisible(screen, context)).map(screen => ({ page: screen.page, label: screenTitle(screen, context), detail: navigationGroups.find(group => group.key === screen.menu)?.label || "", keywords: screen.purpose }));
    if (context.developmentAccess) for (const page of allPages) if (policyShowsPage(context.pagePolicy, page) && !findScreen(page) && !candidates.some(candidate => candidate.page === page)) candidates.push({ page, label: page, detail: "업무 흐름·개발 도구", keywords: "" });
    const search = () => {
      const query = input.value.trim().toLocaleLowerCase("ko-KR");
      if (!query) { close(); return; }
      const titleMatches = (candidate: { label: string; page: string }) => `${candidate.label} ${candidate.page}`.toLocaleLowerCase("ko-KR").includes(query);
      const found = candidates.filter(candidate => `${candidate.label} ${candidate.page} ${candidate.keywords}`.toLocaleLowerCase("ko-KR").includes(query)).sort((a, b) => Number(titleMatches(b)) - Number(titleMatches(a))).slice(0, 8);
      result.innerHTML = found.length ? found.map(candidate => `<button type="button" data-search-page="${esc(candidate.page)}"><strong>${esc(candidate.label)}</strong><small>${esc(candidate.detail)}</small></button>`).join("") : '<p class="admin-search-empty" role="status">일치하는 메뉴가 없습니다.</p>';
      result.hidden = false; input.setAttribute("aria-expanded", "true");
    };
    input.oninput = search; input.onfocus = search;
    input.onkeydown = event => {
      if (event.key === "Escape") { close(); return; }
      if (event.key === "ArrowDown") { event.preventDefault(); result.querySelector<HTMLButtonElement>("button")?.focus(); }
      if (event.key === "Enter") { event.preventDefault(); const first = result.querySelector<HTMLButtonElement>("button"); if (first) { close(); navigate(first.dataset.searchPage!); } }
    };
    result.onclick = event => { const target = (event.target as Element).closest<HTMLButtonElement>("[data-search-page]"); if (target) { event.preventDefault(); close(); navigate(target.dataset.searchPage!); } };
    result.onkeydown = event => {
      const buttons = Array.from(result.querySelectorAll<HTMLButtonElement>("button"));
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === "Escape") { close(); input.focus(); }
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus(); }
    };
    root.onpointerdown = event => { if (!(event.target as Element).closest(".admin-search")) close(); };
  }
  const pin = root.querySelector<HTMLButtonElement>(".admin-topbar-pin");
  if (pin) pin.onclick = () => {
    const pinned = pin.getAttribute("aria-pressed") !== "true";
    if (root.classList.contains("admin-menu-open")) showMenu(false);
    pinTopbar(pinned);
    pin.setAttribute("aria-pressed", String(pinned));
    pin.title = pinTopbarTitle(pinned);
  };
  const toggle = root.querySelector<HTMLButtonElement>("#admin-menu-toggle");
  const sidebar = root.querySelector<HTMLElement>("#admin-sidebar");
  function showMenu(open: boolean) {
    toggle?.setAttribute("aria-expanded", String(open));
    toggle?.setAttribute("aria-label", open ? "전체 메뉴 닫기" : "전체 메뉴 열기");
    root.classList.toggle("admin-menu-open", open);
    if (open && sidebar) {
      const top = toggle?.closest("header")?.getBoundingClientRect().bottom ?? 0;
      sidebar.style.setProperty("--admin-menu-top", Math.max(0, top) + "px");
    }
  }
  if (toggle) toggle.onclick = () => showMenu(toggle.getAttribute("aria-expanded") !== "true");
  const focus = root.querySelector<HTMLSelectElement>("#admin-staff-focus");
  if (focus) focus.onchange = () => changeStaffFocus(focus.value === "finance" ? "finance" : "education");
  root.onkeydown = event => {
    if (event.key === "Escape" && !event.defaultPrevented && root.classList.contains("admin-menu-open")) { showMenu(false); toggle?.focus({ preventScroll: true }); }
    if (event.key === "/" && !(event.target as Element).closest("input,textarea,select,[contenteditable=true]")) { event.preventDefault(); input?.focus(); }
  };
}
