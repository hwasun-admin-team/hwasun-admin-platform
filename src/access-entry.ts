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

const signupSteps = ["계정 만들기", "이메일 인증", "관리자 승인", "이용 시작"];

function signupStepsView(): string {
  return '<section class="access-entry-steps" aria-labelledby="access-entry-steps-title">'
    + '<h2 id="access-entry-steps-title">가입 순서</h2>'
    + '<ol>' + signupSteps.map(step => '<li>' + step + '</li>').join("") + '</ol>'
    + '<p>가입할 때 사용한 브라우저에서 확인 메일을 열어 주세요.</p>'
    + '</section>';
}

/** Entry presentation only. Authentication and access checks stay in the app. */
export function accessEntryView(options: AccessEntryOptions): string {
  const { authenticated, signup, prelaunch, authPanelHtml, accountLabel } = options;
  const mode = authenticated ? "signed-in" : signup ? "signup" : "login";
  const title = authenticated ? "내 계정과 업무 공간" : signup ? "행정망 계정 신청" : "교육원 행정망";
  const identity = authenticated && accountLabel
    ? '<p class="access-entry-account"><span>로그인한 계정</span><strong>' + escape(accountLabel) + '</strong></p>'
    : "";
  const navigation = authenticated
    ? '<button type="button" class="access-entry-browse" data-go="안내">업무 화면으로 이동 <span aria-hidden="true">→</span></button>'
    : prelaunch
      ? '<button type="button" class="access-entry-browse" data-go="' + escape(businessHomePages.director) + '">출시 전 둘러보기 <span aria-hidden="true">→</span></button>'
      : "";

  return '<section class="access-entry access-entry-' + mode + '" aria-labelledby="access-entry-title">'
    + '<header class="access-entry-story">'
    + '<div class="access-entry-logo"><img src="' + escape(institutionLogoUrl) + '" alt="화순장애인평생교육원" width="1134" height="227"></div>'
    + '<h1 id="access-entry-title">' + title + '</h1>'
    + identity
    + (authenticated ? '<p class="access-entry-introduction">배정된 역할과 프로젝트에 따라 업무 공간을 이용할 수 있습니다.</p>' + navigation : "")
    + (mode === "signup" ? signupStepsView() : "")
    + '</header>'
    + '<div class="access-entry-controls">' + authPanelHtml
    + '<p class="access-entry-account-note">행정망 계정은 함께배움 앱 계정과 자동으로 연결되지 않습니다.</p>'
    + (!authenticated && navigation ? '<div class="access-entry-tour">' + navigation + '</div>' : "")
    + '</div>'
    + '</section>';
}
