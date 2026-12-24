import { expect, it } from "vitest";
import { readerStats, reportDay } from "../src/library-reader-stats";
import type { ReportLoan } from "../src/library-api";

const book: ReportLoan = {
  bookId: "A", loanId: "1", title: "달빛", author: "김별", bookNumber: "11", kdcClassification: "813",
  loanedAt: "2025-12-31T15:00:00Z", returnedAt: "2026-01-02T06:00:00Z", dueDate: "2026-01-08", hasReview: true,
};

it("counts months without borrowing and includes both partial months in Seoul", () => {
  expect(reportDay(book.loanedAt)).toBe("2026-01-01");
  const result = readerStats([book], { asOf: "2026-03-01" });
  expect(result.bars.map(b => b.count)).toEqual([1,0,0]);
  expect(result.average).toBe("0.3");
  const longer = readerStats([book], { from: "2024-02-29", asOf: "2026-03-01" });
  expect(longer.months).toBe(26);
  expect(longer.bars).toHaveLength(12);
  expect(longer.activeMonths).toBe(1);
});

it("distinguishes a repeat copy, unknown field and due date from an overdue loan", () => {
  const loans = [book, { ...book, loanId: "2", kdcClassification: "other:지역 자료", loanedAt: "2026-01-03T08:00:00Z", returnedAt: null, hasReview: false }];
  const result = readerStats(loans, { asOf: "2026-01-08" });
  expect(result).toMatchObject({ average: "2.0", repeat: 1, overdue: 0, active: 1, reviews: 1, unclassified: 1,
    frequentTitle: ["달빛", 2], frequentAuthor: ["김별", 2], groups: [{ name: "문학", count: 1 }] });
  expect(readerStats(loans, { asOf: "2026-01-09" }).overdue).toBe(1);
});
