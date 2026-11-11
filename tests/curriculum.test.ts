import { describe, expect, it } from "vitest";
import { emptyCurriculum, paymentRanges, sortCourses, validateCurriculum, type Course } from "../src/curriculum";

function course(id: string, weekday = 0, start = "10:00", instructorId = "teacher-a"): Course {
  return {
    id, year: 2026, semester: 2, name: "검증 과목", instructorId, category: "external",
    weekday, start, end: "16:00", room: "검증 강의실", sessionCount: 20, plannedHours: "40",
    firstDate: "", lastDate: "", paymentEvery: 10,
  };
}
describe("curriculum setup", () => {
  it("keeps payment ranges disjoint, including a short final range", () => {
    expect(paymentRanges(23, 10)).toEqual([
      { installment: 1, first: 1, last: 10 },
      { installment: 2, first: 11, last: 20 },
      { installment: 3, first: 21, last: 23 },
    ]);
    expect(() => paymentRanges(0, 10)).toThrow();
    expect(() => paymentRanges(20, 0)).toThrow();
  });
  it("orders weekdays, times, and then instructor names without changing source order", () => {
    const teachers = [{ id: "teacher-a", name: "가 검증강사" }, { id: "teacher-b", name: "나 검증강사" }];
    const source = [course("friday", 4), course("afternoon", 0, "13:00"), course("b", 0, "10:00", "teacher-b"), course("a")];
    expect(sortCourses(source, teachers).map(value => value.id)).toEqual(["a", "b", "afternoon", "friday"]);
    expect(source[0].id).toBe("friday");
  });
  it("references one instructor from multiple courses, preserving distinct same-name identities", () => {
    const state = {
      ...emptyCurriculum(),
      instructors: [{ id: "teacher-a", name: "검증강사" }, { id: "teacher-b", name: "검증강사" }],
      courses: [course("one"), course("two", 1), course("three", 2, "10:00", "teacher-b")],
    };
    expect(() => validateCurriculum(state)).not.toThrow();
    expect(() => validateCurriculum({ ...state, courses: [course("orphan", 0, "10:00", "missing")] })).toThrow();
  });
  it("rejects unsupported private fields, duplicate IDs, reversed times and invalid dates", () => {
    const state = { ...emptyCurriculum(), instructors: [{ id: "teacher-a", name: "검증강사" }], courses: [course("one")] };
    expect(() => validateCurriculum({ ...state, instructors: [{ ...state.instructors[0], bankAccount: "" }] })).toThrow();
    expect(() => validateCurriculum({ ...state, courses: [course("one"), course("one")] })).toThrow();
    expect(() => validateCurriculum({ ...state, courses: [{ ...course("one"), end: "09:00" }] })).toThrow();
    expect(() => validateCurriculum({ ...state, courses: [{ ...course("one"), firstDate: "2026-02-30" }] })).toThrow();
  });
});
