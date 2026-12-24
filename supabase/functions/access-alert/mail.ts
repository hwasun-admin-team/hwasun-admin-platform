const origin = "https://hwasun-admin-review-20261103.parkjuha.chatgpt.site";
export const smtpUser = "hedu-service";
// Fail closed if the recipient setting drifts. No recipient is accepted from a browser.
const inboxDigest = "892cc03ff7cee182132597f0221aea2eef0d66f553058d40a46c3aa0a483afe7";
export async function notice(to: string, test: boolean) {
  const recipient = to.trim().toLowerCase();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(recipient)));
  if (Array.from(digest, b => b.toString(16).padStart(2,"0")).join("") !== inboxDigest) throw new Error("recipient");
  return {
    from: { name: "화순장애인평생교육원", address: smtpUser + "@naver.com" },
    to: recipient,
    subject: test ? "[발송 테스트] 화순장애인평생교육원 행정망 권한 요청 알림" : "[화순장애인평생교육원] 행정망 권한 요청이 도착했습니다",
    text: (test ? "권한 요청 알림이 정상적으로 도착하는지 확인하는 테스트 메일입니다. 실제 신청이 아니므로 승인할 필요가 없습니다."
      : "행정망 권한 요청이 도착했습니다. 로그인 후 ‘설정 → 사용자·권한 → 사람별 권한 배분 → 가입 승인 대기’에서 확인해 주세요.")
      + "\n\n화순장애인평생교육원 행정망\n" + origin + "/",
  };
}

export function mailProblem(error: unknown) {
  const err = error as { code?: string; command?: string; responseCode?: number };
  if (err?.code === "EAUTH" || err?.responseCode === 535) return "login";
  if ((err?.responseCode ?? 0) >= 400 && (err?.responseCode ?? 0) < 500) return "temporary";
  if ((err?.responseCode ?? 0) >= 500 || err?.code === "EENVELOPE") return "rejected";
  if (err?.command === "CONN" || err?.code === "EDNS") return "connection";
  return "unconfirmed";
}

// A timeout after DATA may mean the provider accepted the mail. Never blindly repeat it.
export async function withRetry(send: () => Promise<void>, delay = () => new Promise<void>(resolve => setTimeout(resolve, 1200))) {
  try { await send(); }
  catch (error) {
    if (!["connection", "temporary"].includes(mailProblem(error))) throw error;
    await delay();
    await send();
  }
}
