// The production callback is fixed. The isolated Playwright dev server uses a
// fake publishable key and intercepts every Auth request on its own loopback port.
export const signupSite = "https://hwasun-admin-review-20261103.parkjuha.chatgpt.site/";
export function signupRedirect(origin: string): string {
  if (import.meta.env.DEV && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY === "sb_publishable_test-only"
      && origin === "http://127.0.0.1:4181") return origin + "/";
  return signupSite;
}

// The server remains authoritative. This tab-wide timer also covers another
// address, a reload, a failed response and double taps. Never store an address.
const resendKey = "hwasun.confirmationRetryAfter";
const delayMs = 60_000;
let until = 0;
export function waitBeforeResend(): void {
  until = Date.now() + delayMs;
  try { sessionStorage.setItem(resendKey, String(until)); } catch { /* memory only */ }
}
export function secondsBeforeResend(): number {
  const now = Date.now();
  try {
    const saved = Number(sessionStorage.getItem(resendKey));
    if (Number.isSafeInteger(saved) && saved > now && saved <= now + delayMs) until = Math.max(until, saved);
  } catch { /* the page timer still works when storage is blocked */ }
  if (until <= now || until > now + delayMs) until = 0;
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export const inboxGuidance = "받은편지함과 스팸함을 확인하고 가장 최근 메일의 ‘계정인증’을 누르세요. 이미 인증했다면 새 메일 없이 로그인하세요.";
export const resendGuidance = inboxGuidance;
export function resendPanel(busy: boolean, sending: boolean): string {
  return `<div class="confirmation-resend">
    <h3><svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.8"><rect x="2" y="4.5" width="20" height="15" rx="3"/><path d="m3 6 9 7 9-7"/></svg>이메일 인증하셨나요?</h3>
    <p id="confirmation-help" tabindex="-1">계정 만들 때 입력한 메일을 확인해 보세요.</p>
    ${resendControls(busy, sending)}
  </div>`;
}

export function resendControls(busy: boolean, sending: boolean): string {
  return `<button type="button" id="resend-confirmation" aria-describedby="confirmation-help confirmation-wait" ${busy || secondsBeforeResend() ? "disabled" : ""}>${sending ? "메일 요청 중…" : "인증 메일 다시받기"}</button>
    <span id="confirmation-wait" role="timer"></span>
    <p id="confirmation-result" tabindex="-1" role="status"></p>`;
}

let timer: number | undefined;
export function updateResendTimer(button: HTMLButtonElement, busy: boolean): void {
  window.clearTimeout(timer);
  const label = document.getElementById("confirmation-wait")!;
  const tick = () => {
    if (!button.isConnected) return;
    const seconds = secondsBeforeResend();
    button.disabled = busy || seconds > 0;
    label.textContent = seconds ? seconds + "초 후 다시 요청할 수 있습니다." : "";
    if (seconds) timer = window.setTimeout(tick, 1000);
  };
  tick();
}
