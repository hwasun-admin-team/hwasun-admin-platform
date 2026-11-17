import { MIN_PASSWORD_LENGTH, validateNewPassword } from "./password-policy";
import { AccountPasswordError, type AccountPasswordRepository, type PasswordChangeInput } from "./account-password-repository";
import "./account-password-workspace.css";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
type Options = { actorId: () => string; canStart: () => boolean; onBusyChange: (busy: boolean) => void };

/** Passwords exist only in the input DOM and the explicit, short-lived Auth request. */
export class AccountPasswordWorkspace {
  private host: HTMLElement | null = null;
  private actor = "";
  private generation = 0;
  private pending = false;
  private expanded = false;
  private requireCurrent = false;
  private requireNonce = false;
  private message = "";
  private failed = false;
  private controller: AbortController | null = null;
  private readonly hideSecrets = () => { if (document.hidden) this.clearFields(); };

  constructor(private readonly repository: AccountPasswordRepository | null, private readonly options: Options) {}
  get busy() { return this.pending; }
  get hasPendingWork() { return this.pending; }
  view() { return '<section id="account-password-workspace" class="account-password-workspace" aria-label="본인 계정 비밀번호 변경"></section>'; }
  connect(actorId: string) {
    if (!actorId) { this.clear(); return; }
    if (actorId === this.actor) return;
    this.clear(); this.actor = actorId;
  }
  mount(host: HTMLElement) {
    this.host = host;
    document.removeEventListener("visibilitychange", this.hideSecrets);
    document.addEventListener("visibilitychange", this.hideSecrets);
    this.draw();
  }
  clear() {
    this.clearFields(); this.controller?.abort(); this.controller = null;
    this.generation++; this.pending = false; this.actor = ""; this.expanded = false;
    this.requireCurrent = false; this.requireNonce = false; this.message = ""; this.failed = false;
    document.removeEventListener("visibilitychange", this.hideSecrets);
    // The owner releases its auth lock while clearing the rest of the private view.
    this.draw();
  }
  leave() {
    if (this.pending) { this.message = "비밀번호 변경 요청을 확인한 뒤 이동해 주세요."; this.draw(); return false; }
    this.clear(); this.host = null; return true;
  }
  private clearFields() { this.host?.querySelectorAll<HTMLInputElement>("input").forEach(input => input.value = ""); }
  private current(generation: number, actor: string) { return generation === this.generation && this.actor === actor && this.options.actorId() === actor && !this.controller?.signal.aborted; }
  private async submit() {
    if (!this.repository || !this.actor || this.pending || !this.options.canStart()) return;
    const value = (id: string) => this.host?.querySelector<HTMLInputElement>(`#${id}`)?.value ?? "";
    const password = value("ap-new-password"), confirmation = value("ap-confirm-password");
    const validation = validateNewPassword(password, confirmation);
    if (validation) {
      this.clearFields(); this.message = validation; this.failed = true; this.draw();
      this.host?.querySelector<HTMLInputElement>("#ap-new-password")?.focus(); return;
    }
    const input: PasswordChangeInput = { password };
    if (this.requireCurrent) {
      if (!value("ap-current-password")) { this.clearFields(); this.message = "현재 비밀번호를 입력하고 새 비밀번호를 다시 확인해 주세요."; this.failed = true; this.draw(); this.host?.querySelector<HTMLInputElement>("#ap-current-password")?.focus(); return; }
      input.currentPassword = value("ap-current-password");
    }
    if (this.requireNonce) {
      if (!value("ap-nonce").trim()) { this.clearFields(); this.message = "인증 코드를 입력하고 새 비밀번호를 다시 확인해 주세요."; this.failed = true; this.draw(); this.host?.querySelector<HTMLInputElement>("#ap-nonce")?.focus(); return; }
      input.nonce = value("ap-nonce").trim();
    }
    this.clearFields();
    const generation = this.generation, actor = this.actor;
    this.controller = new AbortController(); const signal = this.controller.signal;
    this.pending = true; this.message = "로그인한 본인 계정과 변경 결과를 확인하고 있습니다."; this.failed = false;
    this.options.onBusyChange(true); this.draw();
    try {
      await this.repository.change(actor, input, { isCurrent: () => this.current(generation, actor), signal });
      if (!this.current(generation, actor)) return;
      this.requireCurrent = false; this.requireNonce = false;
      this.message = "비밀번호를 변경했습니다. 다음 로그인부터 새 비밀번호를 사용하세요.";
    } catch (error) {
      if (!this.current(generation, actor)) return;
      this.failed = true;
      if (error instanceof AccountPasswordError) {
        if (["current_password_required", "current_password_invalid"].includes(error.code)) this.requireCurrent = true;
        if (["reauthentication_needed", "reauthentication_not_valid", "otp_expired"].includes(error.code)) this.requireNonce = true;
        this.message = error.uncertain
          ? "비밀번호 변경 결과를 확인하지 못했습니다. 자동으로 다시 요청하지 않습니다. 다음 로그인에서 새 비밀번호를 확인한 뒤 필요하면 다시 변경해 주세요."
          : error.message;
      } else this.message = "비밀번호 변경 결과를 확인하지 못했습니다. 자동으로 다시 요청하지 않으니 로그인 상태를 확인해 주세요.";
    } finally {
      input.password = ""; input.currentPassword = ""; input.nonce = "";
      if (generation === this.generation && this.actor === actor) {
        this.pending = false; this.controller = null; this.clearFields(); this.options.onBusyChange(false); this.draw();
        if (this.failed) this.host?.querySelector<HTMLInputElement>(this.requireCurrent ? "#ap-current-password" : this.requireNonce ? "#ap-nonce" : "#ap-new-password")?.focus();
      }
    }
  }
  private async sendCode() {
    if (!this.repository || !this.actor || !this.requireNonce || this.pending || !this.options.canStart()) return;
    const generation = this.generation, actor = this.actor;
    this.clearFields(); this.controller = new AbortController(); const signal = this.controller.signal;
    this.pending = true; this.failed = false; this.message = "본인 확인 코드 발송을 요청하고 있습니다.";
    this.options.onBusyChange(true); this.draw();
    try {
      await this.repository.reauthenticate(actor, { isCurrent: () => this.current(generation, actor), signal });
      if (!this.current(generation, actor)) return;
      this.message = "인증 코드 발송을 요청했습니다. 계정의 이메일 또는 휴대전화에서 확인한 코드를 입력하고 새 비밀번호를 다시 입력하세요.";
    } catch (error) {
      if (!this.current(generation, actor)) return;
      this.failed = true; this.message = error instanceof AccountPasswordError ? error.message : "인증 코드 발송 결과를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.";
    } finally {
      if (generation === this.generation && this.actor === actor) {
        this.pending = false; this.controller = null; this.clearFields(); this.options.onBusyChange(false); this.draw();
        this.host?.querySelector<HTMLInputElement>("#ap-nonce")?.focus();
      }
    }
  }
  private draw() {
    if (!this.host) return;
    if (!this.actor || !this.repository) { this.host.innerHTML = ""; return; }
    this.host.innerHTML = `<h2>계정 보안</h2><details id="ap-password-details" ${this.expanded ? "open" : ""}><summary>비밀번호 변경</summary><p>현재 로그인한 본인 계정의 비밀번호를 변경합니다. 기관 참여 승인 여부와 별도로 이용할 수 있습니다.</p><form id="ap-password-form"><fieldset ${this.pending ? "disabled" : ""}><legend class="ap-sr-only">본인 비밀번호 변경</legend>${this.requireCurrent ? `<label for="ap-current-password">현재 비밀번호<input id="ap-current-password" name="current-password" type="password" autocomplete="current-password" required></label>` : ""}${this.requireNonce ? `<div class="ap-reauth"><p>인증 서버에서 추가 본인 확인을 요청했습니다.</p><button type="button" id="ap-send-code">인증 코드 받기</button><label for="ap-nonce">인증 코드<input id="ap-nonce" name="verification-code" type="text" autocomplete="one-time-code" maxlength="64" required></label></div>` : ""}<div class="ap-password-fields"><label for="ap-new-password">새 비밀번호<input id="ap-new-password" name="new-password" type="password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" aria-describedby="ap-password-help" required></label><label for="ap-confirm-password">새 비밀번호 확인<input id="ap-confirm-password" name="confirm-new-password" type="password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" required></label></div><p id="ap-password-help">${MIN_PASSWORD_LENGTH}자 이상으로 입력하세요. 입력한 비밀번호는 저장하지 않으며 요청 후 입력칸을 비웁니다.</p><button id="ap-change-submit" type="submit" class="primary">${this.pending ? "변경 확인 중…" : "비밀번호 변경"}</button></fieldset></form><p id="ap-password-notice" class="ap-notice${this.failed ? " ap-error" : ""}" role="status" aria-live="polite">${esc(this.message)}</p></details>`;
    const details = this.host.querySelector<HTMLDetailsElement>("#ap-password-details")!;
    details.ontoggle = () => { if (!this.host?.contains(details)) return; this.expanded = details.open; if (!details.open) this.clearFields(); };
    const form = this.host.querySelector<HTMLFormElement>("#ap-password-form")!;
    form.onsubmit = event => { event.preventDefault(); void this.submit(); };
    const send = this.host.querySelector<HTMLButtonElement>("#ap-send-code"); if (send) send.onclick = () => { void this.sendCode(); };
  }
}
