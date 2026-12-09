import { expect, it } from "vitest";
import { calendarDutyBudget } from "../src/shared-duty-metadata";

it("hides calendar budgets when expenditure is absent, unknown or explicitly false", () => {
  expect(calendarDutyBudget()).toBeNull();
  expect(calendarDutyBudget({ expenditure: null })).toBeNull();
  expect(calendarDutyBudget({ expenditure: false })).toBeNull();
});

it("labels only recorded calendar budget details for paid work", () => {
  expect(calendarDutyBudget({ expenditure: true })).toEqual({
    badge: "", summary: "지출 있음",
  });
  expect(calendarDutyBudget({ expenditure: true, budgetSource: "지자체" })).toEqual({
    badge: "지", summary: "지출 있음 · 지자체",
  });
  expect(calendarDutyBudget({ expenditure: true, paymentMethod: "카드" })).toEqual({
    badge: "카드", summary: "지출 있음 · 카드",
  });
  expect(calendarDutyBudget({ expenditure: true, budgetSource: "교육청", paymentMethod: "계좌이체", amount: 12500 })).toEqual({
    badge: "교·이체", summary: "지출 있음 · 교육청 · 계좌이체 · 12,500원",
  });
});
