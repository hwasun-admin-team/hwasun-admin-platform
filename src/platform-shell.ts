import { platformMenus, platformScreens, type PlatformScreen } from "./platform-screen-catalog";

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const icons: Record<string, string> = {
  dashboard: "<path d='M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z'/>",
  approval: "<path d='M14 3H5v18h14V8Z'/><path d='M14 3v5h5M8 13l2 2 5-5M8 18h8'/>",
  education: "<path d='m2 8 10-5 10 5-10 5Z'/><path d='M6 10v6c3 3 9 3 12 0v-6M22 8v8'/>",
  finance: "<rect x='3' y='5' width='18' height='15' rx='2'/><path d='M3 10h18M7 15h4M7 2v6M17 2v6'/>",
  hr: "<circle cx='9' cy='7' r='3'/><path d='M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-4-5'/>",
  operations: "<rect x='3' y='5' width='18' height='16' rx='2'/><path d='M3 10h18M7 3v4M17 3v4M7 14h3M14 14h3M7 18h3'/>",
  documents: "<path d='M14 3H5v18h14V8Z'/><path d='M14 3v5h5M8 13h8M8 17h6'/>",
  evaluation: "<path d='M4 21V10M10 21V3M16 21v-7M22 21H2'/>",
  development: "<path d='m8 6-6 6 6 6M16 6l6 6-6 6M14 3l-4 18'/>",
  settings: "<circle cx='12' cy='12' r='3'/><path d='m9 3-1 3-3 1-2 3 2 3-1 3 3 3 3-1 3 2 3-2 3 1 2-3-1-3 2-3-2-3-3-1-1-3Z'/>",
};
const icon = (key: string) => `<svg class="platform-icon" viewBox="0 0 24 24" aria-hidden="true">${icons[key] || icons.documents}</svg>`;
const legacyMenus: Record<string, string> = {
  안내: "dashboard", "책임자 대시보드": "development", "관리 업무실": "development", "개발 업무실": "development",
  "AI 공동개발 시작": "development", "사업 설계 · start.md": "development", "결정사항": "development",
  "샘플 검토": "development", "설명회 · 참여 분야": "development", "분야별 공동개발": "development",
  "전자결재 체험": "development", "예산 작업실": "development", "참여 업무실": "development",
  "예산 업무실": "finance", "교육 업무실": "education", "공동 교육일지 DEV": "education", "교육생·배정": "education",
  "강사 업무실": "hr", "급간식 업무실": "operations", "물품 업무실": "operations", "평가 업무실": "evaluation",
  "결재 업무실": "approval", "결재·공문": "documents", "출장·복무": "hr", "계정 생성": "personal",
};
const legacyPurposes: Record<string, string> = {
  안내: "문서와 수업 준비, 행정 업무로 이동합니다.",
  "책임자 대시보드": "현재 프로젝트의 공동개발 작업과 검토 현황을 확인합니다.",
  "예산 작업실": "이 브라우저에 저장하는 가상 예산 연습입니다. 실제 회계 원장이 아닙니다.",
  "전자결재 체험": "실제 결재 효력이 없는 개발 검토용 흐름입니다.",
  "공동 교육일지 DEV": "기존 주소에서 실제 교육 문서 작업실을 엽니다.",
};
const guides: Record<string, string[]> = {
  approval: ["결재 업무실"], education: ["교육 업무실", "교육생·배정"], finance: ["예산 업무실"],
  hr: ["강사 업무실", "출장·복무"], operations: ["급간식 업무실", "물품 업무실"],
  documents: ["결재·공문"], evaluation: ["평가 업무실"],
  development: ["책임자 대시보드", "결정사항", "AI 공동개발 시작", "사업 설계 · start.md", "설명회 · 참여 분야"],
};
const practicePages = ["예산 작업실", "전자결재 체험", "샘플 검토", "분야별 공동개발"];

export function platformPageMeta(page: string): PlatformScreen | undefined {
  const match = page === "내 계정" ? platformScreens.find(screen => screen.id === "MY-01") : platformScreens.find(screen => screen.page === page);
  if (match) return { ...match, menuTitle: platformMenus.find(menu => menu.key === match.menu)?.label };
  const menu = legacyMenus[page];
  if (!menu) return undefined;
  return { id: page === "안내" ? "HOME" : "LEGACY", menu, page, title: page === "안내" ? "업무 시작" : page,
    purpose: legacyPurposes[page] || "기존 업무 안내와 연결된 기능을 확인합니다.", route: "", phase: "", status: practicePages.includes(page) ? "practice" : "guide", menuTitle: platformMenus.find(value => value.key === menu)?.label };
}

function button(page: string, label: string, current: string, className = "", extra = "") {
  return `<button type="button" class="${className}" data-go="${escape(page)}" ${page === current ? 'aria-current="page"' : ""}>${extra}<span>${escape(label)}</span></button>`;
}
const menuEntry = (key: string) => platformMenus.find(menu => menu.key === key)!;
const screenLabel = (screen: PlatformScreen) => screen.status === "planned" ? screen.title : screen.page;

export function platformNavigation(page: string): string {
  const activeMenu = platformPageMeta(page)?.menu;
  const mainMenus = platformMenus.filter(menu => menu.section === "work");
  const menuButton = (key: string) => {
    const menu = menuEntry(key);
    const first = key === "dashboard" ? "안내" : key === "education" ? "교육일지 작업실" : platformScreens.find(screen => screen.menu === key)!.page;
    return `<button type="button" class="platform-nav-item ${activeMenu === key ? "is-active" : ""}" data-go="${escape(first)}" ${activeMenu === key ? `aria-current="${page === first ? "page" : "location"}"` : ""}>${icon(key)}<span>${escape(menu.label)}</span>${key === activeMenu ? '<span class="platform-nav-dot" aria-hidden="true"></span>' : ""}</button>`;
  };
  const allPages = [...new Set(["안내", ...platformScreens.map(screen => screen.page), ...Object.keys(legacyMenus)])];
  return `<aside class="workspace-sidebar platform-sidebar" aria-label="전체 업무 메뉴">${button("안내", "업무 홈", page, "workspace-home platform-home", icon("dashboard"))}<p class="platform-nav-caption">업무 공간</p><nav class="platform-primary-nav" aria-label="실무 업무 메뉴">${mainMenus.map(menu => menuButton(menu.key)).join("")}</nav><p class="platform-nav-caption">관리 · 공동개발</p><nav class="platform-secondary-nav" aria-label="개발 협업 메뉴">${menuButton("development")}${menuButton("settings")}</nav><div class="platform-side-note">${icon("documents")}<div><strong>원본을 지키는 문서 작업</strong><p>개인 문서와 공동 보관함을 구분해 보관합니다.</p></div></div></aside><div class="mobile-workspace-nav platform-mobile-nav"><label for="workspace-route">업무 영역·메뉴<select id="workspace-route">${allPages.map(value => `<option value="${escape(value)}" ${value === page ? "selected" : ""}>${escape(value)}</option>`).join("")}</select></label><button type="button" id="workspace-go">선택한 메뉴로 이동</button></div>`;
}

/** Screen names only: the existing navigator still controls editor leave and authorization. */
export function platformRouteSearch({ pages, page }: { pages: readonly string[]; page: string }): string {
  const choices = [...new Set(pages)];
  return `<form id="platform-route-form" class="platform-route-search" role="search" aria-label="업무 화면 찾기"><label for="platform-page-search">업무 화면 찾기</label><input id="platform-page-search" name="page" type="search" list="platform-page-options" value="${escape(page)}" placeholder="화면 이름을 입력하세요" autocomplete="off" required><datalist id="platform-page-options">${choices.map(value => `<option value="${escape(value)}"></option>`).join("")}</datalist><button type="submit">선택한 화면으로 이동</button></form>`;
}

export function platformAreaTabs(page: string): string {
  const meta = platformPageMeta(page);
  if (!meta || ["auth", "personal"].includes(meta.menu)) return "";
  const screens = platformScreens.filter(screen => screen.menu === meta.menu);
  const tab = (value: string, label = value) => button(value, label, page, "platform-area-tab");
  return `<nav class="area-tabs platform-area-tabs" aria-label="${escape(menuEntry(meta.menu).label)} 세부 화면">${meta.menu === "dashboard" ? tab("안내", "업무 시작") : ""}${screens.map(screen => tab(screen.page, screenLabel(screen))).join("")}${(guides[meta.menu] || []).filter(value => !screens.some(screen => screen.page === value)).map(value => tab(value, value === "출장·복무" ? "출장·복무 안내" : value)).join("")}</nav>${meta.menu === "development" ? `<nav class="platform-practice-links" aria-label="개발 검토·브라우저 연습"><span>개발 검토·연습</span>${practicePages.map(value => button(value, value === "예산 작업실" ? "예산 연습" : value, page)).join("")}</nav>` : ""}`;
}

export function platformPlaceholder(page: string): string | undefined {
  const screen = platformScreens.find(value => value.page === page);
  if (!screen || screen.status !== "planned") return undefined;
  const group = menuEntry(screen.menu);
  const next: Record<string, string> = {
    "EDU-05": "출결은 수업 회차와 교육생 배정에 연결합니다. QR 확인과 간단한 명단 확인을 함께 준비합니다.",
    "OPS-01": "월간계획은 시간표·행사와 연결하되, 원래 일정과 공유 범위를 구분합니다.",
    "OPS-03": "교육생 확인과 QR을 활용한 배부는 수령 이력과 재고 변동을 함께 기록하도록 준비합니다.",
  };
  return `<section class="platform-feature-page" data-platform-screen="${escape(screen.id)}"><header class="platform-page-head"><div><p class="platform-eyebrow">${escape(group.label)} · ${escape(screen.id)}</p><h1>${escape(screen.title)}</h1><p class="platform-description">${escape(screen.purpose)}</p></div><span class="platform-status-badge">연결 준비</span></header><div class="platform-empty-panel"><div class="platform-empty-symbol">${icon(screen.menu)}</div><h2>업무 자료 연결을 준비하고 있습니다</h2><p>현재 이 화면에서는 업무 자료를 조회하거나 저장하지 않습니다. 자료가 없다는 뜻이 아니며, 확인되지 않은 수치나 예시 기록을 표시하지 않습니다.</p>${next[screen.id] ? `<p class="platform-next-note">${escape(next[screen.id])}</p>` : ""}<div class="platform-empty-actions">${button("교육일지 작업실", "실제 문서 작업실", page, "platform-action is-primary", icon("documents"))}${button("안내", "업무 홈으로", page, "platform-action")}</div></div><div class="platform-boundary-note">${icon("settings")}<p>내 계정의 프로젝트 참여 권한과 업무 자료의 접근 범위를 확인한 뒤 연결합니다. 화면을 선택해도 권한이 바뀌지 않습니다.</p></div></section>`;
}

export function platformHomeView({ authenticated, connected }: { authenticated: boolean; connected: boolean }): string {
  const state = connected ? "프로젝트 연결됨" : authenticated ? "프로젝트 확인 필요" : "방문자";
  const card = (menu: string, title: string, description: string, page: string, tag: string) => `<article class="platform-launch-card"><div class="platform-launch-icon">${icon(menu)}</div><span class="platform-card-tag">${escape(tag)}</span><h2>${escape(title)}</h2><p>${escape(description)}</p>${button(page, "열기", "안내", "platform-card-open", '<span aria-hidden="true">↗</span>')}</article>`;
  return `<section class="platform-home-page"><header class="platform-page-head"><div><p class="platform-eyebrow">HWASUN ADMINISTRATION</p><h1>오늘의 업무를 한곳에서</h1><p class="platform-description">수업 준비부터 문서 정리, 행정 기록까지 필요한 업무로 바로 이동하세요.</p></div><span class="platform-status-badge ${connected ? "is-connected" : ""}">${state}</span></header><section class="platform-account-strip" aria-label="공동 보관함 이용 안내"><div class="platform-strip-icon">${icon("documents")}</div><div><strong>${connected ? "연결된 프로젝트에서 함께 작업하세요" : "개인 문서와 공동 보관함을 구분합니다"}</strong><p>${connected ? "공동 자료는 확인된 프로젝트 참여 권한에 따라 열고 저장합니다." : "문서는 이 창에서 바로 열 수 있습니다. 공동 보관함은 로그인과 프로젝트 참여 권한이 필요합니다."}</p></div>${button("내 계정", connected ? "계정·프로젝트" : "로그인·참여 확인", "안내", "platform-action")}</section><div class="platform-launch-grid">${card("documents", "교육일지 작업실", "실제 HWP·HWPX·PDF를 열고, 원본과 수정본을 구분해 보관합니다.", "교육일지 작업실", "실제 문서")}${card("education", "교육과정", "학기별 과목과 강사를 정리합니다. 현재는 이 기기의 브라우저에 저장합니다.", "교육과정", "브라우저 저장")}${card("operations", "시간표", "학기와 요일별 수업을 확인하고 입력합니다. 다른 사용자에게 자동 공유되지는 않습니다.", "시간표", "브라우저 저장")}</div><div class="platform-home-bottom"><section class="platform-panel"><header class="platform-panel-head"><div><p class="platform-eyebrow">NEXT CONNECTIONS</p><h2>이어질 업무 공간</h2></div><span class="platform-small-note">후속 연계</span></header><div class="platform-roadmap-list">${[
    ["operations", "월중계획·행사", "월간 일정과 행사 준비를 한 흐름으로"],
    ["education", "출결", "교육생 확인부터 수업별 출석 기록까지"],
    ["operations", "구매·물품", "간단한 수령 확인과 정확한 물품 이력"],
  ].map(([menu, page, description]) => `<div class="platform-roadmap-row">${icon(menu)}<div><strong>${page}</strong><p>${description}</p></div>${button(page, "계획 보기", "안내", "platform-text-action")}</div>`).join("")}</div></section><section class="platform-panel platform-collaboration-panel"><p class="platform-eyebrow">WORK TOGETHER</p><h2>개선할 일을 함께 정리합니다</h2><p>담당 작업과 제안, 결정 근거를 같은 프로젝트에서 확인합니다. 개발 참여 권한과 교육생 자료 접근 권한은 별개입니다.</p><div class="platform-collaboration-actions"><button type="button" class="platform-action" data-task-queue="unfinished">미완료 작업</button>${button("작업 보드", "담당 작업", "안내", "platform-action")}${button("제안·검수", "제안·오류", "안내", "platform-action")}${button("AI 공동개발 시작", "참여 안내", "안내", "platform-text-action")}</div></section></div></section>`;
}
