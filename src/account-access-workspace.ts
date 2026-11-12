import { accessCategories, type AccessAccount, type AccessAdmin, type AccessCategory, type AccessCommand, type AccessPermissions, type AccessPort, type AccessRequest, type AccessState } from "./account-access-types";
import { emptyAccessPermissions, parseAccessCommand } from "./account-access-model";
import "./account-access-workspace.css";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const date = (value: string) => { const d = new Date(value); return Number.isFinite(d.getTime()) ? d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : value; };
const requestStatus: Record<AccessRequest["status"], string> = { pending: "운영자 확인 대기", approved: "연결 승인", rejected: "반려 · 정보 확인 후 재신청", cancelled: "신청 취소" };
const categoryNames: Record<AccessCategory, string> = { programs: "교육과정·시간표", learners: "교육생", enrollments: "수강배정", instructors: "강사·계약", inventory: "구매·물품", documents: "기초자료·교육일지 자료" };
const categoryGroups: { label: string; categories: AccessCategory[] }[] = [
  { label: "교육운영", categories: ["programs", "learners", "enrollments"] },
  { label: "인사·강사", categories: ["instructors"] },
  { label: "기관운영", categories: ["inventory"] },
  { label: "문서·자료", categories: ["documents"] },
];
type Pending = { command: AccessCommand; projectId: string | null; requestId: string; context: string };
type Focus = { id: string; start: number | null; end: number | null };

/** Private drafts stay in this window. Only a verified port response is shown as saved. */
abstract class AccessWorkspaceBase {
  protected root: HTMLElement | null = null;
  protected notice = "";
  protected pending: Pending | null = null;
  protected localBusy = false;
  protected localUncertain = false;
  protected generation = 0;
  private actor = "";
  private cleared = false;
  private focus: Focus | null = null;

  constructor(protected readonly port: AccessPort) {
    this.actor = port.state().actorId || "";
    port.subscribe(() => {
      const state = port.state(), next = state.actorId || "";
      if (next !== this.actor || state.phase === "disconnected" || state.phase === "denied") {
        this.reset(); this.actor = next; this.cleared = true;
      }
      if (state.phase === "ready" && !state.busy && state.entry?.actorId === next && next) this.cleared = false;
      this.accessChanged(state);
      this.paint();
    });
  }
  get mounted() { return !!this.root?.isConnected; }
  get hasPendingWork() { return this.localBusy || !!this.pending || this.dirty(); }
  leave(): boolean {
    if (this.localBusy || this.port.state().busy) { this.notice = "진행 중인 요청을 확인한 뒤 화면을 이동해 주세요."; this.paint(); return false; }
    this.root = null; this.focus = null; return true;
  }
  clearPrivate() { this.reset(); this.actor = ""; this.cleared = true; this.paint(); }
  protected reset() {
    this.generation++; this.notice = ""; this.pending = null; this.localBusy = false; this.localUncertain = false; this.focus = null;
    this.resetDrafts();
  }
  protected abstract resetDrafts(): void;
  protected abstract dirty(): boolean;
  protected abstract content(): string;
  protected abstract bind(): void;
  protected accessChanged(_state: AccessState) {}
  protected saved(_context: string) {}
  protected ready(state = this.port.state()): boolean { return !this.cleared && state.phase === "ready" && !!state.actorId && state.entry?.actorId === state.actorId; }
  protected frozen() { return this.localBusy || this.port.state().busy || !!this.pending || this.port.state().mutationOutcome === "uncertain"; }
  protected status(prefix: string) { return `<p id="${prefix}-notice" class="aa-notice" role="status" aria-live="polite">${esc(this.notice || this.port.state().message)}</p>`; }
  protected gate(message = "로그인한 계정과 연결 상태를 확인한 뒤 이용할 수 있습니다.") { return `<div class="aa-empty"><p>${esc(message)}</p><button type="button" data-go="내 계정">내 계정 확인</button></div>`; }
  protected retry(prefix: string) {
    return this.pending && (this.localUncertain || this.port.state().mutationOutcome === "uncertain") ? `<aside class="aa-retry"><p>이전 요청의 저장 결과를 확인하지 못했습니다. 입력은 이 창에 보관하며 원래 요청으로 먼저 확인합니다.</p><button id="${prefix}-retry" type="button" ${this.localBusy || this.port.state().busy ? "disabled" : ""}>같은 요청으로 결과 확인</button></aside>` : "";
  }
  protected bindRetry(prefix: string) {
    this.root?.querySelector<HTMLButtonElement>(`#${prefix}-retry`)?.addEventListener("click", () => { if (this.pending && !this.localBusy && !this.port.state().busy) void this.execute(structuredClone(this.pending)); });
  }
  protected async execute(input: Pending): Promise<boolean> {
    if (this.localBusy || this.port.state().busy) return false;
    if (this.pending && JSON.stringify(this.pending) !== JSON.stringify(input)) { this.notice = "미확인 요청은 내용을 바꾸지 말고 같은 요청으로 먼저 확인해 주세요."; this.paint(); return false; }
    try { input.command = parseAccessCommand(input.command); }
    catch (error) { this.notice = error instanceof Error ? error.message : "입력 정보를 확인해 주세요."; this.paint(); return false; }
    const token = this.generation;
    this.pending = structuredClone(input); this.localBusy = true; this.localUncertain = false; this.paint();
    try {
      const ok = await this.port.execute(structuredClone(input.command), input.projectId, input.requestId);
      if (token !== this.generation) return false;
      if (ok) {
        this.pending = null; this.localUncertain = false; this.saved(input.context); this.notice = this.port.state().message;
      } else if (this.port.state().mutationOutcome !== "uncertain") { this.pending = null; this.notice = this.port.state().message; }
      return ok;
    } catch {
      if (token === this.generation) { this.localUncertain = true; this.notice = "요청 결과를 확인하지 못했습니다. 원래 입력과 요청 번호를 유지했습니다."; }
      return false;
    } finally { if (token === this.generation) { this.localBusy = false; this.paint(); } }
  }
  protected attach(host: HTMLElement) { this.root = host; host.classList.add("account-access-workspace"); this.paint(); }
  protected paint() {
    if (!this.root?.isConnected) return;
    const active = document.activeElement;
    if ((active instanceof HTMLInputElement || active instanceof HTMLSelectElement || active instanceof HTMLTextAreaElement) && this.root.contains(active) && active.id && !active.matches(":disabled")) {
      this.focus = { id: active.id, start: active instanceof HTMLSelectElement ? null : active.selectionStart, end: active instanceof HTMLSelectElement ? null : active.selectionEnd };
    }
    this.root.innerHTML = this.content(); this.bind();
    const element = this.focus ? this.root.querySelector<HTMLElement>(`#${CSS.escape(this.focus.id)}`) : null;
    if (element && !element.matches(":disabled")) {
      element.focus({ preventScroll: true });
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) try { element.setSelectionRange(this.focus!.start, this.focus!.end); } catch { /* Date/number inputs have no selection range. */ }
    }
  }
}

export class AccountEntryWorkspace extends AccessWorkspaceBase {
  private draft = { institutionCode: "", name: "", phone: "" };
  private draftId = "";
  protected resetDrafts() { this.draft = { institutionCode: "", name: "", phone: "" }; this.draftId = ""; }
  protected dirty() { return !!this.draft.name || !!this.draft.phone; }
  protected saved(context: string) { if (context === "request") this.resetDrafts(); }
  view() { return `<section id="account-entry-workspace" class="account-access-workspace" aria-label="계정 연결 신청">${this.content()}</section>`; }
  mount(host: HTMLElement) { this.attach(host); }
  protected content() {
    const state = this.port.state(), entry = state.entry;
    const header = `<header class="aa-heading"><div><p class="eyebrow">ACCOUNT CONNECTION</p><h2>내 계정 · 기관 연결</h2></div><button id="ae-refresh" type="button" ${state.busy || this.localBusy || !state.actorId ? "disabled" : ""}>연결 상태 새로고침</button></header>${this.status("ae")}${this.retry("ae")}`;
    if (!this.ready(state) || !entry) return header + this.gate("이메일 확인 후 로그인하면 기존 강사 정보와의 연결을 신청할 수 있습니다. 확인 전에는 기관 업무 자료를 표시하지 않습니다.");
    const pending = entry.requests.some(request => request.status === "pending"), activeInstructor = entry.projects.some(project => project.mode === "instructor" && !!project.instructorId);
    const projects = entry.projects.length ? `<section class="aa-card"><h3>이용 가능한 기관</h3><ul class="aa-projects">${entry.projects.map(project => `<li><strong>${esc(project.label)}</strong><span>${project.mode === "operator" ? "전체 운영자" : project.mode === "staff" ? "분류별 업무 권한" : "강사 명부 연결 완료 · 담당 프로그램 범위"}</span>${project.mode === "instructor" ? '<button type="button" data-go="외부강사 대시보드">담당 프로그램 보기</button>' : '<button type="button" data-go="안내">업무 시작</button>'}</li>`).join("")}</ul></section>` : '<p class="aa-scope">아직 연결된 업무 계정이 없습니다. 연결 승인 전에는 플랫폼의 내부 자료를 이용할 수 없습니다.</p>';
    const selected = this.draft.institutionCode || (entry.institutions.length === 1 ? entry.institutions[0].code : "");
    const requestForm = `<section class="aa-card"><h3>기존 강사 명부에 연결 신청</h3><p>강사 명부에 등록된 이름과 전체 실제 전화번호를 입력하세요. 운영자가 본인 여부를 확인한 뒤 계정과 명부를 연결합니다. 비밀번호는 로그인 인증에만 사용합니다.</p>${!entry.institutions.length ? '<p class="aa-empty">현재 연결 신청을 받는 기관이 없습니다. 운영자에게 기관 연결 준비를 요청해 주세요.</p>' : pending ? '<p class="aa-empty">처리 중인 신청이 있습니다. 아래에서 상태를 확인하거나 기존 신청을 취소한 뒤 다시 신청하세요.</p>' : activeInstructor ? '<p class="aa-empty">강사 명부에 연결되어 있습니다. 이름·전화번호가 바뀌어도 다른 명부로 자동 재연결하지 않습니다. 변경이 필요하면 운영자에게 연결 확인을 요청하세요.</p>' : `<form id="ae-link-form"><fieldset ${this.frozen() ? "disabled" : ""}><legend>본인 정보 확인</legend><div class="aa-grid"><label>기관<select id="ae-institution" required><option value="">기관 선택</option>${entry.institutions.map(institution => `<option value="${esc(institution.code)}" ${institution.code === selected ? "selected" : ""}>${esc(institution.label)}</option>`).join("")}</select></label><label>이름<input id="ae-name" autocomplete="name" required maxlength="120" value="${esc(this.draft.name)}"></label><label>실제 전화번호<input id="ae-phone" type="tel" autocomplete="tel" required maxlength="80" value="${esc(this.draft.phone)}" aria-describedby="ae-phone-help"></label></div><p id="ae-phone-help" class="aa-help">마스킹된 번호나 끝 네 자리만으로 연결하지 않습니다. 정보가 없거나 일치하지 않으면 운영자가 명부를 확인합니다. 교육생은 이 플랫폼의 로그인 계정을 만들지 않습니다.</p><button id="ae-submit" type="submit" class="primary">강사 연결 신청</button></fieldset></form>`}</section>`;
    return header + projects + requestForm + `<section class="aa-card"><h3>내 연결 신청 내역</h3><div class="aa-table-scroll" tabindex="0"><table><caption>본인 계정의 연결 처리 상태</caption><thead><tr><th>기관·신청 정보</th><th>처리 상태</th><th>신청 시각</th><th>관리</th></tr></thead><tbody>${entry.requests.map(request => `<tr data-ae-request="${esc(request.id)}"><td>${esc(entry.institutions.find(i => i.projectId === request.projectId)?.label || entry.projects.find(p => p.id === request.projectId)?.label || "신청 기관")}<small>${esc(request.name)} · ${esc(request.phone)}</small></td><td>${requestStatus[request.status]}</td><td>${esc(date(request.createdAt))}</td><td>${request.status === "pending" ? `<button type="button" data-ae-cancel="${esc(request.id)}" ${this.frozen() ? "disabled" : ""}>신청 취소</button>` : "—"}</td></tr>`).join("") || '<tr><td colspan="4">제출한 연결 신청이 없습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  protected bind() {
    this.bindRetry("ae"); const root = this.root!;
    root.querySelector<HTMLButtonElement>("#ae-refresh")?.addEventListener("click", () => { void this.port.refresh(); });
    root.querySelector<HTMLSelectElement>("#ae-institution")?.addEventListener("change", event => { if (!this.frozen()) this.draft.institutionCode = (event.target as HTMLSelectElement).value; });
    for (const field of ["name", "phone"] as const) root.querySelector<HTMLInputElement>(`#ae-${field}`)?.addEventListener("input", event => { if (!this.frozen()) this.draft[field] = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLFormElement>("#ae-link-form")?.addEventListener("submit", event => {
      event.preventDefault(); if (!this.ready() || this.frozen()) return;
      const code = root.querySelector<HTMLSelectElement>("#ae-institution")!.value;
      this.draft.institutionCode = code; this.draftId ||= crypto.randomUUID();
      void this.execute({ command: { type: "requestLink", ...this.draft }, projectId: null, requestId: this.draftId, context: "request" });
    });
    root.querySelectorAll<HTMLButtonElement>("[data-ae-cancel]").forEach(button => { button.onclick = () => {
      if (this.frozen() || !this.ready()) return;
      const request = this.port.state().entry?.requests.find(row => row.id === button.dataset.aeCancel);
      if (request?.status === "pending") void this.execute({ command: { type: "cancelRequest", id: request.id, expectedRevision: request.revision }, projectId: request.projectId, requestId: crypto.randomUUID(), context: "cancel" });
    }; });
  }
}

type AccountDraft = { userId: string; name: string; kind: "staff" | "instructor"; status: "active" | "suspended"; instructorId: string | null; permissions: AccessPermissions; revision: number; initial: string; requestId: string; comparison?: AccessAccount };
type InstitutionDraft = { code: string; label: string; enabled: boolean; revision: number; initial: string; requestId: string };
type ReviewDraft = { revision: number; instructorId: string; confirmed: boolean; reason: string };

export class AccountAccessWorkspace extends AccessWorkspaceBase {
  private projectId = "";
  private account: AccountDraft | null = null;
  private institution: InstitutionDraft | null = null;
  private reviews = new Map<string, ReviewDraft>();
  protected resetDrafts() { this.account = null; this.institution = null; this.reviews?.clear(); }
  protected dirty() { return !!this.account && this.account.initial !== this.accountSignature(this.account) || !!this.institution && this.institution.initial !== this.institutionSignature(this.institution) || !!this.reviews && [...this.reviews.values()].some(review => !!review.reason || review.confirmed); }
  protected accessChanged(state: AccessState) {
    if (state.entry && this.projectId && !state.entry.projects.some(project => project.id === this.projectId && project.canManage)) this.reset();
  }
  protected saved(context: string) {
    if (context === "account") this.account = null;
    if (context === "institution") this.institution = null;
    if (context.startsWith("request:")) this.reviews.delete(context.slice(8));
  }
  private useProject(projectId: string) { if (projectId !== this.projectId) { this.reset(); this.projectId = projectId; } }
  private admin(): AccessAdmin | null {
    const state = this.port.state();
    return this.ready(state) && state.entry?.projects.some(project => project.id === this.projectId && project.canManage) && state.admin?.projectId === this.projectId ? state.admin : null;
  }
  view(projectId: string) { this.useProject(projectId); return `<section id="account-access-workspace" class="account-access-workspace" aria-label="계정 및 분류별 권한">${this.content()}</section>`; }
  mount(host: HTMLElement, projectId: string) { this.useProject(projectId); this.attach(host); }
  private accountSignature(value: AccountDraft) { return JSON.stringify([value.userId, value.name, value.kind, value.status, value.instructorId, value.permissions]); }
  private institutionSignature(value: InstitutionDraft) { return JSON.stringify([value.code, value.label, value.enabled]); }
  private review(request: AccessAdmin["requests"][number]) {
    let draft = this.reviews.get(request.id);
    if (!draft || draft.revision !== request.revision || draft.instructorId && !request.candidateIds.includes(draft.instructorId)) {
      draft = { revision: request.revision, instructorId: request.candidateIds.length === 1 ? request.candidateIds[0] : "", confirmed: false, reason: draft?.reason || "" }; this.reviews.set(request.id, draft);
    }
    return draft;
  }
  protected content() {
    const state = this.port.state(), admin = this.admin();
    const header = `<header class="aa-heading"><div><p class="eyebrow">ACCOUNT ADMINISTRATION</p><h1>계정 및 권한</h1><p>명부 연결과 업무 분류별 허용 범위를 관리합니다.</p></div><button id="aa-refresh" type="button" ${state.busy || this.localBusy || !this.projectId ? "disabled" : ""}>권한 정보 새로고침</button></header>${this.status("aa")}${this.retry("aa")}`;
    if (!admin) return header + this.gate("선택한 기관의 전체 관리자가 확인된 뒤 계정 연결과 권한을 관리할 수 있습니다. 조회를 확인하지 못한 목록은 표시하지 않습니다.");
    return header + '<p class="aa-scope">기존 전체 운영자의 권한은 유지합니다. 부분 업무 계정은 공동개발 회원 권한과 분리하며, 강사 계정은 명부 연결 승인 전에는 업무 자료를 이용할 수 없습니다.</p><div class="aa-actions"><button type="button" data-go="기관·조직">기관·조직과 강사·프로그램 연결 현황</button></div>' + this.institutionForm(admin) + this.requestCards(admin) + this.accountForm(admin) + this.accountList(admin);
  }
  private institutionForm(admin: AccessAdmin) {
    if (!this.institution) {
      const data = admin.institution || { code: "", label: this.port.state().entry?.projects.find(p => p.id === this.projectId)?.label || "", enabled: false, revision: 0 };
      this.institution = { ...data, initial: "", requestId: crypto.randomUUID() }; this.institution.initial = this.institutionSignature(this.institution);
    }
    const d = this.institution;
    return `<details class="aa-card" ${!admin.institution ? "open" : ""}><summary>기관 연결 신청 설정</summary><form id="aa-institution-form"><fieldset ${this.frozen() ? "disabled" : ""}><legend>새 계정이 선택할 기관 정보</legend><div class="aa-grid"><label>기관 연결 코드<input id="aa-code" required maxlength="40" value="${esc(d.code)}" autocomplete="off" spellcheck="false"></label><label>기관 표시 이름<input id="aa-label" required maxlength="160" value="${esc(d.label)}"></label><label class="aa-check"><input id="aa-enabled" type="checkbox" ${d.enabled ? "checked" : ""}>이 기관의 연결 신청 받기</label></div><p class="aa-help">연결 코드는 기관을 찾는 표시이며 업무 접근권한이 아닙니다. 신청을 받아도 운영자가 확인·승인하기 전에는 자료를 열 수 없습니다.</p><div class="aa-actions"><button id="aa-institution-save" type="submit" class="primary">기관 설정 저장</button><button id="aa-institution-reload" type="button">저장된 기관 설정 다시 읽기</button></div></fieldset></form></details>`;
  }
  private requestCards(admin: AccessAdmin) {
    const requests = admin.requests.filter(request => request.status === "pending");
    return `<section class="aa-card"><h2>강사 연결 신청 확인 <span class="aa-count">${requests.length}건</span></h2><p>신청 정보와 기존 강사의 전체 전화번호를 대조하고 본인 여부를 확인하세요. 이름·번호만 일치했다는 이유로 자동 승인하지 않습니다.</p>${requests.map(request => {
      const draft = this.review(request), candidates = admin.instructors.filter(person => request.candidateIds.includes(person.id));
      return `<article class="aa-request" data-aa-request="${esc(request.id)}"><h3>${esc(request.name)}</h3><p>${esc(request.phone)} · ${esc(request.email)}</p><small>신청 ${esc(date(request.createdAt))} · 확인 버전 ${request.revision}</small><fieldset ${this.frozen() ? "disabled" : ""}><legend>연결할 기존 강사 확인</legend>${candidates.length === 1 ? `<label>일치 후보<select data-aa-candidate="${esc(request.id)}"><option value="${esc(candidates[0].id)}">${esc(candidates[0].name)} · ${esc(candidates[0].phone)}</option></select></label><label class="aa-check"><input type="checkbox" data-aa-confirm="${esc(request.id)}" ${draft.confirmed ? "checked" : ""}>이름·실제 전화번호와 신청자의 본인 여부를 확인했습니다.</label>` : `<p class="aa-empty">${candidates.length ? "같은 정보의 강사가 여러 명입니다. 명부를 확인해 정확한 한 사람으로 구분한 뒤 다시 조회하세요." : "정확히 일치하는 활성 강사 정보가 없습니다. 명부의 이름·실제 전화번호를 확인하거나 신청 정보를 반려해 보완하세요."}</p><button type="button" data-go="강사·계약">강사 명부 확인</button>`}<div class="aa-actions"><button type="button" class="primary" data-aa-approve="${esc(request.id)}" ${candidates.length !== 1 || !draft.confirmed ? "disabled" : ""}>명부 연결 승인</button></div><label>반려 사유<textarea data-aa-reason="${esc(request.id)}" rows="2" maxlength="1000">${esc(draft.reason)}</textarea></label><button type="button" data-aa-reject="${esc(request.id)}">보완 요청·반려</button></fieldset></article>`;
    }).join("") || '<p class="aa-empty">확인 대기 중인 강사 연결 신청이 없습니다.</p>'}</section>`;
  }
  private permissions(draft: AccountDraft) {
    const teacher = draft.kind === "instructor";
    const help: Partial<Record<AccessCategory, string>> = { programs: "교육과정과 시간표는 같은 프로그램 자료를 사용하므로 권한도 함께 적용됩니다.", learners: "교육생 로그인 계정은 생성하지 않습니다.", inventory: "수정 권한에는 배부 대상의 이름·기관번호 조회가 포함됩니다.", documents: "기초자료와 교육일지의 보호 자료 조회 범위입니다. 부분 계정의 파일 수정은 준비 중이며 강사는 담당 프로그램에 공유된 자료만 봅니다." };
    return `<fieldset class="aa-permission-fieldset"><legend>왼쪽 업무 메뉴별 권한</legend><p class="aa-help">${teacher ? "강사 권한은 연결된 담당 프로그램 범위로 제한됩니다. 교육생 전체 명부·다른 강사 정보는 허용하지 않습니다." : "대분류 조회를 선택하면 아래 연결된 소분류의 조회를 함께 선택합니다. 수정·삭제는 소분류별로 조절합니다. 수강배정은 교육과정과 교육생 조회가 함께 필요합니다."}</p>${categoryGroups.map(group => {
      const readable = group.categories.filter(category => !teacher || ["programs", "enrollments", "documents"].includes(category));
      const checked = readable.length > 0 && readable.every(category => draft.permissions[category].read), partial = !checked && readable.some(category => draft.permissions[category].read);
      return `<div class="aa-permission-group"><div class="aa-heading"><h3>${group.label}</h3><label class="aa-check"><input type="checkbox" data-aa-group-read="${esc(group.label)}" data-aa-indeterminate="${partial}" aria-label="${group.label} 하위 메뉴 조회 일괄 선택" ${checked ? "checked" : ""} ${!readable.length ? "disabled" : ""}>하위 메뉴 조회</label></div><div class="aa-table-scroll"><table class="aa-permissions"><thead><tr><th scope="col">업무 소분류</th><th scope="col">조회</th><th scope="col">수정·등록</th><th scope="col">삭제·복구</th></tr></thead><tbody>${group.categories.map(category => `<tr><th scope="row">${categoryNames[category]}${help[category] ? `<small>${help[category]}</small>` : ""}</th>${(["read", "write", "delete"] as const).map(action => {
        const supported = teacher ? action === "read" && ["programs", "enrollments", "documents"].includes(category) : action === "read" || action === "write" && category !== "documents" || action === "delete" && ["learners", "instructors"].includes(category);
        return `<td><label class="aa-permission-check"><input type="checkbox" data-aa-permission="${category}.${action}" aria-label="${categoryNames[category]} ${action === "read" ? "조회" : action === "write" ? "수정·등록" : "삭제·복구"}" ${draft.permissions[category][action] ? "checked" : ""} ${!supported ? "disabled" : ""}>${supported ? '<span class="aa-visually-hidden">허용</span>' : '<span class="aa-unsupported">지원 범위 아님</span>'}</label></td>`;
      }).join("")}</tr>`).join("")}</tbody></table></div></div>`;
    }).join("")}<p class="aa-help">이 표는 현재 공동 저장에 연결된 업무의 권한입니다. 예산·회계, 전자결재 등 아직 연결하지 않은 화면의 개별 권한은 준비 중입니다.</p></fieldset>`;
  }
  private accountForm(admin: AccessAdmin) {
    const d = this.account;
    if (!d) return "";
    const original = admin.accounts.find(account => account.userId === d.userId), linked = admin.instructors.find(person => person.id === d.instructorId);
    return `<section class="aa-card aa-editor"><h2>${d.revision ? "업무 계정 권한 수정" : "새 부분 업무 계정 등록"}</h2><form id="aa-account-form"><fieldset ${this.frozen() ? "disabled" : ""}><legend>계정과 연결 상태</legend><div class="aa-grid"><label>계정 연결번호<input id="aa-user-id" required value="${esc(d.userId)}" ${d.revision ? "readonly" : ""} autocomplete="off" spellcheck="false"></label><label>업무 이름<input id="aa-account-name" required maxlength="120" value="${esc(d.name)}"></label><label>계정 분류<input id="aa-account-kind" readonly value="${d.kind === "instructor" ? "기존 강사 명부에 연결된 강사" : "부분 권한 직원"}"></label><label>계정 상태<select id="aa-account-status"><option value="active" ${d.status === "active" ? "selected" : ""} ${d.kind === "instructor" && original?.status === "revoked" ? "disabled" : ""}>활성</option><option value="suspended" ${d.status === "suspended" ? "selected" : ""}>이용 정지</option></select></label></div><p class="aa-help">새 직원은 본인이 가입·로그인한 뒤 내 계정에 표시되는 계정 연결번호를 전달합니다. 공동개발 회원에게 이 방식으로 제한 권한을 덧씌우지 않습니다.</p>${d.kind === "instructor" ? `<p class="aa-scope">연결 강사: ${esc(linked?.name || "기존 연결 명부")}. 명부 연결은 승인된 신청으로만 변경하며 명부 삭제 후 복구와 계정의 재연결 승인은 별개입니다.${original?.status === "revoked" ? " 연결이 해제된 계정은 새 연결 신청을 승인해야 다시 이용할 수 있습니다." : ""}</p>` : ""}${this.permissions(d)}<div class="aa-actions"><button id="aa-account-save" type="submit" class="primary">계정 권한 저장</button><button id="aa-account-close" type="button">편집 닫기</button>${d.revision && d.kind === "instructor" ? '<button id="aa-unlink" type="button" class="danger">강사 계정 연결 해제</button>' : ""}</div></fieldset>${this.port.state().mutationOutcome === "conflict" ? '<button id="aa-account-compare" type="button">최신 권한과 대조</button>' : ""}${d.comparison ? `<aside class="aa-comparison"><p>다른 관리자의 최신 저장 버전 ${d.comparison.revision}을 확인했습니다. 현재 입력은 유지했습니다. 필요한 권한을 다시 대조한 뒤 저장하세요.</p><p>최신 계정 상태: ${d.comparison.status === "active" ? "활성" : d.comparison.status === "revoked" ? "연결 해제" : "이용 정지"}</p><button id="aa-account-rebase" type="button">최신 버전으로 현재 입력 대조 완료</button></aside>` : ""}</form></section>`;
  }
  private accountList(admin: AccessAdmin) {
    return `<section class="aa-card"><div class="aa-heading"><h2>부분 업무 계정</h2><button id="aa-new-staff" type="button" ${this.frozen() ? "disabled" : ""}>직원 계정 권한 등록</button></div><div class="aa-table-scroll" tabindex="0"><table><caption>명부 연결과 분류별 업무 허용 현황</caption><thead><tr><th>계정</th><th>분류·연결</th><th>허용 범위</th><th>상태·관리</th></tr></thead><tbody>${admin.accounts.map(account => `<tr data-aa-account="${esc(account.userId)}"><th scope="row">${esc(account.name)}<small>${esc(account.email)}</small><code>${esc(account.userId)}</code></th><td>${account.kind === "instructor" ? "강사" : "직원"}<small>${account.instructorId ? esc(admin.instructors.find(person => person.id === account.instructorId)?.name || "기존 강사 연결") : "강사 연결 없음"}</small></td><td>${accessCategories.filter(category => account.permissions[category].read).map(category => `${categoryNames[category]}${account.permissions[category].write ? " · 수정" : " · 조회"}${account.permissions[category].delete ? "·삭제" : ""}`).map(esc).join("<br>") || "허용된 업무 없음"}${account.kind === "instructor" ? "<small>담당 프로그램 범위만</small>" : ""}</td><td>${account.status === "active" ? "활성" : account.status === "suspended" ? "이용 정지" : "연결 해제 · 재승인 필요"}<small>권한 버전 ${account.revision}</small><button type="button" data-aa-edit="${esc(account.userId)}" ${this.frozen() || account.status === "revoked" ? "disabled" : ""}>권한 수정</button></td></tr>`).join("") || '<tr><td colspan="4">등록된 부분 업무 계정이 없습니다. 기존 전체 운영자는 이 목록에서 변경하지 않습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  private permissionChanged(category: AccessCategory, action: "read" | "write" | "delete", checked: boolean) {
    const d = this.account; if (!d || this.frozen()) return;
    d.permissions[category][action] = checked;
    if (checked && action !== "read") d.permissions[category].read = true;
    if (!checked && action === "read") { d.permissions[category].write = false; d.permissions[category].delete = false; }
    if (d.kind === "staff" && d.permissions.enrollments.read) {
      if (!checked && action === "read" && ["programs", "learners"].includes(category)) { d.permissions.enrollments.read = false; d.permissions.enrollments.write = false; this.notice = "수강배정에 필요한 조회를 해제하여 수강배정 권한도 해제했습니다."; }
      else { d.permissions.programs.read = true; d.permissions.learners.read = true; this.notice = "수강배정에 필요한 교육과정·교육생 조회를 함께 표시했습니다. 범위를 확인한 뒤 저장하세요."; }
    }
    if (d.kind === "instructor" && d.permissions.enrollments.read && !d.permissions.programs.read) { d.permissions.enrollments.read = false; this.notice = "담당 프로그램 조회가 해제되어 해당 수강 명단 조회도 해제했습니다."; }
    this.paint();
  }
  private async compareAccount() {
    const d = this.account; if (!d || this.frozen()) return;
    const token = this.generation;
    if (!await this.port.refresh() || token !== this.generation || !this.admin()) return;
    d.comparison = this.admin()!.accounts.find(account => account.userId === d.userId);
    this.notice = d.comparison ? "최신 권한을 읽었습니다. 현재 입력과 대조해 주세요." : "대조할 업무 계정을 확인하지 못했습니다."; this.paint();
  }
  protected bind() {
    this.bindRetry("aa"); const root = this.root!;
    root.querySelector<HTMLButtonElement>("#aa-refresh")?.addEventListener("click", () => { void this.port.refresh(); });
    root.querySelector<HTMLButtonElement>("#aa-institution-reload")?.addEventListener("click", () => { if (this.frozen()) return; const token = this.generation; void this.port.refresh().then(ok => { if (ok && token === this.generation && this.admin()) { this.institution = null; this.paint(); } }); });
    root.querySelector<HTMLInputElement>("#aa-code")?.addEventListener("input", event => { if (this.institution && !this.frozen()) this.institution.code = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLInputElement>("#aa-label")?.addEventListener("input", event => { if (this.institution && !this.frozen()) this.institution.label = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLInputElement>("#aa-enabled")?.addEventListener("change", event => { if (this.institution && !this.frozen()) this.institution.enabled = (event.target as HTMLInputElement).checked; });
    root.querySelector<HTMLFormElement>("#aa-institution-form")?.addEventListener("submit", event => { event.preventDefault(); const d = this.institution; if (!d || this.frozen() || !this.admin()) return; void this.execute({ command: { type: "configureInstitution", code: d.code, label: d.label, enabled: d.enabled, expectedRevision: d.revision }, projectId: this.projectId, requestId: d.requestId, context: "institution" }); });
    root.querySelectorAll<HTMLSelectElement>("[data-aa-candidate]").forEach(select => { select.onchange = () => { if (this.frozen()) return; const request = this.admin()?.requests.find(row => row.id === select.dataset.aaCandidate); if (!request) return; const review = this.review(request); review.instructorId = select.value; review.confirmed = false; this.paint(); }; });
    root.querySelectorAll<HTMLInputElement>("[data-aa-confirm]").forEach(input => { input.onchange = () => { if (this.frozen()) return; const request = this.admin()?.requests.find(row => row.id === input.dataset.aaConfirm); if (!request) return; this.review(request).confirmed = input.checked; this.paint(); }; });
    root.querySelectorAll<HTMLTextAreaElement>("[data-aa-reason]").forEach(input => { input.oninput = () => { if (this.frozen()) return; const request = this.admin()?.requests.find(row => row.id === input.dataset.aaReason); if (request) this.review(request).reason = input.value; }; });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-approve]").forEach(button => { button.onclick = () => {
      const admin = this.admin(); if (!admin || this.frozen()) return;
      const request = admin.requests.find(row => row.id === button.dataset.aaApprove); if (!request || request.status !== "pending") return;
      const review = this.review(request), instructor = admin.instructors.find(person => person.id === review.instructorId);
      if (request.candidateIds.length !== 1 || !review.confirmed || !instructor) return;
      void this.execute({ command: { type: "approveLink", requestId: request.id, expectedRevision: request.revision, instructorId: instructor.id, expectedInstructorRevision: instructor.revision, expectedAccountRevision: admin.accounts.find(account => account.userId === request.userId)?.revision || 0 }, projectId: this.projectId, requestId: crypto.randomUUID(), context: `request:${request.id}` });
    }; });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-reject]").forEach(button => { button.onclick = () => { const request = this.admin()?.requests.find(row => row.id === button.dataset.aaReject); if (!request || this.frozen()) return; const reason = this.review(request).reason.trim(); if (!reason) { this.notice = "신청자가 보완할 내용을 반려 사유에 적어 주세요."; this.paint(); return; } void this.execute({ command: { type: "rejectLink", requestId: request.id, expectedRevision: request.revision, reason }, projectId: this.projectId, requestId: crypto.randomUUID(), context: `request:${request.id}` }); }; });
    root.querySelector<HTMLButtonElement>("#aa-new-staff")?.addEventListener("click", () => { if (!this.admin() || this.frozen()) return; const draft: AccountDraft = { userId: "", name: "", kind: "staff", status: "active", instructorId: null, permissions: emptyAccessPermissions(), revision: 0, initial: "", requestId: crypto.randomUUID() }; draft.initial = this.accountSignature(draft); this.account = draft; this.paint(); });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-edit]").forEach(button => { button.onclick = () => { if (this.frozen()) return; const row = this.admin()?.accounts.find(account => account.userId === button.dataset.aaEdit); if (!row) return; const draft: AccountDraft = { userId: row.userId, name: row.name, kind: row.kind, status: row.status === "active" ? "active" : "suspended", instructorId: row.instructorId, permissions: structuredClone(row.permissions), revision: row.revision, initial: "", requestId: crypto.randomUUID() }; draft.initial = this.accountSignature(draft); this.account = draft; this.paint(); }; });
    root.querySelector<HTMLInputElement>("#aa-user-id")?.addEventListener("input", event => { if (this.account && !this.account.revision && !this.frozen()) this.account.userId = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLInputElement>("#aa-account-name")?.addEventListener("input", event => { if (this.account && !this.frozen()) this.account.name = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLSelectElement>("#aa-account-status")?.addEventListener("change", event => { if (this.account && !this.frozen()) this.account.status = (event.target as HTMLSelectElement).value as "active" | "suspended"; });
    root.querySelectorAll<HTMLInputElement>("[data-aa-permission]").forEach(input => { input.onchange = () => { const [category, action] = input.dataset.aaPermission!.split(".") as [AccessCategory, "read" | "write" | "delete"]; this.permissionChanged(category, action, input.checked); }; });
    root.querySelectorAll<HTMLInputElement>("[data-aa-group-read]").forEach(input => {
      input.indeterminate = input.dataset.aaIndeterminate === "true";
      input.onchange = () => {
        const d = this.account, group = categoryGroups.find(row => row.label === input.dataset.aaGroupRead);
        if (!d || !group || this.frozen()) return;
        for (const category of group.categories) {
          if (d.kind === "instructor" && !["programs", "enrollments", "documents"].includes(category)) continue;
          d.permissions[category].read = input.checked;
          if (!input.checked) d.permissions[category].write = d.permissions[category].delete = false;
        }
        this.notice = `${group.label}의 연결된 하위 메뉴 조회를 ${input.checked ? "선택" : "해제"}했습니다. 저장 전 소분류 권한을 확인해 주세요.`;
        this.paint();
      };
    });
    root.querySelector<HTMLFormElement>("#aa-account-form")?.addEventListener("submit", event => { event.preventDefault(); const d = this.account; if (!d || !this.admin() || this.frozen()) return; void this.execute({ command: { type: "saveAccount", userId: d.userId, name: d.name, kind: d.kind, status: d.status, instructorId: d.instructorId, permissions: structuredClone(d.permissions), expectedRevision: d.revision }, projectId: this.projectId, requestId: d.requestId, context: "account" }); });
    root.querySelector<HTMLButtonElement>("#aa-account-close")?.addEventListener("click", () => { if (!this.frozen()) { this.account = null; this.paint(); } });
    root.querySelector<HTMLButtonElement>("#aa-account-compare")?.addEventListener("click", () => { void this.compareAccount(); });
    root.querySelector<HTMLButtonElement>("#aa-account-rebase")?.addEventListener("click", () => { const d = this.account; if (!d?.comparison || this.frozen()) return; if (d.comparison.kind !== d.kind || d.comparison.instructorId !== d.instructorId || d.comparison.status === "revoked") { this.notice = "계정의 연결이나 분류가 바뀌었습니다. 편집을 닫고 최신 계정을 다시 선택해 주세요."; this.paint(); return; } d.revision = d.comparison.revision; d.comparison = undefined; d.requestId = crypto.randomUUID(); this.notice = "최신 버전과 대조했습니다. 현재 권한을 확인한 뒤 저장하세요."; this.paint(); });
    root.querySelector<HTMLButtonElement>("#aa-unlink")?.addEventListener("click", () => { const d = this.account; if (!d || !this.admin() || this.frozen()) return; if (!window.confirm("이 계정의 강사 연결을 해제할까요? 담당 프로그램 접근이 중지되며 다시 이용하려면 연결 신청을 승인해야 합니다. 로그인 계정과 강사 명부는 삭제하지 않습니다.")) return; void this.execute({ command: { type: "unlinkAccount", userId: d.userId, expectedRevision: d.revision }, projectId: this.projectId, requestId: crypto.randomUUID(), context: "account" }); });
  }
}

export class TeacherProgramsWorkspace extends AccessWorkspaceBase {
  private projectId = "";
  protected resetDrafts() {}
  protected dirty() { return false; }
  private useProject(projectId: string) { if (projectId !== this.projectId) { this.reset(); this.projectId = projectId; } }
  view(projectId: string) { this.useProject(projectId); return `<section id="teacher-programs-workspace" class="account-access-workspace" aria-label="내 담당 프로그램">${this.content()}</section>`; }
  mount(host: HTMLElement, projectId: string) { this.useProject(projectId); this.attach(host); }
  protected content() {
    const state = this.port.state(), project = state.entry?.projects.find(p => p.id === this.projectId), data = state.programs;
    const allowed = this.ready(state) && project?.mode === "instructor" && !!project.instructorId && data?.projectId === this.projectId && data.instructorId === project.instructorId;
    const header = `<header class="aa-heading"><div><p class="eyebrow">MY TEACHING PROGRAMS</p><h1>내 담당 프로그램</h1></div><button id="tp-refresh" type="button" ${state.busy || this.localBusy || !state.actorId || !this.projectId ? "disabled" : ""}>담당 정보 새로고침</button></header>${this.status("tp")}`;
    if (!allowed || !data) return header + this.gate("기존 강사 명부와 로그인 계정의 연결이 승인된 뒤 담당 프로그램을 이용할 수 있습니다. 연결 해제·이용 정지·명부 삭제 시에는 운영자의 재확인이 필요합니다.");
    return header + `<p class="aa-scope"><strong>${esc(data.instructorName)}</strong> 선생님의 연결된 담당 프로그램입니다. 프로그램 배정과 현재 계정 권한을 서버에서 확인합니다. 교육생 명부 전체·다른 강사의 업무 정보는 표시하지 않습니다.</p>${project.permissions.documents.read ? '<div class="aa-actions"><button type="button" data-go="기초자료 연결">공유된 담당 교육자료 보기</button></div>' : ""}${data.programs.map(program => `<article class="aa-card aa-program" data-tp-program="${esc(program.id)}"><div class="aa-heading"><h2>${esc(program.data.title)}</h2><span>${program.data.active ? "운영 프로그램" : "비활성 이력"}</span></div><dl><dt>학기</dt><dd>${program.data.academicYear}년 ${program.data.semester}학기</dd><dt>수업 편성</dt><dd>${["", "월", "화", "수", "목", "금", "토", "일"][program.data.weekday] || "요일 확인 필요"}요일 · ${esc(program.data.startTime)}–${esc(program.data.endTime)}</dd><dt>강의실</dt><dd>${esc(program.data.room || "미입력")}</dd>${program.data.scheduleMode === "specific_dates" ? `<dt>지정 날짜</dt><dd>${esc(program.data.sessionDates.join(", ") || "확인 필요")}</dd>` : ""}</dl>${project.permissions.enrollments.read ? `<div class="aa-table-scroll" tabindex="0"><table><caption>이 프로그램의 교육생 · 필요한 기본 정보</caption><thead><tr><th>기관 번호</th><th>이름</th><th>배정 상태</th></tr></thead><tbody>${program.learners.map(learner => `<tr data-tp-learner="${esc(learner.id)}"><td>${esc(learner.institutionNumber)}</td><th scope="row">${esc(learner.name)}</th><td>${learner.enrollmentStatus === "active" ? "배정" : learner.enrollmentStatus === "waitlisted" ? "대기" : "배정 종료"}${learner.status === "inactive" ? " · 명부 비활성" : ""}</td></tr>`).join("") || '<tr><td colspan="3">이 프로그램에서 확인할 수 있는 교육생이 없습니다.</td></tr>'}</tbody></table></div>` : '<p class="aa-empty">현재 계정에는 교육생 배정 목록 조회가 허용되지 않았습니다.</p>'}</article>`).join("") || '<p class="aa-empty">현재 접근할 수 있는 담당 프로그램이 없습니다. 운영자에게 프로그램 배정을 확인해 주세요.</p>'}`;
  }
  protected bind() { this.root?.querySelector<HTMLButtonElement>("#tp-refresh")?.addEventListener("click", () => { void this.port.refresh(); }); }
}
