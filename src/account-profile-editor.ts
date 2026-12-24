import { AccountPasswordError, type AccountPasswordRepository } from "./account-password-repository";
import { validDisplayName, validEmail, type AccountProfile, type ProfileField } from "./account-profile";
import { escapePageText as esc } from "./role-page-groups";

export type AccountOptions = {
  actorId: () => string;
  canStart: () => boolean;
  onBusyChange: (busy: boolean) => void;
  onProfile?: (profile: AccountProfile) => void;
};
const fieldLabels = { displayName: "계정명", email: "로그인 이메일" };

export class AccountProfileEditor {
  private host: HTMLElement | null = null;
  private profile: AccountProfile | null = null;
  private request: AbortController | null = null;
  private editing: ProfileField | null = null;
  private draft = "";
  private message = "";
  private failed = false;
  private writing = false;
  constructor(private repository: AccountPasswordRepository | null, private options: AccountOptions) {}
  get busy() { return this.writing; }
  get dirty() { return !!this.editing && this.draft !== this.profile?.[this.editing]; }
  clear() {
    this.request?.abort(); this.request = null;
    this.host?.replaceChildren();
    this.host = null; this.profile = null; this.editing = null;
    this.draft = this.message = ""; this.writing = this.failed = false;
  }
  mount(host: HTMLElement) {
    this.host = host;
    if (!this.profile && !this.request && !this.failed) void this.run();
    else this.draw();
  }
  private async run(change?: { field: ProfileField; value: string }) {
    const actor = this.options.actorId();
    if (!actor || !this.repository || this.request || (change && (!this.profile || !this.options.canStart()))) return;
    const controller = this.request = new AbortController();
    const isCurrent = () => actor === this.options.actorId() && this.request === controller && !controller.signal.aborted;
    const context = { signal: controller.signal, isCurrent };
    this.message = change ? "변경을 확인하고 있습니다." : "계정 정보를 확인하고 있습니다.";
    this.failed = false;
    this.writing = !!change;
    if (change) this.options.onBusyChange(true);
    this.draw();
    try {
      const profile = change ? await this.repository.updateProfile(this.profile!, change.field, change.value, context)
        : await this.repository.profile(actor, context);
      if (!isCurrent() || profile.actorId !== actor) return;
      this.profile = profile;
      if (change) {
        this.editing = null; this.draft = "";
        this.message = change.field === "displayName" ? "계정명을 변경했습니다." :
          profile.emailVerified && profile.email.toLowerCase() === change.value.toLowerCase()
            ? "로그인 이메일을 변경했습니다." : "이메일 변경을 요청했습니다. 현재 주소와 새 주소의 받은편지함을 확인해 주세요.";
      } else {
        this.message = "";
      }
      this.options.onProfile?.(profile);
    } catch (error) {
      if (!isCurrent()) return;
      this.failed = true;
      this.message = error instanceof AccountPasswordError ? error.message : "계정 정보를 확인하지 못했습니다. 다시 확인해 주세요.";
    } finally {
      if (isCurrent()) {
        this.request = null; this.writing = false;
        if (change) this.options.onBusyChange(false);
        this.draw();
        if (change) this.focus(this.failed ? "#ap-edit-input" : "#ap-edit-" + change.field);
      }
    }
  }
  private focus(selector: string) { this.host?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }); }
  private row(field: ProfileField, profile: AccountProfile) {
    const email = field === "email";
    const label = fieldLabels[field];
    const status = email ? `<span class="ap-address-state">${profile.emailVerified ? "인증 완료" : "인증 확인 필요"}</span>` : "";
    const pending = email && profile.pendingEmail ? `<small>변경 확인 대기 · ${esc(profile.pendingEmail)}</small>` : "";
    const hint = email ? "인증 메일의 안내에 따라 확인을 마치면 새 주소로 로그인할 수 있습니다."
      : "내 계정에 표시할 이름입니다. 가입 시 이름과 교육원 명부는 그대로 유지됩니다.";
    if (this.editing === field) {
      return `<div class="ap-row ap-edit-row"><label for="ap-edit-input">${email ? "새 이메일" : "계정명"}</label>
        <div><input id="ap-edit-input" type="${email ? "email" : "text"}" autocomplete="${email ? "email" : "nickname"}"
          maxlength="${email ? 254 : 120}" value="${esc(this.draft)}" aria-describedby="ap-edit-help ap-profile-status" ${this.request ? "disabled" : ""}>
          <small id="ap-edit-help">${hint}</small></div>
        <div class="ap-actions"><button type="button" id="ap-cancel" ${this.request ? "disabled" : ""}>취소</button>
          <button type="button" id="ap-review" class="primary" ${this.dirty && !this.request ? "" : "disabled"}>${email ? "이메일 변경" : "저장"}</button></div></div>`;
    }
    return `<div class="ap-row"><strong>${label}</strong>
      <div><span>${esc(profile[field] || "미설정")}</span>${status}${pending}</div>
      <button type="button" id="ap-edit-${field}" ${this.editing || this.request ? "disabled" : ""}>${email ? "이메일 변경" : "계정명 변경"}</button></div>`;
  }
  private review() {
    if (!this.profile || !this.editing || this.request || !this.host?.isConnected) return;
    const field = this.editing, value = this.draft.trim(), email = field === "email";
    const input = this.host.querySelector<HTMLInputElement>("#ap-edit-input")!;
    const same = email ? value.toLowerCase() === this.profile.email.toLowerCase() : value === this.profile.displayName;
    if (same || (email ? !validEmail(value) || !input.validity.valid : !validDisplayName(value))) {
      this.message = same ? "현재 값과 다르게 입력해 주세요." : email ? "올바른 이메일을 입력해 주세요." : "계정명을 1~120자로 입력해 주세요.";
      this.failed = true; this.draw(); this.focus("#ap-edit-input"); return;
    }
    const dialog = this.host.querySelector<HTMLDialogElement>("dialog")!;
    dialog.innerHTML = `<h3 id="ap-confirm-title">${fieldLabels[field]} 변경</h3>
      <dl><dt>변경 전</dt><dd>${esc(this.profile[field] || "미설정")}</dd><dt>변경 후</dt><dd>${esc(value)}</dd></dl>
      <p>${email ? "변경을 확인하는 메일을 요청합니다. 현재 주소와 새 주소의 메일함을 모두 확인해 주세요." : "표시할 이름을 변경합니다. 업무 권한은 그대로 유지됩니다."}</p>
      <div class="ap-actions"><button type="button" id="ap-back" autofocus>돌아가기</button>
      <button type="button" id="ap-confirm" class="primary">${email ? "확인 메일 요청" : "변경 확인"}</button></div>`;
    dialog.querySelector<HTMLButtonElement>("#ap-back")!.onclick = () => dialog.close();
    dialog.querySelector<HTMLButtonElement>("#ap-confirm")!.onclick = () => {
      if (!dialog.open || !this.host?.contains(dialog) || !this.host.isConnected || this.request) return;
      dialog.close(); void this.run({ field, value });
    };
    dialog.showModal();
  }
  private draw() {
    const host = this.host;
    if (!host) return;
    host.innerHTML = `<div class="ap-heading"><h2>계정 설정</h2>
      <button type="button" class="ap-reload" ${this.request ? "disabled" : ""}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/></svg>다시 확인</button></div>
      ${this.profile ? this.row("displayName", this.profile) + this.row("email", this.profile) : ""}
      <p id="ap-profile-status" class="ap-notice${this.failed ? " ap-error" : ""}" role="status" aria-live="polite">${esc(this.message)}</p>
      <dialog class="ap-confirm" aria-labelledby="ap-confirm-title"></dialog>`;
    host.querySelector<HTMLButtonElement>(".ap-reload")!.onclick = () => void this.run();
    for (const field of ["displayName", "email"] as const) {
      const edit = host.querySelector<HTMLButtonElement>("#ap-edit-" + field);
      if (edit) edit.onclick = () => {
        if (!this.profile || this.editing || this.request) return;
        this.editing = field; this.draft = this.profile[field]; this.message = ""; this.failed = false;
        this.draw(); this.focus("#ap-edit-input");
      };
    }
    const input = host.querySelector<HTMLInputElement>("#ap-edit-input");
    if (!input) return;
    const review = host.querySelector<HTMLButtonElement>("#ap-review")!;
    input.oninput = () => {
      this.draft = input.value; review.disabled = !this.dirty;
      host.querySelector<HTMLElement>("#ap-profile-status")!.textContent = "";
    };
    host.querySelector<HTMLButtonElement>("#ap-cancel")!.onclick = () => {
      const field = this.editing;
      this.draft = this.message = ""; this.editing = null; this.failed = false;
      this.draw(); this.focus("#ap-edit-" + field);
    };
    review.onclick = () => this.review();
  }
}
