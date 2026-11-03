import { expect, it } from "vitest";
import { emptyFeedbackFilters, filterFeedback } from "../src/feedback-filter";
import type { Feedback } from "../src/model";
const items: Feedback[] = [
  {
    id: "F1",
    page: "lesson",
    version: "sample-0.2",
    target: "activity",
    description: "A4 사진 여백",
    kind: "오류",
    author: "가상 A",
    status: "검수",
    createdAt: "2026-11-03",
  },
  {
    id: "F2",
    page: "lesson",
    version: "sample-0.1",
    target: "header",
    description: "제목 정렬",
    kind: "제안",
    author: "가상 B",
    status: "완료",
    createdAt: "2026-11-02",
  },
];
it("retains source order and does not mutate feedback", () => {
  expect(filterFeedback(items, emptyFeedbackFilters())).toEqual(items);
  expect(items).toHaveLength(2);
});
it("matches normalized AND terms across fields without regex", () => {
  expect(
    filterFeedback(items, {
      ...emptyFeedbackFilters(),
      query: "ａ４ 가상 여백",
    }),
  ).toEqual([items[0]]);
  expect(
    filterFeedback(items, { ...emptyFeedbackFilters(), query: ".*" }),
  ).toEqual([]);
});
it("combines exact kind version and status", () => {
  expect(
    filterFeedback(items, {
      ...emptyFeedbackFilters(),
      kind: "오류",
      version: "sample-0.2",
      status: "검수",
    }),
  ).toEqual([items[0]]);
  expect(
    filterFeedback(items, {
      ...emptyFeedbackFilters(),
      kind: "오류",
      version: "sample-0.1",
    }),
  ).toEqual([]);
});
it("unfinished filter never confuses prior-version completion with current review", () => {
  expect(
    filterFeedback(items, { ...emptyFeedbackFilters(), unfinishedOnly: true }),
  ).toEqual([items[0]]);
  expect(
    filterFeedback(items, {
      ...emptyFeedbackFilters(),
      unfinishedOnly: true,
      status: "완료",
    }),
  ).toEqual([]);
});
it("empty dataset remains empty, unknown criteria do not fall back to all", () => {
  expect(
    filterFeedback([], { ...emptyFeedbackFilters(), query: "test" }),
  ).toEqual([]);
  expect(
    filterFeedback(items, { ...emptyFeedbackFilters(), kind: "알 수 없음" }),
  ).toEqual([]);
});
