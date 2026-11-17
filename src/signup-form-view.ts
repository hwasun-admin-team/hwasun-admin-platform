import { MIN_PASSWORD_LENGTH } from "./password-policy";
import type { SignupProfile } from "./signup-profile";
import "./signup-onboarding.css";

const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const signupKindLabels = { instructor: "외부강사", staff: "직원", volunteer: "자원봉사자" } as const;

export function signupProfileFields(disabled: boolean): string {
  const lock = disabled ? "disabled" : "";
  return `<div class="signup-profile-fields"><label>이름<input id="signup-name" name="signupName" autocomplete="name" required maxlength="120" ${lock}></label>
    <label>전화번호<input id="signup-phone" name="signupPhone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="80" placeholder="전체 전화번호를 입력하세요" ${lock}></label>
    <fieldset class="signup-kind-options" aria-describedby="signup-kind-help" ${lock}><legend>가입 구분 · 하나 선택</legend>${Object.entries(signupKindLabels).map(([kind, label]) => `<label><input type="radio" name="signupKind" value="${kind}" required><span>${label}</span></label>`).join("")}</fieldset>
    <p id="signup-kind-help">가입 구분은 관리자 검토를 위한 신청 정보입니다. 업무 권한은 승인 후 별도로 부여됩니다. 이름과 전화번호는 본인 확인과 계정 연결에 사용합니다.</p></div>`;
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
  field.addEventListener("input", () => field.removeAttribute("aria-invalid"), { once: true });
  const dialog = document.createElement("dialog");
  dialog.id = "signup-validation-dialog";
  dialog.className = "signup-validation-dialog";
  dialog.setAttribute("role", "alertdialog");
  dialog.setAttribute("aria-labelledby", "signup-validation-title");
  dialog.setAttribute("aria-describedby", "signup-validation-message");
  dialog.innerHTML = `<h2 id="signup-validation-title">가입 정보를 확인해 주세요</h2><p id="signup-validation-message"></p><p>필수 정보를 입력하고 비밀번호를 ${MIN_PASSWORD_LENGTH}자 이상으로 맞춘 뒤 다시 요청해 주세요.</p><button type="button" id="signup-validation-close" autofocus>확인하고 수정</button>`;
  dialog.querySelector("#signup-validation-message")!.textContent = message;
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (field.isConnected) field.focus();
  }, { once: true });
  dialog.querySelector<HTMLButtonElement>("#signup-validation-close")!.onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();
}
