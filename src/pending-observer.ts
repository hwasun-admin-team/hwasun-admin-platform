import "./signup-onboarding.css";
import { institutionLogoUrl } from "./institution-brand";
import { topbarLogoutButton, type TopbarLogoutAction } from "./administration-shell";

/** This mode depends only on verified connectivity, never a signup category. */
export const requiresObserver = (cloudMode: boolean, actorId: string, connected: boolean, initializing = false) => cloudMode && !connected && (!!actorId || initializing);
export const isAccountEntryPage = (page: string) => ["내 계정", "계정 생성"].includes(page);

type PendingObserverStage = "approval-pending" | "request-needed";

export function pendingObserverView(checking: boolean, stage?: PendingObserverStage | null): string {
  const awaitingApproval = !checking && stage === "approval-pending";
  const requestNeeded = !checking && stage === "request-needed";
  const title = checking ? "계정 상태를 확인하고 있습니다"
    : awaitingApproval ? "관리자 승인 대기 중"
    : requestNeeded ? "소속 기관 연결을 신청해 주세요"
    : "업무 이용 상태를 확인해 주세요";
  const status = checking ? "확인이 끝나면 다음 할 일을 안내합니다."
    : awaitingApproval ? "관리자가 승인하면 배정된 업무를 이용할 수 있습니다."
    : requestNeeded ? "기관 연결이 확인되지 않았습니다. 내 계정에서 소속 기관을 선택하고 신청해 주세요. 관리자 승인 후 업무를 이용할 수 있습니다."
    : "업무 이용 권한이 확인되지 않았습니다. 내 계정에서 소속과 신청 상태를 확인해 주세요.";
  return `<section id="pending-observer-page" class="pending-observer" aria-labelledby="observer-title">
    <h1 id="observer-title">${title}</h1>
    <p class="observer-state" role="status">${status}</p>
    ${awaitingApproval ? `<section class="observer-steps" aria-labelledby="observer-steps-title">
      <h2 id="observer-steps-title">가입 진행 상태</h2>
      <ol>
        <li><strong>완료</strong> 계정 만들기</li>
        <li><strong>완료</strong> 이메일 확인</li>
        <li aria-current="step"><strong>대기 중</strong> 관리자 승인</li>
      </ol>
    </section>` : ""}
    <button type="button" class="primary" data-go="내 계정">내 계정 열기</button>
  </section>`;
}

export function pendingObserverNavigation(): string {
  return `<aside id="admin-sidebar" class="admin-sidebar observer-sidebar"><nav aria-label="승인 전 메뉴">
    <button type="button" data-go="안내">이용 안내</button><button type="button" data-go="내 계정">내 계정</button>
  </nav></aside>`;
}

export function pendingObserverTopbar(accountHtml: string, logout?: TopbarLogoutAction): string {
  return `<header class="site-header admin-topbar"><a class="brand admin-brand" data-go="안내" href="?view=overview"><img class="admin-institution-logo" src="${institutionLogoUrl}" width="1134" height="227" alt="화순장애인평생교육원"></a><div class="admin-topbar-actions">${accountHtml}${topbarLogoutButton(logout)}</div></header>`;
}
