import { expect, it } from "vitest";
import {
  environmentSelections,
  environmentSummary,
} from "../src/evaluation-improvements";
import { monitoringHeaders } from "../src/evaluation-schema";
import type { EvaluationData } from "../src/evaluation-results";
it("applies requested category mappings and keeps no-improvement last regardless of count", () => {
  const labels = [
    "교육 기자재 및 수업매체 보완(컴퓨터, 시청각 장비 등)",
    "교육생 인원 및 강의실 배치 조정",
    "교재 및 교육활동 재료 지원 확대",
    "수업시간 및 교육과정 운영 조정",
    "안전관리 및 교육생 이동·활동 환경 개선",
    "개선이 필요한 사항 없음",
  ];
  const d: EvaluationData = {
    kind: "monitoring",
    headers: monitoringHeaders,
    sourceName: "synthetic",
    issues: 0,
    rows: [...labels, labels[0], labels[5], labels[5]].map((label) => [
      "",
      "합성과목",
      ...Array(15).fill(""),
      label,
      "",
    ]),
  };
  const summary = environmentSummary(d);
  expect(
    labels.map(
      (label) => summary.options.find((o) => o.label === label)?.category,
    ),
  ).toEqual([
    "교육환경",
    "교육생 배치",
    "교육환경",
    "교수학습 방법",
    "보조인력",
    "개선 없음",
  ]);
  expect(summary.options[0]).toMatchObject({ label: labels[0], count: 2 });
  expect(summary.options.at(-1)).toMatchObject({ label: labels[5], count: 3 });
  expect(summary.groups.at(-1)?.items).toHaveLength(0);
});
it("keeps parenthetical commas and counts each selection once per response", () => {
  expect(environmentSelections("보조강사, 교구(도구, 기기), 보조강사")).toEqual(
    ["보조강사", "교구(도구, 기기)"],
  );
});
it("uses answered Q11 rows, unions grouped responses and retains unclassified options", () => {
  const d: EvaluationData = {
    kind: "monitoring",
    headers: monitoringHeaders,
    sourceName: "synthetic",
    issues: 0,
    rows: [
      [
        "",
        "합성과목A",
        ...Array(15).fill(""),
        "보조강사, 지원인력, 교구(도구, 기기)",
        "",
      ],
      ["", "합성과목B", ...Array(15).fill(""), "없음", ""],
      ["", "합성과목C", ...Array(15).fill(""), "", ""],
      ["", "합성과목D", ...Array(15).fill(""), "새 선택항목", ""],
    ],
  };
  const summary = environmentSummary(d);
  expect(summary).toMatchObject({ answered: 3, blank: 1 });
  expect(summary.groups[0]).toMatchObject({ count: 1, courses: ["합성과목A"] });
  expect(summary.groups[0].percent).toBeCloseTo(100 / 3);
  expect(summary.options.find((o) => o.label === "없음")?.count).toBe(1);
  expect(summary.groups.at(-1)?.items[0].label).toBe("새 선택항목");
  expect(
    environmentSummary(d, new Map([["새 선택항목", "교육생 배치"]])).groups[4]
      .courses,
  ).toEqual(["합성과목D"]);
  expect(environmentSummary(null).groups[0].percent).toBeNull();
});
