/**
 * Administration home layouts.
 *
 * These views do not infer business permissions from the collaboration role and
 * do not manufacture operating totals. `connected` describes the existing
 * collaboration connection, not an education/accounting data connection.
 */
import { inventoryQuickScanHref } from "./inventory-quick-scan";

export type BusinessRole = "director" | "staff" | "instructor";

type DashboardContext = {
  staffFocus?: "education" | "finance";
  preview: boolean;
  connected: boolean;
  authenticated: boolean;
  showInventoryScan?: boolean;
};

const iconPaths = {
  home: '<path d="m3 10 9-7 9 7v11H3Z"/><path d="M9 21v-8h6v8"/>',
  approval: '<path d="M14 3H5v18h14V8Z"/><path d="M14 3v6h5M8 14l2 2 5-5"/>',
  education: '<path d="m2 8 10-5 10 5-10 5Z"/><path d="M6 10v7c3 3 9 3 12 0v-7M22 8v8"/>',
  finance: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M15 14h4M7 13v4M9 13v4"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5v2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18"/>',
  file: '<path d="M14 2H5v20h14V7Z"/><path d="M14 2v6h5M8 13h8M8 17h6"/>',
  folder: '<path d="M3 6h7l2 2h9v12H3Z"/><path d="M3 6V4h8l2 2h7v2"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1"/>',
  edit: '<path d="m16 3 5 5-12 12-6 1 1-6Z"/><path d="m13 6 5 5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v1"/>',
  roadmap: '<path d="M12 6v5M4 16v-5h16v5M12 11v5"/><rect x="9" y="2" width="6" height="4" rx="1"/><rect x="1" y="16" width="6" height="5" rx="1"/><rect x="9" y="16" width="6" height="5" rx="1"/><rect x="17" y="16" width="6" height="5" rx="1"/>',
  box: '<path d="m3 7 9-4 9 4v12l-9 3-9-3Z"/><path d="m3 7 9 4 9-4M12 11v11M7 5l10 4"/>',
  notification: '<path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5ZM10 21h4"/>',
} as const;

type IconName = keyof typeof iconPaths;

function escape(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function icon(name: IconName): string {
  return `<svg class="admin-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${iconPaths[name]}</svg>`;
}

function go(
  label: string,
  page: string,
  name: IconName = "arrow",
  variant: "primary" | "subtle" | "secondary" = "secondary",
): string {
  return `<button type="button" class="admin-button is-${variant}" data-go="${escape(page)}">${icon(name)}<span>${escape(label)}</span></button>`;
}

function badge(label: string, tone = "muted"): string {
  return `<span class="admin-badge is-${escape(tone)}">${escape(label)}</span>`;
}

function heading(
  title: string,
  description: string,
  eyebrow: string,
  actions: string,
): string {
  return `<header class="admin-heading">
    <div class="admin-heading-copy"><p class="admin-eyebrow">${escape(eyebrow)}</p><h1>${escape(title)}</h1><p class="admin-description">${escape(description)}</p></div>
    <div class="admin-heading-actions">${actions}</div>
  </header>`;
}

function card(
  id: string,
  title: string,
  description: string,
  body: string,
  page?: string,
  actionLabel = "전체 보기",
): string {
  return `<section class="admin-card" aria-labelledby="${id}">
    <header class="admin-card-header"><div><h2 id="${id}" class="admin-card-title">${escape(title)}</h2><p class="admin-card-description">${escape(description)}</p></div>${page ? `<button type="button" class="admin-card-action" data-go="${escape(page)}"><span>${escape(actionLabel)}</span>${icon("chevron")}</button>` : ""}</header>
    ${body}
  </section>`;
}

function empty(
  title: string,
  description: string,
  name: IconName,
  action = "",
  compact = false,
): string {
  return `<div class="admin-empty${compact ? " is-compact" : ""}"><span class="admin-empty-icon">${icon(name)}</span><h3 class="admin-empty-title">${escape(title)}</h3><p class="admin-empty-description">${escape(description)}</p>${action ? `<div class="admin-empty-actions">${action}</div>` : ""}</div>`;
}

function metric(
  label: string,
  description: string,
  name: IconName,
  page: string,
  tone = "default",
): string {
  return `<button type="button" class="admin-metric is-${escape(tone)}" data-go="${escape(page)}" aria-label="${escape(`${label}: 업무 자료 연결 준비 중. ${page} 보기`)}">
    <span class="admin-metric-top"><span>${escape(label)}</span><span class="admin-metric-icon">${icon(name)}</span></span>
    <span class="admin-metric-value" aria-hidden="true">—</span><span class="admin-sr-only">업무 자료 연결 준비 중</span>
    <span class="admin-metric-foot"><span class="admin-status-dot" aria-hidden="true"></span>${escape(description)}</span>
  </button>`;
}

function dailyStrip(title: string, description: string, page: string): string {
  return `<section class="admin-daily-strip" aria-label="업무 안내"><span class="admin-strip-icon">${icon("calendar")}</span><div><strong>${escape(title)}</strong><p>${escape(description)}</p></div><button type="button" class="admin-strip-link" data-go="${escape(page)}">일정 보기 ${icon("chevron")}</button></section>`;
}

function quickLink(
  label: string,
  description: string,
  page: string,
  name: IconName,
): string {
  return `<button type="button" class="admin-quick-link" data-go="${escape(page)}"><span class="admin-quick-icon">${icon(name)}</span><span><strong>${escape(label)}</strong><small>${escape(description)}</small></span>${icon("chevron")}</button>`;
}

function connectionCard(context: DashboardContext): string {
  const accountStatus = context.authenticated ? "로그인 확인됨" : "로그인 필요";
  const projectStatus = context.connected ? "공동개발 프로젝트 연결됨" : "프로젝트 확인 필요";
  return card(
    "admin-account-connection",
    "내 계정과 작업 공간",
    "계정과 프로젝트 참여 상태를 확인하세요.",
    `<dl class="admin-detail-list"><div><dt>계정</dt><dd>${badge(accountStatus, context.authenticated ? "success" : "muted")}</dd></div><div><dt>공동개발</dt><dd>${escape(projectStatus)}</dd></div><div><dt>업무 자료</dt><dd>업무 권한·집계 연결 준비</dd></div></dl><div class="admin-card-footer">${go("내 계정 확인", "내 계정", "lock")}</div>`,
  );
}

function financePanel(): string {
  const sources = ["지자체 지원사업", "교육청 지원사업"];
  return card(
    "admin-budget-overview",
    "사업별 예산 현황",
    "실제 지출과 예정 지출을 나누어 확인합니다.",
    `<div class="admin-finance-summary">${sources
      .map(
        (source) => `<div class="admin-finance-source"><div class="admin-finance-source-heading"><h3>${escape(source)}</h3>${badge("연결 준비")}</div><dl class="admin-finance-values"><div><dt>실제 집행</dt><dd>—</dd></div><div><dt>지출 예정</dt><dd>—</dd></div><div><dt>예상 잔액</dt><dd>—</dd></div></dl></div>`,
      )
      .join("")}</div><div class="admin-card-footer"><span>등록된 예산·집행 자료를 기준으로 표시합니다.</span></div>`,
    "예산현황",
  );
}

function scanShortcut(enabled: boolean | undefined): string {
  return enabled ? `<a class="admin-button is-secondary" data-inventory-quick-scan href="${inventoryQuickScanHref}">${icon("box")}<span>물품 QR 찍기</span></a>` : "";
}

function directorView(context: DashboardContext): string {
  const approvals = `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th scope="col">문서·담당</th><th scope="col">금액·대상</th><th scope="col">상태</th></tr></thead><tbody><tr><td colspan="3" class="admin-empty-cell">${empty("결재 자료 연결 준비", "결재할 문서가 연결되면 현재 결재 순서와 마감을 함께 확인할 수 있습니다.", "approval", go("결재 화면 보기", "결재할 문서", "approval"), true)}</td></tr></tbody></table></div><div class="admin-card-footer"><span>결재 승인과 실제 집행은 구분하여 기록합니다.</span></div>`;
  return `${heading(
    "오늘의 기관 운영",
    "먼저 확인할 결재와 운영 현황을 한눈에 살펴보세요.",
    "원장 업무 공간",
    scanShortcut(context.showInventoryScan) + go("기관 일정", "시간표", "calendar") +
      go("결재할 문서", "결재할 문서", "approval", "primary"),
  )}
  ${dailyStrip("오늘 일정과 마감", "수업·행사·제출 마감이 연결되면 같은 일정에서 확인합니다.", "월중계획·행사")}
  <div class="admin-metrics" aria-label="기관 운영 요약">
    ${metric("결재 대기", "결재 자료 연결 후 표시", "approval", "결재할 문서")}
    ${metric("오늘 수업", "확정 시간표 연결 후 표시", "education", "시간표")}
    ${metric("교육일지 미제출", "제출 대상 회차 연결 후 표시", "file", "교육일지 작업실", "warning")}
    ${metric("확인할 운영 항목", "담당 업무 연결 후 표시", "notification", "알림", "warning")}
  </div>
  <div class="admin-dashboard-grid"><div class="admin-stack">
    ${card("admin-approval-inbox", "결재할 문서", "내 결재 순서인 문서의 근거와 첨부를 확인합니다.", approvals, "결재할 문서")}
    ${card("admin-institution-schedule", "다가오는 주요 일정", "학사일정과 기관 행사를 함께 확인합니다.", empty("기관 일정 연결 준비", "확정된 일정과 담당자가 연결되면 이곳에 표시됩니다.", "calendar", go("월중계획 보기", "월중계획·행사", "calendar"), true), "월중계획·행사")}
  </div><div class="admin-stack">
    ${financePanel()}
    ${card("admin-director-actions", "바로 이어서 할 수 있는 일", "현재 제공되는 작업실과 공동개발을 엽니다.", `<div class="admin-quick-links">${quickLink("교육일지 작업실", "문서 열기·편집·수정본 저장", "교육일지 작업실", "file")}${quickLink("예산 브라우저 연습", "가상자료 전용 · 이 브라우저에 저장", "예산 작업실", "finance")}${quickLink("공동개발 로드맵", "과제와 실제 개발 진행 확인", "로드맵", "roadmap")}</div>`)}
  </div></div>`;
}

function staffView(focus: "education" | "finance", context: DashboardContext): string {
  const finance = focus === "finance";
  const quicks = finance
    ? quickLink("예산 브라우저 연습", "가상자료 전용 · 공동 DB 저장 아님", "예산 작업실", "finance") +
      quickLink("교육일지 작업실", "지출 근거와 연결할 문서 확인", "교육일지 작업실", "file") +
      quickLink("내 계정", "계정·프로젝트 참여 상태", "내 계정", "lock")
    : quickLink("교육일지 작업실", "실제 문서를 열고 작업 이어가기", "교육일지 작업실", "file") +
      quickLink("시간표", "이 브라우저에서 학기별 수업 계획", "시간표", "calendar") +
      quickLink("교육과정", "이 브라우저에서 강사·과목과 서식 준비", "교육과정", "education") +
      quickLink("내 계정", "계정·프로젝트 참여 상태", "내 계정", "lock");

  return `${heading(
    finance ? "오늘의 행정·회계 업무" : "오늘의 교육 업무",
    "내가 맡은 일과 보완 요청을 확인하고 바로 처리하세요.",
    "직원 업무 공간",
    scanShortcut(context.showInventoryScan) + go("내가 올린 문서", "진행·반려", "file") +
      go(finance ? "예산 브라우저 연습" : "교육일지 열기", finance ? "예산 작업실" : "교육일지 작업실", finance ? "finance" : "file", "primary"),
  )}
  ${dailyStrip("담당 업무를 이어서 진행하세요", finance ? "품의·지출·증빙과 예산을 같은 근거로 확인합니다." : "수업 일정부터 출결과 교육일지까지 같은 회차로 연결합니다.", "시간표")}
  <div class="admin-metrics" aria-label="담당 업무 요약">
    ${metric("오늘 할 일", "담당 업무 연결 후 표시", "list", "알림")}
    ${metric("보완 요청", "문서 검토 결과 연결 후 표시", "edit", "진행·반려", "warning")}
    ${metric(finance ? "대조할 집행내역" : "오늘 담당 수업", finance ? "지출·증빙 연결 후 표시" : "확정 시간표 연결 후 표시", finance ? "finance" : "education", finance ? "증빙·장부" : "시간표")}
    ${metric("작성 중인 문서", "내 업무 문서 연결 후 표시", "file", "기안하기")}
  </div>
  <div class="admin-dashboard-grid"><div class="admin-stack">
    ${card("admin-priority-work", "우선 처리할 업무", "담당자·마감·다음 행동을 기준으로 확인합니다.", empty("담당 업무 연결 준비", "배정된 업무와 보완 요청이 연결되면 마감 순으로 표시됩니다.", "list", go("내 문서 진행 보기", "진행·반려", "approval")), "알림")}
    ${card(
      "admin-staff-schedule",
      finance ? "집행 확인 대기" : "오늘의 수업 일정",
      finance ? "결재와 실제 지급 기록을 따로 확인합니다." : "출결·교육일지는 같은 수업 회차에 연결합니다.",
      empty(
        finance ? "집행 자료 연결 준비" : "수업 일정 연결 준비",
        finance ? "실제 지출 자료가 연결되면 원거래·증빙·집행 상태를 대조합니다." : "배정된 수업과 확정 시간표가 연결되면 오늘의 일정을 표시합니다.",
        finance ? "finance" : "calendar",
        go(finance ? "품의·지출 화면 보기" : "시간표 화면 보기", finance ? "품의·지출" : "시간표", finance ? "finance" : "calendar"),
        true,
      ),
      finance ? "품의·지출" : "시간표",
    )}
  </div><div class="admin-stack">
    ${card("admin-staff-shortcuts", "빠른 업무", "문서 작업과 담당 업무를 이어갑니다.", `<div class="admin-quick-links">${quicks}</div>`)}
    ${card("admin-staff-documents", "내 문서 진행 현황", "작성·검토·보완·승인 상태를 구분합니다.", empty("문서 진행 연결 준비", "제출 기록이 연결되면 본인이 작성한 문서의 진행 상태를 확인할 수 있습니다.", "approval", "", true), "진행·반려")}
    ${connectionCard(context)}
  </div></div>`;
}

function instructorView(context: DashboardContext): string {
  const preparation = `<div class="admin-class-empty"><div class="admin-class-empty-heading"><span class="admin-class-mark">${icon("education")}</span>${badge("시간표 연결 준비")}</div><h3>내 수업을 한곳에서</h3><p>배정된 수업이 연결되면 시간·강의실·회차를 확인하고 출결과 교육일지 작성을 이어갈 수 있습니다.</p><div class="admin-class-actions">${go("내 수업 일정", "시간표", "calendar")}${go("교육일지 열기", "교육일지 작업실", "file", "primary")}</div><div class="admin-class-caption">시간표·교육과정 계획은 이 브라우저에 저장됩니다. 공동 문서는 현재 프로젝트 권한으로 확인하며, 수업별 자료·명단 연결은 준비 중입니다.</div></div>`;

  return `${heading(
    "오늘 내 수업",
    "수업을 준비하고 출결과 교육일지 작성을 이어가세요.",
    "외부강사 업무 공간",
    go("내 수업 일정", "시간표", "calendar"),
  )}
  <div class="admin-metrics" aria-label="내 수업 요약">
    ${metric("오늘 내 수업", "배정 시간표 연결 후 표시", "education", "시간표")}
    ${metric("작성할 교육일지", "제출 대상 회차 연결 후 표시", "file", "교육일지 작업실")}
    ${metric("보완 요청", "내 문서 검토 결과 연결 후 표시", "edit", "진행·반려", "warning")}
    ${metric("내 서류 확인", "계약·제출 서류 연결 후 표시", "people", "강사·계약")}
  </div>
  <div class="admin-dashboard-grid"><div class="admin-stack">
    ${card("admin-instructor-classes", "수업 준비와 기록", "내 수업의 일정·출결·교육일지를 이어서 확인합니다.", preparation)}
    ${card("admin-instructor-materials", "수업에 필요한 자료", "본인 수업에 공유된 자료를 확인합니다.", `<div class="admin-quick-links">${quickLink("교육일지 작업실", "문서 열기·편집·수정본 저장", "교육일지 작업실", "file")}${quickLink("수업 자료", "공유자료 화면 보기", "공유자료", "folder")}${quickLink("교재·교구 신청", "구매·물품 화면 보기", "구매·물품", "box")}</div>`)}
  </div><div class="admin-stack">
    ${card("admin-instructor-submissions", "확인하고 제출하기", "본인에게 요청된 보완과 제출 항목을 확인합니다.", empty("제출 현황 연결 준비", "일지·계약 서류의 제출 기록과 보완 요청이 연결되면 표시됩니다.", "edit", go("내 문서 진행 보기", "진행·반려", "approval"), true), "진행·반려")}
    ${card("admin-instructor-pay", "내 강사비", "본인의 출강 근거와 지급 상태를 확인합니다.", `<dl class="admin-detail-list"><div><dt>산정 기간</dt><dd>연결 후 표시</dd></div><div><dt>확정 출강</dt><dd>—</dd></div><div><dt>검토 상태</dt><dd>${badge("자료 연결 준비")}</dd></div><div><dt>실제 지급</dt><dd>지급 기록 연결 후 표시</dd></div></dl><div class="admin-card-footer"><span>결재와 실제 지급 확인은 별도입니다.</span></div>`, "강사비", "내역 보기")}
    ${connectionCard(context)}
  </div></div>`;
}

export function administrationDashboard(
  role: BusinessRole,
  context: DashboardContext,
): string {
  const date = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date());
  const view = role === "director"
    ? directorView(context)
    : role === "staff"
      ? staffView(context.staffFocus === "finance" ? "finance" : "education", context)
      : instructorView(context);

  return `<section class="admin-dashboard" data-business-role="${role}" aria-label="${role === "director" ? "원장" : role === "staff" ? "직원" : "외부강사"} 업무 대시보드">
    ${view}
    ${!context.authenticated || context.connected ? card("admin-development-queue", "공동개발 작업", "기관 운영 자료와 구분된 개발 과제를 확인합니다.", '<div class="admin-card-body admin-development-actions"><button type="button" class="admin-button" data-task-queue="unfinished" aria-label="미완료 개발 작업 보기">미완료 개발 작업 보기</button>' + go("공동개발 로드맵", "로드맵", "roadmap") + '</div>') : ""}
    <footer class="admin-data-caption"><span>${icon("info")}${context.preview ? "업무 화면 미리보기 · " : ""}업무 집계가 연결되면 담당 범위의 실제 자료를 표시합니다.</span><time>${escape(date)} · 서울 기준</time></footer>
  </section>`;
}
