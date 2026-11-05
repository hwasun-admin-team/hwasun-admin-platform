export const educationStorageKey = "hwasun-education-dev-v1";
export const educationTemplateVersion = "education-dev-1" as const;
export type EducationRole = "작성자 체험" | "검토자 체험";
export type SessionInput = {
  program: string;
  academicYear: string;
  date: string;
  periodLabel: string;
  instructorAlias: string;
  status: "planned" | "cancelled";
};
export type EducationSession = SessionInput & { id: string };
export type JournalContent = {
  activity: string;
  nextPlan: string;
  actualMinutes: number;
};
export type JournalContentVersion = JournalContent & {
  version: number;
  templateVersion: typeof educationTemplateVersion;
};
export type EducationJournal = {
  sessionId: string;
  revision: number;
  status: "draft" | "submitted" | "returned" | "finalized";
  versions: JournalContentVersion[];
  submittedVersion: number | null;
  finalizedVersion: number | null;
  events: {
    action: "save" | "submit" | "return" | "finalize";
    version: number;
    reason: string;
  }[];
};
export type EducationState = {
  schemaVersion: 1;
  revision: number;
  sessions: EducationSession[];
  journals: EducationJournal[];
};

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
function fail(message: string): never { throw new Error(message); }
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every(key => keys.includes(key));
const text = (value: unknown, maximum: number, required = false): value is string =>
  typeof value === "string" && value.length <= maximum && (!required || !!value.trim());
const integer = (value: unknown, minimum = 0): value is number =>
  Number.isSafeInteger(value) && (value as number) >= minimum;
const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const normalized = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("ko");
const sessionIdentity = (session: SessionInput) =>
  JSON.stringify([normalized(session.program), session.academicYear, session.date, normalized(session.periodLabel), normalized(session.instructorAlias)]);

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function validSession(value: unknown): value is EducationSession {
  if (!isRecord(value) || !only(value, ["id", "program", "academicYear", "date", "periodLabel", "instructorAlias", "status"])) return false;
  return typeof value.id === "string" && idPattern.test(value.id) &&
    text(value.program, 80, true) && text(value.periodLabel, 40, true) && text(value.instructorAlias, 40, true) &&
    typeof value.academicYear === "string" && /^\d{4}$/.test(value.academicYear) &&
    Number(value.academicYear) >= 1900 && Number(value.academicYear) <= 2200 &&
    validDate(value.date) && (value.status === "planned" || value.status === "cancelled");
}
function validContent(value: unknown, versioned = false): value is JournalContentVersion {
  if (!isRecord(value) || !only(value, versioned ? ["activity", "nextPlan", "actualMinutes", "version", "templateVersion"] : ["activity", "nextPlan", "actualMinutes"])) return false;
  return text(value.activity, 1500) && text(value.nextPlan, 1000) &&
    integer(value.actualMinutes) && value.actualMinutes <= 720 &&
    (!versioned || (integer(value.version, 1) && value.templateVersion === educationTemplateVersion));
}
function complete(content: JournalContent) {
  return !!content.activity.trim() && content.actualMinutes > 0;
}

// Replay immutable events so a stored status cannot contradict its submitted version.
function validJournal(value: unknown): value is EducationJournal {
  if (!isRecord(value) || !only(value, ["sessionId", "revision", "status", "versions", "submittedVersion", "finalizedVersion", "events"])) return false;
  if (typeof value.sessionId !== "string" || !idPattern.test(value.sessionId) || !integer(value.revision, 1) ||
      !Array.isArray(value.versions) || value.versions.length < 1 || value.versions.length > 100 ||
      !Array.isArray(value.events) || value.events.length < 1 || value.events.length > 400 || value.revision !== value.events.length) return false;
  if (!value.versions.every((version, index) => validContent(version, true) && version.version === index + 1)) return false;
  let status: EducationJournal["status"] | null = null;
  let savedVersion = 0, submittedVersion: number | null = null, finalizedVersion: number | null = null;
  for (const event of value.events) {
    if (!isRecord(event) || !only(event, ["action", "version", "reason"]) || !integer(event.version, 1) || !text(event.reason, 500)) return false;
    if (event.action === "save") {
      if (status !== null && status !== "draft" && status !== "returned") return false;
      if (event.version !== savedVersion + 1 || event.reason !== "") return false;
      savedVersion = event.version;
      if (!value.versions[savedVersion - 1]) return false;
      status = "draft";
    } else if (event.action === "submit") {
      if (status !== "draft" || event.version !== savedVersion || event.reason !== "" || !complete(value.versions[savedVersion - 1])) return false;
      submittedVersion = savedVersion;
      status = "submitted";
    } else if (event.action === "return") {
      if (status !== "submitted" || event.version !== submittedVersion || !event.reason.trim()) return false;
      status = "returned";
    } else if (event.action === "finalize") {
      if (status !== "submitted" || event.version !== submittedVersion) return false;
      finalizedVersion = submittedVersion;
      status = "finalized";
    } else return false;
  }
  return savedVersion === value.versions.length && status === value.status &&
    submittedVersion === value.submittedVersion && finalizedVersion === value.finalizedVersion;
}

export function validateEducationState(value: unknown): value is EducationState {
  if (!isRecord(value) || !only(value, ["schemaVersion", "revision", "sessions", "journals"]) ||
      value.schemaVersion !== 1 || !integer(value.revision) || !Array.isArray(value.sessions) ||
      value.sessions.length > 200 || !Array.isArray(value.journals) || value.journals.length > 200) return false;
  if (!value.sessions.every(validSession) || !value.journals.every(validJournal)) return false;
  const sessions = value.sessions as EducationSession[], journals = value.journals as EducationJournal[];
  if (new Set(sessions.map(session => session.id)).size !== sessions.length ||
      new Set(sessions.map(sessionIdentity)).size !== sessions.length ||
      new Set(journals.map(journal => journal.sessionId)).size !== journals.length) return false;
  return journals.every(journal => {
    const session = sessions.find(item => item.id === journal.sessionId);
    return session && !(session.status === "cancelled" && ["submitted", "finalized"].includes(journal.status));
  });
}
function assertState(value: unknown): asserts value is EducationState {
  if (!validateEducationState(value)) fail("교육 체험 자료의 형식이나 버전 이력을 확인할 수 없습니다. 원본을 덮어쓰지 않았습니다.");
}
function changed(state: EducationState): EducationState {
  assertState(state);
  if (state.revision === Number.MAX_SAFE_INTEGER) fail("저장 버전 한도에 도달했습니다.");
  return { ...structuredClone(state), revision: state.revision + 1 };
}
function sessionIn(state: EducationState, id: string) {
  const session = state.sessions.find(item => item.id === id);
  if (!session) fail("예정 수업을 먼저 선택해 주세요.");
  return session;
}
function journalIn(state: EducationState, id: string) {
  const journal = state.journals.find(item => item.sessionId === id);
  if (!journal) fail("저장된 일지 초안이 없습니다.");
  return journal;
}

export function seedEducationState(): EducationState {
  return {
    schemaVersion: 1, revision: 0,
    sessions: [
      { id: "SESSION-A", program: "가상 색 찾기", academicYear: "2026", date: "2026-11-05", periodLabel: "오전 1교시", instructorAlias: "가상 강사 A", status: "planned" },
      { id: "SESSION-B", program: "가상 리듬 활동", academicYear: "2026", date: "2026-11-06", periodLabel: "오전 2교시", instructorAlias: "가상 강사 B", status: "planned" },
      { id: "SESSION-C", program: "가상 그림 활동", academicYear: "2026", date: "2026-11-07", periodLabel: "오후 1교시", instructorAlias: "가상 강사 A", status: "cancelled" },
    ],
    journals: [{ sessionId: "SESSION-A", revision: 1, status: "draft", versions: [{ version: 1, templateVersion: educationTemplateVersion, activity: "가상 색 카드를 분류하는 활동을 준비했습니다.", nextPlan: "큰 가상 그림 카드로 활동을 이어갑니다.", actualMinutes: 40 }], submittedVersion: null, finalizedVersion: null, events: [{ action: "save", version: 1, reason: "" }] }],
  };
}

export function addEducationSession(state: EducationState, input: SessionInput, id: string): EducationState {
  const next = changed(state);
  const session: EducationSession = { id, program: input.program.trim(), academicYear: input.academicYear.trim(), date: input.date, periodLabel: input.periodLabel.trim(), instructorAlias: input.instructorAlias.trim(), status: input.status };
  if (!validSession(session)) fail("수업명·학년도·실제 날짜·교시·가상 강사 별칭을 확인해 주세요.");
  if (next.sessions.some(item => item.id === id || sessionIdentity(item) === sessionIdentity(session))) fail("같은 프로그램·학년도·날짜·교시·강사의 회차가 이미 있습니다.");
  if (next.sessions.length >= 200) fail("교육 체험은 수업 200개까지 저장합니다.");
  next.sessions.push(session);
  return next;
}
export function setEducationSessionStatus(state: EducationState, id: string, status: SessionInput["status"]): EducationState {
  const next = changed(state), session = sessionIn(next, id);
  if (!["planned", "cancelled"].includes(status)) fail("수업 상태를 확인해 주세요.");
  if (session.status === status) fail("이미 같은 수업 상태입니다.");
  const journal = next.journals.find(item => item.sessionId === id);
  if (status === "cancelled" && journal && ["submitted", "finalized"].includes(journal.status)) fail("검토 대기·확정 일지는 수업을 휴강으로 바꿀 수 없습니다. 현재 기록을 먼저 확인하세요.");
  session.status = status;
  return next;
}
export function saveEducationJournal(state: EducationState, sessionId: string, content: JournalContent, role: EducationRole, expectedJournalRevision: number | null): EducationState {
  const next = changed(state), session = sessionIn(next, sessionId);
  let journal = next.journals.find(item => item.sessionId === sessionId);
  if (role !== "작성자 체험" || session.status !== "planned" || (journal && !["draft", "returned"].includes(journal.status))) fail("작성자 체험에서 예정 수업의 작성 중·반려 일지만 편집할 수 있습니다.");
  if ((journal?.revision ?? null) !== expectedJournalRevision) fail("이미 변경된 일지입니다. 최신 저장값을 확인하고 입력을 다시 비교해 주세요.");
  if (!validContent(content)) fail("활동·다음 계획의 길이와 실제 수업시간(0~720분 정수)을 확인해 주세요.");
  if (!journal) {
    journal = { sessionId, revision: 0, status: "draft", versions: [], submittedVersion: null, finalizedVersion: null, events: [] };
    next.journals.push(journal);
  }
  if (journal.versions.length >= 100 || journal.events.length >= 400) fail("체험 일지 버전 한도에 도달했습니다.");
  const version = journal.versions.length + 1;
  journal.versions.push({ version, templateVersion: educationTemplateVersion, activity: content.activity.trim(), nextPlan: content.nextPlan.trim(), actualMinutes: content.actualMinutes });
  journal.revision += 1;
  journal.status = "draft";
  journal.events.push({ action: "save", version, reason: "" });
  return next;
}
export function actOnEducationJournal(state: EducationState, sessionId: string, action: "submit" | "return" | "finalize", role: EducationRole, expectedJournalRevision: number, expectedContentVersion: number, reason = ""): EducationState {
  const next = changed(state), session = sessionIn(next, sessionId), journal = journalIn(next, sessionId);
  if (session.status !== "planned") fail("휴강 회차는 제출·검토할 수 없습니다.");
  if (journal.revision !== expectedJournalRevision) fail("이미 변경된 일지입니다. 최신 버전을 확인해 주세요.");
  if (!text(reason, 500)) fail("검토 의견은 500자 이내로 입력해 주세요.");
  const latest = journal.versions.at(-1)!;
  if (action === "submit") {
    if (role !== "작성자 체험" || journal.status !== "draft") fail("작성 중인 일지를 작성자 체험에서 제출해 주세요.");
    if (expectedContentVersion !== latest.version || !complete(latest)) fail("저장된 최신 일지의 활동 내용과 실제 수업시간(1~720분)을 확인해 주세요.");
    journal.submittedVersion = latest.version;
    journal.status = "submitted";
  } else if (action === "return" || action === "finalize") {
    if (role !== "검토자 체험" || journal.status !== "submitted") fail("검토자 체험에서 검토 대기 일지만 처리할 수 있습니다.");
    if (expectedContentVersion !== journal.submittedVersion) fail("다른 제출 버전입니다. 검토할 제출본을 다시 확인해 주세요.");
    if (action === "return" && !reason.trim()) fail("반려 사유를 입력해 주세요.");
    journal.status = action === "return" ? "returned" : "finalized";
    if (action === "finalize") journal.finalizedVersion = journal.submittedVersion;
  } else fail("일지 처리 동작을 확인해 주세요.");
  if (journal.events.length >= 400) fail("체험 일지 이력 한도에 도달했습니다.");
  journal.revision += 1;
  journal.events.push({ action, version: expectedContentVersion, reason: action === "submit" ? "" : reason.trim() });
  return next;
}

export function educationSessionStatus(state: EducationState, sessionId: string): "미작성" | "작성 중" | "검토 대기" | "반려" | "확정" | "휴강" {
  const session = sessionIn(state, sessionId);
  if (session.status === "cancelled") return "휴강";
  const journal = state.journals.find(item => item.sessionId === sessionId);
  return journal ? ({ draft: "작성 중", submitted: "검토 대기", returned: "반려", finalized: "확정" } as const)[journal.status] : "미작성";
}

export function loadEducationState(storage: Pick<Storage, "getItem">): EducationState {
  let raw: string | null;
  try { raw = storage.getItem(educationStorageKey); }
  catch { return fail("브라우저 저장소를 읽을 수 없습니다. 저장 여부를 확인할 수 없어 원본을 덮어쓰지 않았습니다."); }
  if (raw === null) return seedEducationState();
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return fail("저장된 교육 체험 자료가 손상됐습니다. 원본을 덮어쓰지 않았습니다. 명시적으로 초기화하거나 복구해 주세요."); }
  assertState(value);
  return value;
}

// The UI must hold navigator.locks for educationStorageKey while calling this CAS.
// localStorage alone does not provide a transaction across multiple browser tabs.
export function commitEducationState(storage: Pick<Storage, "getItem" | "setItem">, expectedStateRevision: number, nextState: EducationState): EducationState {
  const current = loadEducationState(storage);
  assertState(nextState);
  if (current.revision !== expectedStateRevision || nextState.revision !== expectedStateRevision + 1) fail("다른 탭에서 교육 체험 자료가 변경됐습니다. 입력을 유지한 채 최신 저장값을 확인해 주세요.");
  let operations = 0;
  for (const session of current.sessions) {
    const after = nextState.sessions.find(item => item.id === session.id);
    if (!after || !equal({ ...session, status: after.status }, after)) fail("기존 수업의 식별·기준 정보는 덮어쓰거나 삭제할 수 없습니다.");
    if (after.status !== session.status) operations += 1;
  }
  operations += nextState.sessions.filter(session => !current.sessions.some(item => item.id === session.id)).length;
  for (const journal of current.journals) {
    const after = nextState.journals.find(item => item.sessionId === journal.sessionId);
    if (!after || !equal(journal.versions, after.versions.slice(0, journal.versions.length)) || !equal(journal.events, after.events.slice(0, journal.events.length))) fail("이전 일지 버전과 검토 이력을 덮어쓰거나 삭제할 수 없습니다.");
    if (journal.status === "finalized" && !equal(journal, after)) fail("확정 일지는 변경할 수 없습니다.");
    operations += after.events.length - journal.events.length;
  }
  operations += nextState.journals.filter(journal => !current.journals.some(item => item.sessionId === journal.sessionId)).reduce((sum, journal) => sum + journal.events.length, 0);
  if (operations !== 1) fail("한 번에 하나의 교육 체험 변경만 저장할 수 있습니다.");
  try { storage.setItem(educationStorageKey, JSON.stringify(nextState)); }
  catch { return fail("브라우저에 저장하지 못했습니다. 입력을 유지했습니다. 저장 공간과 브라우저 설정을 확인해 주세요."); }
  return structuredClone(nextState);
}
export function resetEducationState(storage: Pick<Storage, "removeItem">): EducationState {
  try { storage.removeItem(educationStorageKey); }
  catch { return fail("교육 체험 자료를 초기화하지 못했습니다. 기존 저장값은 다시 확인해 주세요."); }
  return seedEducationState();
}
