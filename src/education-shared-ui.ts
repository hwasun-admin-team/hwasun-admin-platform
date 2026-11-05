import type { EducationSharedController, EducationSharedValues } from "./education-shared-controller";
import type { EducationCloudJournal, EducationCloudSession } from "./education-cloud-repository";
import type { SessionInput } from "./education-journal";
import { roleLabel } from "./account-labels";

const escape = (value: unknown) => String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const disabled = (value: boolean) => value ? "disabled" : "";
const statuses = { draft: "작성 중", submitted: "검토 대기", returned: "반려", finalized: "확정" };
const actions = { save: "초안 저장", submit: "제출", return: "반려", finalize: "확정" };
const date = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const time = (value: string | number) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const initialSession = (): SessionInput => ({ program: "", academicYear: date().slice(0, 4), date: date(), periodLabel: "", instructorAlias: "가상 강사 A", status: "planned" });
const boundary = '<p class="callout"><strong>가상자료 전용 공동 교육일지 DEV · 실제 두 계정의 공유 검증 미완료</strong><br>선택한 개발 프로젝트의 서버에 저장합니다. 실제 교육생·강사 개인정보, 사진, 급여 자료를 넣지 마세요. DEV 검토·확정은 기관의 실제 승인이나 지급 근거가 아닙니다. 브라우저 연습 자료를 자동으로 가져오지 않습니다.</p>';

function savedView(journal?: EducationCloudJournal): string {
  if (!journal) return '<section class="education-shared-saved"><h3>공동 저장본</h3><p>아직 저장된 일지가 없습니다.</p></section>';
  const version = journal.status === "submitted" ? journal.submittedVersion : journal.status === "finalized" ? journal.finalizedVersion : journal.versions.at(-1)!.version;
  const content = journal.versions.find(item => item.version === version)!;
  return `<section class="education-shared-saved"><h3>${journal.status === "submitted" ? "검토 대상 제출본" : journal.status === "finalized" ? "확정된 공동 저장본" : "마지막 공동 저장본"} · 내용 v${content.version}</h3><p>일지 v${journal.revision} · 양식 ${escape(content.templateVersion)} · ${content.actualMinutes}분</p><h4>저장된 활동 내용</h4><p class="education-shared-text" data-shared-education-saved-activity>${escape(content.activity || "내용 없음")}</p><h4>저장된 다음 준비</h4><p class="education-shared-text">${escape(content.nextPlan || "내용 없음")}</p><details><summary>내용 버전과 서버 처리 이력</summary><p>보관된 내용 버전: ${journal.versions.map(item => `v${item.version}`).join(", ")}</p><ol>${journal.events.map(event => `<li>${actions[event.action]} · 내용 v${event.version} · 처리 #${event.sequence} · ${escape(time(event.createdAt))}${event.reason ? `<p class="education-shared-text">${escape(event.reason)}</p>` : ""}</li>`).join("")}</ol><p>처리 행위자와 시각은 서버가 기록합니다. 체험 역할 선택값을 사용하지 않습니다.</p></details></section>`;
}

function sessionForm(controller: EducationSharedController): string {
  const model = controller.model, values = model.newSession ?? initialSession(), locked = model.busy || !!model.pending;
  return `<details class="education-shared-new" ${model.newSession ? "open" : ""}><summary>가상 공동 회차 추가${model.newSession ? " · 미저장 입력" : ""}</summary><form id="education-shared-session-form"><fieldset ${disabled(locked)}><legend>가상 공동 회차</legend><label for="education-shared-program">가상 프로그램</label><input id="education-shared-program" name="program" required maxlength="80" value="${escape(values.program)}"><label for="education-shared-year">학년도</label><input id="education-shared-year" name="academicYear" required pattern="[0-9]{4}" maxlength="4" inputmode="numeric" value="${escape(values.academicYear)}"><label for="education-shared-date">예정 수업일</label><input id="education-shared-date" name="date" type="date" required value="${escape(values.date)}"><label for="education-shared-period">회차·교시 구분</label><input id="education-shared-period" name="periodLabel" required maxlength="40" value="${escape(values.periodLabel)}"><label for="education-shared-instructor">가상 강사 별칭</label><input id="education-shared-instructor" name="instructorAlias" required maxlength="40" value="${escape(values.instructorAlias)}"><label for="education-shared-planned-status">회차 상태</label><select id="education-shared-planned-status" name="status"><option value="planned" ${values.status === "planned" ? "selected" : ""}>예정</option><option value="cancelled" ${values.status === "cancelled" ? "selected" : ""}>휴강</option></select><p>같은 날짜·프로그램·교시·가상 강사 별칭의 중복은 서버가 확인합니다. 실제 시수·지급 규칙은 계산하지 않습니다.</p><button type="submit" data-shared-education-action="create">가상 공동 회차 저장</button><button type="button" data-shared-education-action="discard-new">새 회차의 미저장 입력 지우기</button></fieldset></form></details>`;
}

function editor(controller: EducationSharedController, session: EducationCloudSession): string {
  const model = controller.model, journal = model.snapshot!.journals.find(item => item.sessionId === session.id);
  const draft = model.drafts.find(item => item.sessionId === session.id), review = model.reviews.find(item => item.sessionId === session.id);
  const writer = ["coordinator", "developer"].includes(model.snapshot!.role), reviewer = ["coordinator", "reviewer"].includes(model.snapshot!.role);
  const editable = writer && session.status === "planned" && (!journal || ["draft", "returned"].includes(journal.status));
  const reviewing = reviewer && journal?.status === "submitted";
  const latest = journal?.versions.at(-1), values = draft?.values ?? { activity: latest?.activity ?? "", nextPlan: latest?.nextPlan ?? "", actualMinutes: String(latest?.actualMinutes ?? 0) };
  const stale = !!draft && (draft.sessionRevision !== session.revision || draft.journalRevision !== (journal?.revision ?? null));
  const reviewStale = !!review && (review.sessionRevision !== session.revision || review.journalRevision !== journal?.revision || review.contentVersion !== journal?.submittedVersion);
  const locked = model.busy || !!model.pending;
  return `<section class="education-editor education-shared-editor"><h2>${escape(session.program)} · ${escape(session.periodLabel)}</h2><p>${escape(session.date)} · 학년도 ${escape(session.academicYear)} · ${escape(session.instructorAlias)}</p><p data-shared-education-status>${session.status === "cancelled" ? "휴강" : journal ? statuses[journal.status] : "미작성"}</p><p>회차 v${session.revision}${journal ? ` · 일지 v${journal.revision}` : ""}</p>${savedView(journal)}
  ${editable ? `<form id="education-shared-journal-form" data-shared-education-journal="${escape(session.id)}"><fieldset ${disabled(locked)}><legend>공동 교육 초안</legend><label for="education-shared-activity">공동 활동 내용</label><textarea id="education-shared-activity" name="activity" rows="6" maxlength="1500">${escape(values.activity)}</textarea><label for="education-shared-next">공동 다음 수업 준비</label><textarea id="education-shared-next" name="nextPlan" rows="4" maxlength="1000">${escape(values.nextPlan)}</textarea><label for="education-shared-minutes">공동 실제 수업시간(분)</label><input id="education-shared-minutes" name="actualMinutes" type="number" min="0" max="720" step="1" value="${escape(values.actualMinutes)}"><p>0분인 초안도 저장할 수 있지만 제출에는 활동 내용과 1분 이상이 필요합니다. 실제 지급시간을 뜻하지 않습니다.</p><button type="submit" data-shared-education-action="save" ${disabled(stale)}>공동 초안 저장</button></fieldset></form>` : draft ? `<label for="education-shared-preserved-activity">보관된 공동 활동 초안</label><textarea id="education-shared-preserved-activity" readonly rows="6">${escape(`활동: ${draft.values.activity}\n다음 준비: ${draft.values.nextPlan}\n시간(분): ${draft.values.actualMinutes}`)}</textarea><p>현재 상태에서는 이 초안을 저장할 수 없습니다. 복사하거나 명시적으로 지울 수 있습니다.</p>` : ""}
  ${draft ? `<p class="warning">이 회차에 미저장 초안이 있습니다. 기준: 회차 v${draft.sessionRevision} / 일지 ${draft.journalRevision === null ? "최초 작성 전" : `v${draft.journalRevision}`}. 최신 공동 조회는 이 기준을 자동으로 바꾸지 않습니다.</p><button type="button" data-shared-education-action="discard" data-session="${escape(session.id)}" ${disabled(locked)}>이 회차의 미저장 초안 지우기</button>` : ""}
  ${stale ? `<section class="education-shared-conflict"><h3>최신 저장본과 내 초안 비교</h3><p>위 공동 저장본과 입력 내용을 비교하세요. 다시 적용은 기준 버전만 바꾸며, 별도로 저장해야 합니다.</p>${editable ? `<button type="button" data-shared-education-action="rebase" data-session="${escape(session.id)}" ${disabled(locked)}>최신 저장본 기준으로 내 초안 다시 적용</button>` : "<p>현재 회차·일지 상태에서는 다시 적용할 수 없습니다.</p>"}</section>` : ""}
  ${writer && journal?.status === "draft" && session.status === "planned" ? `<button type="button" data-shared-education-action="submit" data-session="${escape(session.id)}" ${disabled(locked || !!draft)}>저장된 공동 일지 제출</button>` : ""}
  ${reviewing ? `<form id="education-shared-review-form" data-shared-education-review="${escape(session.id)}"><fieldset ${disabled(locked)}><legend>제출된 내용 v${journal!.submittedVersion} 검토</legend><label for="education-shared-review">공동 검토 의견</label><textarea id="education-shared-review" name="reason" maxlength="500" rows="4">${escape(review?.reason ?? "")}</textarea><p>반려에는 사유가 필요합니다. 확정은 위의 정확한 제출본에 기록하며 이후 본문을 바꾸지 않습니다.</p><button type="button" data-shared-education-action="return" data-session="${escape(session.id)}" ${disabled(reviewStale)}>사유를 적고 공동 반려</button><button type="button" data-shared-education-action="finalize" data-session="${escape(session.id)}" ${disabled(reviewStale)}>제출된 공동 버전 확정</button></fieldset></form>` : review ? `<label for="education-shared-preserved-review">보관된 공동 검토 의견</label><textarea id="education-shared-preserved-review" readonly rows="4">${escape(review.reason)}</textarea>` : ""}
  ${review ? `<button type="button" data-shared-education-action="discard-review" data-session="${escape(session.id)}" ${disabled(locked)}>이 회차의 미저장 검토 의견 지우기</button>` : ""}
  ${reviewStale && reviewing ? `<p class="warning">검토 의견의 기준 제출본이 바뀌었습니다. 현재 제출본을 확인한 뒤 다시 적용해야 합니다.</p><button type="button" data-shared-education-action="rebase-review" data-session="${escape(session.id)}" ${disabled(locked)}>현재 제출본 기준으로 검토 의견 다시 적용</button>` : ""}
  ${writer && (!journal || !["submitted", "finalized"].includes(journal.status)) ? `<button type="button" data-shared-education-action="session-status" data-session="${escape(session.id)}" data-next-status="${session.status === "planned" ? "cancelled" : "planned"}" ${disabled(locked)}>공동 회차 ${session.status === "planned" ? "휴강으로 기록" : "예정으로 복원"}</button>` : ""}</section>`;
}

export function educationSharedView(controller: EducationSharedController | undefined, context: { available: boolean; projectName: string; reason?: string }): string {
  if (!controller || !context.available) return `<section class="education-shared-workspace"><header><p class="eyebrow">공동 개발 DB · 교육</p><h1>공동 교육일지 DEV</h1>${boundary}</header><p class="callout">${escape(context.reason || "내 계정에서 실제 앱 로그인과 선택한 프로젝트의 참여 권한을 확인해 주세요. 이 화면은 체험 이름으로 이용할 수 없습니다.")}</p><button data-go="내 계정">내 계정·프로젝트 확인</button><button data-go="교육일지 작업실">브라우저 교육일지 연습 열기</button></section>`;
  const model = controller.model, snapshot = model.snapshot, writer = snapshot && ["coordinator", "developer"].includes(snapshot.role);
  const current = snapshot?.sessions.find(session => session.id === model.selectedId);
  const orphans = model.drafts.filter(draft => !snapshot?.sessions.some(session => session.id === draft.sessionId));
  const orphanReviews = model.reviews.filter(draft => !snapshot?.sessions.some(session => session.id === draft.sessionId));
  return `<section class="education-shared-workspace"><header><p class="eyebrow">공동 개발 DB · 교육</p><h1>공동 교육일지 DEV</h1>${boundary}<p>프로젝트: <strong>${escape(context.projectName)}</strong>${snapshot ? ` · 서버에서 확인한 역할: ${escape(roleLabel(snapshot.role))}` : ""}</p></header><div class="row"><button type="button" data-shared-education-action="refresh" ${disabled(model.busy || model.phase === "blocked" || model.phase === "access")}>공동 교육 자료 새로 확인</button><button data-go="내 계정">내 계정·프로젝트 확인</button><button data-go="교육일지 작업실">브라우저 연습 화면</button></div><p id="education-shared-notice" tabindex="-1" role="status" aria-live="polite">${escape(model.message)}</p><p id="education-shared-draft-note" class="warning" role="status">${controller.hasPendingWork ? "미저장 입력 또는 결과 미확인 요청이 있습니다. 같은 계정·프로젝트에서 화면 이동 중 보관하며, 새로고침·로그아웃·프로젝트 전환·권한 상실 시 사라질 수 있습니다." : ""}</p><p class="subtle">${model.lastLoadedAt ? `이 화면의 공동 교육 자료 조회: ${escape(time(model.lastLoadedAt))}` : "공동 교육 자료의 정상 조회를 아직 확인하지 못했습니다."} · 다른 사람의 변경은 새로 확인합니다.</p>
  ${model.pending ? `<section class="callout education-shared-pending"><h2>${model.pending.stage === "acknowledged" ? "저장 영수증 확인 · 최신 조회 필요" : "요청 결과 확인 중"}</h2><p>새 요청으로 바꾸거나 입력을 덮어쓰지 않습니다.</p>${snapshot ? `<details><summary>요청 식별자</summary><code>${escape(model.pending.requestId)}</code></details>` : ""}${model.pending.stage === "indeterminate" ? '<button type="button" data-shared-education-action="retry">같은 요청 결과 다시 확인</button>' : ""}</section>` : ""}
  ${model.heldInput ? '<p class="callout">미저장 입력은 현재 창의 메모리에 숨겨 보관했습니다. 같은 계정·프로젝트의 권한과 공동 자료 조회를 다시 확인해야 복원합니다. 새로고침하거나 창을 닫으면 사라집니다.</p>' : ""}
  ${snapshot ? `${writer ? sessionForm(controller) : model.newSession ? `<section class="education-shared-recovery"><h2>보관된 새 회차 입력</h2><p>현재 역할에서는 새 회차를 저장할 수 없습니다. 내용을 복사하거나 명시적으로 지울 수 있습니다.</p><label for="education-shared-preserved-new">보관된 새 공동 회차 입력</label><textarea id="education-shared-preserved-new" readonly rows="7">${escape(JSON.stringify(model.newSession, null, 2))}</textarea><button type="button" data-shared-education-action="discard-new" ${disabled(model.busy || !!model.pending)}>새 회차의 미저장 입력 지우기</button></section>` : ""}<div class="education-shell"><aside class="education-session-list"><h2>공동 예정 회차</h2>${snapshot.sessions.map(session => { const journal = snapshot.journals.find(item => item.sessionId === session.id); return `<button type="button" data-shared-education-session="${escape(session.id)}" aria-pressed="${session.id === model.selectedId}" ${disabled(model.busy)}><strong>${escape(session.program)}</strong><span>${escape(session.date)} · ${escape(session.periodLabel)} · ${escape(session.instructorAlias)}</span><span>${session.status === "cancelled" ? "휴강" : journal ? statuses[journal.status] : "미작성"}${model.drafts.some(draft => draft.sessionId === session.id) ? " · 미저장 초안" : ""}</span></button>`; }).join("") || '<p>공동 회차가 없습니다. 작성 권한으로 가상 회차를 추가해 시작합니다.</p>'}</aside>${current ? editor(controller, current) : '<p>공동 회차를 선택해 주세요.</p>'}</div>${orphans.length || orphanReviews.length ? `<section class="education-shared-recovery"><h2>목록 밖에 보관된 공동 입력</h2>${orphans.map((draft, index) => `<label for="education-shared-orphan-${index}">보관된 공동 초안</label><textarea id="education-shared-orphan-${index}" readonly rows="6">${escape(`활동: ${draft.values.activity}\n다음 준비: ${draft.values.nextPlan}\n시간(분): ${draft.values.actualMinutes}`)}</textarea><button type="button" data-shared-education-action="discard" data-session="${escape(draft.sessionId)}" ${disabled(model.busy || !!model.pending)}>이 회차의 미저장 초안 지우기</button>`).join("")}${orphanReviews.map((draft, index) => `<label for="education-shared-orphan-review-${index}">보관된 공동 검토 의견</label><textarea id="education-shared-orphan-review-${index}" readonly rows="4">${escape(draft.reason)}</textarea><button type="button" data-shared-education-action="discard-review" data-session="${escape(draft.sessionId)}" ${disabled(model.busy || !!model.pending)}>이 회차의 미저장 검토 의견 지우기</button>`).join("")}</section>` : ""}` : ""}</section>`;
}

export function bindEducationShared(controller: EducationSharedController | undefined): void {
  const root = document.querySelector<HTMLElement>(".education-shared-workspace");
  if (!root || !controller) return;
  const dirty = () => {
    const note = root.querySelector("#education-shared-draft-note");
    const submit = root.querySelector<HTMLButtonElement>('[data-shared-education-action="submit"]');
    const form = root.querySelector<HTMLFormElement>("#education-shared-journal-form");
    if (submit && form) submit.disabled = controller.hasJournalDraft(form.dataset.sharedEducationJournal!);
    if (note) note.textContent = controller.hasPendingWork ? "미저장 입력 또는 결과 미확인 요청이 있습니다. 같은 계정·프로젝트에서 화면 이동 중 보관하며, 새로고침·로그아웃·프로젝트 전환·권한 상실 시 사라질 수 있습니다." : "";
  };
  const values = (form: HTMLFormElement): EducationSharedValues => {
    const data = new FormData(form);
    return { activity: String(data.get("activity") ?? ""), nextPlan: String(data.get("nextPlan") ?? ""), actualMinutes: String(data.get("actualMinutes") ?? "") };
  };
  const journal = root.querySelector<HTMLFormElement>("#education-shared-journal-form");
  if (journal) {
    journal.oninput = () => { controller.editJournal(journal.dataset.sharedEducationJournal!, values(journal)); dirty(); };
    journal.onsubmit = event => { event.preventDefault(); controller.editJournal(journal.dataset.sharedEducationJournal!, values(journal)); void controller.saveJournal(journal.dataset.sharedEducationJournal!); };
  }
  const review = root.querySelector<HTMLFormElement>("#education-shared-review-form");
  if (review) {
    review.oninput = () => { controller.editReview(review.dataset.sharedEducationReview!, String(new FormData(review).get("reason") ?? "")); dirty(); };
    review.onsubmit = event => event.preventDefault();
  }
  const session = root.querySelector<HTMLFormElement>("#education-shared-session-form");
  if (session) {
    const remember = () => { const data = new FormData(session); controller.editNewSession({ program: String(data.get("program") ?? ""), academicYear: String(data.get("academicYear") ?? ""), date: String(data.get("date") ?? ""), periodLabel: String(data.get("periodLabel") ?? ""), instructorAlias: String(data.get("instructorAlias") ?? ""), status: data.get("status") === "cancelled" ? "cancelled" : "planned" }); dirty(); };
    session.oninput = remember; session.onchange = remember;
    session.onsubmit = event => { event.preventDefault(); remember(); void controller.createSession(); };
  }
  root.onclick = event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!button || button.disabled) return;
    if (button.dataset.sharedEducationSession) { controller.select(button.dataset.sharedEducationSession); return; }
    const id = button.dataset.session ?? controller.model.selectedId;
    switch (button.dataset.sharedEducationAction) {
      case "refresh": void controller.refresh(); break;
      case "retry": void controller.retryPending(); break;
      case "submit": void controller.submitJournal(id); break;
      case "return": if (review) controller.editReview(id, String(new FormData(review).get("reason") ?? "")); void controller.reviewJournal(id, "returnJournal"); break;
      case "finalize": if (review) controller.editReview(id, String(new FormData(review).get("reason") ?? "")); void controller.reviewJournal(id, "finalizeJournal"); break;
      case "discard": controller.discardJournal(id); break;
      case "discard-review": controller.discardReview(id); break;
      case "discard-new": controller.discardNewSession(); break;
      case "rebase": controller.rebaseJournal(id); break;
      case "rebase-review": controller.rebaseReview(id); break;
      case "session-status": void controller.setSessionStatus(id, button.dataset.nextStatus === "cancelled" ? "cancelled" : "planned"); break;
    }
  };
}
