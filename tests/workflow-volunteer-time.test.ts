import { describe, expect, it } from "vitest";
import { reviewVolunteerTime, timeSummary } from "../src/workflow-guides/volunteer-time";

const today = "2026-12-16";
const sample = [
  "Z01\t2026-12-15\t확인\t09:00\t11:00\t15",
  "Z01\t2026-12-15\t확인\t11:00\t12:00\t0",
  "Z02\t2026-12-15\t확인\t09:00\t10:00\t0",
  "Z02\t2026-12-15\t확인\t09:45\t11:00\t0",
  "Z02\t2026-12-15\t취소\t09:45\t11:00\t0",
  "Z03\t2026-12-15\t예정\t10:00\t14:00\t0"
];
function review(lines: string[]) {
  const checked = reviewVolunteerTime(lines.join("\r\n") + "\r\n", today);
  expect(checked).not.toBeNull();
  return checked!;
}
function slot(from: string, to: string, rest = "0", date = today, code = "A01") {
  return [code, date, "확인", from, to, rest].join("\t");
}

describe("봉사 활동의 임시 시간 대조", () => {
  it("같은 날 한 사람의 연속 활동과 시간 겹침을 가려낸다. 예정과 취소는 원래 상태를 유지한다", () => {
    const checked = review(sample);
    expect(checked).toMatchObject({ included: 2, minutes: 165, held: 2, excluded: 2 });
    expect(checked.rows.map(row => row.kind)).toEqual(["included", "included", "held", "held", "excluded", "excluded"]);
    expect(checked.rows[0]).toEqual({ line: 1, kind: "included", minutes: 105 });
    expect(checked.rows[2]).toMatchObject({ line: 3, reason: "4번째 줄과 시간이 겹칩니다." });
    expect(checked.rows[3]).toMatchObject({ line: 4, reason: "3번째 줄과 시간이 겹칩니다." });
    expect(JSON.stringify(checked)).not.toMatch(/Z01|Z02|2026-12-15|09:45/);
    expect(timeSummary(checked)).toBe("합산 2줄 165분 · 2줄 보류 · 2줄 제외");
    const fixed = sample.map((line, i) => i === 3 ? line.replace("09:45", "10:00") : line);
    expect(review(fixed)).toMatchObject({ included: 4, minutes: 285, held: 0, excluded: 2 });
  });

  it("임시 코드나 날짜가 다르면 같은 시각도 별개로 계산한다", () => {
    expect(review([slot("9:00","10:00"), slot("9:00","10:00","0","2026-12-15"),
      slot("9:00","10:00","0",today,"A02")])).toMatchObject({ included: 3, minutes: 180 });
    expect(review([slot("09:00","10:00"), slot("9:00","10:00","0",today,"a01")]))
      .toMatchObject({ held: 2, minutes: null });
  });

  it("긴 활동 사이에 들어온 짧은 활동과 연쇄 중복을 원래 줄 순서대로 모두 보류한다", () => {
    const result = review([slot("12:00","13:00"),slot("9:00","16:00"),slot("09:10","09:20"),
      slot("15:59","16:10"),slot("16:09","16:15"),slot("16:15","17:15")]);
    expect(result.rows.map(row => row.line)).toEqual([1,2,3,4,5,6]);
    expect(result).toMatchObject({ held: 5, minutes: 60, included: 1 });
  });

  it("휴게 0분은 허용하지만 빈칸, 시간 역전, 제외 시간 오류, 실재하지 않는 날짜는 합산하지 않는다", () => {
    const result = review([slot("10:00","11:00",""),slot("11:00","12:00","0"),slot("13:00","14:00","60"),
      slot("20:00","9:00"),slot("24:01","25:02"),slot("09:00","09:05","-1"),
      slot("9:00","9:30","0","2026-02-29"),slot("9:00","9:30","0","2026-12-17")]);
    expect(result).toMatchObject({ included: 1, minutes: 60, held: 7 });
    expect(result.rows[0]).toMatchObject({ kind: "held", reason: expect.stringContaining("제외 시간") });
    expect(review([slot("09:00","11:00",""),slot("10:00","11:00")])).toMatchObject({ held: 2, minutes: null });
  });

  it("정보를 추정하거나 입력 문장을 다시 표시하지 않는다", () => {
    const result = review(["<b>합성</b>",slot("10:00","11:00","0",today,"이름"),"\\t",
      slot("9:00","9:30").replace("확인","보류"),sample[0]+"\t추가 열",sample[5]]);
    expect(result).toMatchObject({ included: 0, held: 5, excluded: 1, minutes: null });
    expect(JSON.stringify(result)).not.toMatch(/합성|추가 열|<b>/);
    expect(timeSummary(result)).toContain("합산할 시간 없음");
  });

  it("완전히 빈 줄은 보류하지 않고 원문의 줄 번호를 유지한다", () => {
    const result = review(["", sample[2], "\t\t\t\t\t", sample[3], "", sample[1], "\t\t\t\t\t"]);
    expect(result).toMatchObject({ included: 1, minutes: 60, held: 2 });
    expect(result.rows.map(row => row.line)).toEqual([2,4,6]);
    expect(result.rows[0]).toMatchObject({ reason: "4번째 줄과 시간이 겹칩니다." });
    expect(result.rows[1]).toMatchObject({ reason: "2번째 줄과 시간이 겹칩니다." });
    expect(review([sample[0].slice(0, -2)]).held).toBe(1);
  });

  it("빈 표나 한도를 넘는 표는 일부만 계산하지 않는다", () => {
    expect(reviewVolunteerTime("  ",today)).toBeNull();
    expect(reviewVolunteerTime(Array(1001).fill(sample[0]).join("\n"), today)).toBeNull();
    expect(reviewVolunteerTime(sample[0], "잘못된 기준일")).toBeNull();
  });
});
