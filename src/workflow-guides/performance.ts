import { readTodayAttendance, type AttendanceSource } from "../confirmed-attendance";

export type AttendanceBinding = {
  source: AttendanceSource;
  current: () => boolean;
  verify: () => Promise<boolean>;
};

export function performanceCard() {
  return `<section class="admin-card workflow-actions confirmed-attendance" aria-labelledby="confirmed-heading">
    <div class="workflow-action-heading"><h2 id="confirmed-heading">오늘 확정 출석 실인원</h2>
      <button type="button" class="admin-button" data-attendance-refresh>다시 조회</button></div>
    <div role="status" aria-live="polite" aria-atomic="true">
      <strong data-attendance-total>조회 중</strong><span data-attendance-date></span>
    </div>
    <p>출결 원장에서 오늘 출석으로 확정한 사람을 교육원 전체에서 한 번씩 셉니다. 미확정 회차는 제외합니다.</p>
  </section>`;
}

const time = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function bindPerformance(host: HTMLElement, binding: AttendanceBinding) {
  const panel = host.querySelector<HTMLElement>(".confirmed-attendance");
  if (!panel) return;
  const refresh = panel.querySelector<HTMLButtonElement>("[data-attendance-refresh]")!;
  const total = panel.querySelector<HTMLElement>("[data-attendance-total]")!;
  const asOf = panel.querySelector<HTMLElement>("[data-attendance-date]")!;
  const active = () => panel.isConnected && binding.current();
  let pending = false;
  const load = async (manual: boolean) => {
    if (pending || !active()) return;
    pending = true;
    refresh.setAttribute("aria-disabled", "true");
    total.textContent = "조회 중";
    asOf.textContent = "";
    try {
      if (manual && !await binding.verify()) {
        if (active()) total.textContent = "접근 범위 확인 필요";
        return;
      }
      if (!active()) return;
      const result = await readTodayAttendance(binding.source);
      if (!active()) return;
      total.textContent = result.text;
      if (result.kind === "count" || result.kind === "none")
        asOf.textContent = result.date + " · " + time.format(new Date()) + " 조회";
    } catch {
      if (active()) total.textContent = "조회 불가";
    } finally {
      pending = false;
      refresh.removeAttribute("aria-disabled");
      if (!active()) panel.remove();
    }
  };
  refresh.onclick = () => { void load(true); };
  void load(false);
}
