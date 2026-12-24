import { expect, test } from "vitest";
import { requiresLoginEntry } from "../src/release-access";

test("logged-out hosted visitors have only the account routes", () => {
  for (const page of ["안내", "원장 대시보드", "업무 캘린더", "문서·자료", "구매·물품", "도서관리", "알림", "설정", "unknown"]) {
    expect(requiresLoginEntry(true, false, page)).toBe(true);
    expect(requiresLoginEntry(true, true, page)).toBe(false);
  }
  expect(requiresLoginEntry(true, false, "내 계정")).toBe(false);
  expect(requiresLoginEntry(true, false, "계정 생성")).toBe(false);
  expect(requiresLoginEntry(false, false, "안내")).toBe(false);
});
