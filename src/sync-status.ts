export function syncStatus(
  lastLoadedAt: number | null,
  loading: boolean,
  connected: boolean,
): string {
  if (loading) return "공용 자료를 확인하는 중입니다.";
  if (!connected || lastLoadedAt === null)
    return "공용 자료를 아직 확인하지 못했습니다.";
  const time = new Intl.DateTimeFormat("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  }).format(new Date(lastLoadedAt));
  return `마지막 조회 ${time} · 실시간 자동 동기화가 아닙니다.`;
}
