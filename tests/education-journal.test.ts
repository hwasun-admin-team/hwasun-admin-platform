import { describe, expect, it } from "vitest";
import {
  actOnEducationJournal, addEducationSession, commitEducationState, educationSessionStatus,
  educationStorageKey, loadEducationState, resetEducationState, saveEducationJournal,
  seedEducationState, setEducationSessionStatus, validateEducationState,
  type EducationState, type SessionInput,
} from "../src/education-journal";

const body = { activity: "가상 색 카드 활동", nextPlan: "가상 도형 활동", actualMinutes: 40 };
function store(initial: EducationState | string | null = null) {
  let raw = typeof initial === "string" || initial === null ? initial : JSON.stringify(initial);
  return {
    getItem: (key: string) => { expect(key).toBe(educationStorageKey); return raw; },
    setItem: (key: string, value: string) => { expect(key).toBe(educationStorageKey); raw = value; },
    removeItem: (key: string) => { expect(key).toBe(educationStorageKey); raw = null; },
    raw: () => raw,
  };
}
const session: SessionInput = { program: "가상 만들기", academicYear: "2026", date: "2026-11-08", periodLabel: "오전 1교시", instructorAlias: "가상 강사 C", status: "planned" };
function submit(state = seedEducationState()) {
  const journal = state.journals.find(item => item.sessionId === "SESSION-A")!;
  return actOnEducationJournal(state, "SESSION-A", "submit", "작성자 체험", journal.revision, journal.versions.at(-1)!.version);
}

describe("education session and exact-version journal workflow", () => {
  it("links every status to the actual planned sessions, with cancellation separate", () => {
    const state = seedEducationState();
    expect(validateEducationState(state)).toBe(true);
    expect(state.sessions.map(item => educationSessionStatus(state, item.id))).toEqual(["작성 중", "미작성", "휴강"]);
    const next = addEducationSession(state, session, "SESSION-D");
    expect(next.revision).toBe(state.revision + 1);
    expect(educationSessionStatus(next, "SESSION-D")).toBe("미작성");
    expect(state.sessions).toHaveLength(3);
  });
  it("runs save, submit, reasoned return, amended resubmission and immutable finalization", () => {
    const original = seedEducationState();
    let state = saveEducationJournal(original, "SESSION-A", body, "작성자 체험", 1);
    state = actOnEducationJournal(state, "SESSION-A", "submit", "작성자 체험", 2, 2);
    state = actOnEducationJournal(state, "SESSION-A", "return", "검토자 체험", 3, 2, "가상 준비물을 추가해 주세요.");
    const returned = structuredClone(state);
    state = saveEducationJournal(state, "SESSION-A", { ...body, nextPlan: "가상 큰 카드 준비" }, "작성자 체험", 4);
    state = actOnEducationJournal(state, "SESSION-A", "submit", "작성자 체험", 5, 3);
    state = actOnEducationJournal(state, "SESSION-A", "finalize", "검토자 체험", 6, 3);
    const journal = state.journals[0];
    expect(journal.finalizedVersion).toBe(3);
    expect(journal.status).toBe("finalized");
    expect(journal.events.find(item => item.action === "return")).toMatchObject({ version: 2, reason: "가상 준비물을 추가해 주세요." });
    expect(journal.versions[1]).toEqual(returned.journals[0].versions[1]);
    expect(original.journals[0].versions).toHaveLength(1);
    expect(validateEducationState(state)).toBe(true);
    expect(() => saveEducationJournal(state, "SESSION-A", body, "작성자 체험", 7)).toThrow("편집할 수");
    expect(() => setEducationSessionStatus(state, "SESSION-A", "cancelled")).toThrow("휴강");
  });
  it("rejects stale journal actions, repeated submission and wrong submitted snapshots", () => {
    const state = submit();
    expect(() => actOnEducationJournal(state, "SESSION-A", "submit", "작성자 체험", 1, 1)).toThrow("이미 변경");
    expect(() => actOnEducationJournal(state, "SESSION-A", "submit", "작성자 체험", 2, 1)).toThrow("작성 중");
    expect(() => actOnEducationJournal(state, "SESSION-A", "finalize", "검토자 체험", 2, 2)).toThrow("다른 제출 버전");
    expect(() => saveEducationJournal(seedEducationState(), "SESSION-A", body, "작성자 체험", null)).toThrow("이미 변경");
  });
  it("requires reviewer role and a return reason; returned content must be saved before resubmission", () => {
    const state = submit();
    expect(() => actOnEducationJournal(state, "SESSION-A", "return", "검토자 체험", 2, 1, " ")).toThrow("반려 사유");
    expect(() => actOnEducationJournal(state, "SESSION-A", "finalize", "작성자 체험", 2, 1)).toThrow("검토자 체험");
    const returned = actOnEducationJournal(state, "SESSION-A", "return", "검토자 체험", 2, 1, "가상 보완 요청");
    expect(() => actOnEducationJournal(returned, "SESSION-A", "submit", "작성자 체험", 3, 1)).toThrow("작성 중");
  });
  it("permits incomplete saved drafts but requires activity and real minutes before submission", () => {
    const draft = saveEducationJournal(seedEducationState(), "SESSION-B", { activity: "", nextPlan: "", actualMinutes: 0 }, "작성자 체험", null);
    expect(validateEducationState(draft)).toBe(true);
    expect(() => actOnEducationJournal(draft, "SESSION-B", "submit", "작성자 체험", 1, 1)).toThrow("활동 내용");
    for (const actualMinutes of [-1, 1.5, 721, NaN]) expect(() => saveEducationJournal(seedEducationState(), "SESSION-B", { ...body, actualMinutes }, "작성자 체험", null)).toThrow("수업시간");
    expect(() => saveEducationJournal(seedEducationState(), "SESSION-B", { ...body, activity: "a".repeat(1501) }, "작성자 체험", null)).toThrow("길이");
  });
  it("cancellation preserves saved draft history and excludes submission until restored", () => {
    const state = setEducationSessionStatus(seedEducationState(), "SESSION-A", "cancelled");
    expect(educationSessionStatus(state, "SESSION-A")).toBe("휴강");
    expect(state.journals[0].versions).toHaveLength(1);
    expect(() => saveEducationJournal(state, "SESSION-A", body, "작성자 체험", 1)).toThrow("예정 수업");
    expect(() => actOnEducationJournal(state, "SESSION-A", "submit", "작성자 체험", 1, 1)).toThrow("휴강");
    expect(educationSessionStatus(setEducationSessionStatus(state, "SESSION-A", "planned"), "SESSION-A")).toBe("작성 중");
    expect(() => setEducationSessionStatus(submit(), "SESSION-A", "cancelled")).toThrow("검토 대기");
  });
  it("rejects duplicate identity, invalid identifiers, actual calendar errors and invalid field lengths", () => {
    const state = addEducationSession(seedEducationState(), session, "SESSION-D");
    expect(() => addEducationSession(state, { ...session, program: "  가상 만들기 " }, "SESSION-E")).toThrow("이미 있습니다");
    expect(() => addEducationSession(state, { ...session, date: "2026-11-09" }, "SESSION-D")).toThrow("이미 있습니다");
    for (const patch of [{ date: "2026-02-30" }, { date: "wrong" }, { academicYear: "26" }, { periodLabel: " " }, { periodLabel: "a".repeat(41) }, { instructorAlias: "" }, { program: "a".repeat(81) }]) expect(() => addEducationSession(seedEducationState(), { ...session, ...patch }, "SESSION-D")).toThrow("확인");
    expect(() => addEducationSession(seedEducationState(), session, '<img onload="x">')).toThrow("확인");
  });
  it("allows distinct periods on the same day and rejects a normalized duplicate period", () => {
    const initial = addEducationSession(seedEducationState(), session, "SESSION-D");
    const next = addEducationSession(initial, { ...session, periodLabel: "  오전 2교시  " }, "SESSION-E");
    expect(next.sessions.find(item => item.id === "SESSION-E")?.periodLabel).toBe("오전 2교시");
    expect(next.sessions.filter(item => item.date === session.date)).toHaveLength(2);
    expect(() => addEducationSession(next, { ...session, periodLabel: "오전 ２교시" }, "SESSION-F")).toThrow("이미 있습니다");
    expect(() => addEducationSession(next, { ...session, periodLabel: "  오전 1교시 " }, "SESSION-G")).toThrow("이미 있습니다");
    expect(validateEducationState(next)).toBe(true);
  });
});

describe("strict storage and guarded commit", () => {
  it("loads only an independent seed when there is no stored value, without writing it", () => {
    const storage = store();
    const first = loadEducationState(storage); first.sessions[0].program = "changed";
    expect(loadEducationState(storage).sessions[0].program).toBe("가상 색 찾기");
    expect(storage.raw()).toBeNull();
  });
  it("round-trips exactly one mutation and rejects an old tab without losing its input", () => {
    const storage = store(), snapshotA = loadEducationState(storage), snapshotB = loadEducationState(storage);
    const saved = addEducationSession(snapshotA, session, "SESSION-D");
    expect(commitEducationState(storage, 0, saved)).toEqual(saved);
    expect(loadEducationState(storage)).toEqual(saved);
    const stale = saveEducationJournal(snapshotB, "SESSION-B", body, "작성자 체험", null);
    expect(() => commitEducationState(storage, 0, stale)).toThrow("다른 탭");
    expect(stale.journals.find(item => item.sessionId === "SESSION-B")?.versions[0].activity).toBe(body.activity);
    expect(loadEducationState(storage)).toEqual(saved);
  });
  it("never overwrites malformed JSON or inconsistent records, even when asked to commit", () => {
    const bad = ["{broken", JSON.stringify({ ...seedEducationState(), revision: -1 })];
    const dangling = seedEducationState(); dangling.journals[0].sessionId = "MISSING"; bad.push(JSON.stringify(dangling));
    const wrongVersion = submit(); wrongVersion.journals[0].submittedVersion = 99; bad.push(JSON.stringify(wrongVersion));
    const wrongHistory = submit(); wrongHistory.journals[0].events[1].version = 2; bad.push(JSON.stringify(wrongHistory));
    const unexpected = { ...seedEducationState(), observation: "not a supported field" }; bad.push(JSON.stringify(unexpected));
    for (const raw of bad) {
      const storage = store(raw);
      expect(() => loadEducationState(storage)).toThrow();
      expect(() => commitEducationState(storage, 0, addEducationSession(seedEducationState(), session, "SESSION-D"))).toThrow();
      expect(storage.raw()).toBe(raw);
    }
  });
  it("rejects rewriting history, finalized contents, removed sessions and compound changes", () => {
    let finalized = submit(); finalized = actOnEducationJournal(finalized, "SESSION-A", "finalize", "검토자 체험", 2, 1);
    const storage = store(finalized), rewritten = structuredClone(finalized);
    rewritten.revision += 1; rewritten.journals[0].versions[0].activity = "rewritten";
    expect(validateEducationState(rewritten)).toBe(true);
    expect(() => commitEducationState(storage, finalized.revision, rewritten)).toThrow("이전 일지");
    const removed = { ...structuredClone(finalized), revision: finalized.revision + 1, sessions: finalized.sessions.filter(item => item.id !== "SESSION-B") };
    expect(() => commitEducationState(storage, finalized.revision, removed)).toThrow("기존 수업");
    const compound = addEducationSession(addEducationSession(seedEducationState(), session, "SESSION-D"), { ...session, date: "2026-11-09" }, "SESSION-E");
    compound.revision = 1;
    expect(() => commitEducationState(store(), 0, compound)).toThrow("한 번에 하나");
  });
  it("reports storage read/write/reset failures without returning a success state", () => {
    const denied = () => { throw new Error("denied"); };
    expect(() => loadEducationState({ getItem: denied })).toThrow("읽을 수 없습니다");
    expect(() => commitEducationState({ getItem: () => null, setItem: denied }, 0, addEducationSession(seedEducationState(), session, "SESSION-D"))).toThrow("저장하지 못했습니다");
    expect(() => resetEducationState({ removeItem: denied })).toThrow("초기화하지 못했습니다");
    const storage = store("{broken");
    expect(resetEducationState(storage)).toEqual(seedEducationState());
    expect(storage.raw()).toBeNull();
  });
});
