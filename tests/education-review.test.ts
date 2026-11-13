import { describe, it, expect } from "vitest";
import { sourcePrograms } from "../src/operations-model";
import { compareEducationPrograms } from "../src/education-order";
import { programVenue } from "../src/curriculum-presentation";
import { learnerStats, learnerDisability } from "../src/learner-dashboard";
import { emptyPeopleData } from "../src/people-model";
import { AttendancePlan } from "../src/attendance-plan";
import { EnrollmentDraft } from "../src/enrollment-draft";
import type { PersonRecord, PeopleField } from "../src/people-types";
const field: PeopleField = {
  id: "synthetic-disability",
  revision: 1,
  data: {
    kind: "learner",
    label: "장애 유형",
    type: "text",
    choices: [],
    active: true,
  },
};
const learner = (
  id: string,
  type: string,
  status: "active" | "inactive" = "active",
): PersonRecord => ({
  id,
  kind: "learner",
  revision: 1,
  baseRevision: 1,
  institutionNumber: null,
  data: {
    ...emptyPeopleData(),
    name: "SYNTHETIC",
    status,
    extraValues: { [field.id]: type },
  },
  source: null,
  updatedAt: "2026-11-13T00:00:00Z",
  updatedBy: "synthetic-actor",
});
describe("education feedback", () => {
  it("orders weekday and time before titles, with self help last inside the same slot", () => {
    const data = sourcePrograms()[0];
    const rows = [
      { id: "z", data: { ...data, title: "자조 모임(오전)" } },
      { id: "b", data: { ...data, title: "나 과목" } },
      { id: "a", data: { ...data, title: "가 과목" } },
      { id: "d", data: { ...data, title: "가 과목", weekday: 2 } },
      { id: "t", data: { ...data, title: "가 과목", startTime: "13:30" } },
    ];
    expect(rows.sort(compareEducationPrograms).map((r) => r.id)).toEqual([
      "a",
      "b",
      "z",
      "t",
      "d",
    ]);
  });
  it("counts one learner once including missing and combined disability labels", () => {
    const rows = [
      learner("1", "검증유형 A"),
      learner("2", "검증유형 A", "inactive"),
      learner("3", "검증유형 B · 검증유형 C"),
      learner("4", ""),
    ];
    const stats = learnerStats(rows, [field]);
    expect(stats).toMatchObject({ total: 4, active: 3, inactive: 1 });
    expect(
      stats.disabilities.map((d) => [d.label, d.count, d.percent]),
    ).toEqual([
      ["검증유형 A", 2, 50],
      ["검증유형 B · 검증유형 C", 1, 25],
      ["미입력", 1, 25],
    ]);
    expect(learnerDisability(rows[0], [])).toBe("");
  });
  it("compacts all three room orders without mutating saved data", () => {
    const data = {
      ...sourcePrograms()[0],
      room: "강의실 3, 강의실 1, 강의실 2",
    };
    expect(programVenue(data)).toBe("강의실1~3");
    expect(data.room).toBe("강의실 3, 강의실 1, 강의실 2");
  });
  it("excludes special lectures from requested courses and removes repeated course times", () => {
    const programs = sourcePrograms().map((data, i) => ({
      id: String(i),
      data,
    }));
    const html = new EnrollmentDraft().render(programs);
    expect(html.match(/data-ed-add=/g)?.length).toBe(34);
    expect(html).not.toContain('data-ed-title="특강:직업체험"');
    expect(html).toContain("1~2교시");
    expect(html).not.toMatch(/<strong>바리 스타<\/strong><small>/);
  });
  it("keeps only attendance/absence choices and a boxed notes area", () => {
    const html = new AttendancePlan(() => null).view();
    expect(html.match(/강 출석상태/g)?.length).toBe(140);
    expect(html).not.toContain("<option>지각");
    expect(html).not.toMatch(/aria-label="\d+번 \d+강 사유/);
    expect(html).toContain("/ 결석");
    expect(html).toContain('id="ap-notes"');
    expect(html).toContain("운영기간");
  });
});
