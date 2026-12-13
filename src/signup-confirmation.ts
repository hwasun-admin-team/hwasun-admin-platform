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

export const inboxGuidance = "확인 메일이 필요한 주소라면 받은편지함과 스팸함을 확인해 주세요. 가입을 진행한 같은 브라우저에서 가장 최근에 받은 확인 메일의 링크를 열어 주세요. 이미 확인했다면 로그인하세요.";
export const resendGuidance = "메일 확인이 필요하면 받은편지함과 스팸함에서 가장 최근 메일을 열어 주세요. 이미 확인했다면 로그인하세요. 요청이 많으면 발송이 제한될 수 있습니다.";
export function resendPanel(busy: boolean, sending: boolean): string {
  return `<div class="confirmation-resend">
    <p id="confirmation-help" tabindex="-1">가입 메일이 오지 않았나요? 스팸함을 확인한 뒤 위에 가입 이메일을 입력하세요. 비밀번호는 필요 없습니다.</p>
    <button type="button" id="resend-confirmation" aria-describedby="confirmation-help confirmation-wait" ${busy || secondsBeforeResend() ? "disabled" : ""}>${sending ? "메일 요청 중…" : "확인 메일 다시 받기"}</button>
    <span id="confirmation-wait"></span>
    <p id="confirmation-result" tabindex="-1" role="status"></p>
  </div>`;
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
