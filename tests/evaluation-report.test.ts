import { it, expect } from "vitest";
import { evaluationCourseScores } from "../src/evaluation-report";
import {
  satisfactionHeaders,
  monitoringHeaders,
} from "../src/evaluation-schema";
import type { EvaluationData } from "../src/evaluation-results";
it("weights satisfaction and detected ranks equally without treating missing scores as zero", () => {
  const s: EvaluationData = {
    kind: "satisfaction",
    headers: satisfactionHeaders,
    sourceName: "synthetic",
    issues: 0,
    rows: [
      [
        "time",
        "SYNTHETIC COURSE",
        "여",
        "40대",
        ...Array(6).fill("5"),
        "",
        "",
        "그렇다",
      ],
    ],
  };
  const m: EvaluationData = {
    kind: "monitoring",
    headers: monitoringHeaders,
    sourceName: "synthetic",
    issues: 0,
    rows: ["원장", "부원장", "평생교육사"].map((name) => [
      "time",
      "SYNTHETIC COURSE",
      "SYNTHETIC",
      "date",
      "7강",
      "5명",
      name,
      ...Array(10).fill("8"),
      "",
      "",
    ]),
  };
  expect(evaluationCourseScores(s, m)[0]).toMatchObject({
    satisfaction: 5,
    monitoring: 80,
    total: 90,
  });
  expect(
    evaluationCourseScores(s, { ...m, rows: m.rows.slice(0, 2) }, [
      "원장",
      "부원장",
      "평생교육사",
    ])[0],
  ).toMatchObject({ monitoring: null, total: null });
  expect(
    evaluationCourseScores(s, { ...m, rows: [...m.rows, m.rows[0]] }, [
      "원장",
      "부원장",
      "평생교육사",
    ])[0],
  ).toMatchObject({ monitoring: null, total: null });
});
