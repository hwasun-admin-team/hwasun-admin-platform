import { expect, it } from "vitest";
import { findScreen } from "../src/administration-catalog";
import { foundationBundles, foundationBundleById, foundationBundleForPage, foundationDocumentFields } from "../src/foundation-catalog";

it("maps seven evidence bundles to existing page destinations without reversing curriculum/timetable", () => {
  expect(foundationBundles.map(bundle => bundle.id)).toEqual(["programs", "learners", "attendance", "contracts", "payments", "settlement", "operations"]);
  for (const bundle of foundationBundles) {
    expect(foundationBundleById(bundle.id)).toBe(bundle);
    expect(bundle.documents.length).toBeGreaterThan(2);
    expect(bundle.fields.length).toBeGreaterThan(5);
    expect(bundle.completionCondition).toBeTruthy();
    for (const page of bundle.pages) expect(findScreen(page.page)?.page).toBe(page.page);
  }
  expect(foundationBundleForPage("시간표")?.id).toBe("programs");
  expect(findScreen("시간표")?.id).toBe("EDU-01");
  expect(findScreen("교육과정")?.id).toBe("EDU-03");
  expect(foundationBundleForPage("출결")?.id).toBe("attendance");
  expect(foundationBundleForPage("강사비")?.id).toBe("payments");
  expect(foundationBundleForPage("교육일지 작업실")).toBeUndefined();
  expect(foundationBundleById("__proto__")).toBeUndefined();
  expect(foundationBundleForPage("없는 화면")).toBeUndefined();
});

it("keeps restricted evidence and unknown policy requirements explicit", () => {
  for (const id of ["learners", "attendance", "contracts", "payments", "settlement", "operations"]) {
    expect(foundationBundleById(id)?.sensitivity).toBe("restricted");
    expect(foundationBundleById(id)?.accessNote).toBeTruthy();
  }
  expect(foundationBundleById("contracts")?.completionCondition).toContain("예시 지급 구간");
  expect(foundationBundleById("settlement")?.completionCondition).toContain("분모 0");
  expect(foundationDocumentFields).toContain("적용 기간");
  expect(foundationDocumentFields).toContain("접근 범위");
});
