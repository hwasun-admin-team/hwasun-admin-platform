import { findScreen, groupForPage, type AdministrationScreen } from "./administration-catalog";

const esc = (value: string): string => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

// These views already have real controllers. Leave their content and event binding intact.
const existingScreenIds = new Set(["AUTH-01", "HR-02", "EDU-01", "EDU-02", "EDU-03", "EDU-04", "OPS-03", "OPS-07", "EDU-06", "EDU-08", "EDU-09", "EDU-11", "HR-04", "DEV-01", "DEV-02", "DEV-03", "DOC-05"]);

interface AvailableLink {
  page: string;
  label: string;
  description: string;
}

const documentLink: AvailableLink = {
  page: "교육일지 작업실",
  label: "문서 작업실 열기",
  description: "보유한 문서를 열고 원본·수정본을 확인합니다.",
};
const accountLink: AvailableLink = {
  page: "내 계정",
  label: "내 계정 확인",
  description: "현재 로그인과 개발 프로젝트 참여 상태를 확인합니다.",
};

const availableLinks: Readonly<Record<string, readonly AvailableLink[]>> = {
  approval: [documentLink, {
    page: "전자결재 체험", label: "결재 흐름 체험", description: "가상자료로 살펴보는 연습이며 실제 결재가 아닙니다.",
  }],
  education: [documentLink, {
    page: "시간표", label: "브라우저 시간표", description: "학기별 시간표를 이 브라우저에서 계획합니다. 공동 DB 배정이 아닙니다.",
  }, {
    page: "교육과정", label: "브라우저 교육과정", description: "강사·과목과 지급 서식 준비 내용을 이 브라우저에 저장합니다.",
  }],
  finance: [{
    page: "예산 작업실", label: "예산 흐름 체험", description: "브라우저에만 저장하는 가상 예산·품의 연습입니다.",
  }, documentLink],
  hr: [documentLink, accountLink],
  operations: [documentLink],
  documents: [documentLink],
  evaluation: [documentLink],
  development: [
    { page: "사업 설계 · start.md", label: "공동개발 시작 안내", description: "현재 프로젝트별 시작 문서를 확인합니다." },
    { page: "결정사항", label: "개발 결정사항", description: "공동개발에서 기록한 결정과 남은 논의를 확인합니다." },
    { page: "책임자 대시보드", label: "공동개발 현황", description: "기관 업무와 구분된 개발 작업·검수 현황입니다." },
  ],
  settings: [accountLink, {
    page: "프로젝트 권한 안내", label: "개발 프로젝트 권한 안내", description: "기관 업무 권한과 별도인 공동개발 참여 안내입니다.",
  }],
  personal: [accountLink, {
    page: "제안·검수", label: "제안·검수 열기", description: "운영 개인정보를 제외한 화면 개선 의견을 남깁니다.",
  }],
};

const primaryActions: Readonly<Record<string, string>> = {
  "APR-01": "새 기안 작성", "APR-02": "결재 처리", "APR-03": "진행 확인", "APR-05": "재상신", "APR-04": "완료문서 출력",
  "EDU-01": "일정 등록", "EDU-02": "교육생 등록", "EDU-03": "프로그램 등록",
  "EDU-04": "수강배정", "EDU-05": "출결 기록", "EDU-07": "상담 기록",
  "FIN-01": "현황 내보내기", "FIN-02": "예산 등록", "FIN-03": "지출품의 작성",
  "FIN-04": "집행자료 가져오기", "FIN-05": "강사비 산정", "FIN-06": "정산자료 작성",
  "HR-01": "직원 등록", "HR-02": "계약 등록", "HR-03": "출강 확인",
  "HR-04": "휴가 신청", "HR-05": "출장 신청",
  "OPS-01": "계획 등록", "OPS-02": "제공 일정 등록", "OPS-03": "구매 요청",
  "OPS-04": "점검 기록", "OPS-05": "활동 등록",
  "DOC-01": "양식 등록", "DOC-02": "공문 등록", "DOC-03": "공유자료 등록", "DOC-04": "기록 내보내기",
  "EVAL-01": "실적 내보내기", "EVAL-02": "응답 가져오기", "EVAL-03": "증빙 연결", "EVAL-04": "보고서 작성",
  "DEV-04": "인수인계 기록", "SET-01": "기준 등록", "SET-02": "업무 권한 배정",
  "SET-03": "정책 작성", "SET-04": "감사 기록 내보내기",
  "MY-01": "프로필 정정 요청", "MY-02": "읽음 표시", "MY-03": "도움말 검색",
};

function filterField(screen: AdministrationScreen, label: string, index: number): string {
  const id = `admin-filter-${screen.id}-${index}`;
  if (/상태|읽음|처리 필요/.test(label)) {
    return `<label class="admin-field" for="${id}"><span>${esc(label)}</span><select id="${id}" aria-label="${esc(label)}" data-admin-filter data-filter-label="${esc(label)}"><option value="">전체</option>${screen.states.map((state) => `<option value="${esc(state)}">${esc(state)}</option>`).join("")}</select></label>`;
  }
  const placeholder = /기간|기한|월/.test(label) ? "예: 2026년 11월" : `${label} 입력`;
  return `<label class="admin-field" for="${id}"><span>${esc(label)}</span><input id="${id}" type="search" data-admin-filter data-filter-label="${esc(label)}" placeholder="${esc(placeholder)}" autocomplete="off"></label>`;
}

export function availableShortcuts(screen: AdministrationScreen, allowed: (page: string) => boolean = () => true): string {
  const links = (availableLinks[screen.menu] ?? [documentLink]).filter(link => allowed(link.page));
  if (!links.length) return "";
  return `<section class="admin-card" aria-labelledby="admin-links-${screen.id}"><header class="admin-card-header"><div><h2 class="admin-card-title" id="admin-links-${screen.id}">지금 이용할 수 있는 기능</h2><p class="admin-card-description">기존 작업을 이어서 이용할 수 있습니다.</p></div></header><div class="admin-card-body admin-available-links">${links.map((link) => `<div class="admin-available-link"><button type="button" class="admin-button is-subtle" data-go="${esc(link.page)}">${esc(link.label)} <span aria-hidden="true">↗</span></button><p>${esc(link.description)}</p></div>`).join("")}</div></section>`;
}

/** These are links to existing workspaces. Never query a shared directory here. */
export function sharedDocumentStart(archiveHref: string | null, templates: boolean, editor: boolean) {
  const routes = [
    archiveHref && `<a class="admin-button" href="${esc(archiveHref)}">공유 업무 보관함</a><p>지난 업무에 제출한 증빙과 첨부 자료를 찾습니다.</p>`,
    templates && '<button type="button" class="admin-button" data-go="문서양식">승인 양식 찾기</button><p>승인된 빈 양식을 확인하고 작성용 사본을 받습니다.</p>',
    editor && '<button type="button" class="admin-button" data-go="교육일지 작업실">문서 작업실 열기</button><p>보유한 문서의 원본과 수정본을 확인합니다.</p>',
  ].filter(Boolean);
  return `<section class="admin-screen admin-document-start" aria-labelledby="shared-documents-title">
    <header class="admin-heading"><div class="admin-heading-copy">
      <h1 id="shared-documents-title">공유자료</h1>
      <p>${routes.length ? "어떤 자료를 찾으세요?" : "현재 계정에서 바로 열 수 있는 자료 화면이 없습니다."}</p>
    </div></header>
    ${routes.length ? `<div class="admin-available-links">${routes.map(route => `<div class="admin-available-link">${route}</div>`).join("")}</div>` : ""}
    <p class="admin-status-note">공유 폴더는 아직 연결되지 않았습니다. 이 화면에서는 파일을 등록하거나 공개 범위를 바꿀 수 없습니다.</p>
  </section>`;
}

/** Renders new business pages only. A null result leaves existing controllers untouched. */
export function administrationScreen(page: string, dataRequirement?: string): string | null {
  const screen = findScreen(page);
  if (!screen || screen.accessPolicy === "application" || !dataRequirement && (existingScreenIds.has(screen.id) || screen.menu === "dashboard")) return null;
  const group = groupForPage(page)!;
  const noteId = `admin-connection-${screen.id}`;
  const panelId = `admin-panel-${screen.id}`;
  const emptyTitle = dataRequirement ? "자료 열람 범위" : "업무 자료 연결을 준비하고 있습니다";
  const emptyDescription = dataRequirement ?? `연결 후 ${screen.title} 자료를 이 목록에서 확인할 수 있습니다.`;
  const dataState = dataRequirement ? "페이지 열람" : "업무 자료 연결 전";
  const filterLabels = screen.filters.filter((label) => label !== "검색어");
  const tabs = screen.tabs.length ? screen.tabs : ["전체"];
  return `<section class="admin-screen" data-admin-screen="${esc(screen.id)}" aria-labelledby="admin-title-${screen.id}">
    <header class="admin-heading">
      <div class="admin-heading-copy"><p class="admin-breadcrumb">${esc(group.label)} <span aria-hidden="true">/</span> ${esc(screen.title)}</p><h1 id="admin-title-${screen.id}">${esc(screen.title)}</h1><p class="admin-description">${esc(screen.purpose)}</p></div>
      <div class="admin-heading-actions"><span class="admin-badge is-muted">${dataState}</span><button type="button" class="admin-button is-primary" disabled aria-describedby="${noteId}">${esc(primaryActions[screen.id] ?? screen.actions[0] ?? "업무 처리")}</button></div>
    </header>
    <div class="admin-status-tabs" role="tablist" aria-label="${esc(screen.title)} 보기">${tabs.map((tab, index) => `<button type="button" role="tab" id="admin-tab-${screen.id}-${index}" data-admin-tab="${esc(tab)}" aria-controls="${panelId}" aria-selected="${index === 0}" tabindex="${index === 0 ? "0" : "-1"}" class="${index === 0 ? "is-active" : ""}">${esc(tab)}</button>`).join("")}</div>
    <section class="admin-card" id="${panelId}" role="tabpanel" aria-labelledby="admin-tab-${screen.id}-0">
      <div class="admin-toolbar"><label class="admin-field admin-search-field" for="admin-search-${screen.id}"><span>목록 검색</span><input id="admin-search-${screen.id}" type="search" data-admin-search placeholder="제목·이름·내용 검색" autocomplete="off"></label><div class="admin-fields">${filterLabels.map((label, index) => filterField(screen, label, index)).join("")}</div><button type="button" class="admin-button is-subtle" data-admin-clear>조건 초기화</button></div>
      <div class="admin-card-header"><h2 class="admin-card-title" data-admin-view-title>${esc(tabs[0])}</h2><span class="admin-badge is-muted">조회 전</span></div>
      <p class="admin-status-note" data-admin-filter-summary data-admin-data-state="${esc(dataState)}" aria-live="polite">전체 조건 · ${dataState}</p>
      <div class="admin-table-wrap" tabindex="0" role="region" aria-label="${esc(screen.title)} 목록"><table class="admin-table"><caption class="sr-only">${esc(screen.title)} 목록 · ${esc(dataState)}</caption><thead><tr>${screen.columns.map((column) => `<th scope="col">${esc(column)}</th>`).join("")}</tr></thead><tbody><tr><td colspan="${screen.columns.length}"><div class="admin-empty"><span class="admin-empty-icon" aria-hidden="true">▤</span><h3 class="admin-empty-title">${esc(emptyTitle)}</h3><p class="admin-empty-description">${esc(emptyDescription)}</p><p class="admin-status-note" id="${noteId}">${dataRequirement ? esc(screen.scope) : "자료가 연결되기 전에는 등록·저장·결재를 처리하지 않습니다. 현재 기록 건수와 금액도 표시하지 않습니다."}</p></div></td></tr></tbody></table></div>
    </section>
    ${availableShortcuts(screen)}
  </section>`;
}

const boundScreens = new WeakSet<HTMLElement>();

/** View tabs and list conditions stay local; they never write or pretend to load records. */
export function bindAdministrationScreen(root: HTMLElement, restoreTab?: string): void {
  const screens = Array.from(root.querySelectorAll<HTMLElement>("[data-admin-screen]"));
  if (root.matches("[data-admin-screen]")) screens.unshift(root);
  for (const screen of screens) {
    if (boundScreens.has(screen)) continue;
    boundScreens.add(screen);
    const tabs = Array.from(screen.querySelectorAll<HTMLButtonElement>("[data-admin-tab]"));
    const search = screen.querySelector<HTMLInputElement>("[data-admin-search]");
    const filters = Array.from(screen.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-admin-filter]"));
    const summary = screen.querySelector<HTMLElement>("[data-admin-filter-summary]");
    const title = screen.querySelector<HTMLElement>("[data-admin-view-title]");
    const panel = screen.querySelector<HTMLElement>('[role="tabpanel"]');

    const updateSummary = () => {
      const parts = [
        ...(search?.value.trim() ? [`검색: ${search.value.trim()}`] : []),
        ...filters.filter((field) => field.value.trim()).map((field) => `${field.dataset.filterLabel}: ${field.value.trim()}`),
      ];
      if (summary) summary.textContent = `${parts.length ? parts.join(" · ") : "전체 조건"} · ${summary.dataset.adminDataState || "업무 자료 연결 전"}`;
    };
    const selectTab = (selected: HTMLButtonElement, focus = false) => {
      for (const tab of tabs) {
        const active = tab === selected;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        tab.classList.toggle("is-active", active);
      }
      if (title) title.textContent = selected.dataset.adminTab ?? "전체";
      if (panel) panel.setAttribute("aria-labelledby", selected.id);
      panel?.querySelectorAll<HTMLElement>("[data-workflow-step]").forEach(item => {
        item.hidden = item.dataset.workflowStep !== selected.dataset.adminTab;
      });
      if (focus) selected.focus();
    };
    const previous = restoreTab && tabs.find(tab => tab.dataset.adminTab === restoreTab);
    if (previous) selectTab(previous);
    for (const tab of tabs) {
      tab.addEventListener("click", () => selectTab(tab));
      tab.addEventListener("keydown", (event) => {
        const current = tabs.indexOf(tab);
        const next = event.key === "ArrowRight" ? (current + 1) % tabs.length
          : event.key === "ArrowLeft" ? (current + tabs.length - 1) % tabs.length
            : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault();
        selectTab(tabs[next], true);
      });
    }
    search?.addEventListener("input", updateSummary);
    for (const filter of filters) {
      filter.addEventListener("input", updateSummary);
      filter.addEventListener("change", updateSummary);
    }
    screen.querySelector<HTMLButtonElement>("[data-admin-clear]")?.addEventListener("click", () => {
      if (search) search.value = "";
      for (const filter of filters) filter.value = "";
      updateSummary();
      search?.focus();
    });
  }
}
