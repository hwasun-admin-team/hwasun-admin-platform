import { describe, it, expect } from "vitest";
import {
  parseLearnerSupplement,
  matchLearnerSupplement,
} from "../src/learner-supplement";
import { emptyPeopleData } from "../src/people-model";
import type { PersonRecord } from "../src/people-types";
const row = (id: string, birthDate = "2000-01-01"): PersonRecord => ({
  id,
  kind: "learner",
  revision: 1,
  baseRevision: 1,
  institutionNumber: null,
  source: null,
  updatedAt: "",
  updatedBy: "",
  data: { ...emptyPeopleData(), name: "합성 교육생", birthDate },
});
describe("learner supplement", () => {
  it("ignores supplied age and accepts a pasted table", () => {
    expect(
      parseLearnerSupplement(
        "| 성명 | 성별 | 생년월일 | 나이 | 연령대 | 장애유형 | 장애정도 |\n|---|---|---|---|---|---|---|\n| 합성 교육생 | 여 | 2000-01-01 | 999 | 999 | 지체, 청각 | 중증 |",
      ),
    ).toEqual([
      {
        name: "합성 교육생",
        gender: "여",
        birthDate: "2000-01-01",
        disability: "지체, 청각",
        severity: "중증",
      },
    ]);
  });
  it("rejects duplicates and invalid dates", () => {
    expect(() =>
      parseLearnerSupplement("합성 교육생\t여\t2000-02-30\t지체\t중증"),
    ).toThrow();
    expect(() =>
      parseLearnerSupplement(
        "합성 교육생\t여\t2000-01-01\t지체\t중증\n합성 교육생\t여\t2000-01-01\t지체\t중증",
      ),
    ).toThrow();
  });
  it("requires unique name and birth date rather than name alone", () => {
    const input = parseLearnerSupplement(
      "합성 교육생\t여\t2000-01-01\t지체\t중증",
    )[0];
    expect(matchLearnerSupplement(input, [row("a")])?.id).toBe("a");
    expect(matchLearnerSupplement(input, [row("a", "2001-01-01")])).toBeNull();
    expect(matchLearnerSupplement(input, [row("a"), row("b")])).toBeNull();
  });
});
