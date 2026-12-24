import { expect, it } from "vitest";
import { PreliminaryEnrollment } from "../src/preliminary-enrollment";
import type { OpsSnapshot } from "../src/operations-types";

it("shows the registered directory even without a matching enrollment and opens a linked learner first", () => {
  const metadata = { revision: 1, updatedAt: "", updatedBy: "" };
  const snapshot: OpsSnapshot = {
    contractVersion: "operations-ledger-1", projectId: "example", role: "operator",
    learners: [], items: [], movements: [], purchases: [],
    programs: [{ ...metadata, id: "course", data: {
      sourceId: null, title: "특화상담 - 합성 과목", category: "", academicYear: 2026, semester: 2,
      weekday: 1, startTime: "10:00", endTime: "11:30", room: "강의실 2", active: false,
      scheduleMode: "weekly", sessionDates: [], capacity: null, instructorName: "", notes: "",
    } }],
    enrollments: [{ ...metadata, id: "enrollment", data: {
      learnerId: "linked", programId: "course", status: "active", assignedFrom: "", assignedTo: "", notes: "",
    } }],
  };
  const directory = [
    { id: "other", name: "가상 가", institutionNumber: "A" },
    { id: "linked", name: "가상 나", institutionNumber: "B" },
  ];
  const workspace = new PreliminaryEnrollment();
  const html = workspace.view(snapshot, "", directory);
  expect(html).toContain("등록 교육생 2명");
  expect(html).toContain("가상 가");
  expect(html).toContain('value="linked" selected');
  expect(html).toMatch(/data-weekly-day="1" data-weekly-room="강의실 2" data-weekly-period="1"[^>]*>.*합성 과목/);
  expect(html).toContain("점심시간");
  expect(html).not.toContain("특화상담");
  expect(html).toContain('2027-1학기 <span class="preliminary-title-accent">예비</span> 시간표 신청');
  expect(html.match(/aria-label="합성 과목"/g)).toHaveLength(1);
  expect(html).toContain("유의사항");
  expect(html).toContain("첨부 예비 수요조사 양식의 편성안");
  expect(html).toContain("컴퓨터 활용 희망순위");
  expect(html).toContain("8순위");
  expect(html).toContain("강사명");
  expect(html).toContain("내부직원");
  expect(html).not.toContain("중복 수강할 수 없습니다");
  expect(html).not.toContain("5교시");
  expect(html).not.toContain("가상 나 · B");

  const outside = new PreliminaryEnrollment().view({
    ...snapshot,
    programs: snapshot.programs.map(row => ({
      ...row, data: { ...row.data, startTime: "15:10", endTime: "15:50" },
    })),
  }, "", directory);
  expect(outside).toContain("편성 위치 미확인 · 합성 과목");

  class RankField extends EventTarget {
    value = "";
    nextElementSibling = { textContent: "" };
    constructor(readonly dataset: { preliminaryRank: string }) { super(); }
    choose(value: string) {
      this.value = value;
      this.dispatchEvent(new Event("change"));
    }
  }
  const computer = new RankField({ preliminaryRank: "proposal-0-0-0" });
  const music = new RankField({ preliminaryRank: "proposal-0-0-1" });
  const barista = new RankField({ preliminaryRank: "proposal-1-1-1" });
  const status = { textContent: "" };
  const root = {
    querySelector: (selector: string) => selector === ".preliminary-rank-status" ? status : null,
    querySelectorAll: () => [computer, music, barista],
  } as unknown as HTMLElement;
  workspace.bind(root, () => {});
  computer.choose("1");
  expect(computer.nextElementSibling.textContent).toBe("1순위");
  barista.choose("1");
  expect(status.textContent).toContain("이미");
  expect(barista.value).toBe("");
  music.choose("2");
  expect(music.nextElementSibling.textContent).toBe("2순위");
  barista.choose("3");
  expect(barista.nextElementSibling.textContent).toBe("3순위");
  expect(status.textContent).toBe("");
});
