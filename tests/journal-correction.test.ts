import { expect, it } from "vitest";
import { correctionNote, correctionPicker, readCorrection, writeCorrection } from "../src/journal-correction";
import { journalIndex, type JournalProgramRow, type JournalRecord } from "../src/journal-model";

it("keeps old free-text requests intact, including unknown or repeated labels", () => {
  for (const memo of ["날짜 확인 부탁합니다.", "[보완 항목 · 새 구분]\n확인", "[보완 항목 · 수업일 / 수업일]\n다시 확인"]) {
    expect(readCorrection(memo)).toEqual({fields: [], memo});
  }
  expect(correctionNote(null)).toBe("");
});

it("round trips a single memo for multiple unique areas within the server limit", () => {
  const memo = "가".repeat(440);
  const value = writeCorrection(["date","topic","content","photo1","photo2","date"], " " + memo + " ");
  expect(value.length).toBeLessThanOrEqual(500);
  expect(readCorrection(value)).toEqual({fields:["date","topic","content","photo1","photo2"], memo});
  expect(correctionPicker(["date","content"], ["content"])).toMatch(/value="content"\s+checked/);
});

it("renders a memo as text even when it contains tags or a second header", () => {
  const memo = "<script>text</script>\n[보완 항목 · 수업일]\n안내";
  const value = writeCorrection(["topic"],memo);
  expect(readCorrection(value)).toEqual({fields:["topic"],memo});
  expect(correctionNote(value)).not.toContain("<script>");
  expect(correctionNote(value)).toContain("&lt;script&gt;");
});

it("isolates identical session numbers by program and instructor across snapshots", () => {
  const pair = (id: string, instructorId: string) => ({id, instructorId} as JournalProgramRow);
  const data = [["a","one"],["a","two"],["b","one"]].map(([programId,instructorId]) =>
    ({programId,instructorId,session:1} as JournalRecord));
  const lookup = journalIndex(data);
  expect(lookup(pair("a","two")).get(1)).toBe(data[1]);
  expect(lookup(pair("b","one")).get(1)).toBe(data[2]);
  expect(lookup(pair("b","two")).size).toBe(0);
  expect(journalIndex([])(pair("a","two")).size).toBe(0);
});
