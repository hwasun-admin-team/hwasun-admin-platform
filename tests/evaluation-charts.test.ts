import { it, expect } from "vitest";
import {
  responseDistribution,
  evaluationDonut,
} from "../src/evaluation-charts";
import type { EvaluationData } from "../src/evaluation-results";
it("uses descending counts with rainbow colors and a final gray no-improvement slice", () => {
  const html = evaluationDonut(
    "환경",
    [
      { label: "개선이 필요한 사항 없음", count: 99 },
      ...Array.from({ length: 8 }, (_, i) => ({
        label: `합성항목${i}`,
        count: i + 1,
      })),
    ],
    "총 선택",
    100,
    true,
  );
  const legend = html.split("<ul>")[1];
  const colors = [...legend.matchAll(/background:(#[a-f0-9]+)/g)].map(
    (m) => m[1],
  );
  expect(colors).toEqual([
    "#e53935",
    "#fb8c00",
    "#fdd835",
    "#43a047",
    "#1e88e5",
    "#303f9f",
    "#8e24aa",
    "#212121",
    "#9e9e9e",
  ]);
  expect(legend.indexOf("합성항목7")).toBeLessThan(legend.indexOf("합성항목6"));
  expect(legend.indexOf("합성항목0")).toBeLessThan(
    legend.indexOf("개선이 필요한 사항 없음"),
  );
  for (const color of colors) expect(html).toContain(`stroke="${color}"`);
});
it("counts sex and age from response rows, including missing values", () => {
  const d = {
    rows: [
      ["", "", "여", "40대"],
      ["", "", "남", "20대"],
      ["", "", "여", ""],
    ],
  } as EvaluationData;
  expect(responseDistribution(d, 2)).toEqual([
    { label: "남", count: 1 },
    { label: "여", count: 2 },
  ]);
  expect(responseDistribution(d, 3).at(-1)).toEqual({
    label: "미입력",
    count: 1,
  });
  expect(responseDistribution(null, 2)).toEqual([]);
});
it("labels response percentages separately from selection composition and escapes source labels", () => {
  const html = evaluationDonut(
    "교육환경",
    [
      { label: "<합성>", count: 2 },
      { label: "다른항목", count: 1 },
    ],
    "총 선택",
    2,
  );
  expect(html).toContain("100.0%");
  expect(html).toContain("&lt;합성&gt;");
  expect(html).not.toContain("<합성>");
  expect(html).toContain('pathLength="100"');
});
