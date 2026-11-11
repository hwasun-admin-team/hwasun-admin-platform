import { expect, test } from "vitest";
import { foundationDecisions, foundationHolds, foundationPolicyView } from "../src/foundation-policy";

test("records the user's two-stage approval and actual calculation holds", () => {
  expect(foundationDecisions.find(item => item.label === "확인·승인")?.value).toBe("담당자 작성 → 전체관리자 확인·승인");
  for (const label of ["출석 인정", "이수 판정"]) expect(foundationDecisions.find(item => item.label === label)?.status).toBe("hold");
  expect(foundationDecisions.find(item => item.label === "학기·정원")?.status).toBe("source-needed");
  expect(foundationPolicyView()).toContain("승인된 학사일정·정원표");
  expect(foundationHolds.join(" ")).toContain("실제 지급 완료가 아닙니다");
});
