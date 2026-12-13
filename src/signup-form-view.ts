import { signupInstitution, type SignupProfile } from "./signup-profile";
import "./signup-onboarding.css";

const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const signupKindLabels = { instructor: "외부강사", staff: "직원", volunteer: "자원봉사자" } as const;

export type SignupProfileDraft = { name: string; phone: string; kind?: string };

export function signupProfileFields(disabled: boolean, draft?: SignupProfileDraft): string {
  const lock = disabled ? "disabled" : "";
  return `<div class="signup-profile-fields"><p class="signup-institution">신청 기관 <strong>${signupInstitution.name}</strong></p><label>이름<input id="signup-name" name="signupName" autocomplete="name" required maxlength="120" value="${esc(draft?.name ?? "")}" ${lock}></label>
    <label>전화번호<input id="signup-phone" name="signupPhone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="80" value="${esc(draft?.phone ?? "")}" placeholder="예: 010-1234-5678" ${lock}></label>
    <fieldset class="signup-kind-options" aria-describedby="signup-kind-help" ${lock}><legend>가입 구분</legend><div class="signup-kind-choices">${Object.entries(signupKindLabels).map(([kind, label]) => `<label><input type="radio" name="signupKind" value="${kind}" required ${draft?.kind === kind ? "checked" : ""}><span>${label}</span></label>`).join("")}</div></fieldset>
    <p id="signup-kind-help">해당하는 구분을 하나 선택하세요. 업무 범위는 기관이 가입 정보를 확인한 뒤 지정합니다.</p></div>`;
}

export function signupProfileSummary(profile: SignupProfile | null): string {
  if (!profile) return "";
  return `<section class="signup-own-profile" aria-label="내 가입 정보"><h3>내 가입 정보</h3><dl><dt>이름</dt><dd>${esc(profile.name)}</dd><dt>전화번호</dt><dd>${esc(profile.phone)}</dd><dt>가입 구분</dt><dd>${signupKindLabels[profile.kind]}</dd></dl><p>가입 시 제출한 정보입니다. 실제 이용 권한은 관리자가 확인·승인한 업무 범위를 따릅니다.</p></section>`;
}

export function dismissSignupValidation(): void {
  document.getElementById("signup-validation-dialog")?.remove();
}

/** Native modal provides keyboard focus containment and Escape-to-close. */
export function showSignupValidation(message: string, field: HTMLElement): void {
  dismissSignupValidation();
  field.setAttribute("aria-invalid", "true");
  // Radio choices share a single error, even when the user picks a different option.
  const inputGroup = field.closest(".signup-kind-options") ?? field;
  inputGroup.addEventListener("input", () => field.removeAttribute("aria-invalid"), { once: true });
  const dialog = document.createElement("dialog");
  dialog.id = "signup-validation-dialog";
  dialog.className = "signup-validation-dialog";
  dialog.setAttribute("role", "alertdialog");
  dialog.setAttribute("aria-labelledby", "signup-validation-title");
  dialog.setAttribute("aria-describedby", "signup-validation-message");
  dialog.innerHTML = `<h2 id="signup-validation-title">가입 정보를 확인해 주세요</h2><p id="signup-validation-message"></p><button type="button" id="signup-validation-close" autofocus>확인하고 수정</button>`;
  dialog.querySelector("#signup-validation-message")!.textContent = message;
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (!field.isConnected) return;
    // Native focus may align the field behind the mobile navigation bar.
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "center", inline: "nearest" });
  }, { once: true });
  dialog.querySelector<HTMLButtonElement>("#signup-validation-close")!.onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();
}

export type AuthGuidanceStage = "signup-sent" | "verify-required" | "verification-link" | "expired-link" | "approval-pending" | "request-needed";

const emailConfirmationSteps = [
  "가입할 때 입력한 주소의 받은편지함과 스팸메일함을 확인하세요.",
  "가입한 브라우저에서 가장 최근 메일의 ‘이메일 확인하기’ 버튼이나 가입 확인 링크를 누르세요.",
  "메일이 없다면 로그인 화면에서 가입 이메일을 입력하고 ‘확인 메일 다시 받기’를 누르세요.",
  "이메일을 확인했다면 로그인하고 내 계정에서 기관의 승인 상태를 확인하세요.",
];

const guidance: Record<AuthGuidanceStage, { title: string; message: string; steps?: readonly string[]; button: string }> = {
  "signup-sent": {
    title: "가입 메일을 확인해 주세요",
    message: "이미 이메일을 확인했다면 바로 로그인하세요. 업무를 시작하려면 별도로 기관 승인이 필요합니다.",
    steps: emailConfirmationSteps,
    button: "로그인 화면으로",
  },
  "verify-required": {
    title: "이메일 확인 후 로그인해 주세요",
    message: "이메일 확인을 마친 뒤 다시 로그인하세요. 메일이 오지 않으면 새로 요청할 수 있습니다.",
    steps: emailConfirmationSteps,
    button: "확인",
  },
  "verification-link": {
    title: "로그인으로 확인을 이어가세요",
    message: "이 브라우저에서는 링크로 로그인할 수 없었습니다. 가입한 이메일과 비밀번호로 로그인해 주세요. 이메일 확인이 필요하면 가입한 브라우저에서 가장 최근 메일을 여세요. 메일이 없다면 ‘확인 메일 다시 받기’를 누르세요.",
    button: "로그인 화면으로",
  },
  "expired-link": {
    title: "이 링크는 더 이상 사용할 수 없습니다",
    message: "링크가 만료됐거나 이미 사용됐습니다. 가입을 신청하셨다면 먼저 로그인을 시도하세요. 이메일 확인이 필요하면 ‘확인 메일 다시 받기’를 누르고 가장 최근 메일을 여세요.",
    button: "로그인 화면으로",
  },
  "approval-pending": {
    title: "관리자 승인을 기다리고 있습니다",
    message: "이메일 확인을 마쳤고 기관에 신청이 접수됐습니다. 내 계정에서 신청 상태를 확인하세요. 관리자가 승인하면 배정된 업무를 시작할 수 있습니다.",
    button: "확인",
  },
  "request-needed": {
    title: "기관 연결 상태를 확인해 주세요",
    message: "현재 이용할 수 있는 업무 권한이 없습니다. 내 계정에서 기관을 선택해 연결을 신청하고 담당자의 승인을 기다려 주세요.",
    button: "확인",
  },
};

export function closeAuthGuidance() { document.getElementById("auth-guidance-dialog")?.remove(); }

export function showAuthGuidance(stage: AuthGuidanceStage, focusSelector = "#main"): void {
  closeAuthGuidance();
  const info = guidance[stage], dialog = document.createElement("dialog");
  dialog.id = "auth-guidance-dialog";
  dialog.dataset.stage = stage;
  dialog.className = "signup-validation-dialog";
  dialog.setAttribute("aria-labelledby", "auth-guidance-title");
  dialog.setAttribute("aria-describedby", "auth-guidance-message");
  dialog.innerHTML = '<h2 id="auth-guidance-title"></h2><p id="auth-guidance-message"></p><button type="button" id="auth-guidance-close" autofocus></button>';
  dialog.querySelector("h2")!.textContent = info.title;
  dialog.querySelector("p")!.textContent = info.message;
  if (info.steps) {
    const steps = document.createElement("ol");
    steps.id = "auth-guidance-steps";
    steps.className = "signup-guidance-steps";
    for (const instruction of info.steps) {
      const step = document.createElement("li");
      step.textContent = instruction;
      steps.append(step);
    }
    dialog.querySelector("p")!.after(steps);
    dialog.setAttribute("aria-describedby", "auth-guidance-message auth-guidance-steps");
  }
  const button = dialog.querySelector("button")!;
  button.textContent = info.button;
  button.onclick = () => dialog.close();
  if (document.getElementById("resend-confirmation") &&
      ["signup-sent", "verify-required", "expired-link", "verification-link"].includes(stage)) {
    const help = document.createElement("button");
    help.type = "button";
    help.id = "auth-guidance-help";
    help.textContent = "재발송 방법 보기";
    help.onclick = () => {
      focusSelector = "#confirmation-help";
      dialog.close();
    };
    dialog.append(help);
  }
  dialog.addEventListener("close", () => {
    dialog.remove();
    const target = document.querySelector<HTMLElement>(focusSelector);
    if (!target) return;
    target.focus({ preventScroll: true });
    if (focusSelector === "#main") return;
    // The fixed header can cover a focused hint or input after closing.
    const box = target.getBoundingClientRect();
    const center = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (box.top < 0 || box.bottom > innerHeight || !target.contains(center))
      target.scrollIntoView({ block: "center", inline: "nearest" });
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  // On short screens, native button autofocus can skip the instructions.
  // Keep the normal action focus when the dialog already opens at the top.
  if (dialog.scrollTop > 0) {
    const title = dialog.querySelector("h2")!;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    dialog.scrollTop = 0;
  }
}
