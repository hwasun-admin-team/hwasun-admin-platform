import { describe, it, expect } from "vitest";
import {
  evaluationRows,
  parseEvaluation,
  evaluationSummary,
  lockCommittee,
} from "../src/evaluation-results";
import {
  satisfactionHeaders,
  monitoringHeaders,
} from "../src/evaluation-schema";
const tsv = (rows: string[][]) =>
  rows
    .map((row) =>
      row
        .map((c) =>
          /[\t\n"]/g.test(c) ? '"' + c.replaceAll('"', '""') + '"' : c,
        )
        .join("\t"),
    )
    .join("\n");
describe("evaluation result contracts", () => {
  it("keeps quoted multi-line comments in one response", () => {
    expect(evaluationRows('a\tb\n1\t"two\nlines"\n2\t"a ""quote"""')).toEqual([
      ["a", "b"],
      ["1", "two\nlines"],
      ["2", 'a "quote"'],
    ]);
  });
  it("separates six 5-point scores and re-enrollment intention", () => {
    const data = parseEvaluation(
      tsv([
        satisfactionHeaders,
        [
          "time",
          "SYNTHETIC COURSE",
          "여",
          "40대",
          "5",
          "4",
          "3",
          "5",
          "4",
          "3",
          "없음",
          "two\nlines",
          "그렇다",
        ],
      ]),
      "satisfaction",
    );
    expect(data.rows).toHaveLength(1);
    const s = evaluationSummary(data);
    expect(s.totalMean).toBe(24);
    expect(s.questions).toHaveLength(6);
  });
  it("requires complete valid monitoring scores before calculating a total", () => {
    const a = [
      "time",
      "SYNTHETIC COURSE",
      "SYNTHETIC TEACHER",
      "date",
      "7강",
      "5명",
      "SYNTHETIC REVIEWER",
      ...Array(10).fill("8"),
      "없음",
      "",
    ];
    const b = [...a];
    b[7] = "";
    const s = evaluationSummary(
      parseEvaluation(tsv([monitoringHeaders, a, b]), "monitoring"),
    );
    expect(s.responses).toBe(2);
    expect(s.complete).toBe(1);
    expect(s.invalid).toBe(1);
    expect(s.totalMean).toBe(80);
  });
  it("rejects malformed quotes and mismatched schemas", () => {
    expect(() => evaluationRows('a\tb\n1\t"bad')).toThrow();
    expect(() => parseEvaluation("x\ty", "satisfaction")).toThrow();
  });
  it("fixes three distinct committee slots with immutable identity", () => {
    expect(() => lockCommittee(["same", "same", "other"])).toThrow();
    const members = lockCommittee([
      "SYNTHETIC A",
      "SYNTHETIC B",
      "SYNTHETIC C",
    ]);
    expect(members.map((m) => m.label)).toEqual(["위원 1", "위원 2", "위원 3"]);
    expect(new Set(members.map((m) => m.id)).size).toBe(3);
    expect(Object.isFrozen(members) && members.every(Object.isFrozen)).toBe(
      true,
    );
  });
});
