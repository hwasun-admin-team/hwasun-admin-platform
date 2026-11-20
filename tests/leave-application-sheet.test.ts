import { describe, expect, it } from "vitest";
import { leaveSheetWeekday, renderLeaveApplicationSheet, renderLeaveSheetPrint, type LeaveSheetData } from "../src/leave-application-sheet";

const data = (): LeaveSheetData => ({
  person: { displayName: "합성 신청자 <검증>", affiliation: "합성 기관", jobTitle: "합성 직원", hiredOn: "2024-01-01" },
  localIdentity: false, readonly: false, category: "annual", start: "", end: "", days: "", reason: "", contact: "010-0000-0000", appliedOn: "2026-11-19", totalUnits: null, remainingUnits: null, months: [],
});
describe("연차 서식의 하루 입력과 본인 연결", () => {
  it("날짜에는 유효한 요일을 표시하고 작성일자 출력에는 요일을 붙이지 않는다", () => {
    expect(leaveSheetWeekday("2026-11-20")).toBe("금");
    expect(leaveSheetWeekday("2026-02-30")).toBe("");
    expect(leaveSheetWeekday("")).toBe("");
    const html = renderLeaveSheetPrint({ ...data(), start: "2026-12-07", end: "2026-12-07", allocations: [{ date: "2026-12-07", units: 2, startTime: "13:00", endTime: "17:00" }] });
    expect(html).toContain("2026. 12. 07.(월)　13:00 ~ 17:00");
    expect(html).toContain('class="leave-sheet-written">2026. 11. 19.</div>');
  });
  it("모든 구분의 복수 선택과 날짜별 병가·연차 표시를 출력에도 보존한다", () => {
    const form = { ...data(), categories: ["annual", "sick"], start: "2026-12-07", end: "2026-12-08", allocations: [
      { date: "2026-12-07", units: 4, startTime: "09:00", endTime: "17:00", category: "sick" as const },
      { date: "2026-12-08", units: 2, startTime: "13:00", endTime: "17:00", category: "annual" as const },
    ] };
    const editable = renderLeaveApplicationSheet(form);
    expect(editable.match(/type="checkbox"/g)).toHaveLength(7);
    expect(editable).not.toContain(" readonly");
    const printed = renderLeaveSheetPrint(form);
    expect(printed).toContain("☑ 연차(1일)");
    expect(printed).toContain("☑ 병가(진단서 제출)");
    expect(printed).toContain("2026. 12. 07.(월)　09:00 ~ 17:00　병가(진단서 제출)");
    expect(printed).toContain("2026. 12. 08.(화)　13:00 ~ 17:00　연차(1일)");
  });
  it("하루 입력과 접힌 종료 날짜에서 시작하고 날짜 선택 뒤 시간을 보여준다", () => {
    const blank = renderLeaveApplicationSheet(data());
    expect(blank).toContain('class="leave-sheet-end-date" hidden');
    expect(blank).toContain('class="leave-sheet-times" hidden');
    expect(blank).toContain('aria-expanded="false">＋ 날짜 추가');
    const selected = renderLeaveApplicationSheet({ ...data(), start: "2026-12-07", end: "2026-12-07", startTime: "13:00", endTime: "17:00" });
    expect(selected).toContain('class="leave-sheet-times">');
    expect(selected).toContain('<option value="13:00" selected>13시</option>');
    expect(selected).not.toContain('value="18:00"');
  });
  it("본인 이름을 신청자 칸에도 이스케이프하고 출력에 연락처와 선택시간을 보존한다", () => {
    const html = renderLeaveSheetPrint({ ...data(), start: "2026-12-07", end: "2026-12-07", days: "0.5", allocations: [{ date: "2026-12-07", startTime: "13:00", endTime: "17:00", units: 2 }] });
    expect(html).toContain('data-sheet-applicant-signature>합성 신청자 &lt;검증&gt;</td>');
    expect(html).toContain("010-0000-0000");
    expect(html).toContain("13:00 ~ 17:00");
    expect(html).not.toContain('<input');
  });
});
