import {
  actOnEducationJournal,
  addEducationSession,
  commitEducationState,
  educationSessionStatus,
  educationStorageKey,
  loadEducationState,
  resetEducationState,
  saveEducationJournal,
  seedEducationState,
  setEducationSessionStatus,
  type EducationRole,
  type EducationState,
  type EducationJournal as Journal,
  type JournalContent,
  type EducationSession as Session,
  type SessionInput,
} from "./education-journal";

const esc = (value: string) => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);
type Values = { activity: string; nextPlan: string; actualMinutes: string };
type Draft = { journalRevision: number | null; sessionSignature: string; values: Values; checkedLatest: boolean };
type ReviewDraft = { journalRevision: number; version: number; text: string };
let state = seedEducationState();
let selectedId = "";
let role: EducationRole = "작성자 체험";
let message = "가상 수업 회차를 선택하고 일지를 작성하세요. 저장은 현재 브라우저에만 반영됩니다.";
let loadError = "";
let busy = false;
let listenersBound = false;
let renderCurrent: () => void = () => {};
const drafts = new Map<string, Draft>();
const reviewDrafts = new Map<string, ReviewDraft>();
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const emptySession = (): SessionInput => ({ program: "", academicYear: today().slice(0, 4), date: today(), periodLabel: "오전 1교시", instructorAlias: "가상 강사 A", status: "planned" });
let sessionValues = emptySession();
let sessionEdited = false;
const signature = (session: Session) => JSON.stringify(session);
const journalFor = (sessionId: string) => state.journals.find(journal => journal.sessionId === sessionId);
const selected = () => state.sessions.find(session => session.id === selectedId);
const latestContent = (journal?: Journal) => journal?.versions.at(-1);
const valuesOf = (journal?: Journal): Values => {
  const content = latestContent(journal);
  return { activity: content?.activity ?? "", nextPlan: content?.nextPlan ?? "", actualMinutes: String(content?.actualMinutes ?? 0) };
};
const sameValues = (left: Values, right: Values) => JSON.stringify(left) === JSON.stringify(right);
const persistenceSupported = () => typeof navigator !== "undefined" && Boolean(navigator.locks?.request);
const saveDisabled = () => busy || Boolean(loadError) || !persistenceSupported();
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "가상 교육기록을 처리하지 못했습니다.";

function readCurrent() {
  try {
    state = loadEducationState(window.localStorage);
    loadError = "";
    if (!state.sessions.some(session => session.id === selectedId)) selectedId = state.sessions[0]?.id ?? "";
  } catch (error) { loadError = errorMessage(error); }
}

function boundary() {
  return `<p class="callout education-boundary"><strong>가상자료 전용 · 현재 브라우저에만 저장</strong><br>공용 DB와 연결되지 않은 교육 흐름 검증용 작업실입니다. 다른 참여자·기기와 공유되지 않으며 체험 역할은 로그인 권한이 아닙니다. 실제 교육생·강사 이름, 건강·관찰 기록과 사진을 입력하지 마세요. 출력물도 실제 승인서나 증빙이 아닙니다.</p>`;
}

function resetView() {
  return `<details class="education-reset"><summary>이 브라우저의 가상 교육기록 초기화</summary><p>이 작업실의 저장 기록과 현재 미저장 초안을 지웁니다. 공용 프로젝트 자료와 다른 업무의 저장소는 변경하지 않습니다.</p><label><input type="checkbox" id="education-confirm-reset" ${busy ? "disabled" : ""}> 저장·미저장 가상 교육기록을 지우는 데 동의합니다.</label><button type="button" id="education-reset" disabled>동의한 가상 교육기록 초기화</button></details>`;
}

function preservedDrafts() {
  if (!drafts.size && !reviewDrafts.size && !sessionEdited) return "";
  const journals = [...drafts].map(([id, draft]) => `<label>회차 ${esc(id)}의 미저장 내용<textarea readonly rows="6">${esc(`활동: ${draft.values.activity}\n다음 계획: ${draft.values.nextPlan}\n수업시간(분): ${draft.values.actualMinutes}`)}</textarea></label>`).join("");
  const reviews = [...reviewDrafts].map(([id, draft]) => `<label>회차 ${esc(id)}의 미저장 검토 의견<textarea readonly rows="4">${esc(draft.text)}</textarea></label>`).join("");
  const newSession = sessionEdited ? `<label>새 수업의 미저장 입력<textarea readonly rows="5">${esc(`프로그램: ${sessionValues.program}\n학년도: ${sessionValues.academicYear}\n예정일: ${sessionValues.date}\n회차·교시 구분: ${sessionValues.periodLabel}\n별칭: ${sessionValues.instructorAlias}\n예정 상태: ${sessionValues.status === "planned" ? "예정" : "휴강"}`)}</textarea></label>` : "";
  return `<section class="education-preserved"><h2>보관된 미저장 입력</h2><p>저장하지 않은 입력입니다. 이 창에서 선택해 복사할 수 있습니다. 새로고침하거나 초기화하면 사라집니다.</p>${journals}${reviews}${newSession}</section>`;
}

function orphanedDrafts() {
  const missing = (id: string) => !state.sessions.some(session => session.id === id);
  const journals = [...drafts].filter(([id]) => missing(id));
  const reviews = [...reviewDrafts].filter(([id]) => missing(id));
  if (!journals.length && !reviews.length) return "";
  return `<section class="education-preserved education-orphaned" aria-label="사라진 회차의 미저장 입력"><h2>목록에서 사라진 회차의 미저장 입력</h2><p>다른 탭의 초기화 등으로 원래 회차가 현재 저장 목록에 없습니다. 미저장 입력은 이 창에 보관했습니다. 아래 내용을 선택해 복사한 뒤 필요한 곳에 다시 작성하세요. 기존 회차를 자동으로 복원하거나 저장하지 않습니다. 새로고침하면 이 입력은 사라집니다.</p>${journals.map(([id, draft]) => `<article data-edu-orphan="${esc(id)}"><label>회차 ${esc(id)}의 보관 활동 초안<textarea readonly rows="6">${esc(`활동: ${draft.values.activity}\n다음 계획: ${draft.values.nextPlan}\n수업시간(분): ${draft.values.actualMinutes}`)}</textarea></label><button type="button" data-edu-discard-orphan="${esc(id)}" ${busy ? "disabled" : ""}>이 사라진 회차의 활동 초안 지우기</button></article>`).join("")}${reviews.map(([id, draft]) => `<article data-edu-orphan-review="${esc(id)}"><label>회차 ${esc(id)}의 보관 검토 의견<textarea readonly rows="4">${esc(draft.text)}</textarea></label><button type="button" data-edu-discard-orphan-review="${esc(id)}" ${busy ? "disabled" : ""}>이 사라진 회차의 검토 의견 지우기</button></article>`).join("")}</section>`;
}

function sessionForm() {
  if (role !== "작성자 체험") return "";
  return `<details class="education-new-session" ${sessionEdited ? "open" : ""}><summary>가상 예정 수업 추가${sessionEdited ? " · 미저장 입력 있음" : ""}</summary><form id="education-session-form"><fieldset ${busy ? "disabled" : ""}><legend class="visually-hidden">가상 예정 수업 입력</legend><label for="education-program">가상 프로그램<input id="education-program" name="program" maxlength="80" required placeholder="예: 가상 색 교실" value="${esc(sessionValues.program)}"></label><label for="education-year">학년도<input id="education-year" name="academicYear" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required value="${esc(sessionValues.academicYear)}"></label><label for="education-session-date">예정 수업일<input id="education-session-date" name="date" type="date" required value="${esc(sessionValues.date)}"></label><label for="education-period">회차·교시 구분<input id="education-period" name="periodLabel" maxlength="40" required placeholder="예: 오전 1교시" value="${esc(sessionValues.periodLabel)}"></label><label for="education-instructor">가상 강사 별칭</label><select id="education-instructor" name="instructorAlias">${["가상 강사 A", "가상 강사 B", "가상 강사 C"].map(alias => `<option ${alias === sessionValues.instructorAlias ? "selected" : ""}>${alias}</option>`).join("")}</select><label for="education-session-status">예정 상태</label><select id="education-session-status" name="status"><option value="planned" ${sessionValues.status === "planned" ? "selected" : ""}>예정</option><option value="cancelled" ${sessionValues.status === "cancelled" ? "selected" : ""}>휴강</option></select><p>같은 학년도·프로그램·날짜·강사라도 회차·교시 구분이 다르면 별도로 저장합니다. 같은 구분의 중복 회차는 추가하지 않습니다. 구분명은 일관되게 사용하며 실제 시각·인정시수·지급 규칙을 뜻하지 않습니다.</p><button type="submit" ${saveDisabled() ? "disabled" : ""}>가상 예정 수업 저장</button><button type="button" id="education-discard-session" ${busy ? "disabled" : ""}>새 수업 미저장 입력 지우기</button></fieldset></form></details>`;
}

function historyView(journal: Journal) {
  const labels = { save: "초안 저장", submit: "모의 제출", return: "모의 반려", finalize: "모의 확정" };
  return `<details class="education-history"><summary>내용 버전과 모의 처리 이력</summary><ol>${journal.events.map(event => `<li><strong>${labels[event.action]}</strong> · 내용 v${event.version}${event.reason ? `<p>${esc(event.reason)}</p>` : ""}</li>`).join("")}</ol>${journal.versions.map(version => `<details><summary>저장된 내용 v${version.version}</summary><p>수업시간: ${version.actualMinutes}분</p><p class="education-text">${esc(version.activity)}</p><p class="education-text">다음 계획: ${esc(version.nextPlan || "미입력")}</p></details>`).join("")}</details>`;
}

function storedContent(journal: Journal) {
  const content = latestContent(journal)!;
  return `<section class="education-saved"><h3>저장된 일지 · 내용 v${content.version}</h3><p>수업시간: ${content.actualMinutes}분 · 지급·인정시수 계산에 사용하지 않습니다.</p><h4>활동 내용</h4><p class="education-text">${esc(content.activity || "아직 입력하지 않았습니다.")}</p><h4>다음 수업 준비</h4><p class="education-text">${esc(content.nextPlan || "아직 입력하지 않았습니다.")}</p></section>`;
}

function conflictView(session: Session, journal: Journal | undefined, draft: Draft) {
  const stale = draft.journalRevision !== (journal?.revision ?? null) || draft.sessionSignature !== signature(session);
  if (!stale) return "";
  const editable = session.status === "planned" && (!journal || ["draft", "returned"].includes(journal.status));
  return `<section class="education-conflict" role="alert"><h3>저장된 기록이 바뀌었습니다</h3><p>미저장 초안은 유지했습니다. 최신 내용을 확인하기 전에는 기존 기록을 덮어쓰지 않습니다.</p><button type="button" id="education-check-latest" ${busy ? "disabled" : ""}>최신 저장 내용 확인</button>${draft.checkedLatest ? `<div><p>현재 상태: ${educationSessionStatus(state, session.id)} · 기록 버전 ${journal?.revision ?? "없음"}</p>${journal ? storedContent(journal) : "<p>아직 저장된 일지가 없습니다.</p>"}</div><button type="button" id="education-rebase-draft" ${!editable || busy ? "disabled" : ""}>확인한 최신 버전에 내 초안 적용</button>${!editable ? "<p>휴강·검토 대기·확정 기록에는 초안을 적용할 수 없습니다. 보관된 입력을 복사하거나 명시적으로 지워 주세요.</p>" : ""}` : ""}</section>`;
}

function editorView(session: Session) {
  const journal = journalFor(session.id), draft = drafts.get(session.id), values = draft?.values ?? valuesOf(journal);
  const canEdit = role === "작성자 체험" && session.status === "planned" && (!journal || ["draft", "returned"].includes(journal.status));
  const reviewDraft = reviewDrafts.get(session.id);
  const reviewStale = Boolean(reviewDraft && (reviewDraft.journalRevision !== journal?.revision || reviewDraft.version !== journal?.submittedVersion));
  const hasReviewForm = role === "검토자 체험" && journal?.status === "submitted";
  return `<section class="education-editor" aria-label="선택한 수업의 교육일지"><h2>${esc(session.program)} · ${esc(session.date)} · ${esc(session.periodLabel)}</h2><p>${esc(session.academicYear)}학년도 · ${esc(session.instructorAlias)} · 회차 ${esc(session.id)}</p><p data-edu-status><strong>상태: ${educationSessionStatus(state, session.id)}</strong> · 기록 버전 ${journal?.revision ?? "없음"}</p><p id="education-draft-state" role="status">${draft ? "미저장 초안 있음 · 목록·역할·다른 화면 이동 후에도 이 창에서 보관합니다. 새로고침하면 사라집니다." : "미저장 초안 없음"}</p>${draft ? conflictView(session, journal, draft) : ""}
  ${canEdit ? `<form id="education-journal-form" data-edu-session="${esc(session.id)}"><fieldset ${busy ? "disabled" : ""}><legend class="visually-hidden">가상 일지 입력</legend><label for="education-actual-minutes">가상 실제 수업시간(분)</label><input id="education-actual-minutes" type="number" name="actualMinutes" min="0" max="720" step="1" value="${esc(values.actualMinutes)}"><p>초안은 0분으로 저장할 수 있지만 제출하려면 1분 이상이어야 합니다. 지급시간·인정시수는 계산하지 않습니다.</p><label for="education-activity">가상 활동 내용</label><textarea id="education-activity" name="activity" maxlength="1500" rows="6" placeholder="실제 개인정보 없이 가상 수업 활동을 적으세요.">${esc(values.activity)}</textarea><label for="education-next-plan">다음 수업 준비</label><textarea id="education-next-plan" name="nextPlan" maxlength="1000" rows="4">${esc(values.nextPlan)}</textarea><button type="submit" ${saveDisabled() ? "disabled" : ""}>초안을 이 브라우저에 저장</button></fieldset></form>` : journal ? storedContent(journal) : "<p>작성자 체험에서 예정 수업의 일지를 작성할 수 있습니다. 휴강 회차는 일지를 제출하지 않습니다.</p>"}
  ${canEdit || draft ? `<button type="button" id="education-discard-draft" ${busy ? "disabled" : ""} ${draft ? "" : "hidden"}>이 회차 미저장 초안 지우기</button>${draft && !canEdit ? `<label for="education-preserved-activity">보관된 미저장 활동 초안</label><textarea id="education-preserved-activity" readonly rows="6">${esc(`활동: ${values.activity}\n다음 계획: ${values.nextPlan}\n수업시간(분): ${values.actualMinutes}`)}</textarea>` : ""}` : ""}
  ${role === "작성자 체험" && journal?.status === "draft" && session.status === "planned" ? `<button type="button" id="education-submit" ${saveDisabled() || Boolean(draft) ? "disabled" : ""}>저장된 일지 모의 제출</button><p>입력한 내용은 먼저 저장해야 제출에 반영됩니다.</p>` : ""}
  ${role === "검토자 체험" && journal?.status === "submitted" ? `<section class="education-review"><h3>제출된 내용 v${journal.submittedVersion} 검토</h3><label for="education-review-note">반려 사유 / 검토 의견</label><textarea id="education-review-note" maxlength="500" rows="3" ${busy ? "disabled" : ""}>${esc(reviewDraft?.text ?? "")}</textarea>${reviewStale ? '<p role="alert">보관된 의견은 이전 제출본을 대상으로 작성했습니다. 현재 제출 내용을 확인한 뒤 검토 대상을 갱신하세요.</p><button type="button" id="education-review-latest">현재 제출본을 검토 대상으로 선택</button>' : ""}<button type="button" id="education-return" ${saveDisabled() || reviewStale ? "disabled" : ""}>사유를 적고 모의 반려</button><button type="button" id="education-finalize" ${saveDisabled() || reviewStale ? "disabled" : ""}>제출된 버전 모의 확정</button><p>확정 후에는 해당 내용 버전을 수정하지 않습니다. 체험 역할 전환은 실제 승인 권한이 아닙니다.</p><button type="button" id="education-discard-review" ${busy || !reviewDraft ? "disabled" : ""}>이 회차 미저장 검토 의견 지우기</button></section>` : ""}
  ${reviewDraft && !hasReviewForm ? `<section class="education-preserved-review"><h3>보관된 미저장 검토 의견</h3><p>일지 상태나 체험 역할이 바뀌어도 입력을 보관했습니다. 저장된 검토 이력과 다른 임시 입력입니다.</p><label for="education-preserved-review-note">이 회차의 미저장 검토 의견</label><textarea id="education-preserved-review-note" readonly rows="4">${esc(reviewDraft.text)}</textarea><button type="button" id="education-discard-review" ${busy ? "disabled" : ""}>이 회차 미저장 검토 의견 지우기</button></section>` : ""}
  ${role === "작성자 체험" ? `<button type="button" id="education-toggle-session" ${saveDisabled() || Boolean(journal && ["submitted", "finalized"].includes(journal.status)) ? "disabled" : ""}>${session.status === "planned" ? "이 가상 회차를 휴강으로 표시" : "이 가상 회차를 예정으로 복원"}</button><p>검토 대기·확정 후에는 휴강으로 바꾸지 않습니다. 초안이 있는 회차를 휴강해도 저장 이력은 지우지 않습니다.</p>` : ""}
  ${journal ? historyView(journal) : ""}</section>`;
}

function printView(session: Session, journal: Journal) {
  const content = journal.status === "finalized" ? journal.versions.find(version => version.version === journal.finalizedVersion)! : latestContent(journal)!;
  return `<article class="education-print" aria-label="저장된 가상 교육일지 A4"><p class="demo-watermark">가상자료 · 브라우저 저장본 · 실제 업무·승인·증빙 사용 금지</p><h2>가상 교육일지</h2><dl><dt>프로그램</dt><dd>${esc(session.program)}</dd><dt>학년도 / 수업일</dt><dd>${esc(session.academicYear)} / ${esc(session.date)}</dd><dt>강사 별칭</dt><dd>${esc(session.instructorAlias)}</dd><dt>회차·교시 구분</dt><dd>${esc(session.periodLabel)}</dd><dt>회차 식별자</dt><dd>${esc(session.id)}</dd><dt>상태 / 내용 버전</dt><dd>${educationSessionStatus(state, session.id)} / v${content.version}</dd><dt>실제 수업시간(가상값)</dt><dd>${content.actualMinutes}분 · 지급·인정시수 산정 아님</dd></dl><h3>활동 내용</h3><p class="education-text">${esc(content.activity || "미입력")}</p><h3>다음 수업 준비</h3><p class="education-text">${esc(content.nextPlan || "미입력")}</p><footer>양식 ${esc(content.templateVersion)} · 모의 처리만 포함합니다. 미저장 초안·실제 사진·서명은 포함하지 않습니다.</footer></article>`;
}

export function educationJournalView(): string {
  readCurrent();
  const noLock = !persistenceSupported();
  if (loadError) return `<section class="education-journal"><h1>교육일지 작업실</h1>${boundary()}<p id="education-notice" role="alert" tabindex="-1">저장 기록을 읽지 못했습니다. 기존 자료를 덮어쓰지 않았습니다. ${esc(loadError)}</p><p role="status">${esc(message)}</p><button type="button" id="education-refresh" ${busy ? "disabled" : ""}>저장 기록 다시 확인</button><button type="button" id="education-download-recovery" ${busy ? "disabled" : ""}>저장 원본을 복구용 파일로 내려받기</button>${preservedDrafts()}${resetView()}</section>`;
  const current = selected(), journal = current ? journalFor(current.id) : undefined;
  const counts = new Map<string, number>();
  for (const session of state.sessions) { const status = educationSessionStatus(state, session.id); counts.set(status, (counts.get(status) ?? 0) + 1); }
  const notSubmitted = (counts.get("미작성") ?? 0) + (counts.get("작성 중") ?? 0);
  return `<section class="education-journal" aria-label="가상 교육일지 작업실"><header><p class="eyebrow">EDUCATION DEV · 회차별 작성·검토</p><h1>교육일지 작업실</h1>${boundary()}<p>예정 수업 → 초안 저장 → 제출 → 검토·반려·확정 → 저장본 출력</p></header>${noLock ? '<p class="warning" role="alert">현재 브라우저에서는 안전한 동시 저장을 지원하지 않아 기록 저장을 사용할 수 없습니다. 입력은 임시 초안이며 새로고침하면 사라집니다.</p>' : ""}<div class="education-summary" aria-label="가상 예정표의 일지 현황"><article><h2>미제출 · 제출 전</h2><strong data-edu-count="미제출">${notSubmitted}</strong><p>미작성·작성 중 회차</p></article>${["검토 대기", "반려", "확정", "휴강"].map(status => `<article><h2>${status}</h2><strong data-edu-count="${status}">${counts.get(status) ?? 0}</strong></article>`).join("")}</div><p>현재 가상 예정표에서 계산합니다. 반려는 재제출이 필요한 회차로 따로 표시합니다. 마감 시점은 정하지 않았으므로 지연·기한 초과 판정이 아닙니다.</p><div class="row"><label for="education-role">교육일지 체험 역할</label><select id="education-role" ${busy ? "disabled" : ""}><option ${role === "작성자 체험" ? "selected" : ""}>작성자 체험</option><option ${role === "검토자 체험" ? "selected" : ""}>검토자 체험</option></select><button type="button" id="education-refresh" ${busy ? "disabled" : ""}>최신 브라우저 저장 기록 확인</button></div><p id="education-notice" tabindex="-1" role="status" aria-live="polite">${esc(message)}</p>${orphanedDrafts()}${sessionForm()}<div class="education-shell"><aside class="education-session-list"><h2>가상 예정 수업</h2>${state.sessions.map(session => `<button type="button" data-edu-select="${esc(session.id)}" aria-pressed="${selectedId === session.id}" ${busy ? "disabled" : ""}><strong>${esc(session.program)}</strong><span>${esc(session.date)} · ${esc(session.periodLabel)} · ${esc(session.instructorAlias)}</span><span>${educationSessionStatus(state, session.id)}${drafts.has(session.id) ? " · 미저장 초안" : ""}</span></button>`).join("") || '<p>가상 예정 수업을 추가해 시작하세요.</p>'}</aside>${current ? editorView(current) : '<p>수업을 선택하거나 작성자 체험에서 새 예정 수업을 추가하세요.</p>'}</div>${journal && current ? `<section class="education-print-actions"><h2>저장본 A4 출력</h2><p>선택한 회차의 저장된 내용 v${latestContent(journal)!.version}만 출력합니다. 미저장 입력과 실제 서명·사진은 포함하지 않습니다.</p><button type="button" id="education-print" ${busy ? "disabled" : ""}>저장된 가상 일지 인쇄</button></section>${printView(current, journal)}` : ""}${resetView()}</section>`;
}

function refresh(focus = true) {
  renderCurrent();
  if (focus) document.querySelector<HTMLElement>("#education-notice")?.focus();
}

function lockVisibleControls() {
  document.querySelector<HTMLElement>(".education-journal")?.setAttribute("aria-busy", "true");
  document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement>(".education-journal input, .education-journal textarea, .education-journal select, .education-journal button").forEach(control => { control.disabled = true; });
}

function formValues(form: HTMLFormElement): Values {
  const data = new FormData(form);
  return { activity: String(data.get("activity") ?? ""), nextPlan: String(data.get("nextPlan") ?? ""), actualMinutes: String(data.get("actualMinutes") ?? "") };
}

async function mutate(makeNext: (latest: EducationState) => EducationState, after: () => void, success: string) {
  if (busy) return;
  if (!persistenceSupported()) { message = "현재 브라우저에서는 안전한 기록 저장을 사용할 수 없습니다. 미저장 입력은 유지했습니다."; refresh(); return; }
  busy = true;
  lockVisibleControls();
  try {
    const committed = await navigator.locks.request(educationStorageKey, { mode: "exclusive" }, () => {
      const storage = window.localStorage;
      const latest = loadEducationState(storage);
      const next = makeNext(latest);
      return commitEducationState(storage, latest.revision, next);
    });
    state = committed;
    after();
    message = success;
  } catch (error) { message = `${errorMessage(error)} 저장 성공으로 처리하지 않았습니다. 미저장 입력은 유지했습니다.`; }
  finally { busy = false; refresh(); }
}

export function bindEducationJournal(render: () => void): void {
  renderCurrent = render;
  if (!listenersBound) {
    window.addEventListener("storage", event => {
      if (event.key !== educationStorageKey && event.key !== null) return;
      for (const draft of drafts.values()) draft.checkedLatest = false;
      if (event.newValue === null) {
        for (const draft of drafts.values()) draft.sessionSignature = `reset:${draft.sessionSignature}`;
        for (const draft of reviewDrafts.values()) { draft.journalRevision = -1; draft.version = -1; }
      }
      message = "다른 탭의 가상 저장 기록이 바뀌었습니다. 미저장 초안은 보관했으며 같은 일지는 최신 버전을 확인해야 합니다.";
      if (document.querySelector(".education-journal")) refresh(false);
    });
    window.addEventListener("beforeunload", event => {
      if (drafts.size || sessionEdited || [...reviewDrafts.values()].some(draft => draft.text.trim())) { event.preventDefault(); event.returnValue = ""; }
    });
    listenersBound = true;
  }
  const resetConfirm = document.querySelector<HTMLInputElement>("#education-confirm-reset");
  const resetButton = document.querySelector<HTMLButtonElement>("#education-reset");
  if (resetConfirm && resetButton) {
    resetConfirm.onchange = () => { resetButton.disabled = !resetConfirm.checked || busy || !persistenceSupported(); };
    resetButton.onclick = async () => {
      if (!resetConfirm.checked || busy || !persistenceSupported()) return;
      busy = true;
      lockVisibleControls();
      try {
        state = await navigator.locks.request(educationStorageKey, { mode: "exclusive" }, () => resetEducationState(window.localStorage));
        drafts.clear(); reviewDrafts.clear(); sessionValues = emptySession(); sessionEdited = false; selectedId = state.sessions[0]?.id ?? ""; loadError = "";
        message = "동의한 가상 교육기록을 초기화했습니다. 다른 업무와 공용 DB 자료는 변경하지 않았습니다.";
      } catch (error) { message = errorMessage(error); }
      finally { busy = false; refresh(); }
    };
  }
  document.querySelector<HTMLButtonElement>("#education-refresh")?.addEventListener("click", () => {
    for (const draft of drafts.values()) draft.checkedLatest = false;
    readCurrent();
    message = loadError ? "저장 기록을 아직 읽을 수 없습니다. 원본과 미저장 입력을 유지했습니다." : "브라우저 저장 기록을 다시 확인했습니다. 미저장 초안은 유지합니다.";
    refresh();
  });
  document.querySelector<HTMLButtonElement>("#education-download-recovery")?.addEventListener("click", () => {
    try {
      const raw = window.localStorage.getItem(educationStorageKey);
      if (raw === null) throw new Error("현재 브라우저에 내려받을 원본이 없습니다.");
      const url = URL.createObjectURL(new Blob([raw], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url; link.download = `education-dev-recovery-${today()}.txt`;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      message = "복구용 텍스트 파일 내려받기를 요청했습니다. 기존 저장 원본은 변경하지 않았습니다.";
    } catch (error) { message = errorMessage(error); }
    refresh();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-edu-discard-orphan]").forEach(button => {
    button.onclick = () => {
      if (busy) return;
      const id = button.dataset.eduDiscardOrphan!;
      if (state.sessions.some(session => session.id === id)) return;
      drafts.delete(id);
      message = "목록에서 사라진 회차의 활동 초안만 지웠습니다. 다른 초안과 저장 기록은 유지합니다.";
      refresh();
    };
  });
  document.querySelectorAll<HTMLButtonElement>("[data-edu-discard-orphan-review]").forEach(button => {
    button.onclick = () => {
      if (busy) return;
      const id = button.dataset.eduDiscardOrphanReview!;
      if (state.sessions.some(session => session.id === id)) return;
      reviewDrafts.delete(id);
      message = "목록에서 사라진 회차의 검토 의견만 지웠습니다. 다른 초안과 저장 기록은 유지합니다.";
      refresh();
    };
  });
  if (loadError) return;
  document.querySelector<HTMLSelectElement>("#education-role")!.onchange = event => {
    if (busy) return;
    role = (event.target as HTMLSelectElement).value as EducationRole;
    message = "체험 역할만 바꿨습니다. 미저장 초안은 회차별로 보관하며 실제 로그인 권한은 바뀌지 않습니다.";
    refresh();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-edu-select]").forEach(button => {
    button.onclick = () => { if (busy) return; selectedId = button.dataset.eduSelect!; message = "회차를 선택했습니다. 다른 회차의 미저장 초안은 이 창에서 보관합니다."; refresh(); };
  });
  const newSessionForm = document.querySelector<HTMLFormElement>("#education-session-form");
  if (newSessionForm) {
    const capture = () => {
      if (busy) return;
      const data = new FormData(newSessionForm);
      sessionValues = { program: String(data.get("program") ?? ""), academicYear: String(data.get("academicYear") ?? ""), date: String(data.get("date") ?? ""), periodLabel: String(data.get("periodLabel") ?? ""), instructorAlias: String(data.get("instructorAlias") ?? ""), status: String(data.get("status")) as SessionInput["status"] };
      sessionEdited = true;
    };
    newSessionForm.oninput = capture; newSessionForm.onchange = capture;
    newSessionForm.onsubmit = event => {
      event.preventDefault(); if (!newSessionForm.isConnected || busy) return; capture();
      const input = { ...sessionValues }, id = `EDU-${crypto.randomUUID()}`;
      void mutate(latest => addEducationSession(latest, input, id), () => { selectedId = id; sessionValues = emptySession(); sessionEdited = false; }, "가상 예정 수업을 현재 브라우저에 저장했습니다.");
    };
    document.querySelector<HTMLButtonElement>("#education-discard-session")!.onclick = () => { sessionValues = emptySession(); sessionEdited = false; message = "새 수업의 미저장 입력을 지웠습니다. 저장된 회차는 유지합니다."; refresh(); };
  }
  const session = selected(); if (!session) return;
  const journal = journalFor(session.id), form = document.querySelector<HTMLFormElement>("#education-journal-form");
  const remember = () => {
    if (!form || busy) return;
    const values = formValues(form), prior = drafts.get(session.id);
    if (!prior && sameValues(values, valuesOf(journal))) return;
    if (prior && prior.journalRevision === (journal?.revision ?? null) && sameValues(values, valuesOf(journal))) drafts.delete(session.id);
    else drafts.set(session.id, { journalRevision: prior ? prior.journalRevision : journal?.revision ?? null, sessionSignature: prior?.sessionSignature ?? signature(session), values, checkedLatest: prior?.checkedLatest ?? false });
    const notice = document.querySelector("#education-draft-state");
    if (notice) notice.textContent = drafts.has(session.id) ? "미저장 초안 있음 · 화면 이동 후에도 보관하지만 새로고침하면 사라집니다." : "미저장 초안 없음";
    const submit = document.querySelector<HTMLButtonElement>("#education-submit");
    if (submit) submit.disabled = saveDisabled() || drafts.has(session.id);
    const discard = document.querySelector<HTMLButtonElement>("#education-discard-draft");
    if (discard) discard.hidden = !drafts.has(session.id);
  };
  if (form) {
    form.oninput = remember; form.onchange = remember;
    form.onsubmit = event => {
      event.preventDefault(); if (!form.isConnected || busy) return; remember();
      const draft = drafts.get(session.id), values = draft?.values ?? formValues(form);
      const expected = draft ? draft.journalRevision : journal?.revision ?? null;
      const expectedSession = draft?.sessionSignature ?? signature(session);
      const content: JournalContent = { activity: values.activity, nextPlan: values.nextPlan, actualMinutes: values.actualMinutes.trim() ? Number(values.actualMinutes) : 0 };
      void mutate(latest => {
        if (signature(latest.sessions.find(value => value.id === session.id)!) !== expectedSession) throw new Error("수업 회차의 저장 내용이 바뀌었습니다. 최신 기록을 확인하세요.");
        return saveEducationJournal(latest, session.id, content, role, expected);
      }, () => drafts.delete(session.id), "가상 일지 초안을 현재 브라우저에 저장했습니다. 다른 참여자와 공유되지 않습니다.");
    };
  }
  document.querySelector<HTMLButtonElement>("#education-discard-draft")?.addEventListener("click", () => { drafts.delete(session.id); message = "이 회차의 미저장 초안만 지웠습니다. 저장된 버전과 이력은 유지합니다."; refresh(); });
  document.querySelector<HTMLButtonElement>("#education-check-latest")?.addEventListener("click", () => { const draft = drafts.get(session.id); if (draft) draft.checkedLatest = true; refresh(); });
  document.querySelector<HTMLButtonElement>("#education-rebase-draft")?.addEventListener("click", () => {
    const draft = drafts.get(session.id); if (!draft?.checkedLatest) return;
    const current = state.sessions.find(value => value.id === session.id), currentJournal = journalFor(session.id);
    if (!current || current.status !== "planned" || (currentJournal && !["draft", "returned"].includes(currentJournal.status))) return;
    draft.journalRevision = currentJournal?.revision ?? null; draft.sessionSignature = signature(current); draft.checkedLatest = false;
    message = "확인한 최신 기록을 초안의 기준으로 선택했습니다. 내용을 확인하고 저장 버튼을 눌러야 반영됩니다."; refresh();
  });
  const note = document.querySelector<HTMLTextAreaElement>("#education-review-note");
  if (note && journal?.submittedVersion) note.oninput = () => {
    if (busy) return;
    const prior = reviewDrafts.get(session.id);
    reviewDrafts.set(session.id, { journalRevision: prior?.journalRevision ?? journal.revision, version: prior?.version ?? journal.submittedVersion!, text: note.value });
    const discard = document.querySelector<HTMLButtonElement>("#education-discard-review");
    if (discard) discard.disabled = busy;
  };
  document.querySelector<HTMLButtonElement>("#education-discard-review")?.addEventListener("click", () => {
    if (busy) return;
    reviewDrafts.delete(session.id);
    message = "이 회차의 미저장 검토 의견만 지웠습니다. 저장된 처리 이력은 유지합니다."; refresh();
  });
  document.querySelector<HTMLButtonElement>("#education-review-latest")?.addEventListener("click", () => {
    if (!journal?.submittedVersion) return;
    reviewDrafts.set(session.id, { journalRevision: journal.revision, version: journal.submittedVersion, text: reviewDrafts.get(session.id)?.text ?? "" });
    message = "현재 표시된 제출본을 검토 대상으로 선택했습니다. 의견을 확인한 뒤 처리하세요."; refresh();
  });
  const act = (action: "submit" | "return" | "finalize") => {
    if (!journal) return;
    if (action === "submit" && drafts.has(session.id)) { message = "미저장 초안을 먼저 저장한 뒤 제출하세요."; refresh(); return; }
    const reviewDraft = action === "submit" ? undefined : reviewDrafts.get(session.id);
    const expectedRevision = reviewDraft?.journalRevision ?? journal.revision;
    const expectedVersion = action === "submit" ? latestContent(journal)!.version : reviewDraft?.version ?? journal.submittedVersion!;
    const reason = reviewDraft?.text ?? note?.value ?? "";
    void mutate(latest => actOnEducationJournal(latest, session.id, action, role, expectedRevision, expectedVersion, reason), () => reviewDrafts.delete(session.id), action === "submit" ? "저장된 가상 일지를 검토 대기로 제출했습니다. 실제 승인 요청이나 알림은 전송하지 않습니다." : action === "return" ? "제출된 내용 버전을 사유와 함께 모의 반려했습니다. 작성자 체험에서 수정·저장 후 다시 제출하세요." : "제출된 내용 버전을 모의 확정했습니다. 확정된 기록은 수정하지 않습니다.");
  };
  document.querySelector<HTMLButtonElement>("#education-submit")?.addEventListener("click", () => act("submit"));
  document.querySelector<HTMLButtonElement>("#education-return")?.addEventListener("click", () => act("return"));
  document.querySelector<HTMLButtonElement>("#education-finalize")?.addEventListener("click", () => act("finalize"));
  document.querySelector<HTMLButtonElement>("#education-toggle-session")?.addEventListener("click", () => {
    const target = session.status === "planned" ? "cancelled" : "planned";
    void mutate(latest => {
      const current = latest.sessions.find(value => value.id === session.id);
      if (!current || signature(current) !== signature(session)) throw new Error("예정 상태가 바뀌었습니다. 최신 저장 기록을 확인하세요.");
      return setEducationSessionStatus(latest, session.id, target);
    }, () => {}, target === "cancelled" ? "가상 회차를 휴강으로 표시했습니다. 저장된 초안과 이력은 유지합니다." : "가상 회차를 예정으로 복원했습니다.");
  });
  document.querySelector<HTMLButtonElement>("#education-print")?.addEventListener("click", () => { if (journal) window.print(); });
}
