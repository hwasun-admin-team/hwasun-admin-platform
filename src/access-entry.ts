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

const signupSteps = [
  ["계정 신청", "이름, 전화번호와 가입 구분을 입력하고 이메일 주소로 계정을 신청합니다."],
  ["이메일 인증", "가장 최근 확인 메일의 링크를 가입을 진행한 브라우저에서 열고 로그인합니다."],
  ["기관 승인", "내 계정에서 신청 상태를 확인합니다. 기관이 승인한 뒤 배정된 업무를 시작할 수 있습니다."],
] as const;

function signupStepsView(expanded: boolean): string {
  const steps = "<ol>" + signupSteps.map(([title, description]) =>
    `<li><strong>${title}</strong><span>${description}</span></li>`
  ).join("") + "</ol>";
  return expanded
    ? `<section class="access-entry-guide" aria-labelledby="access-entry-guide-title"><h2 id="access-entry-guide-title">가입 절차</h2>${steps}</section>`
    : `<details class="access-entry-guide"><summary>가입과 승인 절차 보기</summary>${steps}</details>`;
}

/** Entry presentation only. Authentication and access checks stay in the app. */
export function accessEntryView(options: AccessEntryOptions): string {
  const { authenticated, signup, prelaunch, authPanelHtml, accountLabel } = options;
  const mode = authenticated ? "signed-in" : signup ? "signup" : "login";
  const title = authenticated ? "내 계정과 업무 공간" : signup ? "행정망 계정 신청" : "교육원 행정망";
  const introduction = authenticated
    ? "연결된 기관과 프로젝트, 계정 보안을 확인하세요."
    : signup
      ? "외부강사, 직원, 자원봉사자는 계정을 신청할 수 있습니다."
      : "교육원 업무에 사용하는 이메일로 로그인하세요.";
  const identity = authenticated && accountLabel
    ? `<p class="access-entry-account"><span>로그인한 계정</span><strong>${escape(accountLabel)}</strong></p>`
    : "";
  const navigation = authenticated
    ? `<button type="button" class="access-entry-browse" data-go="안내">업무 화면으로 이동 <span aria-hidden="true">→</span></button>`
    : prelaunch
      ? `<button type="button" class="access-entry-browse" data-go="${escape(businessHomePages.director)}">출시 전 둘러보기 <span aria-hidden="true">→</span></button>`
      : "";

  const context = authenticated ? "" : `<div class="access-entry-context">${signupStepsView(signup)}${navigation ? `<div class="access-entry-tour">${navigation}</div>` : ""}</div>`;

  return `<section class="access-entry access-entry-${mode}${prelaunch ? "" : " access-entry-live"}" aria-labelledby="access-entry-title">
    <header class="access-entry-story">
      <div class="access-entry-logo"><img src="${escape(institutionLogoUrl)}" alt="화순장애인평생교육원" width="1134" height="227"></div>
      <h1 id="access-entry-title">${title}</h1>
      <p class="access-entry-introduction">${introduction}</p>
      ${identity}
      ${authenticated ? `<div class="access-entry-tour">${navigation}</div>` : ""}
    </header>
    ${signup ? context : ""}
    <div class="access-entry-controls">${authPanelHtml}
      ${authenticated ? "" : '<p class="access-entry-account-note">행정망 계정은 함께배움 앱, ChatGPT 계정과 각각 관리됩니다.</p>'}
    </div>
    ${signup ? "" : context}
  </section>`;
}
