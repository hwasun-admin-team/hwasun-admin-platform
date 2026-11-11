import { describe, expect, it } from "vitest";
import { providedProgramSource } from "../src/foundation-program-source";
import { compareProgramSources, parseProgramSource, programSourceMaximumBytes } from "../src/foundation-programs";

function sourceJson() {
  const programs = providedProgramSource.programs.map(program => ({
    source_program_id: program.sourceId, title: program.title, category: program.category,
    academic_year: String(program.academicYear), semester: String(program.semester), weekday: String(program.weekday),
    start_time: program.startTime, end_time: program.endTime, room: program.room, active: program.active ? "1" : "0",
    schedule_mode: program.scheduleMode === "specific_dates" ? "dates" : null,
    session_dates: program.scheduleMode === "specific_dates" ? [...program.sessionDates] : null,
  }));
  return { artifact_type: "verified_program_catalog_snapshot", schema_version: "1.0", institution: "화순장애인평생교육원",
    provenance: { source_system: "hamkke-baeum-platform", filter: { academic_year: 2026, semester: 2 }, source_revision: 10344, extracted_at_kst: "2026-11-11T14:46:54.136794+09:00" },
    summary: { total: 37, source_active: 35, source_inactive: 2, active_specific_date: 1, active_legacy_weekly: 34 }, programs };
}

describe("provided foundation program metadata", () => {
  it("retains37 unique originals and source-active settings without inventing operating records", () => {
    const before = JSON.stringify(providedProgramSource);
    const source = parseProgramSource(JSON.stringify(sourceJson()));
    expect(source.programs).toEqual(providedProgramSource.programs);
    expect(source.programs).toHaveLength(37);
    expect(new Set(source.programs.map(program => program.sourceId)).size).toBe(37);
    expect(source.programs.filter(program => program.active)).toHaveLength(35);
    expect(source.programs.filter(program => !program.active)).toHaveLength(2);
    expect(source.programs.every(program => !Object.hasOwn(program, "teacherId") && !Object.hasOwn(program, "rate") && !Object.hasOwn(program, "attendance"))).toBe(true);
    expect(source.provenance).toEqual({ label: "사용자 제공 함께배움 프로그램 원본 · 2026년 2학기", extractedAt: "2026-11-11T14:46:54.136794+09:00", revision: 10344 });
    expect(JSON.stringify(providedProgramSource)).toBe(before);
  });

  it("keeps same-title different weekdays separate and preserves raw titles/rooms", () => {
    const source = parseProgramSource(JSON.stringify(sourceJson()));
    const morning = source.programs.filter(program => program.title === "자조 모임(오전)");
    expect(morning).toHaveLength(4);
    expect(morning.map(program => program.weekday)).toEqual([1, 2, 3, 4]);
    expect(new Set(morning.map(program => program.sourceId)).size).toBe(4);
    expect(source.programs.find(program => program.sourceId === "program-1787552071740")?.room).toBe("강의실 3");
    expect(source.programs.find(program => program.title === "바리 스타")?.weekday).toBe(1);
  });

  it("retains the dated special class only on its specified date and keeps inactive source rows", () => {
    const source = parseProgramSource(JSON.stringify(sourceJson()));
    const dated = source.programs.filter(program => program.scheduleMode === "specific_dates");
    expect(dated).toHaveLength(1);
    expect(dated[0]).toMatchObject({ sourceId: "program-1793923234416", title: "특강:직업체험", weekday: 5, sessionDates: ["2026-11-06"] });
    expect(source.programs.filter(program => !program.active).map(program => program.sourceId)).toEqual(["program-1789691059584", "program-1789691217338"]);
  });

  it("treats imported strings as text and strips unneeded source infrastructure metadata", () => {
    const json = sourceJson();
    json.programs[0].title = '<img src=x onerror="doNotExecute()">';
    Object.assign(json.provenance, { source_project_ref: "source-metadata-reference", table: "public.operational_state", excluded: ["teacher_id", "연락처"] });
    const parsed = parseProgramSource(JSON.stringify(json));
    expect(parsed.programs[0].title).toBe(json.programs[0].title);
    expect(Object.keys(parsed.provenance)).toEqual(["label", "extractedAt", "revision"]);
    expect(JSON.stringify(parsed)).not.toContain("source-metadata-reference");
  });

  it("rejects design previews, personal fields, duplicate IDs and forged summaries", () => {
    expect(() => parseProgramSource(JSON.stringify({ artifact_type: "design_import_preview", execution_allowed: false, offerings: [] }))).toThrow();
    const personal = sourceJson(); Object.assign(personal.programs[0], { teacherName: "합성 검증 이름" });
    expect(() => parseProgramSource(JSON.stringify(personal))).toThrow(/개인정보|추가 필드/);
    const duplicate = sourceJson(); duplicate.programs[1].source_program_id = duplicate.programs[0].source_program_id;
    expect(() => parseProgramSource(JSON.stringify(duplicate))).toThrow(/중복/);
    const summary = sourceJson(); summary.summary.source_active = 37;
    expect(() => parseProgramSource(JSON.stringify(summary))).toThrow(/요약 건수/);
    const polluted = JSON.parse(JSON.stringify(sourceJson())); polluted.__proto__ = undefined;
    Object.defineProperty(polluted, "__proto__", { value: { contaminated: true }, enumerable: true });
    expect(() => parseProgramSource(JSON.stringify(polluted))).toThrow();
    expect(({} as { contaminated?: boolean }).contaminated).toBeUndefined();
  });

  it("rejects invalid day/time/term/date inputs and bounded-file violations", () => {
    for (const change of [
      { weekday: "0" }, { weekday: "6" }, { start_time: "25:00" }, { end_time: "09:00" },
      { academic_year: "2025" }, { semester: "3" }, { active: "true" },
      { schedule_mode: "dates", session_dates: ["2026-02-30"] },
      { schedule_mode: null, session_dates: ["2026-11-06"] },
      { schedule_mode: "dates", session_dates: ["2026-11-06", "2026-11-06"] },
    ]) {
      const value = sourceJson(); Object.assign(value.programs[0], change);
      expect(() => parseProgramSource(JSON.stringify(value))).toThrow();
    }
    expect(() => parseProgramSource("{" )).toThrow(/JSON/);
    expect(() => parseProgramSource(" ".repeat(programSourceMaximumBytes + 1))).toThrow(/1 MiB/);
    expect(() => parseProgramSource("가".repeat(Math.ceil(programSourceMaximumBytes / 3)))).toThrow(/1 MiB/);
  });

  it("compares by source ID without merging titles or applying/deleting records", () => {
    const before = JSON.stringify(providedProgramSource);
    const same = compareProgramSources(providedProgramSource, structuredClone(providedProgramSource));
    expect(same).toMatchObject({ added: [], changed: [], missing: [] });
    expect(same.unchanged).toHaveLength(37);
    expect(same.inactive).toHaveLength(2);
    const next = structuredClone(providedProgramSource);
    next.programs[0].room = "합성 검증 장소";
    const removed = next.programs.pop()!;
    next.programs.push({ ...structuredClone(next.programs[1]), sourceId: "program-synthetic-new" });
    const diff = compareProgramSources(providedProgramSource, next);
    expect(diff.changed.map(item => item.after.sourceId)).toEqual([providedProgramSource.programs[0].sourceId]);
    expect(diff.added.map(item => item.sourceId)).toEqual(["program-synthetic-new"]);
    expect(diff.missing.map(item => item.sourceId)).toEqual([removed.sourceId]);
    expect(diff.unchanged).toHaveLength(35);
    expect(JSON.stringify(providedProgramSource)).toBe(before);
  });
});
