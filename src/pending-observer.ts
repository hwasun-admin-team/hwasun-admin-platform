import "./signup-onboarding.css";
import { institutionLogoUrl } from "./institution-brand";

/** This mode depends only on verified connectivity, never a signup category. */
export const requiresObserver = (cloudMode: boolean, actorId: string, connected: boolean, initializing = false) => cloudMode && !connected && (!!actorId || initializing);
export const isAccountEntryPage = (page: string) => ["내 계정", "계정 생성"].includes(page);

export function pendingObserverView(checking: boolean): string {
  return `<section id="pending-observer-page" class="pending-observer" aria-labelledby="observer-title">
    <header><p class="eyebrow">WELCOME · 제한된 관찰 화면</p><h1 id="observer-title">업무 권한을 기다리는 동안 둘러보세요</h1><p>관리자 승인 후 이용 가능합니다. 승인까지 시간이 소요될 수 있습니다.</p></header>
    <p class="observer-state" role="status">${checking ? "계정의 연결 상태를 확인하고 있습니다." : "현재 이용 가능한 업무 권한이 확인되지 않았습니다. 승인 여부와 연결 상태는 내 계정에서 확인해 주세요."}</p>
    <div class="observer-steps"><h2>업무 시작 순서</h2><ol><li>계정 만들기</li><li>받은 메일의 Verify(이메일 확인) 누르기</li><li>로그인 후 내 계정에서 기관 신청 상태 확인</li><li>관리자 승인 후 배정된 업무 공간 이용</li></ol></div>
    <div class="observer-area-list" aria-label="기능 안내"><article><h2>교육운영</h2><p>승인받은 담당자가 교육과정·시간표·교육일지를 관리합니다.</p></article><article><h2>행정·기관운영</h2><p>배정된 담당자가 인사·구매·물품 등의 업무를 확인합니다.</p></article><article><h2>내 계정</h2><p>본인의 가입 정보와 기관 연결 상태를 확인하고 비밀번호를 변경할 수 있습니다.</p></article></div>
    <p>이 페이지는 기능 안내입니다. 교육생·직원 명부, 실제 일정, 문서와 재고 자료는 표시하지 않습니다. 가입 구분을 선택한 것만으로는 업무 권한이 부여되지 않습니다.</p>
    <button type="button" class="primary" data-go="내 계정">내 계정 · 연결 상태 확인</button>
  </section>`;
}

export function pendingObserverNavigation(): string {
  return `<aside id="admin-sidebar" class="admin-sidebar observer-sidebar"><nav aria-label="승인 전 메뉴"><button type="button" data-go="안내">관찰 페이지</button><button type="button" data-go="내 계정">내 계정 · 연결 상태</button></nav><p>업무 메뉴는 관리자 승인 후 열립니다.</p></aside>`;
}

export function pendingObserverTopbar(accountHtml: string): string {
  return `<header class="site-header admin-topbar"><a class="brand admin-brand" data-go="안내" href="?view=overview"><img class="admin-institution-logo" src="${institutionLogoUrl}" width="1134" height="227" alt="화순장애인평생교육원"></a><div class="admin-topbar-actions">${accountHtml}</div></header>`;
}
