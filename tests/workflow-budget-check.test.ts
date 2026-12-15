import { expect, it } from "vitest";
import { reviewBudgetChanges } from "../src/workflow-guides/budget-check";
import { budgetCheckSheet } from "../src/workflow-guides/worksheet";

it("기존액·증감액·변경액을 원 단위로 검산하고 같은 금액의 두 줄도 원래 순서를 지킨다", () => {
  const check = reviewBudgetChanges("100,000\t−5,000\t95,000\r\n50,000\t+5,000\t55,000\r\n0 0 0\n0 0 0\n");
  if (check.kind !== "matched") throw Error("검산 실패");
  expect(check.sums).toEqual({ original: 150000n, change: 0n, proposed: 150000n });
  expect(check.rows.map(row => row.proposed)).toEqual([95000n, 55000n, 0n, 0n]);
  const printed = budgetCheckSheet(check);
  expect(printed).toContain("기존액 150,000원 · 순증감 0원 · 변경액 150,000원");
  expect(printed).toContain("이 표로 집행할 수 없습니다");
  expect(printed).not.toMatch(/<script|<input|<textarea|<form|<a\b|https?:\/\//i);
});

it("잘못된 한 줄도 건너뛰지 않고 합계를 보류하며 원래 금액을 덮어쓰지 않는다", () => {
  const review = reviewBudgetChanges("0 0 0\n100 -50 51\n100\t\t100\n-1 1 0\n100 -105 0\n\n10 5 15");
  if (review.kind !== "fix") throw Error("오류를 찾지 못했습니다.");
  expect(review.issues.map(row => row.line)).toEqual([2, 3, 4, 5, 6]);
  expect(review.issues[0].message).toMatch(/50원.*51원/);
  expect(review.issues[1].message).toContain("증감액");
  expect(review).not.toHaveProperty("sums");
  expect(reviewBudgetChanges("   \t")).toEqual({ kind: "empty" });
});

it("앞선 합계와 정확히 일치하는 마지막 줄은 사용자가 구분하기 전까지 두 번 더하지 않는다", () => {
  const pasted = "100000\t-5000\t95000\n50000\t5000\t55000\n150000\t0\t150000";
  expect(reviewBudgetChanges(pasted)).toEqual({ kind: "confirm", line: 3 });
  const excluded = reviewBudgetChanges(pasted, "total"), included = reviewBudgetChanges(pasted, "item");
  if (excluded.kind !== "matched" || included.kind !== "matched") throw Error("마지막 줄 구분 실패");
  expect(excluded.rows).toHaveLength(2);
  expect(excluded.sums.proposed).toBe(150000n);
  expect(budgetCheckSheet(excluded)).toContain("마지막 합계 줄 제외");
  expect(included.rows).toHaveLength(3);
  expect(included.sums.proposed).toBe(300000n);
  expect(budgetCheckSheet(included)).toContain("마지막 줄도 개별 항목으로 포함");
  expect(reviewBudgetChanges("1 0 1\n1 0 1").kind).toBe("matched");
  expect(reviewBudgetChanges(pasted.replace(/150000$/, "150001"), "total").kind).toBe("fix");
});

it("수식·부분 입력·잘못된 자릿수와 소수는 거부한다. 큰 합계도 반올림하지 않는다", () => {
  for (const row of ["1,00 0 100", "=100 0 100", "100 0.0 100", "1e3 0 1000", "100 0", "100\t0\t100\t", "1000000000000000 0 1000000000000000"])
    expect(reviewBudgetChanges(row).kind).toBe("fix");
  const checked = reviewBudgetChanges("999999999999999 0 999999999999999\n".repeat(13));
  if (checked.kind !== "matched") throw Error("검산 실패");
  expect(checked.sums.proposed).toBe(12999999999999987n);
  const html = budgetCheckSheet(checked);
  expect(html.match(/class="sheet"/g)).toHaveLength(2);
  expect(html.match(/scope="row"/g)).toHaveLength(13);
  expect(html).toContain("12,999,999,999,999,987원");
  expect(html.match(/전체 13줄/g)).toHaveLength(1);
  expect(reviewBudgetChanges("1 0 1\n".repeat(1001)).kind).toBe("fix");
});
