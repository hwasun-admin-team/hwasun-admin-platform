// A failed local logout can leave a valid SDK session. Keep the tab shielded
// through a refresh until sign-out is confirmed. Store no email, user ID or token.
const key = "hwasun.logoutUnconfirmed";
export function logoutInterrupted(): boolean {
  try { return sessionStorage.getItem(key) === "1"; } catch { return false; }
}
export function markLogoutInterrupted(pending: boolean): void {
  try {
    if (pending) sessionStorage.setItem(key, "1");
    else sessionStorage.removeItem(key);
  } catch { /* keep the in-memory guard even if the tab denies storage */ }
}
export function logoutScreen(pending: boolean): string {
  return `<main id="main" class="logout-screen" tabindex="-1">
    <h1>화순장애인평생교육원 행정망</h1>
    <p id="notice" role="status">${pending ? "로그아웃 중입니다." : "로그아웃 요청에 실패했거나 완료 여부를 확인하지 못했습니다. 화면을 잠갔습니다. 연결을 확인하고 로그아웃을 다시 눌러 주세요."}</p>
    <button type="button" id="portal-logout" class="primary" ${pending ? "disabled" : ""}>로그아웃</button>
  </main>`;
}
