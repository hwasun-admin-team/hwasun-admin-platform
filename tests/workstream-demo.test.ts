import { expect, test } from "vitest";
import {
  addAreaFeedback,
  areaSeed,
  areaTotals,
  updateArea,
} from "../src/workstream-demo";
test("area summaries derive from records and edits stay isolated", () => {
  const areas = areaSeed();
  expect(areaTotals(areas)).toEqual({
    total: 3,
    blocked: 2,
    pending: 1,
    complete: 0,
  });
  const updated = updateArea(areas[0], { status: "완료", blocked: "" });
  expect(areaTotals([updated, ...areas.slice(1)])).toEqual({
    total: 3,
    blocked: 1,
    pending: 1,
    complete: 1,
  });
  expect(areas[0].status).toBe("검토");
});
test("feedback keeps its reviewed version when progress advances", () => {
  const a = addAreaFeedback(areaSeed()[0], "가상 의견");
  const next = updateArea(a, { version: "모의 v2" });
  expect(next.feedback[0]).toEqual({
    id: "AREA-1-F1",
    version: "모의 v1",
    body: "가상 의견",
  });
  expect(() => addAreaFeedback(a, " ")).toThrow();
});
test("area validation rejects empty guide, unknown status and oversized text", () => {
  const a = areaSeed()[0];
  for (const patch of [
    { guide: "" },
    { status: "배포성공" },
    { blocked: "가".repeat(1001) },
  ])
    expect(() => updateArea(a, patch)).toThrow();
  expect(areaSeed()[0].feedback).toEqual([]);
});
