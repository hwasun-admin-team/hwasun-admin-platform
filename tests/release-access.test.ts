import { expect, test } from "vitest";
import { releaseStage, requiresLoginEntry } from "../src/release-access";

test("prelaunch preserves public exploration and private document opening", () => {
  expect(releaseStage).toBe("prelaunch");
  for (const page of ["안내", "교육일지 작업실", "학사일정", "월간 계획표"]) {
    expect(requiresLoginEntry("prelaunch", true, false, page)).toBe(false);
  }
});

test("launched connected app requires login for anonymous deep links", () => {
  for (const page of ["안내", "교육일지 작업실", "학사일정", "원장 대시보드"]) {
    expect(requiresLoginEntry("launched", true, false, page)).toBe(true);
    expect(requiresLoginEntry("launched", true, true, page)).toBe(false);
  }
  expect(requiresLoginEntry("launched", true, false, "내 계정")).toBe(false);
  expect(requiresLoginEntry("launched", true, false, "계정 생성")).toBe(false);
  expect(requiresLoginEntry("launched", false, false, "안내")).toBe(false);
});
