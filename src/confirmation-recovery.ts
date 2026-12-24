import { institutionMark } from "./access-entry";
import type { SignupLinkResult } from "./signup-link";
import "./confirmation-recovery.css";

const titles = {
  expired: "인증 링크를 사용할 수 없습니다",
  exchange: "자동 로그인을 완료하지 못했습니다",
  invalid: "인증 링크를 확인할 수 없습니다",
};

const drawings = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  mail: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="m3.5 6.5 7 5.2a2.5 2.5 0 0 0 3 0l7-5.2"/>',
  devices: '<path d="M11 17H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1M9 17v3m-3 0h5"/><rect x="14" y="10" width="8" height="11" rx="1.5"/><path d="M17.5 18.4h1"/>',
  phone: '<path d="M6 3H4.7A1.7 1.7 0 0 0 3 4.8C3.7 13.5 10.5 20.3 19.2 21a1.7 1.7 0 0 0 1.8-1.7v-3a1.7 1.7 0 0 0-1.4-1.7l-3.1-.6a1.7 1.7 0 0 0-1.6.5l-1.4 1.4a14 14 0 0 1-5.4-5.4l1.4-1.4a1.7 1.7 0 0 0 .5-1.6l-.6-3.1A1.7 1.7 0 0 0 7.7 3Z"/>',
};

function icon(name: keyof typeof drawings) {
  return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${drawings[name]}</svg>`;
}

export function confirmationRecoveryView(reason: SignupLinkResult, signedIn: boolean): string {
  const switchDialog = signedIn ? `<dialog class="signup-validation-dialog" id="recovery-switch" aria-labelledby="switch-title" aria-describedby="switch-note">
    <h2 id="switch-title">현재 계정에서 로그아웃할까요?</h2>
    <p id="switch-note">이 브라우저의 다른 탭도 로그아웃됩니다. 작성 중인 내용이 있으면 먼저 저장해 주세요.</p>
    <form method="dialog">
      <button value="continue">로그아웃하고 계속</button>
      <button value="cancel" autofocus>취소</button>
    </form>
  </dialog>` : "";
  if (reason === "confirmed") return `<section id="confirmation-recovery" data-confirmed aria-labelledby="recovery-title">
    <header>
      ${institutionMark}
      <h1 id="recovery-title" tabindex="-1">이메일 인증이 완료되었습니다</h1>
      <p>이제 가입한 이메일과 비밀번호로 로그인할 수 있습니다.</p>
    </header>
    <div class="recovery-body">
      <p>${signedIn
        ? "이 브라우저에는 이미 로그인한 계정이 있습니다. 가입한 계정과 다르면 ‘다른 계정으로 로그인’을 선택하세요."
        : "로그인 후 내 계정에서 ‘권한 연결 신청’을 선택하세요. 자동으로 연결되지 않으면 교육원에서 승인한 뒤 업무를 시작할 수 있습니다."}</p>
      <div class="recovery-actions">
        ${signedIn ? '<button type="button" class="primary" id="recovery-current">현재 계정으로 계속하기</button>' : ""}
        <button type="button" id="recovery-login"${signedIn ? "" : ' class="primary"'}>${signedIn ? "다른 계정으로 로그인" : "로그인하기"}</button>
      </div>
    </div>
  </section>${switchDialog}`;
  return `<section id="confirmation-recovery" aria-labelledby="recovery-title">
    <header>
      ${institutionMark}
      <h1 id="recovery-title" tabindex="-1">${titles[reason]}</h1>
      <p>계정을 새로 만들 필요는 없습니다.</p>
    </header>
    <div class="recovery-body">
      <p>이메일 인증은 이미 완료됐을 수 있습니다.<br>${signedIn
        ? "현재 계정이 가입한 계정과 다르면 ‘먼저 로그인하기’를 선택하세요."
        : "가입한 이메일과 비밀번호로 먼저 로그인해 보세요."}</p>
      <div class="recovery-actions">
        ${signedIn ? '<button type="button" class="primary" id="recovery-current">현재 계정으로 계속하기</button>' : ""}
        <button type="button" id="recovery-login"${signedIn ? "" : ' class="primary"'}>먼저 로그인하기</button>
        <button type="button" id="recovery-resend" aria-describedby="recovery-resend-help">인증 메일 다시받기</button>
      </div>
      <p id="recovery-resend-help">인증이 필요하다고 나오면 새 메일을 요청하세요. <strong>가장 최근 메일</strong>에서 <strong>계정인증</strong>을 눌러 주세요.</p>
      <h2 id="recovery-causes-title">가능한 원인과 해결 방법</h2>
      <ul id="recovery-causes" aria-labelledby="recovery-causes-title">
        <li><details name="link-help">
          <summary>${icon("clock")}오래된 인증 링크가 만료된 경우</summary>
          <p>가입한 이메일로 로그인해 보세요. 인증 안내가 다시 나오면 새 메일을 요청하고 도착한 즉시 열어 주세요.</p>
        </details></li>
        <li><details name="link-help">
          <summary>${icon("mail")}이미 사용했거나 재발송 전 메일을 연 경우</summary>
          <p>로그인이 되면 인증을 다시 할 필요가 없습니다. 메일이 여러 통이면 받은 시각을 확인하고 마지막 메일만 사용하세요.</p>
        </details></li>
        <li><details name="link-help">
          <summary>${icon("devices")}이전 메일을 다른 기기나 브라우저에서 연 경우</summary>
          <p>이전 방식의 링크는 자동 로그인이 되지 않을 수 있습니다. 먼저 로그인해 보세요. 새로 요청한 인증 메일은 다른 기기에서도 열 수 있습니다.</p>
        </details></li>
      </ul>
      <a class="recovery-contact" href="tel:0613728396">${icon("phone")}교육원 문의 <strong>061-372-8396</strong></a>
    </div>
  </section>${switchDialog}`;
}
