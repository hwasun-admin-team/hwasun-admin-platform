import { institutionLogoUrl } from "./institution-brand";
import { businessHomePages } from "./administration-shell";

export type AccessEntryOptions = {
  authenticated: boolean;
  signup: boolean;
  prelaunch: boolean;
  /** Trusted markup from the existing auth panel; this view adds no auth form. */
  authPanelHtml: string;
  accountLabel?: string;
};

const escape = (value: string) => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

/** Entry presentation only. Authentication and access checks stay in the app. */
export function accessEntryView(options: AccessEntryOptions): string {
  const { authenticated, signup, prelaunch, authPanelHtml, accountLabel } = options;
  const title = authenticated
    ? "내 계정과 업무 공간을 확인하세요"
    : signup ? "행정망 참여를 시작하세요" : "행정 업무를 한곳에서 시작하세요";
  const introduction = authenticated
    ? "참여한 프로젝트와 배정된 업무 영역을 확인한 뒤 작업을 이어가세요."
    : "학사일정과 교육 기록부터 행정 업무까지, 함께 일하는 교육원의 업무 공간입니다.";
  const identity = authenticated && accountLabel
    ? `<p class="access-entry-account"><span>로그인한 계정</span><strong>${escape(accountLabel)}</strong></p>`
    : "";
  const entry = authenticated
    ? `<button type="button" class="access-entry-browse" data-go="안내">업무 화면으로 이동 <span aria-hidden="true">→</span></button>`
    : prelaunch
      ? `<div class="access-entry-tour"><button type="button" class="access-entry-browse" data-go="${escape(businessHomePages.director)}">출시 전 둘러보기 <span aria-hidden="true">→</span></button><p>로그인하지 않고 화면 구성을 확인할 수 있습니다.</p></div>`
      : `<p class="access-entry-launch-note">정식 운영에서는 로그인 후 배정된 업무 공간을 이용합니다.</p>`;

  return `<section class="access-entry" aria-labelledby="access-entry-title">
    <div class="access-entry-story">
      <div class="access-entry-logo"><img src="${escape(institutionLogoUrl)}" alt="화순장애인평생교육원" width="1134" height="227"></div>
      <p class="access-entry-eyebrow">교육과 행정을 잇는 업무 공간</p>
      <h1 id="access-entry-title">${title}</h1>
      <p class="access-entry-introduction">${introduction}</p>
      ${identity}
    </div>
    <div class="access-entry-controls">${authPanelHtml}<p class="access-entry-account-note">행정망 계정은 함께배움 앱 계정과 자동으로 연결되지 않습니다.</p></div>
    <div class="access-entry-context">
      <section class="access-entry-areas" aria-label="업무 영역 안내">
        <h2>함께 일하는 세 가지 업무 영역</h2>
        <div class="access-entry-area-list">
          <article><span class="access-entry-area-symbol" aria-hidden="true">01</span><div><h3>원장</h3><p>기관 운영 · 결재 · 전체 현황</p></div></article>
          <article><span class="access-entry-area-symbol" aria-hidden="true">02</span><div><h3>교육·행정 직원</h3><p>학사일정 · 교육 기록 · 행정·회계</p></div></article>
          <article><span class="access-entry-area-symbol" aria-hidden="true">03</span><div><h3>외부강사</h3><p>담당 수업 · 출결 · 교육일지</p></div></article>
        </div>
        <p class="access-entry-role-note">로그인 후 교육원에서 배정한 역할과 프로젝트에 따라 이용 영역이 정해집니다.</p>
      </section>
      ${entry}
    </div>
  </section>`;
}
