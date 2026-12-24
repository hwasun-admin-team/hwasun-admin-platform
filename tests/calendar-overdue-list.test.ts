import { expect, test } from "vitest";
import { overdueDays, overdueKey, readDismissals } from "../src/calendar-overdue-list";

test("마감 다음 날부터 13일째까지 표시하고 14일째 자동 제거한다", () => {
  expect(overdueDays("2026-12-11", "2026-12-10")).toBeNull();
  expect(overdueDays("2026-12-11", "2026-12-11")).toBeNull();
  expect(overdueDays("2026-12-11", "2026-12-12")).toBe(1);
  expect(overdueDays("2026-12-11", "2026-12-24")).toBe(13);
  expect(overdueDays("2026-12-11", "2026-12-25")).toBeNull();
  expect(overdueDays("2026-12-31", "2027-01-14")).toBeNull();
  expect(overdueDays("2028-02-28", "2028-03-01")).toBe(2);
  expect(overdueDays("2026-02-29", "2026-03-01")).toBeNull();
});

test("목록 삭제는 업무와 마감일이 같은 회차에만 적용하며 만료되거나 손상된 기록은 무시한다", () => {
  const item = { id: "dot:123:2", dueOn: "2026-12-11" };
  const key = overdueKey(item);
  const raw = JSON.stringify([key, key, null, "2026-12-10:", 4, "bad:id", "2026-12-01:old"]);
  const hidden = readDismissals(raw, "2026-12-15");
  expect([...hidden]).toEqual([key]);
  expect(hidden.has(overdueKey({ ...item, dueOn: "2026-12-12" }))).toBe(false);
  expect(hidden.has(overdueKey({ ...item, id: "dot:123:3" }))).toBe(false);
  expect(readDismissals(raw, "2026-12-25").size).toBe(0);
  expect(readDismissals(null, "2026-12-15").size).toBe(0);
  expect(readDismissals("[", "2026-12-15").size).toBe(0);
  expect(readDismissals("{}", "2026-12-15").size).toBe(0);
});
