import { describe, expect, it } from "vitest";
import { renderLeaveApplicationSheet, renderLeaveSheetPrint, type LeaveSheetData } from "../src/leave-application-sheet";

const data = (): LeaveSheetData => ({
  person: { displayName: "합성 신청자 <검증>", affiliation: "합성 기관", jobTitle: "합성 직원", hiredOn: "2024-01-01" },
  localIdentity: false, readonly: false, category: "annual", start: "", end: "", days: "", reason: "", contact: "010-0000-0000", appliedOn: "2026-11-19", totalUnits: null, remainingUnits: null, months: [],
});
describe("연차 서식의 하루 입력과 본인 연결", () => {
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
