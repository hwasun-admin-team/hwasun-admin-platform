import { expect, it } from "vitest";
import { syncStatus } from "../src/sync-status";
it("never claims freshness before a successful load", () => {
  expect(syncStatus(null, false, true)).toContain("아직 확인하지 못");
  expect(syncStatus(Date.now(), false, false)).toContain("아직 확인하지 못");
});
it("pending query takes precedence over an older successful timestamp", () => {
  expect(syncStatus(Date.now(), true, true)).toBe(
    "공용 자료를 확인하는 중입니다.",
  );
});
it("successful query explicitly distinguishes manual refresh from realtime", () => {
  const label = syncStatus(Date.UTC(2026, 10, 3, 9, 8), false, true);
  expect(label).toContain("마지막 조회");
  expect(label).toContain("실시간 자동 동기화가 아닙니다");
});
