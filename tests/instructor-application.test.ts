import { expect, it } from "vitest";
import { formatInstructorAssignment, readInstructorApplicationTables, splitInstructorAssignment } from "../src/instructor-application";

it("reads the cover subject and matching resume contacts without interpreting other files or deriving gender", () => {
  const cover = ["강사 지원서", "과목명", "앞부분 안내", "◉ 교육 희망 분야", "구분", "과 목 명", "교육 주제", "비고", "1순위", "예시 강좌", "첫 회차 주제", "", "2순위", "다음 강좌", "", "", "3순위", "마지막 강좌", "마지막 주제", "", "◉ 강사 본인 소개", "성명: 예시강 (인)"];
  const resume = ["성 명", "예시강", "생년월일", "미기재", "연 락 처", "010-0000-0000", "E-mail", "example@example.invalid"];
  expect(readInstructorApplicationTables([cover, ["프로그램명", "다른 강좌"], resume])).toEqual({
    name: "예시강", phone: "010-0000-0000", email: "example@example.invalid", subject: "예시 강좌", preferredSecond: "다음 강좌", preferredThird: "마지막 강좌",
  });
  expect(readInstructorApplicationTables([cover, [...resume, "성 별", "여"]]).gender).toBe("여");
  expect(readInstructorApplicationTables([[...cover.slice(0, -1), "성명: 다른강 (인)"], resume])).toEqual({});
  expect(readInstructorApplicationTables([cover.map(cell => cell === "예시 강좌" ? "" : cell), resume]).subject).toBeUndefined();
  expect(readInstructorApplicationTables([cover.map(cell => cell === "1순위" ? "" : cell), resume]).subject).toBeUndefined();
  const blank = readInstructorApplicationTables([cover.map(cell => cell === "다음 강좌" ? "" : cell), resume]);
  expect(blank.preferredSecond).toBeUndefined();
  expect(blank.preferredThird).toBe("마지막 강좌");
});

it("preserves legacy notes when a subject is added and removes only the subject when cleared", () => {
  const notes = "수요일 2교시\n구두 협의";
  const empty = { subject: "", preferredSecond: "", preferredThird: "" };
  const subjects = { ...empty, subject: "예시 강좌", preferredThird: "마지막 강좌" };
  expect(splitInstructorAssignment(notes)).toEqual({ ...empty, notes });
  expect(splitInstructorAssignment(formatInstructorAssignment(subjects, notes))).toEqual({ ...subjects, notes });
  expect(formatInstructorAssignment(empty, notes)).toBe(notes);
});
