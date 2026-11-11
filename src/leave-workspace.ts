import type { LeaveAllocation, LeaveCommand, LeaveForm, LeaveGrant, LeaveKind, LeaveProfile, LeaveRepository, LeaveRequest, LeaveScope, LeaveSnapshot, LeaveTransition } from "./leave-types";
import { allocationUnits, formatLeaveDays, isLeaveDate, kindLabels, leaveBalance, leaveCsvCell, leavePolicyVersion, monthlyLeaveStatistics, referenceEntitlement, renderLeavePrint, statusLabels, validateAllocations, workingAllocations } from "./leave-model";

type Tab = "home" | "form" | "approval" | "ledger" | "policy";
type ProfileFields = Omit<LeaveProfile, "userId" | "verified" | "revision">;
type RequestDraft = { id: string; revision: number; form: LeaveForm; allocations: LeaveAllocation[]; start: string; end: string; applicant: ProfileFields };
type GrantDraft = { id: string; revision: number; userId: string; start: string; end: string; days: string; opening: string; note: string; includesCurrent: boolean; asOf: string; attendance80: boolean; confirmedFullMonths: string };
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
const koreanToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const seoulTimestamp = (value: string) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)) + " KST";
const emptyProfile = (): ProfileFields => ({ displayName: "", affiliation: "", jobTitle: "", hiredOn: "" });
const profileFields = (profile: ProfileFields): ProfileFields => ({ displayName: profile.displayName, affiliation: profile.affiliation, jobTitle: profile.jobTitle, hiredOn: profile.hiredOn });
const dateRange = (request: Pick<LeaveRequest, "allocations">) => request.allocations.length ? `${request.allocations[0].date} ~ ${request.allocations.at(-1)!.date}` : "날짜 미입력";
const quarters = (value: string) => { const units = Number(value) * 4; if (!value.trim() || !Number.isInteger(units) || units < 0) throw new Error("일수는 0.25일 단위의 0 이상 값으로 입력해 주세요."); return units; };
const htmlField = (label: string, name: string, value: string, type = "text", attrs = "") => `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;

/** Private server records and an explicitly unsubmitted, memory-only form share
 * one editor. Neither browser roles nor localStorage can grant HR authority. */
export class LeaveWorkspace {
  private root: HTMLElement | null = null;
  private abort: AbortController | null = null;
  private scope: LeaveScope | null = null;
  private snapshot: LeaveSnapshot | null = null;
  private generation = 0;
  private suspended = false;
  private busy = false;
  private dirty = false;
  private profileDirty = false;
  private profileBaseRevision = 0;
  private grantDirty = false;
  private tab: Tab = "home";
  private status = "신청서 항목을 작성하면 일수와 월별 미리보기를 바로 확인할 수 있습니다.";
  private error = false;
  private profile: ProfileFields = emptyProfile();
  private draft = this.newDraft();
  private grant: GrantDraft = this.newGrant();
  private statsYear = Number(koreanToday().slice(0, 4));
  private statsUser = "";
  private confirmedMonths = "";
  private attendance = "unknown";
  private referenceOn = koreanToday();
  private referenceHiredOn = "";
  private pending: { id: string; command: LeaveCommand } | null = null;
  private readonly beforeUnload = (event: BeforeUnloadEvent) => { if (this.root && this.hasPendingWork) { event.preventDefault(); event.returnValue = ""; } };

  constructor(private readonly repository: LeaveRepository | null, private readonly onAccessLost: () => void = () => {}, private readonly navigate: (page: string) => void = () => {}) {}
  get mounted() { return this.root !== null && this.root.isConnected; }
  get hasPendingWork() { return this.dirty || this.profileDirty || this.grantDirty || this.busy || !!this.pending; }
  view() { return '<section id="leave-workspace" class="leave-workspace" aria-label="연차·복무 작업실"></section>'; }
  private newDraft(): RequestDraft {
    return { id: crypto.randomUUID(), revision: 0, form: { kind: "annual", reason: "", contact: "", startTime: "", endTime: "", appliedOn: koreanToday(), grantId: null }, allocations: [], start: "", end: "", applicant: emptyProfile() };
  }
  private newGrant(): GrantDraft { return { id: crypto.randomUUID(), revision: 0, userId: "", start: "", end: "", days: "", opening: "", note: "", includesCurrent: false, asOf: koreanToday(), attendance80: false, confirmedFullMonths: "" }; }
  mount(root: HTMLElement) {
    if (this.root !== root) this.abort?.abort();
    this.root = root;
    window.removeEventListener("beforeunload", this.beforeUnload);
    window.addEventListener("beforeunload", this.beforeUnload);
    this.render();
  }
  async connect(scope: LeaveScope) {
    const changed = this.scope?.userId !== scope.userId || this.scope?.projectId !== scope.projectId;
    if (changed) this.clearPrivate();
    this.scope = { ...scope };
    this.suspended = true;
    await this.reload();
  }
  suspend() { this.generation++; this.repository?.invalidate(); this.suspended = true; this.busy = false; this.render(); }
  disconnect() { this.generation++; this.repository?.invalidate(); this.clearPrivate(); this.scope = null; this.suspended = false; this.busy = false; this.render(); }
  private clearPrivate() {
    this.snapshot = null; this.profile = emptyProfile(); this.draft = this.newDraft(); this.dirty = false; this.profileDirty = false; this.profileBaseRevision = 0; this.pending = null;
    this.grant = this.newGrant(); this.grantDirty = false;
    this.statsUser = ""; this.referenceHiredOn = ""; this.confirmedMonths = ""; this.attendance = "unknown";
  }
  async leave(): Promise<boolean> {
    if (this.busy) { this.message("요청을 확인 중입니다. 완료된 뒤 이동해 주세요.", true); return false; }
    if (this.hasPendingWork && !window.confirm("이 창에 미저장 작성 내용 또는 확인 중인 요청이 있습니다. 내용을 닫고 이동할까요?")) return false;
    this.abort?.abort(); this.root = null; window.removeEventListener("beforeunload", this.beforeUnload);
    // A confirmed leave abandons memory drafts, never sends them to a server.
    this.draft = this.newDraft(); this.dirty = false; this.profile = this.myProfile() ? profileFields(this.myProfile()!) : emptyProfile(); this.profileBaseRevision = this.myProfile()?.revision ?? 0; this.profileDirty = false; this.grant = this.newGrant(); this.grantDirty = false;
    return true;
  }
  private active() { return !!this.repository && !!this.scope && !!this.snapshot && !this.suspended; }
  private writable() { return this.active() && this.snapshot!.initialized && !this.busy && !this.pending; }
  private myProfile() { return this.snapshot?.profiles.find(profile => profile.userId === this.scope?.userId); }
  private ownRequests() { return this.snapshot?.requests.filter(request => request.userId === this.scope?.userId) ?? []; }
  private ownGrants() { return this.snapshot?.grants.filter(grant => grant.userId === this.scope?.userId) ?? []; }
  private selectedGrant(): LeaveGrant | undefined {
    const own = this.ownGrants();
    return own.find(grant => grant.id === this.draft.form.grantId) ?? own.find(grant => grant.periodStart <= (this.draft.start || koreanToday()) && grant.periodEnd >= (this.draft.end || this.draft.start || koreanToday()));
  }
  private message(text: string, error = false) {
    this.status = text; this.error = error;
    const status = this.root?.querySelector<HTMLElement>("#leave-status");
    if (status) { status.textContent = text; status.classList.toggle("is-error", error); status.setAttribute("role", error ? "alert" : "status"); }
  }
  private accept(snapshot: LeaveSnapshot) {
    this.snapshot = snapshot;
    const mine = this.myProfile();
    if (mine && !this.profileDirty) { this.profile = profileFields(mine); this.profileBaseRevision = mine.revision; }
    if (!this.statsUser || !snapshot.profiles.some(profile => profile.userId === this.statsUser)) this.statsUser = snapshot.profiles.some(profile => profile.userId === this.scope?.userId) ? this.scope!.userId : snapshot.profiles[0]?.userId ?? this.scope?.userId ?? "";
    if (!this.grant.userId) this.grant.userId = this.scope?.userId ?? "";
  }
  private async reload() {
    if (!this.scope || !this.repository || this.busy) return;
    const scope = { ...this.scope }, generation = ++this.generation;
    this.busy = true; this.render();
    try {
      const snapshot = await this.repository.load(scope);
      if (generation !== this.generation) return;
      this.accept(snapshot); this.suspended = false;
      this.message(this.pending ? "최신 원장을 불러왔습니다. 결과가 불명확한 요청은 ‘같은 요청으로 결과 확인’을 눌러 중복 없이 확인하세요." : "본인 계정과 프로젝트 범위의 연차·복무 기록을 불러왔습니다.");
    } catch (error) {
      if (generation !== this.generation) return;
      this.suspended = true;
      this.message(error instanceof Error ? error.message : "기록을 읽지 못했습니다. 작성 내용은 이 창에 유지합니다.", true);
      if ((error as { code?: string }).code === "access") this.onAccessLost();
    } finally { if (generation === this.generation) { this.busy = false; this.render(); } }
  }
  private async send(command: LeaveCommand, retry = false): Promise<boolean> {
    if (!this.repository || !this.scope || this.busy || this.suspended || (!retry && this.pending)) return false;
    const operation = retry ? this.pending : { id: crypto.randomUUID(), command: structuredClone(command) };
    if (!operation) return false;
    const generation = this.generation, scope = { ...this.scope };
    this.pending = operation; this.busy = true; this.render();
    try {
      const snapshot = await this.repository.command(scope, operation.command, operation.id);
      if (generation !== this.generation) return false;
      this.accept(snapshot); this.pending = null;
      if (operation.command.type === "saveProfile") { this.profileDirty = false; this.profileBaseRevision = this.myProfile()?.revision ?? 0; }
      if (operation.command.type === "saveRequest" || operation.command.type === "transition") {
        const commandId = "id" in operation.command ? operation.command.id : "";
        const current = snapshot.requests.find(request => request.id === commandId);
        if (current && current.id === this.draft.id) { this.draft.revision = current.revision; this.dirty = false; }
      }
      if (operation.command.type === "grant") { this.grant = { ...this.newGrant(), userId: this.grant.userId }; this.grantDirty = false; }
      this.message("서버 기록을 확인했습니다. 사용 내역과 통계를 함께 갱신했습니다.");
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      const uncertain = !!(error as { mayHaveCommitted?: boolean }).mayHaveCommitted || (error as { code?: string }).code === "indeterminate";
      this.pending = uncertain ? operation : null;
      this.message(uncertain ? "저장 응답을 확인하지 못했습니다. 성공 여부를 단정하지 않습니다. 같은 요청으로 결과를 확인하기 전에는 새 쓰기를 잠급니다." : error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 작성 내용은 유지합니다.", true);
      if ((error as { code?: string }).code === "access") this.onAccessLost();
      return false;
    } finally { if (generation === this.generation) { this.busy = false; this.render(); } }
  }
  private heading() {
    return `<header class="leave-heading"><div><p class="leave-eyebrow">PEOPLE · LEAVE & SERVICE</p><h1>연차·복무</h1><p>신청서 한 장에서 기록과 통계까지 연결합니다.</p></div><button type="button" class="admin-button is-primary" data-leave-action="new">＋ 신청서 작성</button></header>`;
  }
  private connection() {
    if (!this.scope || !this.repository) return `<div class="leave-connection is-local"><strong>이 창의 작성 · 미제출</strong><span>작성과 인쇄는 가능합니다. 서버 기록·승인은 로그인과 인사 권한 확인 후 이용합니다. 창을 닫기 전에 작성본을 내려받으세요.</span><button type="button" class="admin-button is-subtle" data-leave-action="login">로그인</button></div>`;
    const initialized = this.snapshot?.initialized;
    return `<div class="leave-connection"><strong>${this.busy ? "기록 확인 중" : this.suspended ? "접근 재확인 필요" : this.snapshot?.canManage ? "인사 담당자 · 서버 권한 확인" : "본인 기록 · 서버 권한 확인"}</strong><span>${initialized ? "본인 신청과 지정 인사 담당자의 처리 내역을 연결합니다." : "인사 관리가 아직 시작되지 않았습니다. 시작 전 작성 내용은 자동 제출되지 않습니다."}</span><button type="button" class="admin-button is-subtle" data-leave-action="reload" ${this.busy ? "disabled" : ""}>기록 새로고침</button>${this.snapshot?.canInitialize && !initialized ? `<button type="button" class="admin-button" data-leave-action="initialize" ${this.busy || this.pending ? "disabled" : ""}>인사 관리 시작</button>` : ""}</div>`;
  }
  private render() {
    if (!this.root) return;
    const focus = this.root.contains(document.activeElement) ? (document.activeElement as HTMLElement).id : "";
    this.abort?.abort(); this.abort = new AbortController();
    if (this.scope && this.suspended) {
      this.root.innerHTML = `${this.heading()}${this.connection()}<section class="admin-card leave-card"><h2>인사 기록 접근을 확인하고 있습니다</h2><p>본인 계정과 프로젝트 권한을 다시 확인하는 동안 이전 직원 정보·신청서·통계를 화면에서 닫습니다. 작성 중인 내용은 메모리에 보존하며 자동 제출하지 않습니다.</p><p id="leave-status" class="leave-status ${this.error ? "is-error" : ""}" role="${this.error ? "alert" : "status"}">${esc(this.status)}</p><button type="button" class="admin-button" data-leave-action="reload" ${this.busy ? "disabled" : ""}>접근·기록 다시 확인</button></section>`;
      this.root.setAttribute("aria-busy", String(this.busy)); this.bind(); return;
    }
    const tabs: [Tab, string][] = [["home", "내 복무"], ["form", "신청서 작성"], ["approval", "승인 요청"], ["ledger", "통계·원장"], ["policy", "기관 규칙"]];
    this.root.innerHTML = `${this.heading()}${this.connection()}<div class="leave-tabs" role="tablist" aria-label="연차·복무 화면">${tabs.map(([tab, label]) => `<button type="button" id="leave-tab-${tab}" role="tab" aria-selected="${this.tab === tab}" aria-controls="leave-panel" tabindex="${this.tab === tab ? 0 : -1}" data-leave-tab="${tab}">${label}${tab === "approval" && this.snapshot?.canManage ? `<span class="leave-count">${this.snapshot.requests.filter(request => ["submitted", "cancelRequested"].includes(request.status)).length}</span>` : ""}</button>`).join("")}</div><p id="leave-status" class="leave-status ${this.error ? "is-error" : ""}" role="${this.error ? "alert" : "status"}" aria-live="polite">${esc(this.status)}</p>${this.pending ? '<div class="leave-warning"><strong>처리 결과 확인 대기</strong><p>동일 요청번호로 서버 기록을 확인하여 이중 등록을 방지합니다.</p><button type="button" class="admin-button" data-leave-action="reconcile">같은 요청으로 결과 확인</button></div>' : ""}<div id="leave-panel" role="tabpanel" aria-labelledby="leave-tab-${this.tab}" class="leave-panel">${this.tab === "home" ? this.homeView() : this.tab === "form" ? this.formView() : this.tab === "approval" ? this.approvalView() : this.tab === "ledger" ? this.ledgerView() : this.policyView()}</div>`;
    this.root.setAttribute("aria-busy", String(this.busy));
    if (this.busy || this.pending) this.root.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement>("input,button,select,textarea").forEach(control => { control.disabled = true; });
    if (this.pending && !this.busy) this.root.querySelectorAll<HTMLButtonElement>('[data-leave-action="reload"],[data-leave-action="reconcile"]').forEach(button => { button.disabled = false; });
    this.bind();
    if (focus) this.root.querySelector<HTMLElement>(`#${CSS.escape(focus)}`)?.focus();
  }
  private balanceCards(grant = this.selectedGrant()) {
    const balance = grant ? leaveBalance(grant, this.snapshot?.requests ?? []) : null;
    const cards = [["확정 부여", balance?.totalUnits], ["사용 완료·이관", balance?.usedUnits], ["승인 후 예약", balance?.reservedUnits], ["신청 가능", balance?.availableUnits]] as const;
    return `<div class="leave-metrics">${cards.map(([label, units], i) => `<div class="leave-metric ${i === 3 ? "is-remaining" : ""}"><span>${label}</span><strong>${units === undefined ? "—" : formatLeaveDays(units)}<small>${units === undefined ? "" : "일"}</small></strong></div>`).join("")}</div>${grant ? `<p class="leave-caption">관리 기간 ${esc(grant.periodStart)} ~ ${esc(grant.periodEnd)} · 연차 신청 대기 ${formatLeaveDays(balance!.pendingUnits)}일은 사용량과 구분합니다.</p>` : '<p class="leave-caption">담당자가 관리 기간·출근 기준·부여 일수를 확정하면 잔여 연차를 표시합니다. 참고 계산값을 확정 부여로 사용하지 않습니다.</p>'}`;
  }
  private profileView() {
    const mine = this.myProfile();
    return `<section class="admin-card leave-card"><header><div><h2>내 직원 정보</h2><p>신청서의 소속·직위·성명·입사일에 연결됩니다.</p></div><span class="leave-badge ${mine?.verified ? "is-approved" : ""}">${mine?.verified ? "담당자 확인" : "확인 전"}</span></header><form id="leave-profile-form" class="leave-form"><div class="leave-fields">${htmlField("소속", "affiliation", this.profile.affiliation, "text", 'required maxlength="150"')}${htmlField("직위", "jobTitle", this.profile.jobTitle, "text", 'required maxlength="100"')}${htmlField("성명", "displayName", this.profile.displayName, "text", 'required maxlength="100" autocomplete="name"')}${htmlField("입사일", "hiredOn", this.profile.hiredOn, "date", 'required min="1900-01-01" max="2200-12-31"')}</div><p class="leave-caption">${this.scope ? "직원 정보를 바꾸면 인사 담당자의 확인이 다시 필요합니다." : "이 창에서만 작성합니다. 계정의 직원 정보로 자동 등록되지 않습니다."}</p><button class="admin-button" type="submit" ${this.writable() ? "" : "disabled"}>직원 정보 저장·확인 요청</button>${this.profileDirty ? '<button type="button" class="admin-button is-subtle" data-leave-action="profile-reset">최신 직원정보로 다시 시작</button>' : ""}</form></section>`;
  }
  private homeView() {
    return `${this.balanceCards()}<div class="leave-columns"><div>${this.profileView()}<section class="admin-card leave-card"><header><h2>내 신청 내역</h2></header>${this.requestsTable(this.ownRequests())}</section></div><aside class="admin-card leave-card leave-side-note"><h2>작성부터 사용까지</h2><ol><li><strong>서식 작성</strong><span>날짜별로 1일·반차·반반차를 선택합니다.</span></li><li><strong>신청·검토</strong><span>제출 후 지정 인사 담당자가 확인합니다.</span></li><li><strong>사용·통계</strong><span>사용 확정과 취소가 원장과 월별 통계에 함께 반영됩니다.</span></li></ol><p>병가·경조휴가·기타 복무는 별도 종류로 기록합니다. 연차로 임의 차감하지 않습니다.</p><button type="button" class="admin-button is-subtle" data-leave-tab="policy">규칙과 확인할 기준 보기</button></aside></div>`;
  }
  private formView() {
    const current = this.snapshot?.requests.find(request => request.id === this.draft.id);
    const readonly = !!current && !["draft", "rejected"].includes(current.status);
    const profile = this.scope ? this.myProfile() : undefined;
    const person = current && !["draft", "rejected"].includes(current.status) ? current.applicant : profile ?? this.profile;
    const annual = this.draft.form.kind === "annual";
    const profileHeader = this.scope ? `<dl class="leave-person">${[["소속", person.affiliation], ["직위", person.jobTitle], ["성명", person.displayName], ["입사일", person.hiredOn]].map(([key, value]) => `<div><dt>${key}</dt><dd>${esc(value || "직원 정보 입력 필요")}</dd></div>`).join("")}</dl><p class="leave-caption">${profile?.verified ? "담당자가 확인한 직원 정보입니다." : "내 복무에서 직원 정보를 저장하고 인사 담당자 확인을 받아 주세요."}</p>` : `<div class="leave-fields">${htmlField("소속", "affiliation", this.profile.affiliation, "text", 'maxlength="150"')}${htmlField("직위", "jobTitle", this.profile.jobTitle, "text", 'maxlength="100"')}${htmlField("성명", "displayName", this.profile.displayName, "text", 'maxlength="100"')}${htmlField("입사일", "hiredOn", this.profile.hiredOn, "date", 'min="1900-01-01" max="2200-12-31"')}</div>`;
    return `<div class="leave-editor-grid"><section class="admin-card leave-card"><header><div><h2>연차 사용 신청서</h2><p>첨부 서식의 항목을 연결한 작성 화면입니다.</p></div><span class="leave-badge">${current ? esc(statusLabels[current.status]) : "이 창의 미저장 작성"}</span></header><form id="leave-request-form" class="leave-form"><fieldset ${readonly ? "disabled" : ""}><legend class="sr-only">신청 정보</legend>${profileHeader}<div class="leave-fields"><label>연차·복무 구분<select name="kind">${Object.entries(kindLabels).map(([kind, label]) => `<option value="${kind}" ${kind === this.draft.form.kind ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></label><label>연차 관리 기간<select name="grantId"><option value="">자동 연결 · 날짜와 일치하는 확정 부여분</option>${this.ownGrants().map(grant => `<option value="${grant.id}" ${this.draft.form.grantId === grant.id ? "selected" : ""}>${esc(grant.periodStart)} ~ ${esc(grant.periodEnd)} (${formatLeaveDays(grant.totalUnits)}일)</option>`).join("")}</select></label>${htmlField("시작일", "start", this.draft.start, "date", 'required min="1900-01-01" max="2200-12-31"')}${htmlField("종료일", "end", this.draft.end, "date", 'required min="1900-01-01" max="2200-12-31"')}${htmlField("시작 시각 (선택)", "startTime", this.draft.form.startTime, "time")}${htmlField("종료 시각 (선택)", "endTime", this.draft.form.endTime, "time")}</div><div class="leave-inline-actions"><button type="button" class="admin-button is-subtle" data-leave-action="generate">날짜별 일수 만들기</button><span class="leave-caption">${annual ? "연차는 주말·1월 26일·5월 1일을 제외한 초안입니다. 공휴일과 실제 근무일을 확인해 일수를 조정하세요." : "해당 복무의 휴일 포함 기준을 확인하여 날짜별 일수를 조정하세요. 경조휴가는 제22조에 별도 기준이 있습니다."}</span></div><div id="leave-allocations" class="leave-allocations">${this.allocationView(readonly)}</div><p class="leave-caption">반차 0.5일 · 반반차 0.25일. 일부 일수 신청은 제출 전에 시작·종료 시각을 모두 표기하세요. 시간 차이로 신청 일수를 계산하지 않습니다.</p><div class="leave-fields"><label class="leave-span">연차·복무 사유<textarea name="reason" maxlength="1000" rows="3" required placeholder="업무에 필요한 범위에서 작성하세요. 진단명 등 상세 건강정보는 적지 마세요.">${esc(this.draft.form.reason)}</textarea></label>${htmlField("긴급 연락처 (본인 휴대폰)", "contact", this.draft.form.contact, "tel", 'maxlength="100" autocomplete="tel"')}${htmlField("신청일", "appliedOn", this.draft.form.appliedOn, "date", 'required min="1900-01-01" max="2200-12-31"')}</div><p id="leave-notice-days" class="leave-warning-text">${this.noticeText()}</p></fieldset><div class="leave-actions"><button type="submit" class="admin-button is-primary" ${this.writable() && !readonly ? "" : "disabled"}>작성본 서버 저장</button>${current && ["draft", "rejected"].includes(current.status) ? `<button type="button" class="admin-button" data-leave-transition="submit" data-request="${current.id}" ${this.writable() && !this.dirty ? "" : "disabled"}>저장본 신청 제출</button>` : ""}<button type="button" class="admin-button is-subtle" data-leave-action="print-draft">서식 인쇄·PDF</button><button type="button" class="admin-button is-subtle" data-leave-action="download-draft">작성본 내려받기</button></div><p class="leave-caption">서명란은 인쇄 후 직접 서명합니다. 인쇄·파일 내려받기만으로 서버 신청이나 교육원장 결재가 완료되지는 않습니다.</p></form></section><aside class="leave-live"><section class="admin-card leave-card"><h2>작성 내용 미리보기</h2><div class="leave-application-days"><span>신청일수</span><strong id="leave-live-units">${formatLeaveDays(this.draftUnits())}<small>일</small></strong></div><p id="leave-live-kind">${esc(kindLabels[this.draft.form.kind])} · ${annual ? "확정 연차와 대조" : "연차 사용과 별도 집계"}</p><div id="leave-live-balance">${this.liveBalance()}</div><p class="leave-caption">신청서의 월별 합계에는 현재 신청분을 한 번만 포함합니다. 승인 대기·예약·사용은 원장에서 구분합니다.</p></section><section class="admin-card leave-card"><h2>원본 서식의 확인 사항</h2><p>연차 사용 합계는 당일 신청하는 연차를 포함합니다. 기존 누계를 이관할 때 현재 신청분을 중복 등록하지 마세요.</p><p>병가·경조휴가의 인정·증빙은 담당자가 해당 조항으로 검토합니다. 일반 공동 문서 보관함에 진단서를 자동 공유하지 않습니다.</p></section></aside></div>`;
  }
  private allocationView(readonly = false) {
    if (!this.draft.allocations.length) return '<p class="leave-empty">시작일과 종료일을 입력한 뒤 날짜별 일수를 만들어 주세요.</p>';
    return `<table class="admin-table"><thead><tr><th scope="col">신청일</th><th scope="col">사용 일수</th></tr></thead><tbody>${this.draft.allocations.map((allocation, index) => `<tr><td>${esc(allocation.date)}</td><td><select aria-label="${esc(allocation.date)} 사용 일수" data-allocation="${index}" ${readonly ? "disabled" : ""}>${[[4, "1일"], [3, "반차+반반차 · 0.75일"], [2, "반차 · 0.5일"], [1, "반반차 · 0.25일"], [0, "신청에서 제외"]].map(([units, label]) => `<option value="${units}" ${Number(units) === allocation.units ? "selected" : ""}>${label}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table>`;
  }
  private generateAllocations(): LeaveAllocation[] {
    if (this.draft.form.kind === "annual") return workingAllocations(this.draft.start, this.draft.end);
    if (!isLeaveDate(this.draft.start) || !isLeaveDate(this.draft.end) || this.draft.end < this.draft.start) throw new Error("시작일과 종료일을 확인해 주세요.");
    const first = Date.parse(this.draft.start + "T00:00:00Z"), last = Date.parse(this.draft.end + "T00:00:00Z");
    if ((last - first) / 86400000 > 365) throw new Error("한 신청의 기간은 1년 이내로 나누어 작성해 주세요.");
    const dates: LeaveAllocation[] = [];
    for (let stamp = first; stamp <= last; stamp += 86400000) dates.push({ date: new Date(stamp).toISOString().slice(0, 10), units: 4 });
    return dates;
  }
  private noticeText() {
    if (!this.draft.start || !isLeaveDate(this.draft.form.appliedOn)) return "제19조④: 연차 사용 14일 전까지 결재를 받는 기준입니다.";
    const days = (Date.parse(this.draft.start + "T00:00:00Z") - Date.parse(this.draft.form.appliedOn + "T00:00:00Z")) / 86400000;
    return this.draft.form.kind === "annual" && days < 14 ? "14일 전 결재 기준을 충족하지 않는 일정입니다. 제출일과 승인일을 담당자가 확인해야 합니다. 원문에는 예외 규정이 없습니다." : "제19조④의 14일 전 결재 기준을 확인해 주세요. 신청일과 실제 승인일은 별도로 기록합니다.";
  }
  private draftUnits() { return this.draft.allocations.reduce((sum, item) => sum + (Number.isInteger(item.units) && item.units > 0 && item.units <= 4 ? item.units : 0), 0); }
  private liveBalance() {
    const grant = this.selectedGrant();
    if (!grant) return '<p class="leave-warning-text">확정 부여분이 없어 잔여 연차를 확정하지 않습니다.</p>';
    const existing = this.snapshot?.requests.find(request => request.id === this.draft.id);
    const balance = leaveBalance(grant, this.snapshot?.requests ?? []);
    const counted = existing && existing.form.kind === "annual" && existing.form.grantId === grant.id && ["approved", "used", "cancelRequested"].includes(existing.status) ? existing.units : 0;
    const projected = balance.availableUnits + counted - (this.draft.form.kind === "annual" ? this.draftUnits() : 0);
    return `<dl class="leave-preview-numbers"><div><dt>현재 신청 가능</dt><dd>${formatLeaveDays(balance.availableUnits)}일</dd></div><div><dt>작성분 반영 후 참고</dt><dd class="${projected < 0 ? "is-negative" : ""}">${formatLeaveDays(projected)}일</dd></div></dl><p class="leave-caption">미제출 작성분은 실제 원장에서 차감되지 않습니다.</p>`;
  }
  private requestsTable(requests: LeaveRequest[], management = false) {
    if (!requests.length) return '<div class="leave-empty"><strong>등록된 신청이 없습니다.</strong><p>새 신청서를 작성하면 이곳에서 진행 상태를 확인할 수 있습니다.</p></div>';
    return `<div class="leave-table-scroll"><table class="admin-table"><thead><tr>${management ? '<th scope="col">직원</th>' : ""}<th scope="col">종류·기간</th><th scope="col">일수</th><th scope="col">상태</th><th scope="col">확인·처리</th></tr></thead><tbody>${requests.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(request => `<tr>${management ? `<td>${esc(request.applicant.displayName)}</td>` : ""}<td><strong>${esc(kindLabels[request.form.kind])}</strong><small>${esc(dateRange(request))}</small></td><td>${formatLeaveDays(request.units)}일</td><td><span class="leave-badge is-${request.status}">${esc(statusLabels[request.status])}</span>${request.decisionNote ? `<small>${esc(request.decisionNote)}</small>` : ""}</td><td><div class="leave-row-actions"><button type="button" class="admin-button is-subtle" data-leave-open="${request.id}">신청서 보기</button>${this.requestActions(request, management)}</div></td></tr>`).join("")}</tbody></table></div>`;
  }
  private requestActions(request: LeaveRequest, management: boolean) {
    const own = request.userId === this.scope?.userId;
    const button = (action: LeaveTransition, label: string) => `<button type="button" class="admin-button is-subtle" data-leave-transition="${action}" data-request="${request.id}" ${this.writable() ? "" : "disabled"}>${label}</button>`;
    if (!management && own) {
      if (["draft", "rejected"].includes(request.status)) return button("submit", "제출") + button("cancel", "작성 취소");
      if (request.status === "submitted") return button("cancel", "신청 철회");
      if (["approved", "used"].includes(request.status)) return button("requestCancel", "취소 요청");
    }
    if (management && !own && this.snapshot?.canManage) {
      if (request.status === "submitted") return button("approve", "승인") + button("reject", "반려");
      if (request.status === "approved") return button("markUsed", "사용 확정");
      if (request.status === "cancelRequested") return button("confirmCancel", "취소 승인") + button("denyCancel", "취소 반려");
    }
    return management && own && ["submitted", "approved", "cancelRequested"].includes(request.status) ? '<small>본인 신청은 다른 인사 담당자가 처리합니다.</small>' : "";
  }
  private approvalView() {
    if (!this.snapshot?.canManage) return `<section class="admin-card leave-card"><h2>내 승인 진행 상황</h2><p>제출한 신청은 지정 인사 담당자가 검토합니다. 다른 직원의 신청서는 표시하지 않습니다.</p>${this.requestsTable(this.ownRequests().filter(request => !["draft", "cancelled"].includes(request.status)))}</section>`;
    return `<section class="admin-card leave-card"><header><div><h2>인사 담당 검토</h2><p>본인 신청을 직접 승인할 수 없습니다. 반려·취소 검토 의견을 남깁니다.</p></div></header>${this.requestsTable(this.snapshot.requests.filter(request => ["submitted", "approved", "cancelRequested"].includes(request.status)), true)}</section>${this.managerView()}`;
  }
  private managerView() {
    const profiles = this.snapshot!.profiles;
    return `<div class="leave-columns"><section class="admin-card leave-card"><h2>직원 정보 확인</h2>${profiles.length ? `<ul class="leave-people-list">${profiles.map(profile => `<li><div><strong>${esc(profile.displayName)}</strong><span>${esc(profile.affiliation)} · ${esc(profile.jobTitle)} · 입사 ${esc(profile.hiredOn)}</span><code>${esc(profile.userId)}</code></div>${profile.verified ? '<span class="leave-badge is-approved">확인 완료</span>' : `<button type="button" class="admin-button" data-leave-verify="${profile.userId}" ${this.writable() ? "" : "disabled"}>정보 확인</button>`}</li>`).join("")}</ul>` : '<p class="leave-empty">직원이 본인 정보 확인을 요청하면 표시됩니다.</p>'}<details><summary>인사 담당자 연결·해제</summary><form id="leave-manager-form" class="leave-form"><label>기존 프로젝트 참여자의 계정번호<input name="userId" required pattern="[0-9a-fA-F-]{36}" maxlength="36" placeholder="내 계정의 권한 연결용 계정번호"></label><label>처리<select name="enabled"><option value="true">인사 담당자로 연결</option><option value="false">인사 담당자 해제</option></select></label><button type="submit" class="admin-button" ${this.writable() ? "" : "disabled"}>담당자 변경</button><p class="leave-caption">계정·프로젝트 참여와 서버 권한을 검증합니다. 마지막 담당자는 해제할 수 없습니다.</p></form><p class="leave-caption">현재 담당자 ${this.snapshot!.managerIds.length}명</p></details></section><section class="admin-card leave-card"><h2>연차 부여·기존 사용량 이관</h2><p>참고표와 출근 근거를 대조한 뒤 담당자가 관리 기간과 일수를 확정합니다.</p><label class="leave-existing-grant">부여 기록 선택<select id="leave-grant-existing"><option value="">새 관리 기간 등록</option>${this.snapshot!.grants.map(grant => `<option value="${grant.id}" ${grant.id === this.grant.id ? "selected" : ""}>${esc(profiles.find(profile => profile.userId === grant.userId)?.displayName || "직원")} · ${esc(grant.periodStart)} ~ ${esc(grant.periodEnd)}</option>`).join("")}</select></label><p class="leave-caption">${this.grant.revision ? `기존 부여 기록 정정 · 버전 ${this.grant.revision} · 기간과 직원은 유지되며 변경 전후 이력이 남습니다.` : "새 관리 기간 등록 · 확정 전에 기간과 기준을 확인하세요."}</p><form id="leave-grant-form" class="leave-form"><label>직원<select name="userId" required><option value="">선택하세요</option>${profiles.map(profile => `<option value="${profile.userId}" ${profile.userId === this.grant.userId ? "selected" : ""}>${esc(profile.displayName)}${profile.verified ? "" : " · 확인 전"}</option>`).join("")}</select></label><div class="leave-fields">${htmlField("관리 시작일", "start", this.grant.start, "date", "required")}${htmlField("관리 종료일", "end", this.grant.end, "date", "required")}${htmlField("확정 부여일수", "days", this.grant.days, "number", 'required min="0" max="365" step="0.25"')}</div><label>기존 월별 사용량 (선택)<textarea name="opening" rows="3" placeholder="YYYY-MM=사용일수 형식으로 한 줄에 한 달씩 입력">${esc(this.grant.opening)}</textarea></label><label class="leave-checkbox"><input type="checkbox" name="includesCurrent" ${this.grant.includesCurrent ? "checked" : ""}>이 누계에 현재 작성 중인 미등록 연차 신청분이 포함됨</label><p class="leave-caption">체크하면 작성 중인 본인 신청의 날짜별 일수를 해당 월 누계에서 빼고 이전 사용량만 이관합니다. 이후 그 신청을 한 번 등록하세요. 이미 서버에 등록된 신청에는 적용하지 않습니다.</p>${htmlField("발생·출근 확인 기준일", "asOf", this.grant.asOf, "date", "required")}<label>해당 관리 기간의 출근율 확인<select name="attendance80" required><option value="no" ${!this.grant.attendance80 ? "selected" : ""}>확인 · 80% 미만 또는 첫해 월 개근 기준</option><option value="yes" ${this.grant.attendance80 ? "selected" : ""}>확인 · 80% 이상</option></select></label>${htmlField("확인된 개근 개월 수", "confirmedFullMonths", this.grant.confirmedFullMonths, "number", 'required min="0" max="12" step="1"')}<p class="leave-caption">첫해는 기준일까지 실제 완료한 월 개근 일수만 확정합니다. 출근율 80% 미만은 월 개근 기준이며 확인 전 최대 일수를 미리 부여하지 않습니다.</p><label>출근 확인·부여·이관 근거<textarea name="note" rows="3" required maxlength="1000" placeholder="관리 기간의 기준, 개근/출근율 확인, 기존 원장 대조 근거를 기록하세요.">${esc(this.grant.note)}</textarea></label><button type="submit" class="admin-button" ${this.writable() ? "" : "disabled"}>부여·이관 확정</button><p class="leave-caption">확정한 기간은 겹쳐 등록할 수 없습니다. 기존 기록은 위에서 선택해 정정 근거와 함께 갱신합니다. 사용·예약보다 적게 줄일 수 없으며 이전 값은 이력에 남습니다.</p></form></section></div>`;
  }
  private ledgerView() {
    const userId = this.statsUser || this.scope?.userId || "";
    const stats = monthlyLeaveStatistics(this.snapshot?.grants ?? [], this.snapshot?.requests ?? [], userId, this.statsYear);
    const total = (key: "usedUnits" | "reservedUnits" | "pendingUnits" | "openingUnits" | "otherUnits") => stats.reduce((sum, row) => sum + row[key], 0);
    const ceiling = Math.max(4, ...stats.map(row => row.usedUnits + row.reservedUnits));
    return `<section class="admin-card leave-card"><header><div><h2>월별 연차·복무 통계</h2><p>같은 원장에서 사용·예약·대기를 나누어 집계합니다. 사유와 연락처는 통계에 포함하지 않습니다.</p></div><button type="button" class="admin-button is-subtle" data-leave-action="csv">통계 CSV 내려받기</button></header><div class="leave-ledger-controls"><label>연도<input id="leave-stats-year" type="number" value="${this.statsYear}" min="1900" max="2200"></label>${this.snapshot?.canManage ? `<label>직원<select id="leave-stats-user">${this.snapshot.profiles.map(profile => `<option value="${profile.userId}" ${profile.userId === userId ? "selected" : ""}>${esc(profile.displayName)}</option>`).join("")}</select></label>` : ""}</div><div class="leave-chart" aria-label="월별 사용·예약 일수">${stats.map((row, index) => `<div class="leave-chart-month"><div class="leave-chart-track" title="${index + 1}월 사용 ${formatLeaveDays(row.usedUnits)}일, 예약 ${formatLeaveDays(row.reservedUnits)}일"><span class="is-used" style="height:${row.usedUnits / ceiling * 100}%"></span><span class="is-reserved" style="height:${row.reservedUnits / ceiling * 100}%"></span></div><span>${index + 1}월</span></div>`).join("")}</div><div class="leave-chart-key"><span>● 사용·이관</span><span>● 승인 예약</span></div><div class="leave-table-scroll"><table class="admin-table"><thead><tr><th scope="col">월</th><th scope="col">기존 이관</th><th scope="col">신규 사용 완료</th><th scope="col">승인 예약</th><th scope="col">연차 신청 대기</th><th scope="col">기타 복무 (승인·사용)</th></tr></thead><tbody>${stats.map((row, index) => `<tr><th scope="row">${index + 1}월</th><td>${formatLeaveDays(row.openingUnits)}</td><td>${formatLeaveDays(row.usedUnits - row.openingUnits)}</td><td>${formatLeaveDays(row.reservedUnits)}</td><td>${formatLeaveDays(row.pendingUnits)}</td><td>${formatLeaveDays(row.otherUnits)}</td></tr>`).join("")}</tbody><tfoot><tr><th scope="row">합계 (일)</th><td>${formatLeaveDays(total("openingUnits"))}</td><td>${formatLeaveDays(total("usedUnits") - total("openingUnits"))}</td><td>${formatLeaveDays(total("reservedUnits"))}</td><td>${formatLeaveDays(total("pendingUnits"))}</td><td>${formatLeaveDays(total("otherUnits"))}</td></tr></tfoot></table></div>${!this.snapshot ? '<p class="leave-caption">아직 조회한 서버 원장이 없습니다. 미제출 작성분은 통계에 포함하지 않습니다.</p>' : ""}</section><section class="admin-card leave-card"><h2>원장·처리 이력</h2>${this.requestsTable((this.snapshot?.requests ?? []).filter(request => request.userId === userId))}<details><summary>처리 기록 확인</summary><ol class="leave-audit">${(this.snapshot?.events ?? []).slice().reverse().map(event => `<li><time>${esc(seoulTimestamp(event.createdAt))}</time><strong>${esc(event.action)}</strong><span>${esc(event.note)}</span></li>`).join("") || '<li>처리 기록이 없습니다.</li>'}</ol></details></section>`;
  }
  private policyView() {
    let reference = "입사일과 기준일을 입력하면 재직기간별 참고값을 계산합니다.";
    try {
      if (this.referenceHiredOn || this.profile.hiredOn) {
        const result = referenceEntitlement(this.referenceHiredOn || this.profile.hiredOn, this.referenceOn, this.confirmedMonths === "" ? undefined : Number(this.confirmedMonths), this.attendance === "unknown" ? undefined : this.attendance === "yes");
        reference = `${result.completedYears}년 ${result.completedMonths % 12}개월 재직 · ${result.referenceUnits === null ? "출근 근거 확인 전" : `${formatLeaveDays(result.referenceUnits)}일 참고`} · ${result.basis}`;
      }
    } catch (error) { reference = error instanceof Error ? error.message : "입력 기준을 확인해 주세요."; }
    return `<div class="leave-columns"><section class="admin-card leave-card"><h2>취업규칙의 재직기간별 표</h2><p>2026 직원취업규칙 제19조와 연차 사용 신청서의 단위를 반영했습니다.</p><table class="admin-table"><thead><tr><th scope="col">재직기간</th><th scope="col">표의 일수</th></tr></thead><tbody>${[["1개월 이상 1년 미만", "최대 11일 · 매월 개근 시 1일"], ["1년 이상 3년 미만", "15일"], ["3년 이상 4년 미만", "16일"], ["4년 이상 5년 미만", "17일"], ["5년 이상 6년 미만", "20일"], ["6년 이상", "21일"]].map(([period, days]) => `<tr><td>${period}</td><td>${days}</td></tr>`).join("")}</tbody></table><p>1년 이상은 출근율 80% 기준을 확인합니다. 80% 미만은 제19조②의 월 개근 기준으로 확인합니다. 1년차 11일을 입사일에 일괄 부여하지 않습니다.</p><p class="leave-caption">규칙 근거 ${esc(leavePolicyVersion)}. 첨부 취업규칙의 표이며 전체 공무원 복무규정 적용이나 최종 법정 권리 판정을 대신하지 않습니다.</p></section><section class="admin-card leave-card"><h2>내 재직기간 참고 계산</h2><form id="leave-reference-form" class="leave-form">${htmlField("입사일", "hiredOn", this.referenceHiredOn || this.profile.hiredOn, "date", "required")}${htmlField("계산 기준일", "referenceOn", this.referenceOn, "date", "required")}<label>출근율 80% 이상 여부<select name="attendance"><option value="unknown" ${this.attendance === "unknown" ? "selected" : ""}>아직 확인 전</option><option value="yes" ${this.attendance === "yes" ? "selected" : ""}>확인 · 80% 이상</option><option value="no" ${this.attendance === "no" ? "selected" : ""}>80% 미만 · 월 개근 기준</option></select></label>${htmlField("확인된 개근 개월 수 (해당 기간)", "confirmedMonths", this.confirmedMonths, "number", 'min="0" max="12" step="1"')}<button type="submit" class="admin-button is-subtle">참고 계산</button></form><p class="leave-reference-result" role="status">${esc(reference)}</p><p class="leave-caption">계산값은 확정 부여가 아닙니다. 담당자가 관리 기간·출근 근거를 확인해 원장에 부여해야 합니다.</p></section></div><section class="admin-card leave-card"><h2>사용 전에 함께 확인할 기준</h2><ul class="leave-policy-notes"><li><strong>서식의 단위</strong> 연차 1일, 반차 0.5일, 반반차 0.25일. 시간 차이로 연차를 자동 환산하지 않습니다.</li><li><strong>신청과 승인</strong> 제19조④의 사용 14일 전 결재 기준을 확인합니다. 원문에는 예외 문구가 없으므로 미충족 기록은 담당자 검토가 필요합니다.</li><li><strong>기존 누계 이관</strong> 원본 서식의 사용합계는 당일 신청을 포함합니다. 현재 신청과 기존 사용량이 두 번 차감되지 않게 기준을 선택합니다.</li><li><strong>병가·경조휴가</strong> 제24조(병가), 제22조(경조사 휴가)를 별도로 확인합니다. 병가의 연차 우선사용·유무급·진단서 요건은 담당자가 확인하고, 진단 내용은 통계에서 제외합니다.</li><li><strong>기관 결정이 필요한 항목</strong> 입사일/회계연도 관리 기준, 이월·소멸·수당·사용촉진, 경력·휴직 산입은 확인 전 자동 적용하지 않습니다. 하계·동계 휴가는 실제 지정일과 합의 없이 차감하지 않습니다.</li></ul><button type="button" class="admin-button is-subtle" data-leave-action="feedback">이 화면 개선 의견 남기기</button><p class="leave-caption">개선 의견에는 신청서 사유·연락처·직원 개인정보를 넣지 마세요. 기존 제안·검수에서 화면 개선을 기록합니다.</p></section>`;
  }
  private captureRequest() {
    const form = this.root?.querySelector<HTMLFormElement>("#leave-request-form"); if (!form) return;
    const data = new FormData(form);
    if (form.querySelector("fieldset")?.disabled) return;
    const start = String(data.get("start") || ""), end = String(data.get("end") || "");
    if (this.draft.start !== start || this.draft.end !== end) {
      this.draft.allocations = [];
      const host = this.root?.querySelector("#leave-allocations"); if (host) host.innerHTML = this.allocationView();
    }
    this.draft.start = start; this.draft.end = end;
    this.draft.form = { ...this.draft.form, kind: String(data.get("kind")) as LeaveKind, reason: String(data.get("reason") || ""), contact: String(data.get("contact") || ""), startTime: String(data.get("startTime") || ""), endTime: String(data.get("endTime") || ""), appliedOn: String(data.get("appliedOn") || ""), grantId: String(data.get("grantId") || "") || null };
    if (!this.scope) this.profile = { displayName: String(data.get("displayName") || ""), affiliation: String(data.get("affiliation") || ""), jobTitle: String(data.get("jobTitle") || ""), hiredOn: String(data.get("hiredOn") || "") };
    this.dirty = true;
    this.updateLive();
  }
  private updateLive() {
    const units = this.root?.querySelector("#leave-live-units"); if (units) units.innerHTML = `${formatLeaveDays(this.draftUnits())}<small>일</small>`;
    const kind = this.root?.querySelector("#leave-live-kind"); if (kind) kind.textContent = `${kindLabels[this.draft.form.kind]} · ${this.draft.form.kind === "annual" ? "확정 연차와 대조" : "연차 사용과 별도 집계"}`;
    const balance = this.root?.querySelector("#leave-live-balance"); if (balance) balance.innerHTML = this.liveBalance();
    const notice = this.root?.querySelector("#leave-notice-days"); if (notice) notice.textContent = this.noticeText();
    this.root?.querySelector<HTMLButtonElement>('[data-leave-transition="submit"]')?.setAttribute("disabled", "");
  }
  private captureProfile(form: HTMLFormElement) {
    const data = new FormData(form);
    this.profile = { displayName: String(data.get("displayName") || ""), affiliation: String(data.get("affiliation") || ""), jobTitle: String(data.get("jobTitle") || ""), hiredOn: String(data.get("hiredOn") || "") }; this.profileDirty = true;
  }
  private captureGrant(form: HTMLFormElement) {
    const data = new FormData(form);
    this.grant = { ...this.grant, userId: String(data.get("userId") || ""), start: String(data.get("start") || ""), end: String(data.get("end") || ""), days: String(data.get("days") || ""), opening: String(data.get("opening") || ""), note: String(data.get("note") || ""), includesCurrent: data.has("includesCurrent"), asOf: String(data.get("asOf") || ""), attendance80: data.get("attendance80") === "yes", confirmedFullMonths: String(data.get("confirmedFullMonths") || "") }; this.grantDirty = true;
  }
  private validateDraft() {
    const allocations = validateAllocations(this.draft.allocations.filter(allocation => allocation.units > 0));
    if (!allocations.length) throw new Error("신청할 날짜와 일수를 한 개 이상 선택해 주세요.");
    if (allocations.some(item => item.date < this.draft.start || item.date > this.draft.end)) throw new Error("선택한 기간 안에서 날짜별 일수를 다시 만들어 주세요.");
    if (!isLeaveDate(this.draft.form.appliedOn)) throw new Error("신청일을 확인해 주세요.");
    const { startTime, endTime } = this.draft.form;
    if (!!startTime !== !!endTime || [startTime, endTime].some(time => time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new Error("시각을 표기하려면 시작·종료 시각을 모두 입력해 주세요.");
    if (allocations.length === 1 && startTime && endTime <= startTime) throw new Error("같은 날의 종료 시각은 시작 시각보다 늦어야 합니다.");
    if (!this.draft.form.reason.trim()) throw new Error("연차·복무 사유를 작성해 주세요.");
    return allocations;
  }
  private printableDraft(): LeaveRequest {
    const allocations = this.validateDraft();
    const current = this.snapshot?.requests.find(request => request.id === this.draft.id);
    const now = new Date().toISOString();
    return { id: this.draft.id, userId: this.scope?.userId ?? "", applicant: profileFields(current && !["draft", "rejected"].includes(current.status) ? current.applicant : this.myProfile() ?? this.profile), form: { ...this.draft.form, grantId: this.selectedGrant()?.id ?? null }, allocations, units: allocationUnits(allocations), status: current && !this.dirty ? current.status : "draft", cancellationFrom: current?.cancellationFrom ?? null, revision: this.draft.revision, submittedAt: current?.submittedAt ?? null, decidedBy: current?.decidedBy ?? null, decidedAt: current?.decidedAt ?? null, decisionNote: current?.decisionNote ?? "", createdAt: current?.createdAt ?? now, updatedAt: current?.updatedAt ?? now };
  }
  private print(request: LeaveRequest) {
    const grant = this.snapshot?.grants.find(item => item.id === request.form.grantId);
    if (this.scope && !this.active()) { this.message("접근 권한을 다시 확인한 뒤 인쇄해 주세요.", true); return; }
    const html = renderLeavePrint(request, grant, this.snapshot?.requests ?? []);
    const popup = window.open("", "_blank");
    if (!popup) { this.download("연차-복무-신청서.html", html, "text/html;charset=utf-8"); this.message("새 창이 차단되어 인쇄용 신청서를 내려받았습니다. 파일을 열어 인쇄하거나 PDF로 저장하세요."); return; }
    popup.opener = null; popup.addEventListener("load", () => popup.print(), { once: true });
    popup.document.open(); popup.document.write(html); popup.document.close(); popup.focus();
  }
  private download(filename: string, content: string, mime: string) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  private csv() {
    if (this.scope && !this.active()) { this.message("접근 권한을 다시 확인한 뒤 내보내 주세요.", true); return; }
    const userId = this.statsUser || this.scope?.userId || "";
    const rows = monthlyLeaveStatistics(this.snapshot?.grants ?? [], this.snapshot?.requests ?? [], userId, this.statsYear);
    const lines = [["월", "기존 이관(일)", "신규 사용 완료(일)", "승인 예약(일)", "연차 신청 대기(일)", "기타 복무 승인·사용(일)"], ...rows.map((row, index) => [`${this.statsYear}-${String(index + 1).padStart(2, "0")}`, formatLeaveDays(row.openingUnits), formatLeaveDays(row.usedUnits - row.openingUnits), formatLeaveDays(row.reservedUnits), formatLeaveDays(row.pendingUnits), formatLeaveDays(row.otherUnits)])];
    this.download(`연차-복무-월별통계-${this.statsYear}.csv`, "\uFEFF" + lines.map(row => row.map(leaveCsvCell).join(",")).join("\r\n"), "text/csv;charset=utf-8");
    this.message("사유·연락처를 제외한 월별 통계를 내려받았습니다.");
  }
  private openRequest(id: string) {
    const request = this.snapshot?.requests.find(item => item.id === id); if (!request) return;
    if (this.dirty && !window.confirm("현재 미저장 작성 내용을 닫고 선택한 신청서를 볼까요?")) return;
    if (request.userId !== this.scope?.userId) {
      this.print(request); this.message("열람 권한이 확인된 신청서를 인쇄용 화면으로 열었습니다."); return;
    }
    this.draft = { id: request.id, revision: request.revision, form: structuredClone(request.form), allocations: structuredClone(request.allocations), start: request.allocations[0]?.date ?? "", end: request.allocations.at(-1)?.date ?? "", applicant: profileFields(request.applicant) };
    this.dirty = false; this.tab = "form"; this.render();
  }
  private async transition(id: string, action: LeaveTransition) {
    if (!this.writable()) return;
    const request = this.snapshot?.requests.find(item => item.id === id); if (!request) return;
    if (this.dirty && id === this.draft.id) { this.message("먼저 작성 변경분을 저장한 뒤 처리해 주세요.", true); return; }
    let comment = "";
    if (["reject", "confirmCancel", "denyCancel", "requestCancel", "approve", "markUsed"].includes(action)) {
      const entered = window.prompt(action === "approve" ? "승인 근거·14일 전 결재 기준 확인 내용을 남겨 주세요." : action === "markUsed" ? "실제 사용일과 사용 확인 근거를 남겨 주세요." : "검토·취소 사유를 남겨 주세요. (민감한 상세 건강정보 제외)", "");
      if (entered === null) return;
      comment = entered.trim();
      if (!comment) { this.message("처리 근거를 입력해 주세요.", true); return; }
    }
    if (action === "submit" && request.form.kind === "annual" && request.allocations.some(allocation => allocation.units < 4) && (!request.form.startTime || !request.form.endTime)) { this.message("반차·반반차 신청에는 시작·종료 시각을 모두 입력한 뒤 저장해 주세요. 일수는 시간 차이로 환산하지 않습니다.", true); return; }
    if (action === "submit" && !window.confirm("이 저장본을 인사 담당자에게 제출할까요? 제출 후에는 검토 기록으로 관리합니다.")) return;
    await this.send({ type: "transition", id, expectedRevision: request.revision, action, comment });
  }
  private async grantSubmit(form: HTMLFormElement) {
    this.captureGrant(form);
    try {
      const totalUnits = quarters(this.grant.days);
      const openingUsage = this.grant.opening.trim() ? this.grant.opening.trim().split(/\r?\n/).map(line => {
        const match = /^\s*(\d{4}-\d{2})\s*=\s*(\d+(?:\.\d+)?)\s*$/.exec(line);
        if (!match || !isLeaveDate(`${match[1]}-01`)) throw new Error("기존 사용량은 YYYY-MM=일수 형식으로 한 줄에 한 달씩 입력해 주세요.");
        return { month: match[1], units: quarters(match[2]) };
      }) : [];
      if (new Set(openingUsage.map(row => row.month)).size !== openingUsage.length) throw new Error("같은 월의 이관 사용량이 중복되어 있습니다.");
      if (this.grant.includesCurrent) {
        if (this.grant.userId !== this.scope?.userId || this.draft.revision !== 0 || this.draft.form.kind !== "annual") throw new Error("현재 미등록 본인 연차 신청분에만 누계 포함 보정을 적용할 수 있습니다.");
        const current = this.validateDraft();
        for (const allocation of current) {
          if (allocation.date < this.grant.start || allocation.date > this.grant.end) throw new Error("현재 작성 신청일이 이관할 관리 기간 밖에 있습니다.");
          const month = openingUsage.find(row => row.month === allocation.date.slice(0, 7));
          if (!month || month.units < allocation.units) throw new Error("월별 누계가 현재 신청분보다 적습니다. 누계 포함 여부를 다시 확인해 주세요.");
          month.units -= allocation.units;
        }
      }
      if (openingUsage.reduce((sum, row) => sum + row.units, 0) > totalUnits) throw new Error("이관 사용합계가 확정 부여일수보다 많습니다.");
      if (!window.confirm(`부여 ${formatLeaveDays(totalUnits)}일, 이전 사용 ${formatLeaveDays(openingUsage.reduce((sum, row) => sum + row.units, 0))}일을 근거와 함께 확정할까요?`)) return;
      await this.send({ type: "grant", id: this.grant.id, expectedRevision: this.grant.revision, basis: { asOf: this.grant.asOf, attendance80: this.grant.attendance80, confirmedFullMonths: Number(this.grant.confirmedFullMonths || 0) }, userId: this.grant.userId, periodStart: this.grant.start, periodEnd: this.grant.end, totalUnits, openingUsage, note: this.grant.note.trim() + (this.grant.includesCurrent ? " [미등록 현재 신청분을 누계에서 제외하여 이관]" : "") });
    } catch (error) { this.message(error instanceof Error ? error.message : "이관 입력을 확인해 주세요.", true); }
  }
  private bind() {
    if (!this.root || !this.abort) return;
    const signal = this.abort.signal;
    this.root.addEventListener("input", event => {
      const target = event.target as HTMLElement;
      if (target.closest("#leave-request-form")) this.captureRequest();
      const profileForm = target.closest<HTMLFormElement>("#leave-profile-form"); if (profileForm) this.captureProfile(profileForm);
      const grantForm = target.closest<HTMLFormElement>("#leave-grant-form"); if (grantForm) this.captureGrant(grantForm);
    }, { signal });
    this.root.addEventListener("change", event => {
      const target = event.target as HTMLInputElement | HTMLSelectElement;
      if (target.dataset.allocation !== undefined) {
        this.draft.allocations[Number(target.dataset.allocation)].units = Number(target.value);
        this.dirty = true; this.updateLive();
      }
      if (target.closest("#leave-request-form")) this.captureRequest();
      if (target.id === "leave-stats-year" && Number.isInteger(Number(target.value)) && Number(target.value) >= 1900 && Number(target.value) <= 2200) { this.statsYear = Number(target.value); this.render(); }
      if (target.id === "leave-grant-existing") {
        if (this.grantDirty && !window.confirm("미확정 부여 입력을 닫고 선택한 기록을 볼까요?")) { this.render(); return; }
        const grant = this.snapshot?.grants.find(item => item.id === target.value);
        this.grant = grant ? { id: grant.id, revision: grant.revision, userId: grant.userId, start: grant.periodStart, end: grant.periodEnd, days: formatLeaveDays(grant.totalUnits), opening: grant.openingUsage.map(row => `${row.month}=${formatLeaveDays(row.units)}`).join("\n"), note: grant.note, includesCurrent: false, asOf: grant.basis.asOf, attendance80: grant.basis.attendance80, confirmedFullMonths: String(grant.basis.confirmedFullMonths) } : this.newGrant();
        this.grantDirty = false; this.render();
      }
      if (target.id === "leave-stats-user") { this.statsUser = target.value; this.render(); }
    }, { signal });
    this.root.addEventListener("submit", event => {
      const form = event.target as HTMLFormElement;
      event.preventDefault(); if (this.busy) return;
      if (form.id === "leave-profile-form") { this.captureProfile(form); void this.send({ type: "saveProfile", expectedRevision: this.profileBaseRevision, profile: profileFields(this.profile) }); }
      if (form.id === "leave-request-form") {
        this.captureRequest();
        try { const allocations = this.validateDraft(); void this.send({ type: "saveRequest", id: this.draft.id, expectedRevision: this.draft.revision, allocations, form: { ...this.draft.form, grantId: this.draft.form.kind === "annual" ? this.selectedGrant()?.id ?? null : null } }); }
        catch (error) { this.message(error instanceof Error ? error.message : "입력을 확인해 주세요.", true); }
      }
      if (form.id === "leave-grant-form") void this.grantSubmit(form);
      if (form.id === "leave-manager-form") { const data = new FormData(form); void this.send({ type: "setManager", userId: String(data.get("userId") || "").trim(), enabled: data.get("enabled") === "true" }); }
      if (form.id === "leave-reference-form") {
        const data = new FormData(form); this.referenceHiredOn = String(data.get("hiredOn") || ""); this.referenceOn = String(data.get("referenceOn") || ""); this.attendance = String(data.get("attendance") || "unknown"); this.confirmedMonths = String(data.get("confirmedMonths") || ""); this.render();
      }
    }, { signal });
    this.root.addEventListener("keydown", event => {
      const target = event.target as HTMLElement;
      if (target.getAttribute("role") === "tab" && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        const tabs = Array.from(this.root!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
        const index = tabs.indexOf(target as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        event.preventDefault(); tabs[next].click(); this.root?.querySelector<HTMLButtonElement>(`#${tabs[next].id}`)?.focus();
      }
    }, { signal });
    this.root.addEventListener("click", event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button"); if (!button || button.disabled || this.busy) return;
      if (button.dataset.leaveTab) { this.tab = button.dataset.leaveTab as Tab; this.render(); return; }
      if (button.dataset.leaveOpen) { this.openRequest(button.dataset.leaveOpen); return; }
      if (button.dataset.leaveTransition && button.dataset.request) { void this.transition(button.dataset.request, button.dataset.leaveTransition as LeaveTransition); return; }
      if (button.dataset.leaveVerify) { const profile = this.snapshot?.profiles.find(item => item.userId === button.dataset.leaveVerify); if (profile && window.confirm("성명·입사일과 직원 정보를 원장 근거로 확인했나요?")) void this.send({ type: "verifyProfile", userId: profile.userId, expectedRevision: profile.revision }); return; }
      switch (button.dataset.leaveAction) {
        case "new": if (this.dirty && !window.confirm("미저장 작성 내용을 닫고 새 신청서를 작성할까요?")) return; this.draft = this.newDraft(); this.dirty = false; this.tab = "form"; this.render(); break;
        case "profile-reset": if (this.profileDirty && !window.confirm("미저장 직원정보를 닫고 최신 조회본으로 다시 시작할까요?")) return; this.profile = this.myProfile() ? profileFields(this.myProfile()!) : emptyProfile(); this.profileBaseRevision = this.myProfile()?.revision ?? 0; this.profileDirty = false; this.render(); break;
        case "login": this.navigate("내 계정"); break;
        case "feedback": this.navigate("제안·검수"); break;
        case "reload": void this.reload(); break;
        case "reconcile": if (this.pending) void this.send(this.pending.command, true); break;
        case "initialize": if (window.confirm("현재 프로젝트의 인사 관리를 시작하고 본인을 첫 인사 담당자로 등록할까요? 일반 공동개발 역할과 별도인 인사 권한이 생성됩니다.")) void this.send({ type: "initialize" }); break;
        case "generate": this.captureRequest(); try { this.draft.allocations = this.generateAllocations(); this.dirty = true; this.render(); this.message("날짜별 초안을 만들었습니다. 공휴일·실제 근무일과 일수를 확인하세요."); } catch (error) { this.message(error instanceof Error ? error.message : "기간을 확인해 주세요.", true); } break;
        case "print-draft": this.captureRequest(); try { this.print(this.printableDraft()); } catch (error) { this.message(error instanceof Error ? error.message : "신청서 입력을 확인해 주세요.", true); } break;
        case "download-draft": this.captureRequest(); try { this.download("연차-복무-작성본.json", JSON.stringify({ format: "leave-form-draft-1", localCopyOnly: true, serverSubmissionNotPerformedByExport: true, preparedAt: new Date().toISOString(), request: this.printableDraft() }, null, 2), "application/json;charset=utf-8"); this.message("개인 작성본을 내려받았습니다. 서버 제출 여부는 원장에서 별도로 확인하세요."); } catch (error) { this.message(error instanceof Error ? error.message : "신청서 입력을 확인해 주세요.", true); } break;
        case "csv": this.csv(); break;
      }
    }, { signal });
  }
}
