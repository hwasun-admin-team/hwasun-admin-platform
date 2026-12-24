import { institutionLogoUrl } from "./institution-brand";
import { MIN_PASSWORD_LENGTH } from "./password-policy";

export type AccessEntryOptions = {
  signup: boolean;
  authPanelHtml: string;
  confirmationHtml?: string;
};

const escape = (value: string) => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

export const institutionMark = `<div class="access-entry-logo"><img src="${escape(institutionLogoUrl)}" alt="화순장애인평생교육원" width="1134" height="227"></div>`;

const guideSteps = [
  { title: "계정 만들기", summary: "이름과 연락처, 로그인 정보를 입력하세요.", detail: `본인 이메일과 ${MIN_PASSWORD_LENGTH}자 이상의 비밀번호를 입력하세요.` },
  { title: "이메일 인증", summary: "메일에서 <em>계정인증</em>을 누르세요.", detail: "받은편지함이나 스팸함에서 가장 최근 메일을 열고 ‘계정인증’을 누르세요." },
  { title: "권한 요청", summary: "로그인 후 권한을 연결하세요.", detail: "내 계정에서 ‘권한 연결 신청’을 누르거나 교육원 승인을 기다리세요." },
];
const signupGuide = `<section class="access-entry-guide" aria-labelledby="access-entry-guide-title">
  <h2 id="access-entry-guide-title">처음 이용하시나요?</h2>
  <ol>${guideSteps.map(({title, summary}, index) => `
    <li${index === 1 ? ' class="verify-step"' : ""}>
      <button type="button" class="entry-guide-step" aria-expanded="false" data-disclosure="" aria-controls="entry-tip-${index + 1}">
        <span class="entry-step-number">${index + 1}<span class="entry-form-title">단계</span></span>
        <strong>${title}${index === 1 ? " <b>필수</b>" : ""}</strong>
        <span class="entry-step-summary">${summary}</span>
      </button>
    </li>`).join("")}</ol>
  ${guideSteps.map(({detail}, index) => `<p class="entry-step-tip" id="entry-tip-${index + 1}" hidden>${detail}</p>`).join("")}
</section>`;

/** Only the selected tip expands. Keep form values, focus and the current route intact. */
export function bindEntryGuide(root: HTMLElement) {
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>(".entry-guide-step"));
  // Allow desktop grid sizing to measure collapsed tips without exposing them to readers.
  root.querySelectorAll<HTMLElement>(".entry-step-tip[hidden]").forEach(tip => {
    tip.setAttribute("aria-hidden", "true");
    tip.hidden = false;
  });
  for (const button of buttons) {
    button.onclick = () => {
      const expand = button.getAttribute("aria-expanded") !== "true";
      for (const step of buttons) {
        const selected = expand && step === button;
        step.setAttribute("aria-expanded", String(selected));
        const tip = root.querySelector<HTMLElement>("#" + step.getAttribute("aria-controls"));
        if (tip) tip.setAttribute("aria-hidden", String(!selected));
      }
    };
  }
}

export function accessEntryView({ signup, authPanelHtml, confirmationHtml }: AccessEntryOptions): string {
  return `<section class="access-entry access-entry-${signup ? "signup" : "login"}" aria-labelledby="access-entry-title">
    <header class="access-entry-story">
      ${institutionMark}
      <h1 id="access-entry-title">교육원 행정망</h1>
      ${signupGuide}
      ${signup ? "" : confirmationHtml ?? ""}
    </header>
    <div class="access-entry-controls">${authPanelHtml}</div>
  </section>`;
}
