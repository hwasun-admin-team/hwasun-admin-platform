import { IndividualPageRoles } from "./individual-page-roles";
import { findScreen, groupForPage, sidebarPageTitle } from "./administration-catalog";
import { inheritedRolePages } from "./role-page-access-model";
import type { RolePageAccessPort, RolePageAssignment, RolePagePolicy } from "./role-page-access-types";
import type { SignupKind, SignupProfile } from "./signup-profile";
import { accessCategories, type AccessAccount, type AccessAdmin, type AccessCategory, type AccessCommand, type AccessPermissions, type AccessPort, type AccessRequest, type AccessState } from "./account-access-types";
import { isApprovedVolunteer } from "./account-labels";
import { signupKindLabels } from "./signup-form-view";
import { emptyAccessPermissions, parseAccessCommand } from "./account-access-model";
import { accessPermissionPresets, buildAccessPresetPermissions, diffAccessPermissions, matchingAccessPreset, type AccessPresetInventory } from "./account-access-presets";
import type { OpsWorkspacePort } from "./operations-types";
import type { PeoplePort } from "./people-types";
import "./account-access-workspace.css";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const date = (value: string) => { const d = new Date(value); return Number.isFinite(d.getTime()) ? d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : value; };
const requestStatus: Record<AccessRequest["status"], string> = { pending: "운영자 확인 대기", approved: "연결 승인", rejected: "반려 · 정보 확인 후 재신청", cancelled: "신청 취소" };
const categoryScreens: Record<AccessCategory, readonly string[]> = {
  programs: ["EDU-03", "EDU-01"], enrollments: ["EDU-04"], learners: ["EDU-02"], instructors: ["HR-02"],
  inventory: ["OPS-03", "OPS-07"], documents: ["DOC-05", "EDU-06"],
};
const categoryNames = Object.fromEntries(accessCategories.map(category => [
  category, categoryScreens[category].map(id => sidebarPageTitle(findScreen(id)!)).join("·"),
])) as Record<AccessCategory, string>;
const actionNames = { read: "조회", write: "수정·등록", delete: "삭제·복구", receive: "재고 등록·입고 확정" };
const receivingSetting = (value: boolean | undefined) => value === false ? "개별 회수" : value === true ? "개별 허용" : "팀 기본값";
function setReceivingOverride(permissions: AccessPermissions, value: boolean | undefined) {
  if (value === undefined) delete permissions.inventory.receive;
  else permissions.inventory.receive = value;
}
const categoryGroups = ([
  ["programs", "enrollments"], ["learners"], ["instructors"], ["inventory"], ["documents"],
] as const).map(categories => ({ ...groupForPage(categoryScreens[categories[0]][0])!, categories: [...categories] as AccessCategory[] }));
const instructorCategories: readonly AccessCategory[] = ["programs", "enrollments", "documents"];
const accountNameOrder = new Intl.Collator("ko-KR", { numeric: true, sensitivity: "base" });
function accountSearchText(value: string) { return value.normalize("NFKC").trim().toLocaleLowerCase("ko-KR"); }
type Pending = { command: AccessCommand; projectId: string | null; requestId: string; context: string };
type Focus = { id: string; start: number | null; end: number | null };

/** Private drafts stay in this window. Only a verified port response is shown as saved. */
abstract class AccessWorkspaceBase {
  protected readonly canLeaveDuringRead: boolean = false;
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
    const { busy, pendingRequestId } = this.port.state();
    if (this.localBusy || (busy && (!this.canLeaveDuringRead || pendingRequestId))) { this.notice = "진행 중인 요청을 확인한 뒤 화면을 이동해 주세요."; this.paint(); return false; }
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
  protected successNotice(_context: string) { return this.port.state().message; }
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
        this.pending = null; this.localUncertain = false; this.saved(input.context); this.notice = this.successNotice(input.context);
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
  private draft: { institutionCode: string; name?: string; phone?: string; kind?: SignupKind } = { institutionCode: "" };
  private draftId = "";
  constructor(port: AccessPort, private readonly applicant: () => SignupProfile | null = () => null) { super(port); }
  protected resetDrafts() { this.draft = { institutionCode: "" }; this.draftId = ""; }
  protected dirty() { return !!this.draft.name || !!this.draft.phone || !!this.draft.kind; }
  protected saved(context: string) { if (context === "request") this.resetDrafts(); }
  view() { return `<section id="account-entry-workspace" class="account-access-workspace" aria-label="계정 연결 신청">${this.content()}</section>`; }
  mount(host: HTMLElement) { this.attach(host); }
  protected content() {
    const state = this.port.state(), entry = state.entry;
    const header = `<header class="aa-heading"><div><p class="eyebrow">ACCOUNT CONNECTION</p><h2>내 계정 · 기관 연결</h2></div><button id="ae-refresh" type="button" ${state.busy || this.localBusy || !state.actorId ? "disabled" : ""}>연결 상태 새로고침</button></header>${this.status("ae")}${this.retry("ae")}`;
    if (!this.ready(state) || !entry) return header + this.gate("이메일을 확인하고 로그인하면 기관 연결을 신청하고 승인 상태를 확인할 수 있습니다. 확인 전에는 기관 업무 자료를 표시하지 않습니다.");
    const pending = entry.requests.some(request => request.status === "pending"), activeInstructor = entry.projects.some(project => project.mode === "instructor" && !!project.instructorId);
    const projects = entry.projects.length ? `<section class="aa-card"><h3>이용 가능한 기관</h3><ul class="aa-projects">${entry.projects.map(project => `<li><strong>${esc(project.label)}</strong><span>${project.workScope === "library-inventory" ? "도서·재고관리 테스터" : isApprovedVolunteer(project, entry.requests) ? "자원봉사자 · 교육과정 조회" : project.mode === "operator" ? "전체 운영자" : project.mode === "staff" ? "분류별 업무 권한" : "강사 명부 연결 완료 · 담당 프로그램 범위"}</span>${project.mode === "instructor" ? '<button type="button" data-go="외부강사 대시보드">담당 프로그램 보기</button>' : '<button type="button" data-go="안내">업무 시작</button>'}</li>`).join("")}</ul></section>` : '<p class="aa-scope">아직 연결된 업무 계정이 없습니다. 연결 승인 전에는 플랫폼의 내부 자료를 이용할 수 없습니다.</p>';
    const profile = this.applicant(), supportsSignup = !!entry.supportsVerifiedSignups;
    const kind = profile?.kind || this.draft.kind;
    const kindField = !supportsSignup ? "" : profile
      ? `<p>가입 구분 <strong>${signupKindLabels[profile.kind]}</strong></p>`
      : `<label>신청 구분<select id="ae-kind"><option value="">기존 강사 명부 연결</option>${Object.entries(signupKindLabels).map(([id, name]) => `<option value="${id}" ${id === kind ? "selected" : ""}>${name}</option>`).join("")}</select></label>`;
    const selected = this.draft.institutionCode || (entry.institutions.length === 1 ? entry.institutions[0].code : "");
    const requestForm = `<section class="aa-card"><h3>기관 연결 신청</h3><p>신청할 기관을 선택하고 이름과 전체 전화번호를 확인하세요. 관리자가 가입 구분과 본인을 확인한 뒤 담당 업무를 승인합니다.</p>${pending ? '<p class="aa-empty">처리 중인 신청이 있습니다. 아래 신청 내역에서 승인 상태를 확인하세요.</p>' : !entry.institutions.length ? '<p class="aa-empty">현재 연결 신청을 받는 기관이 없습니다. 운영자에게 기관 연결 준비를 요청해 주세요.</p>' : activeInstructor ? '<p class="aa-empty">강사 명부에 연결되어 있습니다. 이름·전화번호가 바뀌어도 다른 명부로 자동 재연결하지 않습니다. 변경이 필요하면 운영자에게 연결 확인을 요청하세요.</p>' : !supportsSignup && profile && profile.kind !== "instructor" ? '<p class="aa-empty">기관 담당자에게 직원·자원봉사자 계정 연결을 요청해 주세요.</p>' : `<form id="ae-link-form"><fieldset ${this.frozen() ? "disabled" : ""}><legend>본인 정보 확인</legend>${kindField}<div class="aa-grid"><label>기관<select id="ae-institution" required><option value="">기관 선택</option>${entry.institutions.map(institution => `<option value="${esc(institution.code)}" ${institution.code === selected ? "selected" : ""}>${esc(institution.label)}</option>`).join("")}</select></label><label>이름<input id="ae-name" autocomplete="name" required maxlength="120" value="${esc(this.draft.name ?? profile?.name ?? "")}"></label><label>실제 전화번호<input id="ae-phone" type="tel" autocomplete="tel" required maxlength="80" value="${esc(this.draft.phone ?? profile?.phone ?? "")}" aria-describedby="ae-phone-help"></label></div><p id="ae-phone-help" class="aa-help">마스킹된 번호나 끝 네 자리만으로 연결하지 않습니다. 정보가 없거나 일치하지 않으면 운영자가 명부를 확인합니다. 교육생은 이 플랫폼의 로그인 계정을 만들지 않습니다.</p><button id="ae-submit" type="submit" class="primary">${supportsSignup ? "기관 연결 신청" : "강사 연결 신청"}</button></fieldset></form>`}</section>`;
    return header + projects + requestForm + `<section class="aa-card"><h3>내 연결 신청 내역</h3><div class="aa-table-scroll" tabindex="0"><table><caption>본인 계정의 연결 처리 상태</caption><thead><tr><th>기관·신청 정보</th><th>처리 상태</th><th>신청 시각</th><th>관리</th></tr></thead><tbody>${entry.requests.map(request => `<tr data-ae-request="${esc(request.id)}"><td>${esc(entry.institutions.find(i => i.projectId === request.projectId)?.label || entry.projects.find(p => p.id === request.projectId)?.label || "신청 기관")}<small>${request.signupKind ? signupKindLabels[request.signupKind] + " · " : ""}${esc(request.name)} · ${esc(request.phone)}</small></td><td>${requestStatus[request.status]}</td><td>${esc(date(request.createdAt))}</td><td>${request.status === "pending" ? `<button type="button" data-ae-cancel="${esc(request.id)}" ${this.frozen() ? "disabled" : ""}>신청 취소</button>` : "—"}</td></tr>`).join("") || '<tr><td colspan="4">제출한 연결 신청이 없습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  protected bind() {
    this.bindRetry("ae"); const root = this.root!;
    root.querySelector<HTMLButtonElement>("#ae-refresh")?.addEventListener("click", () => { void this.port.refresh(); });
    root.querySelector<HTMLSelectElement>("#ae-institution")?.addEventListener("change", event => { if (!this.frozen()) this.draft.institutionCode = (event.target as HTMLSelectElement).value; });
    root.querySelector<HTMLSelectElement>("#ae-kind")?.addEventListener("change", event => {
      if (!this.frozen()) this.draft.kind = (event.target as HTMLSelectElement).value as SignupKind;
    });
    for (const field of ["name", "phone"] as const) root.querySelector<HTMLInputElement>(`#ae-${field}`)?.addEventListener("input", event => { if (!this.frozen()) this.draft[field] = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLFormElement>("#ae-link-form")?.addEventListener("submit", event => {
      event.preventDefault(); if (!this.ready() || this.frozen()) return;
      const code = root.querySelector<HTMLSelectElement>("#ae-institution")!.value;
      const name = root.querySelector<HTMLInputElement>("#ae-name")!.value, phone = root.querySelector<HTMLInputElement>("#ae-phone")!.value;
      this.draft.institutionCode = code; this.draftId ||= crypto.randomUUID();
      const profile = this.applicant(), kind = profile?.kind || this.draft.kind;
      const signup = this.port.state().entry?.supportsVerifiedSignups;
      if (!signup && profile && profile.kind !== "instructor") return;
      const command: AccessCommand = signup && kind ? { type: "requestSignup", institutionCode: code, name, phone, kind } :
        { type: "requestLink", institutionCode: code, name, phone };
      void this.execute({ command, projectId: null, requestId: this.draftId, context: "request" });
    });
    root.querySelectorAll<HTMLButtonElement>("[data-ae-cancel]").forEach(button => { button.onclick = () => {
      if (this.frozen() || !this.ready()) return;
      const request = this.port.state().entry?.requests.find(row => row.id === button.dataset.aeCancel);
      if (request?.status === "pending") void this.execute({ command: { type: "cancelRequest", id: request.id, expectedRevision: request.revision }, projectId: request.projectId, requestId: crypto.randomUUID(), context: "cancel" });
    }; });
  }
}

type AccountDraft = { userId: string; name: string; kind: "staff" | "instructor"; status: "active" | "suspended"; instructorId: string | null; permissions: AccessPermissions; revision: number; initial: string; requestId: string; advancedOpen: boolean; receivingEdited?: boolean; comparison?: AccessAccount };
type InstitutionDraft = { code: string; label: string; enabled: boolean; revision: number; initial: string; requestId: string };
type AdminRequest = AccessAdmin["requests"][number];
type VerifiedRow = AdminRequest & { signupKind: SignupKind };
function isQuickSignup(row: AdminRequest): row is VerifiedRow {
  return row.signupKind === "staff" || row.signupKind === "volunteer" || row.signupKind === "instructor" && row.source === "verified_signup";
}
type SignupChoice = { fingerprint: string; preset: "" | "education" | "admin"; confirmed: boolean; reason: string };
type ReviewDraft = { revision: number; instructorId: string; confirmed: boolean; reason: string; fingerprint: string; rejectionOpen: boolean };
export type AccountAccessWorkspaceOptions = { rolePages?: RolePageAccessPort; operations?: Pick<OpsWorkspacePort, "state" | "subscribe" | "refresh">; people?: Pick<PeoplePort, "state" | "subscribe" | "refresh"> };

export class AccountAccessWorkspace extends AccessWorkspaceBase {
  private projectId = "";
  private readonly pageRoles?: IndividualPageRoles;
  private account: AccountDraft | null = null;
  private institution: InstitutionDraft | null = null;
  private reviews = new Map<string, ReviewDraft>();
  private signupChoices = new Map<string, SignupChoice>();
  private selectedRequestId = "";
  private requestSearch = "";
  private instructorSearch = "";
  private inspectedInstructorId = "";
  private accountSearch = "";
  private queueRefreshTimer: number | null = null;
  constructor(port: AccessPort, private readonly options: AccountAccessWorkspaceOptions = {}) {
    super(port);
    if (options.rolePages) this.pageRoles = new IndividualPageRoles(options.rolePages, () => {
      const actor = this.port.state().actorId;
      return this.admin() && actor ? { projectId: this.projectId, userId: actor } : null;
    }, () => this.paint());
    options.operations?.subscribe(() => this.paint());
    options.people?.subscribe(() => this.paint());
  }
  protected resetDrafts() { this.pageRoles?.reset(); this.account = null; this.institution = null; this.reviews?.clear(); this.signupChoices?.clear(); this.selectedRequestId = ""; this.requestSearch = ""; this.instructorSearch = ""; this.inspectedInstructorId = ""; this.accountSearch = ""; }
  protected dirty() { return !!this.pageRoles?.dirty || !!this.signupChoices && [...this.signupChoices.values()].some(draft => draft.confirmed || !!draft.preset || !!draft.reason) || !!this.account && this.account.initial !== this.accountSignature(this.account) || !!this.institution && this.institution.initial !== this.institutionSignature(this.institution) || !!this.reviews && [...this.reviews.values()].some(review => !!review.reason || review.confirmed); }
  protected accessChanged(state: AccessState) {
    if (state.entry && this.projectId && !state.entry.projects.some(project => project.id === this.projectId && project.canManage)) this.reset();
  }
  protected saved(context: string) {
    if (context === "account") {
      this.account = null;
      void this.options.rolePages?.refresh();
    }
    if (context.startsWith("approveSignup:") || context.startsWith("rejectSignup:")) this.signupChoices.delete(context.split(":")[2]);
    if (context === "institution") this.institution = null;
    if (context.startsWith("request:")) this.reviews.delete(context.slice(8));
  }
  protected successNotice(context: string) {
    const [action, kind] = context.split(":");
    if (!this.admin()) return super.successNotice(context);
    if (action === "approveSignup") return signupKindLabels[kind as SignupKind] + " 가입을 승인했습니다. 아래 업무 계정에서 적용된 권한을 확인할 수 있습니다.";
    if (action === "rejectSignup") return "가입 신청을 반려했습니다.";
    return super.successNotice(context);
  }
  private useProject(projectId: string) { if (projectId !== this.projectId) { this.reset(); this.projectId = projectId; } }
  private admin(): AccessAdmin | null {
    const state = this.port.state();
    return this.ready(state) && state.entry?.projects.some(project => project.id === this.projectId && project.canManage) && state.admin?.projectId === this.projectId ? state.admin : null;
  }
  view(projectId: string) { this.useProject(projectId); return `<section id="account-access-workspace" class="account-access-workspace" aria-label="계정 및 분류별 권한">${this.content()}</section>`; }
  mount(host: HTMLElement, projectId: string) {
    this.useProject(projectId); this.attach(host);
    if (this.queueRefreshTimer === null) this.queueRefreshTimer = window.setInterval(() => {
      if (!this.mounted) { this.stopQueueRefresh(); return; }
      const state = this.port.state();
      if (document.visibilityState !== "visible" || !this.projectId || !state.actorId ||
        ["denied", "disconnected"].includes(state.phase) || this.frozen() || this.dirty() ||
        this.root?.contains(document.activeElement) && document.activeElement?.matches("input, select, textarea")) return;
      void this.port.refresh();
    }, 60_000);
  }
  leave() {
    if (this.pageRoles?.saving) return false;
    if (!super.leave()) return false;
    this.stopQueueRefresh(); return true;
  }
  private stopQueueRefresh() {
    if (this.queueRefreshTimer !== null) window.clearInterval(this.queueRefreshTimer);
    this.queueRefreshTimer = null;
  }
  private accountSignature(value: AccountDraft) { return JSON.stringify([value.userId, value.name, value.kind, value.status, value.instructorId, value.permissions]); }
  private institutionSignature(value: InstitutionDraft) { return JSON.stringify([value.code, value.label, value.enabled]); }
  private review(request: AccessAdmin["requests"][number]) {
    let draft = this.reviews.get(request.id);
    const admin = this.admin();
    const fingerprint = JSON.stringify([request.revision, request.name, request.phone, [...request.candidateIds].sort().map(id => { const person = admin?.instructors.find(row => row.id === id); return [id, person?.revision, person?.name, person?.phone]; })]);
    if (!draft || draft.fingerprint !== fingerprint || draft.instructorId && !request.candidateIds.includes(draft.instructorId)) {
      draft = { revision: request.revision, instructorId: request.candidateIds.length === 1 ? request.candidateIds[0] : "", confirmed: false, reason: draft?.reason || "", fingerprint, rejectionOpen: draft?.rejectionOpen || false }; this.reviews.set(request.id, draft);
    }
    return draft;
  }
  protected content() {
    const state = this.port.state(), admin = this.admin();
    const notice = !admin && (state.phase === "unavailable" || state.phase === "denied")
      ? `<p id="aa-notice" class="aa-notice" role="status" aria-live="polite">${esc(state.message)}</p>`
      : this.status("aa");
    const header = `<header class="aa-heading aa-account-header"><div><h2>계정 및 권한</h2><p>업무 권한은 자료 조회·수정·삭제 범위, 페이지 역할은 열 수 있는 메뉴를 정합니다.</p></div><button id="aa-refresh" type="button" ${state.busy || this.localBusy || !this.projectId ? "disabled" : ""}>권한 정보 새로고침</button></header>${notice}${this.retry("aa")}`;
    if (!admin) return header + this.gate("선택한 기관의 전체 관리자가 확인된 뒤 계정 연결과 권한을 관리할 수 있습니다. 조회를 확인하지 못한 목록은 표시하지 않습니다.");
    const shortcuts = `<nav class="aa-account-jumps" aria-label="사람별 권한 배분 빠른 이동">
      <button type="button" data-aa-jump="aa-account-list">업무 계정</button>
      <button type="button" data-aa-jump="aa-verified-queue">가입 승인 대기</button>
      <button type="button" data-aa-jump="aa-instructor-review">강사 연결 신청</button>
      <button type="button" data-aa-jump="aa-institution-settings">기관 연결 설정</button>
    </nav>`;
    return header + shortcuts + this.accountForm(admin) + this.accountList(admin) + this.verifiedQueue(admin) + this.requestCards(admin) +
      this.institutionForm(admin) + '<div class="aa-actions"><button type="button" data-go="기관·조직">기관·조직과 강사·프로그램 연결 현황</button></div>';
  }
  private signupReview(admin: AccessAdmin, row: VerifiedRow) {
    const candidate = row.signupKind === "instructor" && row.candidateIds.length === 1
      ? admin.instructors.find(person => person.id === row.candidateIds[0]) : undefined;
    const fingerprint = JSON.stringify([admin.projectId, row.userId, row.signupKind, row.revision, row.name, row.phone, row.email,
      admin.accounts.find(account => account.userId === row.userId)?.revision, row.candidateIds, candidate?.revision, candidate?.name, candidate?.phone]);
    let draft = this.signupChoices.get(row.id);
    if (!draft || draft.fingerprint !== fingerprint) {
      draft = { fingerprint, preset: "", confirmed: false, reason: "" };
      this.signupChoices.set(row.id, draft);
    }
    return { draft, candidate };
  }
  private signupCard(admin: AccessAdmin, row: VerifiedRow) {
    const { draft, candidate } = this.signupReview(admin, row);
    const id = esc(row.id), disabled = this.frozen();
    let options = "", ready = false;
    if (row.signupKind === "staff") {
      options = '<fieldset class="aa-signup-presets"><legend>승인할 팀 권한</legend>' +
        accessPermissionPresets.filter(preset => preset.kind === "staff").map(preset =>
          `<label><input type="radio" id="aa-signup-${id}-${preset.id}" name="aa-signup-team-${id}" data-aa-signup-preset="${id}" value="${preset.id}" aria-label="${esc(preset.label)}" ${draft.preset === preset.id ? "checked" : ""} ${disabled ? "disabled" : ""}><span><strong>${esc(preset.label)}</strong><small>${esc((admin.inventoryReceiveDefaults ? preset.receiving : undefined)?.summary ?? preset.summary)}${preset.id === "education" ? " · 강사·교육자료 열람" : ""}</small></span></label>`
        ).join("") + "</fieldset>";
      if (admin.inventoryReceiveDefaults) options += '<p class="aa-help">재고 등록·입고 확정은 소속이 확인된 활성 직원에게 적용됩니다.</p>';
      ready = !!draft.preset;
    } else if (row.signupKind === "instructor") {
      if (candidate) {
        options = `<p class="aa-signup-match"><strong>일치한 강사 명부</strong> ${esc(candidate.name)} · ${esc(candidate.phone)}</p>
          <label class="aa-check"><input type="checkbox" id="aa-signup-identity-${id}" data-aa-signup-confirm="${id}" ${draft.confirmed ? "checked" : ""} ${disabled ? "disabled" : ""}>신청자와 강사 명부의 이름·전화번호 확인</label>`;
        ready = draft.confirmed;
      } else {
        options = `<p class="aa-signup-blocked">${row.candidateIds.length ? "이름·전화번호가 일치하는 강사가 여러 명입니다." : "이름·전화번호가 일치하는 활성 강사가 없습니다."} 강사 명부를 확인한 뒤 새로고침하세요.</p>`;
      }
      options += "<small>승인 범위 · 연결된 담당 프로그램과 수강 명단, 공유된 교육자료 열람</small>";
    } else {
      options = "<p>승인 범위 · 교육과정과 시간표 열람</p>";
      ready = true;
    }
    const action = row.signupKind === "staff" ? "직원 승인" : row.signupKind === "instructor" ? "강사 연결 승인" : "교육과정 조회만 승인";
    return `<article class="aa-signup-row" data-aa-verified-row="${id}">
      <div class="aa-signup-person"><h3>${esc(row.name)} <span>${signupKindLabels[row.signupKind]}</span></h3>
      <p>${esc(row.email)}<br>${esc(row.phone)}</p><small>접수 ${esc(date(row.createdAt))}</small></div>
      <div class="aa-signup-policy">${options}</div>
      <div class="aa-signup-actions"><button type="button" class="primary" data-aa-signup-approve="${id}" ${ready && !disabled ? "" : "disabled"}>${action}</button>
      <details ${draft.reason ? "open" : ""}><summary>반려</summary><form data-aa-signup-reject="${id}"><label>반려 사유<textarea id="aa-signup-reason-${id}" data-aa-signup-reason="${id}" rows="2" required maxlength="1000" ${disabled ? "disabled" : ""}>${esc(draft.reason)}</textarea></label><button type="submit" class="danger" ${disabled ? "disabled" : ""}>가입 신청 반려</button></form></details></div></article>`;
  }
  private verifiedQueue(admin: AccessAdmin) {
    const rows = admin.requests.filter(isQuickSignup).filter(row => row.status === "pending" && row.projectId === admin.projectId);
    const title = '<h2 id="aa-verified-title">인증 완료 · 가입 승인 대기</h2>';
    if (!admin.supportsVerifiedSignups) return `<section class="aa-card" id="aa-verified-queue" tabindex="-1" aria-labelledby="aa-verified-title">${title}<p class="aa-empty">이 기관의 인증 가입 목록을 확인할 수 없습니다. 권한 정보 새로고침으로 다시 확인하세요.</p></section>`;
    const pendingIds = new Set(rows.map(row => row.id));
    for (const id of this.signupChoices.keys()) if (!pendingIds.has(id)) this.signupChoices.delete(id);
    const manual = admin.requests.filter(row => row.projectId === admin.projectId && row.status === "pending" && !isQuickSignup(row)).length;
    return `<section class="aa-card" id="aa-verified-queue" tabindex="-1" aria-labelledby="aa-verified-title"><div class="aa-heading">${title}<strong class="aa-count">${rows.length + manual}명</strong></div>
      ${rows.length ? rows.map(row => this.signupCard(admin, row)).join("") : manual ? "" : '<p class="aa-empty">현재 가입 승인 대기 중인 계정이 없습니다.</p>'}
      ${manual ? `<a href="#aa-instructor-review">별도 강사 명부 연결 신청 ${manual}건 확인</a>` : ""}</section>`;
  }
  private institutionForm(admin: AccessAdmin) {
    if (!this.institution) {
      const data = admin.institution || { code: "", label: this.port.state().entry?.projects.find(p => p.id === this.projectId)?.label || "", enabled: false, revision: 0 };
      this.institution = { ...data, initial: "", requestId: crypto.randomUUID() }; this.institution.initial = this.institutionSignature(this.institution);
    }
    const d = this.institution;
    return `<details class="aa-card" id="aa-institution-settings" tabindex="-1" ${!admin.institution ? "open" : ""}><summary>기관 연결 신청 설정</summary><form id="aa-institution-form"><fieldset ${this.frozen() ? "disabled" : ""}><legend>새 계정이 선택할 기관 정보</legend><div class="aa-grid"><label>기관 연결 코드<input id="aa-code" required maxlength="40" value="${esc(d.code)}" autocomplete="off" spellcheck="false"></label><label>기관 표시 이름<input id="aa-label" required maxlength="160" value="${esc(d.label)}"></label><label class="aa-check"><input id="aa-enabled" type="checkbox" ${d.enabled ? "checked" : ""}>이 기관의 연결 신청 받기</label></div><p class="aa-help">연결 코드는 기관을 찾는 표시이며 업무 권한은 승인 후 적용됩니다.</p><div class="aa-actions"><button id="aa-institution-save" type="submit" class="primary">기관 설정 저장</button><button id="aa-institution-reload" type="button">저장된 기관 설정 다시 읽기</button></div></fieldset></form></details>`;
  }
  private requestCards(admin: AccessAdmin) {
    const pending = admin.requests.filter(request => request.status === "pending" && !isQuickSignup(request));
    const search = this.requestSearch.trim().toLocaleLowerCase("ko-KR");
    const requests = pending.filter(request => [request.name, request.phone, request.email].join(" ").toLocaleLowerCase("ko-KR").includes(search));
    if (!requests.some(request => request.id === this.selectedRequestId)) this.selectedRequestId = requests[0]?.id || "";
    const selected = requests.find(request => request.id === this.selectedRequestId);
    return `<section class="aa-card aa-review-workroom" id="aa-instructor-review" tabindex="-1"><div class="aa-heading"><h2>강사 연결 신청 확인 <span class="aa-count">${pending.length}건</span></h2></div>${pending.length ? `<p>서버가 대조한 한 명의 후보와 신청자의 본인 여부를 확인한 뒤 승인하세요.</p><label class="aa-search-label">연결 신청 검색<input id="aa-request-search" type="search" value="${esc(this.requestSearch)}" placeholder="이름·전화번호·이메일"></label><div class="aa-review-layout"><aside class="aa-request-picker" aria-label="확인할 연결 신청"><p class="aa-help">검색 결과 ${requests.length}건</p>${requests.map(request => `<button type="button" class="aa-request-choice" data-aa-open-request="${esc(request.id)}" aria-pressed="${request.id === selected?.id}" ${this.frozen() ? "disabled" : ""}><strong>${esc(request.name)}</strong><span>${esc(request.phone)}</span><small>${esc(date(request.createdAt))}</small></button>`).join("") || '<p class="aa-empty">검색 조건에 맞는 신청이 없습니다.</p>'}</aside><div class="aa-request-detail-area">${selected ? this.requestDetail(admin, selected) : '<p class="aa-empty">왼쪽에서 확인할 신청을 선택하세요.</p>'}</div></div>` : '<p class="aa-empty">확인 대기 중인 강사 연결 신청이 없습니다.</p>'}</section>`;
  }
  private requestDetail(admin: AccessAdmin, request: AccessAdmin["requests"][number]) {
    const draft = this.review(request), candidates = admin.instructors.filter(person => request.candidateIds.includes(person.id));
    const candidate = candidates.length === 1 && request.candidateIds.length === 1 ? candidates[0] : undefined;
    return `<article class="aa-request" data-aa-request="${esc(request.id)}"><div class="aa-heading"><h3 id="aa-request-detail" tabindex="-1">${esc(request.name)} · 연결 신청 확인</h3><button type="button" data-aa-directory-refresh ${this.port.state().busy || this.localBusy ? "disabled" : ""}>명부·프로그램 다시 확인</button></div><small>신청 ${esc(date(request.createdAt))} · 확인 버전 ${request.revision}</small><div class="aa-identity-comparison"><section class="aa-identity-card"><h4>신청한 계정</h4><dl><dt>이름</dt><dd>${esc(request.name)}</dd><dt>실제 전화번호</dt><dd>${esc(request.phone)}</dd><dt>로그인 이메일</dt><dd>${esc(request.email)}</dd></dl></section>${candidate ? this.instructorDetail(admin, candidate.id) : `<section class="aa-identity-card aa-match-blocked"><h4>명부 대조 결과</h4><p>${candidates.length ? `같은 정보의 활성 강사가 ${candidates.length}명입니다. 정확한 한 사람을 구분하기 전에는 승인할 수 없습니다.` : '정확히 일치하는 활성 강사 정보가 없습니다.'}</p><p>아래 명부 조회에서 저장된 정보를 확인하고, 필요한 보완 내용을 이 화면에서 신청자에게 반려할 수 있습니다.</p></section>`}</div><fieldset ${this.frozen() ? "disabled" : ""}><legend>연결 승인 범위</legend><div class="aa-scope"><strong>강사 기본 권한</strong><p>${esc(accessPermissionPresets.find(preset => preset.id === "instructor")!.summary)}. 교육생 전체 명부·구매·예산 권한은 포함하지 않습니다.</p></div>${candidate ? `<label>서버가 대조한 강사<select id="aa-candidate-${esc(request.id)}" data-aa-candidate="${esc(request.id)}"><option value="${esc(candidate.id)}">${esc(candidate.name)} · ${esc(candidate.phone)}</option></select></label><label class="aa-check"><input id="aa-confirm-${esc(request.id)}" type="checkbox" data-aa-confirm="${esc(request.id)}" ${draft.confirmed ? "checked" : ""}>이름·실제 전화번호와 신청자의 본인 여부를 확인했습니다.</label>` : '<p class="aa-help">명부 조회에서 다른 강사를 선택해도 서버의 일치 후보를 변경하거나 승인하지 않습니다.</p>'}<div class="aa-actions"><button type="button" class="primary" data-aa-approve="${esc(request.id)}" ${!candidate || !draft.confirmed ? "disabled" : ""}>명부 연결 승인</button></div></fieldset>${this.instructorFinder(admin, candidate?.id)}<details class="aa-rejection" data-aa-rejection="${esc(request.id)}" ${draft.rejectionOpen ? "open" : ""}><summary>정보 보완 요청·반려</summary><fieldset ${this.frozen() ? "disabled" : ""}><legend>신청자가 수정할 내용</legend><label>반려 사유<textarea id="aa-reason-${esc(request.id)}" data-aa-reason="${esc(request.id)}" rows="2" maxlength="1000">${esc(draft.reason)}</textarea></label><button type="button" data-aa-reject="${esc(request.id)}">보완 요청·반려</button></fieldset></details></article>`;
  }
  private instructorDetail(admin: AccessAdmin, instructorId: string) {
    const instructor = admin.instructors.find(person => person.id === instructorId);
    if (!instructor) return '<p class="aa-empty">현재 확인할 수 있는 강사 명부가 아닙니다.</p>';
    const people = this.options.people?.state(), operations = this.options.operations?.state();
    const ready = people?.phase === "ready" && operations?.phase === "ready" && people.snapshot?.projectId === this.projectId && operations.snapshot?.projectId === this.projectId;
    const programs = ready ? operations.snapshot!.programs.filter(program => people.snapshot!.assignments.some(assignment => assignment.instructorId === instructorId && assignment.programId === program.id)) : [];
    const programContent = ready ? `<ul class="aa-linked-programs">${programs.map(program => `<li data-aa-program="${esc(program.id)}"><strong>${esc(program.data.title)}</strong><span>${program.data.academicYear}년 ${program.data.semester}학기 · ${esc(program.data.startTime)}–${esc(program.data.endTime)}</span><small>${program.data.active ? "활성 담당 프로그램" : "비활성 · 현재 접근 대상 아님"}</small></li>`).join("") || '<li>명부 ID로 연결된 담당 프로그램이 없습니다. 연결 승인 후에도 프로그램 배정이 필요합니다.</li>'}</ul>` : `<p class="aa-empty">${people?.phase === "loading" || operations?.phase === "loading" ? "담당 프로그램 연결 정보를 불러오고 있습니다." : "담당 프로그램 연결 정보를 확인하지 못했습니다. 확인되지 않은 배정은 표시하지 않습니다."}</p>`;
    return `<section class="aa-identity-card" data-aa-instructor-detail="${esc(instructorId)}"><h4>저장된 강사 명부</h4><dl><dt>이름</dt><dd>${esc(instructor.name)}</dd><dt>실제 전화번호</dt><dd>${esc(instructor.phone || "미입력")}</dd><dt>명부 버전</dt><dd>${instructor.revision}</dd></dl><h4>연결된 담당 프로그램</h4>${programContent}</section>`;
  }
  private instructorFinder(admin: AccessAdmin, comparedId?: string) {
    const search = this.instructorSearch.trim().toLocaleLowerCase("ko-KR");
    const instructors = admin.instructors.filter(person => [person.name, person.phone].join(" ").toLocaleLowerCase("ko-KR").includes(search));
    const inspected = admin.instructors.find(person => person.id === this.inspectedInstructorId);
    return `<details class="aa-directory-finder" ${!comparedId || this.instructorSearch || inspected ? "open" : ""}><summary>이 화면에서 강사 명부 조회</summary><label>강사 명부 검색<input id="aa-instructor-search" type="search" value="${esc(this.instructorSearch)}" placeholder="이름·실제 전화번호"></label><p class="aa-help">현재 기관의 저장된 강사 ${instructors.length}명 · 정보를 조회한 뒤 신청의 대조 결과를 확인하세요.</p><div class="aa-directory-options">${instructors.map(person => `<button type="button" data-aa-inspect="${esc(person.id)}" aria-pressed="${person.id === this.inspectedInstructorId}" ${this.frozen() ? "disabled" : ""}><strong>${esc(person.name)}</strong><span>${esc(person.phone || "미입력")}</span></button>`).join("") || '<p class="aa-empty">검색 조건에 맞는 강사가 없습니다.</p>'}</div>${inspected && inspected.id !== comparedId ? this.instructorDetail(admin, inspected.id) : inspected ? '<p class="aa-help">선택한 강사의 정보는 위 명부 대조 영역에 표시되어 있습니다.</p>' : ""}</details>`;
  }
  private receivingPermission(draft: AccountDraft, inventoryAccess: AccessPresetInventory, account?: AccessAccount) {
    const value = draft.permissions.inventory.receive;
    if (account?.inventoryReceiveDefault !== undefined) {
      if (!account.inventoryReceiveDefault && value === undefined) return "";
      return `<label for="aa-permission-inventory-receive">${actionNames.receive}
        <select id="aa-permission-inventory-receive" data-aa-inventory-receive-setting aria-describedby="aa-inventory-receive-help" ${draft.status !== "active" || !account.inventoryReceiveEligible ? "disabled" : ""}>
          <option value="default" ${value === undefined ? "selected" : ""}>팀 기본값 따르기</option>
          <option value="deny" ${value === false ? "selected" : ""}>개별 회수</option>
          ${account.permissions.inventory.receive === true ? `<option value="allow" ${value ? "selected" : ""}>개별 허용</option>` : ""}
        </select>
      </label><p class="aa-help" id="aa-inventory-receive-help">승인된 활성 교육팀·행정팀 직원은 팀 기본값으로 증빙을 검수하고 입고를 확정할 수 있습니다.</p>`;
    }
    return inventoryAccess === "receive" || value === true ? `<label class="aa-check"><input id="aa-permission-inventory-receive" type="checkbox" data-aa-inventory-receive ${value ? "checked" : ""}>${actionNames.receive}</label><p class="aa-help">영수증 스캔, 증빙 검수와 입고 확정을 허용합니다.</p>` : "";
  }
  private permissions(draft: AccountDraft, inventoryAccess: AccessPresetInventory, account?: AccessAccount) {
    const teacher = draft.kind === "instructor";
    const help: Partial<Record<AccessCategory, string>> = {
      programs: "교육과정과 시간표의 프로그램 자료에 함께 적용됩니다.",
      enrollments: teacher ? "담당 프로그램 조회도 필요합니다." : "교육과정과 교육생 조회가 함께 필요합니다.",
      inventory: "물품관리 조회·수정은 물품 대장과 도서대장에 함께 적용됩니다. 교육생에게 물품을 배부하거나 도서를 대여하려면 교육생 조회 권한도 필요합니다.",
      documents: teacher ? "담당 프로그램에 공유된 자료를 조회합니다." : "기초자료와 교육일지 등 허용된 자료의 조회 범위입니다.",
    };
    return `<fieldset class="aa-permission-fieldset"><legend>업무 자료 권한</legend><p class="aa-help">${teacher ? "연결된 담당 프로그램과 공유 자료를 조회할 수 있습니다." : "페이지 역할에서 메뉴를 열 수 있게 한 뒤 자료별 조회·수정·삭제 범위를 지정합니다."}</p>${categoryGroups.map(group => {
      const readable = group.categories.filter(category => !teacher || instructorCategories.includes(category));
      const checked = readable.length > 0 && readable.every(category => draft.permissions[category].read), partial = !checked && readable.some(category => draft.permissions[category].read);
      const groupControl = readable.length > 1 ? `<label class="aa-check"><input id="aa-group-read-${esc(group.key)}" type="checkbox" data-aa-group-read="${esc(group.label)}" data-aa-indeterminate="${partial}" aria-label="${esc(group.label)} 하위 메뉴 조회 일괄 선택" ${checked ? "checked" : ""}>하위 업무 조회</label>` : "";
      return `<div class="aa-permission-group"><div class="aa-heading"><h3>${esc(group.label)}</h3>${groupControl}</div><div class="aa-table-scroll"><table class="aa-permissions" aria-label="${esc(group.label)} 업무 자료 권한"><thead><tr><th scope="col">업무</th><th scope="col">조회</th><th scope="col">수정·등록</th><th scope="col">삭제·복구</th></tr></thead><tbody>${group.categories.map(category => `<tr><th scope="row">${esc(categoryNames[category])}${help[category] ? `<small>${help[category]}</small>` : ""}</th>${(["read", "write", "delete"] as const).map(action => {
        const supported = teacher ? action === "read" && instructorCategories.includes(category) : action === "read" || action === "write" && category !== "documents" || action === "delete" && ["learners", "instructors"].includes(category);
        return `<td><label class="aa-permission-check" ${supported ? "" : 'title="지원 범위 아님"'}><input id="aa-permission-${category}-${action}" type="checkbox" data-aa-permission="${category}.${action}" aria-label="${esc(categoryNames[category])} ${action === "read" ? "조회" : action === "write" ? "수정·등록" : "삭제·복구"}" ${draft.permissions[category][action] ? "checked" : ""} ${!supported ? "disabled" : ""}></label></td>`;
      }).join("")}</tr>`).join("")}</tbody></table></div>${group.categories.includes("inventory") ? this.receivingPermission(draft, inventoryAccess, account) : ""}</div>`;
    }).join("")}<p class="aa-help">이 표는 현재 공동 저장에 연결된 업무의 권한입니다. 예산·회계, 전자결재 등 아직 연결하지 않은 화면의 개별 권한은 준비 중입니다.</p></fieldset>`;
  }
  private presetPreview(draft: AccountDraft, inventoryAccess: AccessPresetInventory) {
    let matched: ReturnType<typeof matchingAccessPreset> = null;
    try { matched = matchingAccessPreset(draft.permissions, draft.kind, inventoryAccess); } catch { /* The save validator explains an invalid custom combination. */ }
    const options = accessPermissionPresets.filter(preset => preset.kind === draft.kind);
    return `<section id="aa-preset-preview" class="aa-preset-section" aria-labelledby="aa-preset-title">
      <h3 id="aa-preset-title">기본 업무 권한 선택</h3>
      <p class="aa-help">선택한 권한은 초안에 적용됩니다. 세부 권한을 확인한 뒤 저장하세요.</p>
      <div class="aa-preset-grid">${options.map(preset => {
        const receipt = inventoryAccess === "receive" || inventoryAccess === "team-default" ? preset.receiving : undefined;
        const unconfirmed = inventoryAccess === "none" && preset.id === "admin";
        const summary = unconfirmed ? "강사·교육자료 열람" : receipt?.summary ?? preset.summary;
        const note = unconfirmed ? "재고 등록은 같은 기관의 승인·활성 상태와 소속을 확인한 뒤 설정할 수 있습니다." : receipt?.scopeNote ?? preset.scopeNote;
        return `<div class="aa-preset-option">
        <button type="button" id="aa-preset-${preset.id}" data-aa-preset="${preset.id}"
          aria-label="${esc(preset.label)} 기본 권한 적용" aria-describedby="aa-preset-note-${preset.id}"
          aria-pressed="${matched?.id === preset.id}" ${this.frozen() ? "disabled" : ""}>
          <strong>${esc(preset.label)}</strong><span>${esc(summary)}</span>
        </button>
        <small id="aa-preset-note-${preset.id}">${esc(note)}</small>
      </div>`;
      }).join("")}</div>
    </section>`;
  }
  private permissionSummary(draft: AccountDraft, inventoryAccess: AccessPresetInventory, original?: AccessAccount) {
    let changes: ReturnType<typeof diffAccessPermissions> = [], matched: ReturnType<typeof matchingAccessPreset> = null;
    try { changes = diffAccessPermissions(original?.permissions || emptyAccessPermissions(), draft.permissions, draft.kind); matched = matchingAccessPreset(draft.permissions, draft.kind, inventoryAccess); }
    catch { return '<section id="aa-permission-summary" class="aa-comparison"><h3>저장할 권한 확인</h3><p>현재 권한 조합을 확인해 주세요. 수강배정 조회에는 필요한 교육과정·교육생 조회가 함께 선택되어야 합니다.</p></section>'; }
    const modern = original?.inventoryReceiveDefault !== undefined;
    const override = draft.permissions.inventory.receive;
    const receiving = override !== undefined || original?.inventoryReceiveDefault
      ? `<li><strong>물품관리</strong><span>${actionNames.receive}${modern ? ` · ${receivingSetting(override)}` : ""}${draft.status === "suspended" ? " · 이용 정지" : ""}</span></li>` : "";
    const summary = accessCategories.map(category => {
      const actions = (["read", "write", "delete"] as const).filter(action => draft.permissions[category][action]).map(action => actionNames[action]);
      return actions.length ? `<li><strong>${esc(categoryNames[category])}</strong><span>${actions.join(" · ")}</span></li>` : "";
    }).join("") + receiving;
    const preview = changes.map(change => {
      if (change.action === "receive" && modern) {
        const style = change.after === false ? "aa-removed" : "aa-added";
        return `<span class="${style}">${actionNames.receive} · ${receivingSetting(change.before)} → ${receivingSetting(change.after)}</span>`;
      }
      const name = change.action === "receive" ? "물품관리" : categoryNames[change.category];
      return `<span class="${change.after ? "aa-added" : "aa-removed"}">${change.after ? "+" : "−"} ${esc(name)} ${actionNames[change.action]}</span>`;
    }).join("");
    return `<section id="aa-permission-summary" class="aa-permission-summary" aria-label="저장 전 권한 요약"><div class="aa-heading"><h3>저장할 권한 확인</h3><strong>${esc(matched ? `${matched.label} 기본` : "사용자 지정")}</strong></div><ul>${summary || '<li>허용된 업무 없음</li>'}</ul>${draft.kind === "instructor" ? '<p class="aa-help">연결된 담당 프로그램과 허용된 교육자료에 적용됩니다.</p>' : ""}<p>${changes.length ? `저장하면 권한 ${changes.length}개가 변경됩니다.` : original ? "저장된 권한과 같습니다." : "선택된 업무 권한이 없습니다."}</p>${preview ? `<div class="aa-change-list" aria-label="저장값과 달라진 권한">${preview}</div>` : ""}</section>`;
  }
  private presetInventoryAccess(admin: AccessAdmin, account?: AccessAccount): AccessPresetInventory {
    if (account?.inventoryReceiveDefault === true) return "team-default";
    return account?.inventoryReceiveEligible ? "receive" : admin.inventoryReceiveDefaults ? "none" : "legacy";
  }
  private accountForm(admin: AccessAdmin) {
    const d = this.account;
    if (!d) return "";
    const original = admin.accounts.find(account => account.userId === d.userId), linked = admin.instructors.find(person => person.id === d.instructorId);
    const current = original?.revision === d.revision ? original : undefined;
    const inventoryAccess = this.presetInventoryAccess(admin, d.status === "active" ? current : undefined);
    const kind = d.kind === "instructor" ? "기존 명부에 연결된 강사" : this.approvedSignupKinds(admin).get(d.userId) === "volunteer" ? "자원봉사자" : "부분 권한 직원";
    const linkedInstructor = d.kind === "instructor" ? `<p class="aa-scope">연결 강사 · ${esc(linked?.name || "기존 연결 명부")}. 명부 연결을 변경하려면 신청을 승인하세요.${original?.status === "revoked" ? " 연결이 해제된 계정은 재승인이 필요합니다." : ""}</p>` : "";
    return `<section class="aa-card aa-editor">
      <h2>${d.revision ? "업무 계정 권한 수정" : "새 부분 업무 계정 등록"}</h2>
      <form id="aa-account-form"><fieldset ${this.frozen() ? "disabled" : ""}><legend>계정과 연결 상태</legend>
        <div class="aa-grid">
          <label>계정 연결번호<input id="aa-user-id" required value="${esc(d.userId)}" ${d.revision ? "readonly" : ""} autocomplete="off" spellcheck="false"></label>
          <label>업무 이름<input id="aa-account-name" required maxlength="120" value="${esc(d.name)}"></label>
          <label>계정 분류<input id="aa-account-kind" readonly value="${kind}"></label>
          <label>계정 상태<select id="aa-account-status">
            <option value="active" ${d.status === "active" ? "selected" : ""} ${d.kind === "instructor" && original?.status === "revoked" ? "disabled" : ""}>활성</option>
            <option value="suspended" ${d.status === "suspended" ? "selected" : ""}>이용 정지</option>
          </select></label>
        </div>
        ${d.revision ? "" : '<p class="aa-help">새 직원이 가입·로그인한 뒤 본인의 내 계정에서 계정 연결번호를 확인할 수 있습니다.</p>'}
        ${linkedInstructor}${this.presetPreview(d, inventoryAccess)}
        <details id="aa-advanced-permissions" class="aa-advanced-permissions" ${d.advancedOpen ? "open" : ""}>
          <summary>세부 권한 직접 조정</summary>${this.permissions(d, inventoryAccess, current)}
        </details>
        ${this.permissionSummary(d, inventoryAccess, original)}
        <div class="aa-actions aa-save-actions">
          <button id="aa-account-save" type="submit" class="primary">계정 권한 저장</button>
          <button id="aa-account-close" type="button">편집 닫기</button>
          ${d.revision && d.kind === "instructor" ? '<button id="aa-unlink" type="button" class="danger">강사 계정 연결 해제</button>' : ""}
        </div>
      </fieldset>
      ${this.port.state().mutationOutcome === "conflict" ? '<button id="aa-account-compare" type="button">최신 권한과 대조</button>' : ""}
      ${d.comparison ? `<aside class="aa-comparison"><p>다른 관리자의 최신 저장 버전 ${d.comparison.revision}을 확인했습니다. 현재 입력은 유지했습니다. 필요한 권한을 다시 대조한 뒤 저장하세요.</p><p>최신 계정 상태 · ${d.comparison.status === "active" ? "활성" : d.comparison.status === "revoked" ? "연결 해제" : "이용 정지"}</p><button id="aa-account-rebase" type="button">최신 버전으로 현재 입력 대조 완료</button></aside>` : ""}
      </form>
    </section>`;
  }
  private approvedSignupKinds(admin: AccessAdmin) {
    const signupKinds = new Map<string, SignupKind>();
    for (const row of admin.requests.filter(row => row.status === "approved").sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
      signupKinds.set(row.userId, row.signupKind ?? "instructor");
    }
    return signupKinds;
  }
  private inventoryLedgerStatus(account: AccessAccount, assignment?: RolePageAssignment, policy?: RolePagePolicy): string {
    const page = "operations-inventory";
    const { read, write, receive } = account.permissions.inventory;
    if (account.kind !== "staff" || account.status !== "active" || !assignment || assignment.accountRevision !== account.revision ||
        !policy) return "";
    if (policy.blockedPages.includes(page)) {
      return receive ? "재고 등록·입고 확정 권한 저장됨 · 물품관리 메뉴 제한" : "";
    }
    if (receive && !write) return `물품관리 · ${actionNames.receive}${read ? " · 원장 조회" : ""}`;
    if (!receive && !inheritedRolePages(assignment, policy).has(page) && !assignment.extraPages.includes(page)) return "";
    if (!read) return "물품관리 메뉴 허용 설정 · 원장 조회 미허용. 권한 수정에서 물품관리 조회를 설정할 수 있습니다.";
    return write ? "물품관리 원장 · 조회 및 수정·등록" : "물품관리 원장 · 조회만";
  }
  private inventoryReceivingStatus(account: AccessAccount): string {
    if (account.inventoryReceiveDefault === undefined || account.kind !== "staff") return "";
    const override = account.permissions.inventory.receive;
    if (override === undefined && !account.inventoryReceiveDefault) return "";
    const limited = account.inventoryReceiveEffective === false && override !== false ? " · 현재 이용 제한" : "";
    return `${actionNames.receive} · ${receivingSetting(override)}${limited}`;
  }
  private accountList(admin: AccessAdmin) {
    const signupKinds = this.approvedSignupKinds(admin);
    const snap = this.pageRoles?.snapshot() ?? null;
    const pageAssignments = new Map(snap?.assignments?.map(row => [row.userId, row]));
    const pagePolicies = new Map(snap?.roles?.map(policy => [policy.role, policy]));
    const terms = accountSearchText(this.accountSearch).split(/\s+/u).filter(Boolean);
    const accounts = admin.accounts.map(account => ({
      account,
      kind: account.kind === "instructor" ? "강사" : signupKinds.get(account.userId) === "volunteer" ? "자원봉사자" : "직원",
    })).filter(({ account, kind }) => {
      const searchable = accountSearchText([account.name, account.email, kind].join(" "));
      return terms.every(term => searchable.includes(term));
    }).sort((a, b) => accountNameOrder.compare(a.account.name, b.account.name) || a.account.userId.localeCompare(b.account.userId));
    const rows = accounts.map(({ account, kind }) => {
      const assignment = pageAssignments.get(account.userId);
      const policy = assignment ? pagePolicies.get(assignment.role) : undefined;
      const receivingStatus = this.inventoryReceivingStatus(account);
      const inventoryStatus = receivingStatus || this.inventoryLedgerStatus(account, assignment, policy);
      const allowed = accessCategories.flatMap(category => {
        const { read, write, delete: canDelete } = account.permissions[category];
        if (category === "inventory" && inventoryStatus && !receivingStatus) return [];
        const actions = read ? [write ? "수정" : "조회"] : [];
        if (canDelete) actions.push("삭제");
        const labels = actions.length ? [[categoryNames[category], ...actions].join(" · ")] : [];
        if (category === "inventory" && !receivingStatus && account.permissions.inventory.receive) labels.push(`물품관리 · ${actionNames.receive}`);
        return labels.map(esc);
      }).join("<br>");
      return `<tr data-aa-account="${esc(account.userId)}">
        <th scope="row">${esc(account.name)}<small>${esc(account.email)}</small></th>
        <td><span class="aa-account-mobile-label" aria-hidden="true">분류·연결</span>${kind}<small>${esc(matchingAccessPreset(account.permissions, account.kind, this.presetInventoryAccess(admin, account))?.label || "사용자 지정")}</small>${account.instructorId ? `<small>${esc(admin.instructors.find(person => person.id === account.instructorId)?.name || "기존 강사 연결")}</small>` : ""}</td>
        <td><span class="aa-account-mobile-label" aria-hidden="true">업무 권한</span>${allowed || (inventoryStatus ? "" : "허용된 업무 없음")}${inventoryStatus ? `<small data-aa-inventory-status>${esc(inventoryStatus)}</small>` : ""}${account.kind === "instructor" ? "<small>담당 프로그램 범위만</small>" : ""}</td>
        ${this.pageRoles ? `<td><span class="aa-account-mobile-label" aria-hidden="true">페이지 역할</span>${this.pageRoles.cell(account, assignment, snap)}</td>` : ""}
        <td><span class="aa-account-mobile-label" aria-hidden="true">상태·관리</span><strong class="aa-account-state" data-account-state="${account.status}">${account.status === "active" ? "활성" : account.status === "suspended" ? "이용 정지" : "연결 해제 · 재승인 필요"}</strong><button type="button" id="aa-account-edit-${esc(account.userId)}" data-aa-edit="${esc(account.userId)}" ${this.frozen() || account.status === "revoked" ? "disabled" : ""}>업무 권한 수정</button></td>
      </tr>`;
    }).join("");
    const empty = admin.accounts.length ? "검색 조건에 맞는 업무 계정이 없습니다." : "등록된 부분 업무 계정이 없습니다.";
    return `<section class="aa-card aa-account-list" id="aa-account-list" tabindex="-1" aria-labelledby="aa-account-list-title">
      <div class="aa-heading"><h2 id="aa-account-list-title">부분 업무 계정</h2>
        <button id="aa-new-staff" type="button" ${this.frozen() ? "disabled" : ""}>직원 계정 권한 등록</button></div>
      <div class="aa-account-filter">
        <label>업무 계정 찾기<input id="aa-account-search" type="search" value="${esc(this.accountSearch)}" placeholder="이름·이메일·계정 분류" autocomplete="off" maxlength="120" aria-controls="aa-account-results"></label>
        <p class="aa-help" role="status">이 기관 계정 ${accounts.length}명 / ${admin.accounts.length}명</p>
      </div>
      ${this.pageRoles?.notice() || ""}
      <div class="aa-table-scroll" tabindex="0" aria-label="계정과 권한 목록"><table id="aa-account-results" class="aa-account-table" role="table">
        <caption class="aa-visually-hidden">계정별 업무 권한 및 페이지 역할</caption>
        <thead><tr><th scope="col">계정</th><th scope="col">분류·연결</th><th scope="col">업무 권한</th>${this.pageRoles ? '<th scope="col">페이지 역할</th>' : ""}<th scope="col">상태·관리</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="${this.pageRoles ? 5 : 4}">${empty}</td></tr>`}</tbody>
      </table></div>
    </section>`;
  }
  private permissionChanged(category: AccessCategory, action: "read" | "write" | "delete", checked: boolean) {
    const d = this.account; if (!d || this.frozen()) return;
    d.permissions[category][action] = checked;
    if (checked && action !== "read") d.permissions[category].read = true;
    if (!checked && action === "read") { d.permissions[category].write = false; d.permissions[category].delete = false; }
    this.notice = this.updateEnrollmentReads(d, checked && category === "enrollments");
    this.paint();
  }
  private updateEnrollmentReads(draft: AccountDraft, enablingEnrollments: boolean): string {
    const { programs, learners, enrollments } = draft.permissions;
    if (!enrollments.read || (programs.read && (draft.kind === "instructor" || learners.read))) return "";
    if (draft.kind === "staff" && enablingEnrollments) {
      programs.read = true;
      learners.read = true;
      return "수강배정에 필요한 교육과정·교육생 조회를 함께 선택했습니다.";
    }
    enrollments.read = false;
    enrollments.write = false;
    return draft.kind === "instructor"
      ? "담당 프로그램 조회가 필요합니다. 수강 명단 조회를 해제했습니다."
      : "필수 조회를 해제하여 수강배정 권한도 해제했습니다.";
  }
  private async compareAccount() {
    const d = this.account; if (!d || this.frozen()) return;
    const token = this.generation;
    if (!await this.port.refresh() || token !== this.generation || !this.admin()) return;
    d.comparison = this.admin()!.accounts.find(account => account.userId === d.userId);
    this.notice = d.comparison ? "최신 권한을 읽었습니다. 현재 입력과 대조해 주세요." : "대조할 업무 계정을 확인하지 못했습니다."; this.paint();
  }
  private bindSignups(root: HTMLElement) {
    const displayed = new Map([...this.signupChoices].map(([id, draft]) => [id, draft.fingerprint]));
    const get = (node: HTMLElement, id?: string) => {
      const admin = this.admin();
      if (!id || !admin?.supportsVerifiedSignups || this.frozen() || !root.contains(node) || !this.mounted) return null;
      const row = admin.requests.find(request => request.id === id && request.projectId === this.projectId && request.status === "pending");
      if (!row || !isQuickSignup(row)) return null;
      const review = this.signupReview(admin, row);
      if (review.draft.fingerprint !== displayed.get(id)) {
        this.notice = "가입 정보가 변경되었습니다. 최신 내용을 확인해 주세요.";
        this.paint();
        return null;
      }
      return { admin, row, ...review };
    };
    root.querySelectorAll<HTMLInputElement>("[data-aa-signup-preset]").forEach(input => {
      input.onchange = () => {
        const review = get(input, input.dataset.aaSignupPreset);
        if (!review || review.row.signupKind !== "staff" || !["education", "admin"].includes(input.value)) return;
        review.draft.preset = input.value as "education" | "admin"; this.paint();
      };
    });
    root.querySelectorAll<HTMLInputElement>("[data-aa-signup-confirm]").forEach(input => {
      input.onchange = () => {
        const review = get(input, input.dataset.aaSignupConfirm);
        if (!review?.candidate) return;
        review.draft.confirmed = input.checked; this.paint();
      };
    });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-signup-approve]").forEach(button => {
      button.onclick = () => {
        const review = get(button, button.dataset.aaSignupApprove);
        if (!review) return;
        const { row, draft, candidate, admin } = review;
        const preset = row.signupKind === "staff" ? draft.preset : row.signupKind;
        if (!preset || row.signupKind === "instructor" && (!candidate || !draft.confirmed)) return;
        void this.submitSignup({ type: "approveSignup", requestId: row.id, expectedRevision: row.revision, preset,
          instructorId: candidate?.id ?? null, expectedInstructorRevision: candidate?.revision ?? null,
          expectedAccountRevision: admin.accounts.find(account => account.userId === row.userId)?.revision ?? 0 }, row);
      };
    });
    root.querySelectorAll<HTMLTextAreaElement>("[data-aa-signup-reason]").forEach(input => {
      input.oninput = () => { const review = get(input, input.dataset.aaSignupReason); if (review) review.draft.reason = input.value; };
    });
    root.querySelectorAll<HTMLFormElement>("[data-aa-signup-reject]").forEach(form => {
      form.onsubmit = event => {
        event.preventDefault();
        const review = get(form, form.dataset.aaSignupReject);
        if (!review) return;
        const reason = review.draft.reason.trim();
        if (!reason) { this.notice = "반려 사유를 입력하세요."; this.paint(); return; }
        void this.submitSignup({ type: "rejectSignup", requestId: review.row.id, expectedRevision: review.row.revision, reason }, review.row);
      };
    });
  }
  private async submitSignup(command: Extract<AccessCommand, { type: "approveSignup" | "rejectSignup" }>, row: VerifiedRow) {
    const token = this.generation;
    const context = [command.type, row.signupKind, row.id].join(":");
    if (await this.execute({ command, projectId: this.projectId, requestId: crypto.randomUUID(), context })) return;
    if (this.generation === token && this.port.state().mutationOutcome === "conflict") {
      this.signupChoices.delete(row.id);
      if (await this.port.refresh() && this.generation === token) {
        this.notice = "다른 관리자의 변경을 반영했습니다. 현재 신청 상태와 권한을 다시 확인하세요."; this.paint();
      }
    }
  }
  protected bind() {
    this.bindRetry("aa"); const root = this.root!; this.bindSignups(root); this.pageRoles?.bind(root, this.admin()?.accounts ?? []);
    root.querySelector<HTMLButtonElement>("#aa-refresh")?.addEventListener("click", () => { void Promise.allSettled([this.port.refresh(), this.options.people?.refresh(), this.options.operations?.refresh(), this.options.rolePages?.refresh()]); });
    const accountSearch = root.querySelector<HTMLInputElement>("#aa-account-search");
    if (accountSearch) {
      const searchAccounts = () => {
        if (!root.contains(accountSearch) || this.accountSearch === accountSearch.value) return;
        this.accountSearch = accountSearch.value;
        this.paint();
      };
      accountSearch.oninput = event => { if (!(event as InputEvent).isComposing) searchAccounts(); };
      accountSearch.addEventListener("compositionend", searchAccounts);
    }
    root.querySelectorAll<HTMLButtonElement>("[data-aa-jump]").forEach(button => {
      button.onclick = () => {
        const target = root.querySelector<HTMLElement>(`#${CSS.escape(button.dataset.aaJump!)}`);
        if (!target) return;
        target.scrollIntoView({ block: "start" });
        (target.querySelector<HTMLElement>("#aa-account-search, summary") ?? target).focus({ preventScroll: true });
      };
    });
    root.querySelector<HTMLInputElement>("#aa-request-search")?.addEventListener("input", event => { this.requestSearch = (event.target as HTMLInputElement).value; this.paint(); });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-open-request]").forEach(button => { button.onclick = () => { if (this.frozen()) return; this.selectedRequestId = button.dataset.aaOpenRequest || ""; this.inspectedInstructorId = ""; this.instructorSearch = ""; this.paint(); this.root?.querySelector<HTMLElement>("#aa-request-detail")?.focus({ preventScroll: true }); }; });
    root.querySelector<HTMLInputElement>("#aa-instructor-search")?.addEventListener("input", event => { this.instructorSearch = (event.target as HTMLInputElement).value; this.paint(); });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-inspect]").forEach(button => { button.onclick = () => { if (this.frozen()) return; const id = button.dataset.aaInspect || ""; if (!this.admin()?.instructors.some(person => person.id === id)) return; this.inspectedInstructorId = id; this.paint(); }; });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-directory-refresh]").forEach(button => { button.onclick = () => { if (!this.admin() || this.localBusy) return; void Promise.allSettled([this.port.refresh(), this.options.people?.refresh(), this.options.operations?.refresh()]); }; });
    root.querySelector<HTMLButtonElement>("#aa-institution-reload")?.addEventListener("click", () => { if (this.frozen()) return; const token = this.generation; void this.port.refresh().then(ok => { if (ok && token === this.generation && this.admin()) { this.institution = null; this.paint(); } }); });
    root.querySelector<HTMLInputElement>("#aa-code")?.addEventListener("input", event => { if (this.institution && !this.frozen()) this.institution.code = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLInputElement>("#aa-label")?.addEventListener("input", event => { if (this.institution && !this.frozen()) this.institution.label = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLInputElement>("#aa-enabled")?.addEventListener("change", event => { if (this.institution && !this.frozen()) this.institution.enabled = (event.target as HTMLInputElement).checked; });
    root.querySelector<HTMLFormElement>("#aa-institution-form")?.addEventListener("submit", event => { event.preventDefault(); const d = this.institution; if (!d || this.frozen() || !this.admin()) return; void this.execute({ command: { type: "configureInstitution", code: d.code, label: d.label, enabled: d.enabled, expectedRevision: d.revision }, projectId: this.projectId, requestId: d.requestId, context: "institution" }); });
    root.querySelectorAll<HTMLSelectElement>("[data-aa-candidate]").forEach(select => { select.onchange = () => { if (this.frozen()) return; const request = this.admin()?.requests.find(row => row.id === select.dataset.aaCandidate); if (!request) return; const review = this.review(request); review.instructorId = select.value; review.confirmed = false; this.paint(); }; });
    root.querySelectorAll<HTMLInputElement>("[data-aa-confirm]").forEach(input => { input.onchange = () => { if (this.frozen()) return; const request = this.admin()?.requests.find(row => row.id === input.dataset.aaConfirm); if (!request) return; this.review(request).confirmed = input.checked; this.paint(); }; });
    root.querySelectorAll<HTMLDetailsElement>("[data-aa-rejection]").forEach(details => { details.addEventListener("toggle", () => { if (!root.contains(details)) return; const request = this.admin()?.requests.find(row => row.id === details.dataset.aaRejection); if (request) this.review(request).rejectionOpen = details.open; }); });
    root.querySelectorAll<HTMLTextAreaElement>("[data-aa-reason]").forEach(input => { input.oninput = () => { if (this.frozen()) return; const request = this.admin()?.requests.find(row => row.id === input.dataset.aaReason); if (request) { const review = this.review(request); review.reason = input.value; review.rejectionOpen = true; } }; });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-approve]").forEach(button => { button.onclick = () => {
      const admin = this.admin(); if (!admin || this.frozen()) return;
      const request = admin.requests.find(row => row.id === button.dataset.aaApprove); if (!request || request.status !== "pending" || isQuickSignup(request)) return;
      const review = this.review(request), instructor = admin.instructors.find(person => person.id === review.instructorId);
      if (request.candidateIds.length !== 1 || !review.confirmed || !instructor || instructor.id !== request.candidateIds[0]) return;
      void this.execute({ command: { type: "approveLink", requestId: request.id, expectedRevision: request.revision, instructorId: instructor.id, expectedInstructorRevision: instructor.revision, expectedAccountRevision: admin.accounts.find(account => account.userId === request.userId)?.revision || 0 }, projectId: this.projectId, requestId: crypto.randomUUID(), context: `request:${request.id}` });
    }; });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-reject]").forEach(button => { button.onclick = () => { const request = this.admin()?.requests.find(row => row.id === button.dataset.aaReject); if (!request || isQuickSignup(request) || request.status !== "pending" || this.frozen()) return; const reason = this.review(request).reason.trim(); if (!reason) { this.review(request).rejectionOpen = true; this.notice = "신청자가 보완할 내용을 반려 사유에 적어 주세요."; this.paint(); return; } void this.execute({ command: { type: "rejectLink", requestId: request.id, expectedRevision: request.revision, reason }, projectId: this.projectId, requestId: crypto.randomUUID(), context: `request:${request.id}` }); }; });
    root.querySelector<HTMLButtonElement>("#aa-new-staff")?.addEventListener("click", () => { if (!this.admin() || this.frozen()) return; const draft: AccountDraft = { userId: "", name: "", kind: "staff", status: "active", instructorId: null, permissions: emptyAccessPermissions(), revision: 0, initial: "", requestId: crypto.randomUUID(), advancedOpen: false }; draft.initial = this.accountSignature(draft); this.account = draft; this.paint(); this.root?.querySelector<HTMLElement>("#aa-account-form")?.scrollIntoView({ block: "start" }); this.root?.querySelector<HTMLInputElement>(draft.revision ? "#aa-account-name" : "#aa-user-id")?.focus({ preventScroll: true }); });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-edit]").forEach(button => { button.onclick = () => { if (this.frozen()) return; const row = this.admin()?.accounts.find(account => account.userId === button.dataset.aaEdit); if (!row) return; const draft: AccountDraft = { userId: row.userId, name: row.name, kind: row.kind, status: row.status === "active" ? "active" : "suspended", instructorId: row.instructorId, permissions: structuredClone(row.permissions), revision: row.revision, initial: "", requestId: crypto.randomUUID(), advancedOpen: false }; draft.initial = this.accountSignature(draft); this.account = draft; this.paint(); this.root?.querySelector<HTMLElement>("#aa-account-form")?.scrollIntoView({ block: "start" }); this.root?.querySelector<HTMLInputElement>(draft.revision ? "#aa-account-name" : "#aa-user-id")?.focus({ preventScroll: true }); }; });
    root.querySelector<HTMLInputElement>("#aa-user-id")?.addEventListener("input", event => { if (this.account && !this.account.revision && !this.frozen()) this.account.userId = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLInputElement>("#aa-account-name")?.addEventListener("input", event => { if (this.account && !this.frozen()) this.account.name = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLSelectElement>("#aa-account-status")?.addEventListener("change", event => {
      const draft = this.account;
      if (!draft || this.frozen()) return;
      draft.status = (event.target as HTMLSelectElement).value as AccountDraft["status"];
      const current = this.admin()?.accounts.find(account => account.userId === draft.userId && account.revision === draft.revision);
      if (draft.status === "suspended" && current?.inventoryReceiveDefault === undefined) delete draft.permissions.inventory.receive;
      this.paint();
      this.root?.querySelector<HTMLSelectElement>("#aa-account-status")?.focus({ preventScroll: true });
    });
    const advanced = root.querySelector<HTMLDetailsElement>("#aa-advanced-permissions");
    advanced?.addEventListener("toggle", () => { if (root.contains(advanced) && this.account) this.account.advancedOpen = advanced.open; });
    advanced?.querySelector("summary")?.addEventListener("click", () => { if (this.account) this.account.advancedOpen = !advanced.open; });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-preset]").forEach(button => { button.onclick = () => {
      const d = this.account, admin = this.admin(), preset = accessPermissionPresets.find(row => row.id === button.dataset.aaPreset);
      if (!d || !admin || !preset || preset.kind !== d.kind || this.frozen()) return;
      const original = admin.accounts.find(account => account.userId === d.userId && account.revision === d.revision);
      const override = d.permissions.inventory.receive;
      d.permissions = buildAccessPresetPermissions(preset.id, d.kind, this.presetInventoryAccess(admin, d.status === "active" ? original : undefined));
      if (original?.inventoryReceiveDefault !== undefined) setReceivingOverride(d.permissions, override);
      this.notice = `${preset.label} 기본 권한을 입력에 적용했습니다. 세부 권한과 저장 전 요약을 확인한 뒤 계정 권한 저장을 눌러 주세요.`;
      this.paint();
      this.root?.querySelector<HTMLButtonElement>(`#aa-preset-${preset.id}`)?.focus({ preventScroll: true });
    }; });
    root.querySelector<HTMLInputElement>("[data-aa-inventory-receive]")?.addEventListener("change", event => {
      const draft = this.account;
      if (!draft || this.frozen()) return;
      const checkbox = event.target as HTMLInputElement;
      const current = this.admin()?.accounts.find(account => account.userId === draft.userId && account.revision === draft.revision);
      if (checkbox.checked && draft.status === "active" && current?.inventoryReceiveEligible) draft.permissions.inventory.receive = true;
      else delete draft.permissions.inventory.receive;
      this.paint();
      this.root?.querySelector<HTMLInputElement>("[data-aa-inventory-receive]")?.focus({ preventScroll: true });
    });
    root.querySelector<HTMLSelectElement>("[data-aa-inventory-receive-setting]")?.addEventListener("change", event => {
      const draft = this.account;
      if (!draft || draft.status !== "active" || this.frozen()) return;
      const current = this.admin()?.accounts.find(account => account.userId === draft.userId && account.revision === draft.revision);
      if (current?.inventoryReceiveDefault === undefined || !current.inventoryReceiveEligible) return;
      const selected = (event.target as HTMLSelectElement).value;
      const previous = current.permissions.inventory.receive;
      const next = selected === "deny" ? false : selected === "allow" && previous === true ? true : undefined;
      setReceivingOverride(draft.permissions, next);
      draft.receivingEdited = next !== previous;
      this.paint();
      this.root?.querySelector<HTMLSelectElement>("[data-aa-inventory-receive-setting]")?.focus({ preventScroll: true });
    });
    root.querySelectorAll<HTMLInputElement>("[data-aa-permission]").forEach(input => { input.onchange = () => { const [category, action] = input.dataset.aaPermission!.split(".") as [AccessCategory, "read" | "write" | "delete"]; this.permissionChanged(category, action, input.checked); }; });
    root.querySelectorAll<HTMLInputElement>("[data-aa-group-read]").forEach(input => {
      input.indeterminate = input.dataset.aaIndeterminate === "true";
      input.onchange = () => {
        const d = this.account, group = categoryGroups.find(row => row.label === input.dataset.aaGroupRead);
        if (!d || !group || this.frozen()) return;
        for (const category of group.categories) {
          if (d.kind === "instructor" && !instructorCategories.includes(category)) continue;
          d.permissions[category].read = input.checked;
          if (!input.checked) d.permissions[category].write = d.permissions[category].delete = false;
        }
        this.notice = this.updateEnrollmentReads(d, input.checked && group.categories.includes("enrollments")) ||
          `${group.label}의 하위 업무 조회를 ${input.checked ? "선택" : "해제"}했습니다.`;
        this.paint();
      };
    });
    root.querySelector<HTMLFormElement>("#aa-account-form")?.addEventListener("submit", event => {
      event.preventDefault();
      const d = this.account, admin = this.admin();
      if (!d || !admin || this.frozen()) return;
      const saved = admin.accounts.find(account => account.userId === d.userId && account.revision === d.revision);
      const inherits = saved?.inventoryReceiveDefault !== undefined && saved.permissions.inventory.receive !== undefined &&
        d.receivingEdited && d.permissions.inventory.receive === undefined;
      const command: AccessCommand = { type: "saveAccount", userId: d.userId, name: d.name, kind: d.kind, status: d.status,
        instructorId: d.instructorId, permissions: structuredClone(d.permissions), expectedRevision: d.revision,
        ...(inherits ? { inheritInventoryReceiving: true } : {}) };
      void this.execute({ command, projectId: this.projectId, requestId: d.requestId, context: "account" });
    });
    root.querySelector<HTMLButtonElement>("#aa-account-close")?.addEventListener("click", () => {
      if (this.frozen()) return;
      const account = this.account;
      this.account = null;
      this.paint();
      const edit = account?.revision ? root.querySelector<HTMLElement>(`#aa-account-edit-${CSS.escape(account.userId)}`) : null;
      (edit ?? root.querySelector<HTMLElement>("#aa-account-search"))?.focus();
    });
    root.querySelector<HTMLButtonElement>("#aa-account-compare")?.addEventListener("click", () => { void this.compareAccount(); });
    root.querySelector<HTMLButtonElement>("#aa-account-rebase")?.addEventListener("click", () => {
      const d = this.account, latest = d?.comparison;
      if (!d || !latest || this.frozen()) return;
      if (latest.kind !== d.kind || latest.instructorId !== d.instructorId || latest.status === "revoked") {
        this.notice = "계정의 연결이나 분류가 바뀌었습니다. 편집을 닫고 최신 계정을 다시 선택해 주세요.";
        this.paint();
        return;
      }
      if (latest.inventoryReceiveDefault !== undefined && !d.receivingEdited) {
        setReceivingOverride(d.permissions, latest.permissions.inventory.receive);
      }
      d.revision = latest.revision;
      d.comparison = undefined;
      d.requestId = crypto.randomUUID();
      this.notice = "최신 버전과 대조했습니다. 현재 권한을 확인한 뒤 저장하세요.";
      this.paint();
    });
    root.querySelector<HTMLButtonElement>("#aa-unlink")?.addEventListener("click", () => { const d = this.account; if (!d || !this.admin() || this.frozen()) return; if (!window.confirm("이 계정의 강사 연결을 해제할까요? 담당 프로그램 접근이 중지되며 다시 이용하려면 연결 신청을 승인해야 합니다. 로그인 계정과 강사 명부는 삭제하지 않습니다.")) return; void this.execute({ command: { type: "unlinkAccount", userId: d.userId, expectedRevision: d.revision }, projectId: this.projectId, requestId: crypto.randomUUID(), context: "account" }); });
  }
}

export class TeacherProgramsWorkspace extends AccessWorkspaceBase {
  protected override readonly canLeaveDuringRead = true;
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
