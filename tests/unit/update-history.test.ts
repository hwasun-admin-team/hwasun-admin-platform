import { describe, expect, it } from "vitest";
import { entryKey, parseUpdates, readEntries, updatePrompt } from "../../src/update-history-model";

const today = "2026-12-15";
const parse = (text: string) => parseUpdates({ date: today, title: "", text }, today);

describe("manual update summaries", () => {
  it("accepts direct lines with an optional title, bullets and CRLF", () => {
    expect(parse(" 공용 일정 확인\r\n• 업무 배정\r\n- 물품 수령").entries).toEqual([
      { date: today, title: "행정망 업데이트", changes: ["공용 일정 확인", "업무 배정", "물품 수령"] },
    ]);
  });

  it("keeps dates, titles and same-day order when pasting a single Codex block", () => {
    const result = parse("```text\n2024-02-29 | 이전\n- 기록\n\n2026-12-15 | 이번\n- 회의\n2026-12-15 | 추가\n- 문서\n```");
    expect(result.error).toBe("");
    expect(result.dated).toBe(true);
    expect(result.entries.map(row => row.title)).toEqual(["이번", "추가", "이전"]);
    expect(new Set(result.entries.map(entryKey)).size).toBe(3);
    expect(updatePrompt(result.entries[0])).toContain("2026-12-15");
    expect(updatePrompt()).toContain("YYYY-MM-DD |");
  });

  it.each(["", "  ", "설명\n2026-12-14 | 제목\n설명", "2026-12-14 | \n- 항목",
    "2026-02-29 | 일자\n- 변경", "2026-12-16 | 미래\n- 변경", "2026.12.15 | 제목\n- 내용",
    "2026-12-14 | 누락\n2026-12-15 | 다음\n- 내용", "2026-12-15 | 중복\n- 항목\n2026-12-15 | 중복\n- 항목",
    "한글".repeat(121), "항목\n".repeat(11), "문장\u2028분리",
    Array.from({length:32}, (_,i) => "2026-12-15 | 제목 " + i + "\n- 내용").join("\n")
  ])("rejects the complete batch for invalid input %#", text => {
    const parsed = parse(text);
    expect(parsed.error).toBeTruthy();
    expect(parsed.entries).toEqual([]);
  });

  it("rejects unexpected responses instead of displaying partial or untrusted data", () => {
    expect(() => readEntries([{date: "2025-01-02", title: "내용", changes: ["정상"]}, {date: "bad"}])).toThrow();
    expect(() => readEntries(null)).toThrow();
  });
});
