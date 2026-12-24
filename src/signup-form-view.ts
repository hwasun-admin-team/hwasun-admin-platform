import "./signup-onboarding.css";

const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const signupKindLabels = { instructor: "외부강사", staff: "직원", volunteer: "자원봉사자" } as const;

export type SignupProfileDraft = { name: string; phone: string; kind?: string };

export function signupProfileFields(disabled: boolean, draft?: SignupProfileDraft): string {
  const lock = disabled ? "disabled" : "";
  return `<div class="signup-profile-fields"><label>이름<input id="signup-name" name="signupName" autocomplete="name" required maxlength="120" value="${esc(draft?.name ?? "")}" ${lock}></label>
    <label>전화번호<input id="signup-phone" name="signupPhone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="80" value="${esc(draft?.phone ?? "")}" placeholder="예: 010-1234-5678" ${lock}></label>
    <fieldset class="signup-kind-options" aria-describedby="signup-kind-help" ${lock}><legend>가입 구분</legend><div class="signup-kind-choices">${Object.entries(signupKindLabels).map(([kind, label]) => `<label><input type="radio" name="signupKind" value="${kind}" required ${draft?.kind === kind ? "checked" : ""}><span>${label}</span></label>`).join("")}</div></fieldset>
    <p id="signup-kind-help">해당하는 항목을 하나 선택하세요.</p></div>`;
}

export function dismissSignupValidation(): void {
  document.getElementById("signup-validation-dialog")?.remove();
}

function dialogIcon(kind: "mail" | "warning" | "info"): string {
  const drawing = {
    mail: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="m3.5 6.5 7 5.2a2.5 2.5 0 0 0 3 0l7-5.2"/>',
    warning: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.4M12 16.4v.1"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16.5v-5.4M12 7.5v.1"/>',
  };
  return `<span aria-hidden="true" class="signup-dialog-icon">
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${drawing[kind]}</svg>
  </span>`;
}

function openDialog(dialog: HTMLDialogElement) {
  document.body.append(dialog);
  dialog.showModal();
  // On short screens, autofocus on the button can scroll past the instructions.
  if (dialog.scrollTop > 0) {
    const title = dialog.querySelector("h2")!;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    dialog.scrollTop = 0;
  }
}

/** Native modal provides keyboard focus containment and Escape-to-close. */
export function showSignupValidation(message: string, field: HTMLElement, onEdit: () => void): void {
  dismissSignupValidation();
  field.setAttribute("aria-invalid", "true");
  // Radio choices share a single error, even when the user picks a different option.
  const inputGroup = field.closest(".signup-kind-options") ?? field;
  inputGroup.addEventListener("input", () => {
    field.removeAttribute("aria-invalid");
    onEdit();
  }, { once: true });
  const dialog = document.createElement("dialog");
  dialog.id = "signup-validation-dialog";
  dialog.className = "signup-validation-dialog";
  dialog.setAttribute("role", "alertdialog");
  dialog.setAttribute("aria-labelledby", "signup-validation-title");
  dialog.setAttribute("aria-describedby", "signup-validation-message");
  dialog.innerHTML = `${dialogIcon("warning")}
    <h2 id="signup-validation-title">가입 정보를 확인해 주세요</h2>
    <p id="signup-validation-message"></p>
    <button type="button" id="signup-validation-close" autofocus>확인하고 수정</button>`;
  dialog.querySelector("#signup-validation-message")!.textContent = message;
  function focusInvalidField() {
    if (!field.isConnected) return;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
  }
  dialog.addEventListener("close", () => {
    dialog.remove();
    focusInvalidField();
  }, { once: true });
  dialog.querySelector<HTMLButtonElement>("#signup-validation-close")!.onclick = () => dialog.close();
  // The browser restores the opener on close, including Escape. Anchor it to
  // the invalid field to avoid a late scroll back to the form's submit button.
  focusInvalidField();
  openDialog(dialog);
}

export type AuthGuidanceStage = "signup-sent" | "verify-required" | "approval-pending" | "request-needed";

const confirmationMessage = "가장 최근 메일에서 계정인증을 눌러 주세요.\n메일이 없으면 스팸함도 확인해 주세요.";
const guidance: Record<AuthGuidanceStage, { title: string; message: string; button: string }> = {
  "signup-sent": {
    title: "가입 메일을 확인해 주세요",
    message: confirmationMessage + "\n이미 인증했다면 새 메일 없이 로그인하세요.",
    button: "로그인 화면으로",
  },
  "verify-required": {
    title: "이메일 확인 후 로그인해 주세요",
    message: confirmationMessage,
    button: "확인",
  },
  "approval-pending": {
    title: "권한 연결 신청을 확인해 주세요",
    message: "내 계정에서 가입 정보로 권한을 연결하거나 교육원 담당자의 승인을 기다릴 수 있습니다.",
    button: "확인",
  },
  "request-needed": {
    title: "교육원에 권한을 요청해 주세요",
    message: "담당자가 승인하면 행정망을 이용할 수 있습니다.",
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
  const mail = stage !== "approval-pending" && stage !== "request-needed";
  dialog.innerHTML = `${dialogIcon(mail ? "mail" : "info")}
    <h2 id="auth-guidance-title"></h2>
    <p id="auth-guidance-message"></p>
    <button type="button" id="auth-guidance-close" autofocus></button>`;
  dialog.querySelector("h2")!.textContent = info.title;
  dialog.querySelector("p")!.innerHTML = esc(info.message).replace("계정인증", "<strong>계정인증</strong>");
  const button = dialog.querySelector("button")!;
  button.textContent = info.button;
  button.onclick = () => dialog.close();
  if (mail && document.getElementById("resend-confirmation")) {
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
  openDialog(dialog);
}
