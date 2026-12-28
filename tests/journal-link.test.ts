import { describe, expect, it } from "vitest";
import { hasJournalLink, journalHref, resolveJournalLink } from "../src/journal-link";
import { pageFromUrl, pageUrl } from "../src/workspace-route";

const programId = "00000000-0000-4000-8000-00000000000a";
const instructorId = "00000000-0000-4000-8000-00000000000b";
const other = "00000000-0000-4000-8000-00000000000c";
const target = { programId, instructorId, session: 2 };
const first = { ...target, session: 1 };
const snapshot = { programs: [{ id: programId, instructorId }], journals: [first, target] };
const link = () => new URLSearchParams(journalHref(target));

describe("교육일지 알림 바로가기", () => {
  it("알림 원문이나 일지 내용을 주소에 포함하지 않고 같은 종이의 정확한 회차를 선택한다", () => {
    const item = { ...target, reason: "비공개", title: "수업 이름", photos: ["사진 경로"] };
    expect(journalHref(item)).toBe("?view=education-journal&journalProgram=" + programId +
      "&journalInstructor=" + instructorId + "&journalLesson=2");
    expect(resolveJournalLink(link(), snapshot)).toEqual(target);
    expect(resolveJournalLink(new URLSearchParams(journalHref(first)), snapshot)).toEqual(first);
  });

  it("배정 변경, 접근 권한 회수, 기록 삭제 시 다른 강사나 회차로 넘어가지 않는다", () => {
    expect(resolveJournalLink(link(), { ...snapshot, programs: [] })).toBeNull();
    expect(resolveJournalLink(link(), { ...snapshot, programs: [{ id: programId, instructorId: other }] })).toBeNull();
    expect(resolveJournalLink(link(), { ...snapshot, journals: [first] })).toBeNull();
    expect(resolveJournalLink(link(), { ...snapshot, journals: [{ ...target, instructorId: other }] })).toBeNull();
    expect(resolveJournalLink(link(), { ...snapshot, journals: [{ ...target, programId: other }] })).toBeNull();
  });

  it("일반 진입과 일부 값이 빠졌거나 중복된 알림을 구분한다", () => {
    expect(resolveJournalLink(new URLSearchParams("view=education-journal"), snapshot)).toBeUndefined();
    for (const key of ["journalProgram", "journalInstructor", "journalLesson"]) {
      const params = link();
      params.append(key, params.get(key)!);
      expect(resolveJournalLink(params, snapshot)).toBeNull();
      params.delete(key);
      expect(resolveJournalLink(params, snapshot)).toBeNull();
      params.set(key, "");
      expect(resolveJournalLink(params, snapshot)).toBeNull();
    }
  });

  it("서버 회차 범위와 표준 형식만 인정한다", () => {
    for (const lesson of ["0", "-1", "02", "2.0", " 2", "2e0", "501", "NaN"]) {
      const params = link();
      params.set("journalLesson", lesson);
      expect(resolveJournalLink(params, { ...snapshot, journals: [{ ...target, session: Number(lesson) }] })).toBeNull();
    }
    const last = { ...target, session: 500 };
    expect(resolveJournalLink(new URLSearchParams(journalHref(last)), { ...snapshot, journals: [last] })).toEqual(last);
  });

  it("일반 메뉴 이동에서는 이전 알림의 식별자만 지운다", () => {
    const url = new URL(journalHref(target) + "&other=keep", "https://example.invalid/");
    expect(pageFromUrl(url.href)).toBe("교육일지 작업실");
    const next = new URL(pageUrl(url.href, "알림"));
    expect(hasJournalLink(next.searchParams)).toBe(false);
    expect(next.searchParams.get("other")).toBe("keep");
    expect(pageFromUrl(next.href)).toBe("알림");
    expect(hasJournalLink(new URL(pageUrl(url.href, "교육일지 작업실")).searchParams)).toBe(false);
  });
});
