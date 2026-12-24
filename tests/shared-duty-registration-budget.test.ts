import { describe, expect, it } from "vitest";
import {
  emptyDutyMetadata, registrationBudgetSummary, validDutyMetadata, withDutyExpenditure, type DutyMetadata,
} from "../src/shared-duty-metadata";

const base: DutyMetadata = { ...emptyDutyMetadata, leadTeam: "교육팀", memo: "버스 대절" };

describe("새 업무 지출 예정 금액", () => {
  it("미입력, 금액 미정, 0원, 지출 없음을 각각 구분한다", () => {
    const planned = withDutyExpenditure(base, true);
    expect(registrationBudgetSummary(base)).toBe("미입력");
    expect(registrationBudgetSummary(planned)).toBe("지출 있음");
    expect(registrationBudgetSummary({ ...planned, amount: 0 })).toBe("지출 있음 · 0원");
    expect(registrationBudgetSummary({ ...planned, amount: 120400 })).toBe("지출 있음 · 120,400원");
    expect(registrationBudgetSummary(withDutyExpenditure(planned, false))).toBe("지출 없음");
    expect(validDutyMetadata(planned)).toBe(true);
    expect(validDutyMetadata({ ...planned, amount: 0 })).toBe(true);
    expect(validDutyMetadata({ ...planned, amount: Number.MAX_SAFE_INTEGER })).toBe(true);
  });

  it("지출을 해제하면 팀과 메모는 보존하고 금액과 결제 정보만 지운다", () => {
    const saved: DutyMetadata = {
      ...base, expenditure: true, budgetSource: "교육청", paymentMethod: "카드", amount: 350000,
    };
    expect(withDutyExpenditure(saved, true)).toEqual(saved);
    for (const expenditure of [false, null]) {
      const cleared = withDutyExpenditure(saved, expenditure);
      expect(cleared).toEqual({ ...base, expenditure });
      expect(validDutyMetadata(cleared)).toBe(true);
      expect(withDutyExpenditure(cleared, true)).toEqual({ ...base, expenditure: true });
      expect(validDutyMetadata({ ...cleared, amount: 0 })).toBe(false);
    }
    expect(saved.amount).toBe(350000);
  });

  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, "1000"])("금액 %s을 저장하지 않는다", amount => {
    expect(validDutyMetadata({ ...base, expenditure: true, amount })).toBe(false);
  });
});
