import { it, expect } from "vitest";
import { monitoringRank, monitoringRanks } from "../src/evaluation-ranks";
import { parseEvaluation } from "../src/evaluation-results";
import { monitoringHeaders } from "../src/evaluation-schema";
import { evaluationCourseScores } from "../src/evaluation-report";
const row = (role: string, score = "8", course = "합성과목") => [
  "time",
  course,
  "synthetic",
  "date",
  "1",
  "5",
  role,
  ...Array(10).fill(score),
  "",
  "",
];
const data = (rows: string[][], headers = monitoringHeaders) =>
  parseEvaluation(
    [headers, ...rows].map((r) => r.join("\t")).join("\n"),
    "monitoring",
  );
it("reads explicit inline ranks and does not infer a title from names", () => {
  const d = data([
    row("(부원장) 합성가"),
    row("교육팀장 합성나"),
    row("합성다 (평생교육사)"),
    row("합성라"),
  ]);
  expect(d.rows.map((r) => monitoringRank(d, r))).toEqual([
    "부원장",
    "교육팀장",
    "평생교육사",
    null,
  ]);
  expect(monitoringRanks(d)).toHaveLength(3);
  expect(evaluationCourseScores(null, d)[0].monitoring).toBeNull();
});
it("accepts a separate explicit rank column and reordered question columns", () => {
  const headers = [...monitoringHeaders, "직위"];
  headers[6] = "성명";
  const rows = [
    [...row("합성가"), "연구원"],
    [...row("합성나", "6"), "책임연구원"],
  ];
  const order = headers.map((_, i) => i).reverse();
  const d = data(
    rows.map((r) => order.map((i) => r[i])),
    order.map((i) => headers[i]),
  );
  expect(monitoringRanks(d)).toEqual(["연구원", "책임연구원"]);
  expect(evaluationCourseScores(null, d)[0].monitoring).toBe(70);
});
it("does not require three ranks and blocks missing ranks, duplicates and invalid scores", () => {
  const d = data([
    row("원장"),
    row("평생교육사", "6"),
    row("원장", "9", "다른합성과목"),
  ]);
  expect(
    evaluationCourseScores(null, d).find((r) => r.title === "합성과목")
      ?.monitoring,
  ).toBe(70);
  expect(
    evaluationCourseScores(null, d).find((r) => r.title === "다른합성과목")
      ?.monitoring,
  ).toBeNull();
  for (const rows of [
    [row("원장"), row("원장")],
    [row("원장", "")],
    [row("합성가")],
  ]) {
    expect(evaluationCourseScores(null, data(rows))[0].monitoring).toBeNull();
  }
  expect(
    evaluationCourseScores(null, data([row("부원장")]))[0].monitoring,
  ).toBe(80);
});
