import { formatLeaveSheetDate, leaveSheetWeekday, renderLeaveApplicationSheet, renderLeaveSheetAllocationCategories, renderLeaveSheetMonths, renderLeaveSheetPrint, renderLeaveSheetToolbar, type LeaveSheetData } from "./leave-application-sheet";
import { isSheetCategory, ledgerKind, sheetAllocations, sheetCategoryFor, sheetDefaultTimes } from "./leave-sheet-range";
import type { LeaveSheetCategory } from "./leave-types";
import { allocationKind } from "./leave-model";
import { parseLeaveSheetDate } from "./leave-application-sheet";
import type { LeaveAllocation, LeaveCommand, LeaveForm, LeaveGrant, LeaveKind, LeaveProfile, LeaveRepository, LeaveRequest, LeaveScope, LeaveSnapshot, LeaveTransition } from "./leave-types";
import { allocationUnits, formatLeaveDays, isLeaveDate, kindLabels, leaveBalance, leaveCsvCell, leavePolicyVersion, monthlyLeaveStatistics, referenceEntitlement, leaveSheetProjection, renderLeavePrint, statusLabels, validateAllocations, validateScheduleAllocations, workingAllocations, allocationForPreset, formatLeaveHours, formatLeaveDuration, leaveApprovalStageLabel } from "./leave-model";

type Tab = "home" | "form" | "approval" | "ledger" | "policy";
type SubmitCommand = Extract<LeaveCommand, { type: "transition" }> & { action: "submit" };
type ProfileFields = Omit<LeaveProfile, "userId" | "verified" | "revision">;
type RequestDraft = { sheetCategory: LeaveSheetCategory | null; sheetCategories: LeaveSheetCategory[]; dayInput: string | null; rangeExpanded: boolean; rangeError: string; viceApproverId: string; directorApproverId: string; id: string; revision: number; form: LeaveForm; allocations: LeaveAllocation[]; start: string; end: string; applicant: ProfileFields };
type GrantDraft = { id: string; revision: number; userId: string; start: string; end: string; days: string; opening: string; note: string; includesCurrent: boolean; asOf: string; attendance80: boolean; confirmedFullMonths: string };
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
const koreanToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const seoulTimestamp = (value: string) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)) + " KST";
const emptyProfile = (): ProfileFields => ({ displayName: "", affiliation: "", jobTitle: "", hiredOn: "", defaultContact: "" });
const profileFields = (profile: ProfileFields): ProfileFields => ({ displayName: profile.displayName, affiliation: profile.affiliation, jobTitle: profile.jobTitle, hiredOn: profile.hiredOn, defaultContact: profile.defaultContact ?? "" });
const dateRange = (request: Pick<LeaveRequest, "allocations">) => request.allocations.length ? `${request.allocations[0].date} ~ ${request.allocations.at(-1)!.date}` : "날짜 미입력";
const quarters = (value: string) => { const units = Number(value) * 4; if (!value.trim() || !Number.isInteger(units * 2) || units < 0) throw new Error("일수는 1시간(0.125일) 단위의 0 이상 값으로 입력해 주세요."); return units; };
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
  private profileEditing = false;
  private nominationDirty = false;
  private addDate = koreanToday();
  private profileBaseRevision = 0;
  private grantDirty = false;
  private tab: Tab = "form";
  private template: "pdf" | "detailed" = "pdf";
  private status = "신청서 항목을 작성하면 일수와 월별 미리보기를 바로 확인할 수 있습니다.";
  private error = false;
  private profile: ProfileFields = emptyProfile();
  private directoryContact: string | null | undefined;
  private draft = this.newDraft();
  private grant: GrantDraft = this.newGrant();
  private statsYear = Number(koreanToday().slice(0, 4));
  private statsUser = "";
  private confirmedMonths = "";
  private attendance = "unknown";
  private referenceOn = koreanToday();
  private referenceHiredOn = "";
  private pending: { id: string; command: LeaveCommand; afterSave?: SubmitCommand } | null = null;
  private readonly beforeUnload = (event: BeforeUnloadEvent) => { if (this.root && this.hasPendingWork) { event.preventDefault(); event.returnValue = ""; } };

  constructor(private readonly repository: LeaveRepository | null, private readonly onAccessLost: () => void = () => {}, private readonly navigate: (page: string) => void = () => {}) {}
  get mounted() { return this.root !== null && this.root.isConnected; }
  get hasPendingWork() { return this.dirty || this.profileDirty || this.grantDirty || this.nominationDirty || this.busy || !!this.pending; }
  view() { return '<section id="leave-workspace" class="leave-workspace" aria-label="연차·복무 작업실"></section>'; }
  private newDraft(): RequestDraft {
    return { sheetCategory: "annual", sheetCategories: ["annual"], dayInput: null, rangeExpanded: false, rangeError: "", viceApproverId: "", directorApproverId: "", id: crypto.randomUUID(), revision: 0, form: { kind: "annual", reason: "개인사유", contact: this.directoryContact ?? this.myProfile()?.defaultContact ?? this.profile.defaultContact ?? "", ...sheetDefaultTimes("annual"), appliedOn: koreanToday(), grantId: null }, allocations: [], start: "", end: "", applicant: emptyProfile() };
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
    this.directoryContact = undefined;
    this.snapshot = null; this.profile = emptyProfile(); this.draft = this.newDraft(); this.dirty = false; this.profileDirty = false; this.profileBaseRevision = 0; this.profileEditing = false; this.nominationDirty = false; this.pending = null;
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
  private annualDates() {
    return this.draft.allocations.filter(row => allocationKind(this.draft.form, row) === "annual").map(row => row.date).sort();
  }
  private selectedGrant(): LeaveGrant | undefined {
    const own = this.ownGrants();
    const annualDates = this.annualDates();
    return own.find(grant => grant.id === this.draft.form.grantId) ?? own.find(grant => grant.periodStart <= (annualDates[0] || this.draft.start || koreanToday()) && grant.periodEnd >= (annualDates.at(-1) || this.draft.end || this.draft.start || koreanToday()));
  }
  private message(text: string, error = false) {
    this.status = text; this.error = error;
    const status = this.root?.querySelector<HTMLElement>("#leave-status");
    if (status) { status.textContent = text; status.classList.toggle("is-error", error); status.setAttribute("role", error ? "alert" : "status"); }
  }
  private accept(snapshot: LeaveSnapshot) {
    this.snapshot = snapshot;
    if (Object.hasOwn(snapshot, "directoryContact")) this.directoryContact = snapshot.directoryContact;
    else if (snapshot.directoryApplicant && !snapshot.directoryApplicant.displayName) this.directoryContact = "";
    const mine = this.myProfile();
    if (mine && !this.profileDirty) { this.profile = profileFields(mine); this.profileBaseRevision = mine.revision; }
    if (this.draft.revision === 0 && !this.dirty) this.draft.form.contact = this.directoryContact ?? mine?.defaultContact ?? "";
    this.selectUniqueApprovers();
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
      this.directoryContact = undefined;
      this.accept(snapshot); this.suspended = false;
      this.message(this.pending ? "최신 원장을 불러왔습니다. 결과가 불명확한 요청은 ‘같은 요청으로 결과 확인’을 눌러 중복 없이 확인하세요." : "본인 계정과 프로젝트 범위의 연차·복무 기록을 불러왔습니다.");
    } catch (error) {
      if (generation !== this.generation) return;
      this.suspended = true;
      this.message(error instanceof Error ? error.message : "기록을 읽지 못했습니다. 작성 내용은 이 창에 유지합니다.", true);
      if ((error as { code?: string }).code === "access") this.onAccessLost();
    } finally { if (generation === this.generation) { this.busy = false; this.render(); } }
  }
  private async send(command: LeaveCommand, retry = false, afterSave?: SubmitCommand): Promise<boolean> {
    if (!this.repository || !this.scope || this.busy || this.suspended || (!retry && this.pending)) return false;
    const operation = retry ? this.pending : { id: crypto.randomUUID(), command: structuredClone(command), afterSave };
    if (!operation) return false;
    const generation = this.generation, scope = { ...this.scope };
    this.pending = operation; this.busy = true; this.render();
    try {
      const snapshot = await this.repository.command(scope, operation.command, operation.id);
      if (generation !== this.generation) return false;
      this.accept(snapshot); this.pending = null;
      if (operation.command.type === "saveProfile") { this.profileDirty = false; this.profileEditing = false; this.profileBaseRevision = this.myProfile()?.revision ?? 0; }
      if (operation.command.type === "saveRequest" || operation.command.type === "transition") {
        const commandId = "id" in operation.command ? operation.command.id : "";
        const current = snapshot.requests.find(request => request.id === commandId);
        if (current && current.id === this.draft.id && current.revision === operation.command.expectedRevision + 1) { this.draft.revision = current.revision; this.dirty = false; if (operation.command.type === "transition") this.nominationDirty = false; }
      }
      if (operation.command.type === "grant") { this.grant = { ...this.newGrant(), userId: this.grant.userId }; this.grantDirty = false; }
      if (operation.command.type === "transition" && operation.command.action === "submit") {
        const submittedId = operation.command.id;
        const submitted = snapshot.requests.find(row => row.id === submittedId && row.userId === scope.userId);
        if (!submitted || submitted.status === "draft" || submitted.revision <= operation.command.expectedRevision)
          throw new Error("승인 요청 상태를 확인할 수 없습니다. 기록을 새로고침해 주세요.");
        this.tab = "approval";
        this.message(`승인 요청을 확인했습니다. 현재 상태: ${leaveApprovalStageLabel(submitted)}.`);
      } else this.message("서버 기록을 확인했습니다. 사용 내역과 통계를 함께 갱신했습니다.");
    } catch (error) {
      if (generation !== this.generation) return false;
      const uncertain = !!(error as { mayHaveCommitted?: boolean }).mayHaveCommitted || (error as { code?: string }).code === "indeterminate";
      this.pending = uncertain ? operation : null;
      this.message(uncertain ? "저장 응답을 확인하지 못했습니다. 성공 여부를 단정하지 않습니다. 같은 요청으로 결과를 확인하기 전에는 새 쓰기를 잠급니다." : error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 작성 내용은 유지합니다.", true);
      if ((error as { code?: string }).code === "access") this.onAccessLost();
      return false;
    } finally { if (generation === this.generation) { this.busy = false; this.render(); } }
    const next = operation.afterSave;
    if (next && generation === this.generation) {
      // Replaying a save receipt returns today's snapshot. Never submit a different
      // revision if another window edited the application after our original save.
      const saved = this.ownRequests().find(request => request.id === next.id);
      if (saved?.status !== "draft" || saved.revision !== next.expectedRevision) {
        this.message("다른 창에서 신청서가 변경되었습니다. 최신 작성본을 다시 열어 결재 내용을 확인해 주세요.", true);
        return false;
      }
      return this.send(next);
    }
    return true;
  }
  private heading() {
    return `<header class="leave-heading"><div><p class="leave-eyebrow">PEOPLE · LEAVE & SERVICE</p><h1>연차·복무</h1><p>신청서 한 장에서 기록과 통계까지 연결합니다.</p></div><button type="button" class="admin-button is-primary" data-leave-action="new">＋ 신청서 작성</button></header>`;
  }
  private connection() {
    if (!this.scope || !this.repository) return `<div class="leave-connection is-local"><strong>이 창의 작성 · 미제출</strong><span>작성과 인쇄는 가능합니다. 서버 기록·승인은 로그인과 인사 권한 확인 후 이용합니다. 창을 닫기 전에 작성본을 내려받으세요.</span><button type="button" class="admin-button is-subtle" data-leave-action="login">로그인</button></div>`;
    const initialized = this.snapshot?.initialized;
    return `<div class="leave-connection"><strong>${this.busy ? "기록 확인 중" : this.suspended ? "접근 재확인 필요" : this.snapshot?.canManage ? "인사 담당자 · 서버 권한 확인" : this.snapshot?.canReview ? "지정 결재자 · 서버 권한 확인" : "본인 기록 · 서버 권한 확인"}</strong><span>${initialized ? "본인 신청과 지정 인사 담당자의 처리 내역을 연결합니다." : "인사 관리가 아직 시작되지 않았습니다. 시작 전 작성 내용은 자동 제출되지 않습니다."}</span><button type="button" class="admin-button is-subtle" data-leave-action="reload" ${this.busy ? "disabled" : ""}>기록 새로고침</button>${this.snapshot?.canInitialize && !initialized ? `<button type="button" class="admin-button" data-leave-action="initialize" ${this.busy || this.pending ? "disabled" : ""}>인사 관리 시작</button>` : ""}</div>`;
  }
  private render() {
    if (!this.root) return;
    const focus = this.root.contains(document.activeElement) ? (document.activeElement as HTMLElement).id : "";
    this.abort?.abort(); this.abort = new AbortController();
    if (this.scope && this.suspended) {
      this.root.innerHTML = `${this.heading()}${this.connection()}<section class="admin-card leave-card"><h2>인사 기록 접근을 확인하고 있습니다</h2><p>본인 계정과 프로젝트 권한을 다시 확인하는 동안 이전 직원 정보·신청서·통계를 화면에서 닫습니다. 작성 중인 내용은 메모리에 보존하며 자동 제출하지 않습니다.</p><p id="leave-status" class="leave-status ${this.error ? "is-error" : ""}" role="${this.error ? "alert" : "status"}">${esc(this.status)}</p><button type="button" class="admin-button" data-leave-action="reload" ${this.busy ? "disabled" : ""}>접근·기록 다시 확인</button></section>`;
      this.root.setAttribute("aria-busy", String(this.busy)); this.bind(); return;
    }
    const tabs: [Tab, string][] = [["form", "신청서 작성"], ["approval", "승인 요청"], ["ledger", "통계·원장"], ["policy", "기관 규칙"]];
    this.root.innerHTML = `${this.heading()}${this.connection()}<div class="leave-tabs" role="tablist" aria-label="연차·복무 화면">${tabs.map(([tab, label]) => `<button type="button" id="leave-tab-${tab}" role="tab" aria-selected="${this.tab === tab}" aria-controls="leave-panel" tabindex="${this.tab === tab ? 0 : -1}" data-leave-tab="${tab}">${label}${tab === "approval" && (this.snapshot?.canManage || this.snapshot?.canReview) ? `<span class="leave-count">${this.snapshot.requests.filter(request => ["submitted", "cancelRequested"].includes(request.status)).length}</span>` : ""}</button>`).join("")}</div><p id="leave-status" class="leave-status ${this.error ? "is-error" : ""}" role="${this.error ? "alert" : "status"}" aria-live="polite">${esc(this.status)}</p>${this.pending ? '<div class="leave-warning"><strong>처리 결과 확인 대기</strong><p>동일 요청번호로 서버 기록을 확인하여 이중 등록을 방지합니다.</p><button type="button" class="admin-button" data-leave-action="reconcile">같은 요청으로 결과 확인</button></div>' : ""}<div id="leave-panel" role="tabpanel" aria-labelledby="leave-tab-${this.tab}" class="leave-panel">${this.tab === "home" ? this.homeView() : this.tab === "form" ? this.formView() : this.tab === "approval" ? this.approvalView() : this.tab === "ledger" ? this.ledgerView() : this.policyView()}</div>`;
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
    const fixed = mine && !this.profileEditing;
    const details = `<dl class="leave-person">${[["소속", mine?.affiliation], ["직위", mine?.jobTitle], ["성명", mine?.displayName], ["입사일", mine?.hiredOn], ["기본 긴급 연락처", mine?.defaultContact]].map(([key,value]) => `<div><dt>${esc(key)}</dt><dd>${esc(value || "미등록")}</dd></div>`).join("")}</dl>`;
    return `<section class="admin-card leave-card"><header><div><h2>내 직원 정보</h2><p>확인된 계정 정보가 새 신청서에 자동 연결됩니다.</p></div><span class="leave-badge ${mine?.verified ? "is-approved" : ""}">${mine?.verified ? "담당자 확인" : "확인 전"}</span></header>${fixed ? `${details}<button type="button" class="admin-button is-subtle" data-leave-action="profile-edit" ${this.writable() ? "" : "disabled"}>내 정보 정정</button><p class="leave-caption">신청서에서는 직원 정보를 직접 바꾸지 않습니다. 소속·직위·성명·입사일을 바꾸면 담당자의 재확인이 필요합니다. 기본 연락처만 바꾸면 기존 확인을 유지합니다.</p>` : `<form id="leave-profile-form" class="leave-form"><div class="leave-fields">${htmlField("소속", "affiliation", this.profile.affiliation, "text", 'required maxlength="150"')}${htmlField("직위", "jobTitle", this.profile.jobTitle, "text", 'required maxlength="100"')}${htmlField("성명", "displayName", this.profile.displayName, "text", 'required maxlength="100" autocomplete="name"')}${htmlField("입사일", "hiredOn", this.profile.hiredOn, "date", 'required min="1900-01-01" max="2200-12-31"')}${htmlField("기본 긴급 연락처", "defaultContact", this.profile.defaultContact ?? "", "tel", 'maxlength="100" autocomplete="tel"')}</div><p class="leave-caption">${this.scope ? "신원·입사 정보를 정정하면 재확인이 필요합니다. 기본 연락처만 정정하면 기존 확인을 유지합니다. 기본 연락처는 다음 새 신청서부터 채워지며 작성 중인 신청을 덮어쓰지 않습니다." : "이 창에서만 작성합니다. 계정의 직원 정보로 자동 등록되지 않습니다."}</p><button class="admin-button" type="submit" ${this.writable() ? "" : "disabled"}>직원 정보 저장·확인 요청</button>${mine ? '<button type="button" class="admin-button is-subtle" data-leave-action="profile-reset">정정 취소·최신 정보 보기</button>' : ""}</form>`}</section>`;
  }
  private homeView() {
    return `${this.balanceCards()}<div class="leave-columns"><div>${this.profileView()}<section class="admin-card leave-card"><header><h2>내 신청 내역</h2></header>${this.requestsTable(this.ownRequests())}</section></div><aside class="admin-card leave-card leave-side-note"><h2>작성부터 사용까지</h2><ol><li><strong>서식 작성</strong><span>전일·오전·오후·반반차·시간 연차를 선택합니다.</span></li><li><strong>신청·검토</strong><span>작성자 → 부원장 → 원장 순서로 결재합니다.</span></li><li><strong>사용·통계</strong><span>사용 확정과 취소가 원장과 월별 통계에 함께 반영됩니다.</span></li></ol><p>병가·경조휴가·기타 복무는 별도 종류로 기록합니다. 연차로 임의 차감하지 않습니다.</p><button type="button" class="admin-button is-subtle" data-leave-tab="policy">규칙과 확인할 기준 보기</button></aside></div>`;
  }
  private applicantFor(current?: LeaveRequest) {
    if (current && !["draft", "rejected"].includes(current.status)) return current.applicant;
    return this.snapshot?.directoryApplicant ?? this.myProfile() ?? current?.applicant ?? this.profile;
  }

  private sheetData(record?: LeaveRequest): LeaveSheetData {
    const draft = this.draft;
    const current = record ?? this.ownRequests().find(item => item.id === draft.id);
    const readonly = !!record || !!current && !["draft", "rejected"].includes(current.status);
    const saved = readonly ? current : undefined;
    const form = saved?.form ?? draft.form;
    const allocations = saved?.allocations ?? draft.allocations;
    const start = saved ? form.sheetRange?.start ?? allocations[0]?.date ?? "" : draft.start;
    const end = saved ? form.sheetRange?.end ?? allocations.at(-1)?.date ?? "" : draft.end;
    const applicantId = current?.userId ?? this.scope?.userId ?? "";
    const grants = this.snapshot?.grants ?? [];
    const grant = saved
      ? grants.find(item => item.userId === applicantId && (form.grantId ? item.id === form.grantId : item.periodStart <= start && item.periodEnd >= end))
      : this.selectedGrant();
    const projection = leaveSheetProjection(saved ?? {
      id: draft.id, userId: applicantId, revision: draft.revision, status: "draft", form, allocations,
    }, grant, this.snapshot?.requests, grants);
    const limitedHistory = !!this.scope && applicantId !== this.scope.userId && !this.snapshot?.canManage && !saved?.sheetProjection;
    const monthNote = limitedHistory ? "해당 신청 시점의 직원 월별 누계가 제공되지 않았습니다."
      : !this.active() ? "원장 미연결 · 현재 작성 중인 신청 일수만 표시합니다." : undefined;
    const years = projection.years.length ? projection.years : [Number(koreanToday().slice(0, 4))];
    return {
      person: saved?.applicant ?? this.applicantFor(current),
      localIdentity: !this.scope, readonly,
      category: (saved ? sheetCategoryFor(form, allocations) : draft.sheetCategory) ?? "",
      categories: saved ? form.sheetRange?.categories ?? [sheetCategoryFor(form, allocations) ?? ""] : draft.sheetCategories,
      start, end, rangeExpanded: saved ? start !== end : draft.rangeExpanded,
      startTime: form.startTime || allocations[0]?.startTime, endTime: form.endTime || allocations.at(-1)?.endTime,
      days: saved ? formatLeaveDays(saved.units) : draft.dayInput ?? (allocations.length ? formatLeaveDays(this.draftUnits()) : ""),
      reason: form.reason, contact: form.contact, appliedOn: form.appliedOn,
      totalUnits: projection.totalUnits,
      remainingUnits: limitedHistory || (!saved && this.sheetDateError()) ? null : projection.remainingUnits,
      months: years.map(year => ({
        year, units: Array.from({ length: 12 }, (_, index) => {
          const month = `${year}-${String(index + 1).padStart(2, "0")}`;
          return limitedHistory ? null : projection.rows.find(row => row.month === month)?.annualUnits ?? 0;
        }),
      })),
      monthNote, approvals: current?.approval, allocations,
    };
  }

  private formView() {
    const current = this.ownRequests().find(request => request.id === this.draft.id);
    const readonly = !!current && !["draft", "rejected"].includes(current.status);
    const toolbar = renderLeaveSheetToolbar(this.template, this.writable() && !readonly);
    if (this.template === "detailed") return toolbar + this.detailedFormView(current, readonly);
    const sheet = renderLeaveApplicationSheet(this.sheetData());
    const identityNotice = this.scope && this.active() && !this.applicantFor(current).displayName
      ? '<p class="leave-caption" role="status">직원 정보가 아직 연결되지 않았습니다. 인사 담당자가 직원 명부에서 본인 계정을 연결한 뒤 ‘기록 새로고침’을 누르면 신청자 정보가 자동으로 표시됩니다.</p>' : "";
    return `${toolbar}
      ${identityNotice}
      <form id="leave-request-form" class="leave-paper-form">
        <fieldset ${readonly ? "disabled" : ""}><legend class="sr-only">연차 사용 신청 정보</legend>${sheet}</fieldset>
        <p class="leave-caption" id="leave-notice-days">${esc(this.noticeText())}</p>
        <div class="leave-actions">
          ${readonly ? "" : `<button type="submit" class="admin-button" ${this.writable() ? "" : "disabled"}>작성본 서버 저장</button>`}
          <button type="button" class="admin-button is-subtle" data-leave-action="download-draft">작성본 내려받기</button>
        </div>
      </form>${this.approverSelection(current, readonly)}`;
  }

  private detailedFormView(current: LeaveRequest | undefined, readonly: boolean) {
    const mine = this.myProfile();
    const person = this.applicantFor(current);
    const annual = this.draft.form.kind === "annual";
    const fixed = this.scope ? `<dl class="leave-person">${[["소속", person.affiliation], ["직위", person.jobTitle], ["성명", person.displayName], ["입사일", person.hiredOn]].map(([key,value]) => `<div><dt>${key}</dt><dd>${esc(value || "직원 정보 등록 필요")}</dd></div>`).join("")}</dl><p class="leave-caption">${current ? "이 신청서에 기록된 직원 정보입니다." : mine?.verified ? "확인된 계정 정보가 자동 연결됩니다." : "인사 담당자에게 직원 명부의 계정 연결과 정보 확인을 요청해 주세요."} 정보 정정은 직원 명부에서 진행합니다.</p>` : `<div class="leave-fields">${htmlField("소속", "affiliation", this.profile.affiliation, "text", 'maxlength="150"')}${htmlField("직위", "jobTitle", this.profile.jobTitle, "text", 'maxlength="100"')}${htmlField("성명", "displayName", this.profile.displayName, "text", 'maxlength="100"')}${htmlField("입사일", "hiredOn", this.profile.hiredOn, "date")}</div>`;
    return `<div class="leave-editor-grid"><section class="admin-card leave-card"><header><div><h2>연차 사용 신청서</h2><p>날짜와 시간대를 선택하면 시간·일수가 함께 계산됩니다.</p></div><span class="leave-badge">${current ? esc(leaveApprovalStageLabel(current)) : "이 창의 미저장 작성"}</span></header>${this.approvalStrip(current)}<form id="leave-request-form" class="leave-form"><fieldset ${readonly ? "disabled" : ""}><legend class="sr-only">신청 정보</legend>${fixed}<div class="leave-fields"><label>연차·복무 구분<select name="kind">${Object.entries(kindLabels).map(([kind,label]) => `<option value="${kind}" ${kind === this.draft.form.kind ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></label><label>연차 관리 기간<select name="grantId" ${annual ? "" : "disabled"}><option value="">날짜에 맞는 확정 부여분 연결</option>${this.ownGrants().map(grant => `<option value="${grant.id}" ${this.draft.form.grantId === grant.id ? "selected" : ""}>${esc(grant.periodStart)} ~ ${esc(grant.periodEnd)} (${formatLeaveDuration(grant.totalUnits)})</option>`).join("")}</select></label>${htmlField("기간 시작일", "start", this.draft.start, "date", 'min="1900-01-01" max="2200-12-31"')}${htmlField("기간 종료일", "end", this.draft.end, "date", 'min="1900-01-01" max="2200-12-31"')}</div><div class="leave-inline-actions"><button type="button" class="admin-button is-subtle" data-leave-action="generate">날짜별 일수 만들기</button><span class="leave-caption">선택 기간의 새 날짜만 추가하며 기존 시간대와 일수를 유지합니다. ${annual ? "연차 초안은 주말·1월 26일·5월 1일을 제외합니다. 실제 공휴일도 확인하세요." : "해당 복무의 휴일 포함 기준을 확인하세요."}</span></div><div class="leave-row-toolbar"><label>추가할 날짜<input id="leave-add-date" type="date" value="${esc(this.addDate)}" min="1900-01-01" max="2200-12-31"></label><button type="button" class="admin-button is-subtle" data-leave-action="add-date">날짜 추가</button><button type="button" class="admin-button is-subtle" data-leave-action="add-segment">같은 날짜 시간대 추가</button></div><div id="leave-allocations" class="leave-allocations">${this.allocationView(readonly)}</div><p id="leave-row-error" class="leave-warning-text" role="alert">${esc(this.rowError())}</p><p class="leave-caption">하루 8시간(09:00~17:00), 오전 09:00~13:00, 오후 13:00~17:00입니다. 1시간=0.125일이며 같은 날 시간대는 겹치지 않게 선택합니다.</p><div class="leave-fields"><label class="leave-span">연차·복무 사유<textarea name="reason" maxlength="1000" rows="3" required placeholder="업무에 필요한 범위에서 작성하세요. 상세 건강정보는 적지 마세요.">${esc(this.draft.form.reason)}</textarea></label>${htmlField("긴급 연락처 (이번 신청)", "contact", this.draft.form.contact, "tel", 'maxlength="100" autocomplete="tel"')}${htmlField("신청일", "appliedOn", this.draft.form.appliedOn, "date", "required")}</div><p class="leave-caption">이번 신청의 연락처를 수정해도 계정의 기본 연락처는 바뀌지 않습니다.</p><p id="leave-notice-days" class="leave-warning-text">${this.noticeText()}</p></fieldset><div class="leave-actions"><button type="submit" class="admin-button is-primary" ${this.writable() && !readonly ? "" : "disabled"}>작성본 서버 저장</button><button type="button" class="admin-button is-subtle" data-leave-action="download-draft">작성본 내려받기</button></div><p class="leave-caption">인쇄·내려받기만으로 제출되지 않습니다. 전자 결재는 작성자 제출 → 부원장 확인 → 원장 최종 승인 순서로 기록합니다.</p></form>${this.approverSelection(current, readonly)}</section><aside class="leave-live"><section class="admin-card leave-card"><h2>작성 내용 미리보기</h2><div class="leave-application-days"><span>총 신청 시간</span><strong><span id="leave-live-hours">${formatLeaveHours(this.draftUnits())}</span><small>시간</small></strong><p id="leave-live-units">${formatLeaveDays(this.draftUnits())}일</p></div><p id="leave-live-kind">${esc(kindLabels[this.draft.form.kind])} · ${annual ? "확정 연차와 대조" : "연차와 별도 집계"}</p><div id="leave-live-balance">${this.liveBalance()}</div><p class="leave-caption">월별 합계에는 현재 신청을 한 번만 포함합니다. 대기·승인 예약·사용은 구분합니다.</p></section><section class="admin-card leave-card"><h2>작성과 결재 기준</h2><p>한 날에 여러 시간대를 추가할 수 있습니다. 선택 시간이 겹치면 저장 전에 알려드립니다.</p><p>기존 시각 미기재 기록의 시간은 임의로 채우지 않습니다. 수정할 때 실제 시간대를 확인해 주세요.</p><p>원본 사용 누계는 당일 신청을 포함하므로 이관할 때 현재 신청을 다시 더하지 않습니다.</p></section></aside></div>`;
  }
  private allocationView(readonly = false) {
    if (!this.draft.allocations.length) return '<p class="leave-empty">기간으로 날짜를 만들거나 날짜·시간대를 직접 추가해 주세요.</p>';
    const presets = [["full","전일 · 09~17시 (8시간)"],["morning","오전 반차 · 09~13시 (4시간)"],["afternoon","오후 반차 · 13~17시 (4시간)"],["quarter","반반차 · 2시간"],["hour","시간 연차 · 1시간"],["custom","시간 직접 선택"],["legacy","기존 일수 · 시각 미기재"]];
    return `<div class="leave-time-rows">${this.draft.allocations.map((allocation,index) => `<div class="leave-time-row" data-row-index="${index}"><label>날짜<input id="leave-row-date-${index}" data-row-field="date" type="date" value="${esc(allocation.date)}" ${readonly ? "disabled" : ""}></label><label>사용 구분<select id="leave-row-preset-${index}" data-row-field="preset" ${readonly ? "disabled" : ""}>${presets.map(([preset,label]) => `<option value="${preset}" ${this.rowPreset(allocation) === preset ? "selected" : ""} ${preset === "legacy" && (allocation.startTime || allocation.endTime) ? "disabled" : ""}>${label}</option>`).join("")}</select></label><label>시작 시각<input id="leave-row-start-${index}" data-row-field="startTime" type="time" step="3600" min="09:00" max="16:00" value="${esc(allocation.startTime ?? "")}" ${readonly ? "disabled" : ""}></label><label>종료 시각<input id="leave-row-end-${index}" data-row-field="endTime" type="time" step="3600" min="10:00" max="17:00" value="${esc(allocation.endTime ?? "")}" ${readonly ? "disabled" : ""}></label><span class="leave-row-duration" data-row-duration>${esc(formatLeaveDuration(allocation.units))}${!allocation.startTime && !allocation.endTime ? " · 시각 확인 필요" : ""}</span><div class="leave-row-actions"><button type="button" class="admin-button is-subtle" data-row-action="duplicate" ${readonly ? "disabled" : ""}>시간대 복제</button><button type="button" class="admin-button is-subtle" data-row-action="remove" ${readonly ? "disabled" : ""}>삭제</button></div></div>`).join("")}</div>`;
  }
  private rowPreset(row: LeaveAllocation): string {
    if (!row.startTime && !row.endTime) return "legacy";
    if (row.startTime === "09:00" && row.endTime === "17:00") return "full";
    if (row.startTime === "09:00" && row.endTime === "13:00") return "morning";
    if (row.startTime === "13:00" && row.endTime === "17:00") return "afternoon";
    if (row.units === 1) return "quarter";
    if (row.units === .5) return "hour";
    return "custom";
  }
  private rowError() {
    if (!this.draft.allocations.length) return "";
    try { validateScheduleAllocations(this.draft.allocations); return ""; }
    catch (error) { return error instanceof Error ? error.message : "날짜·시간대가 겹치는지 확인해 주세요."; }
  }
  private syncRange(scheduleEdited = true) {
    if (scheduleEdited) {
      delete this.draft.form.sheetRange;
      this.draft.dayInput = null;
      this.draft.rangeError = "";
      if (this.draft.sheetCategories.length < 2) this.draft.sheetCategory = sheetCategoryFor(this.draft.form, this.draft.allocations);
      if (this.draft.sheetCategories.length < 2) this.draft.sheetCategories = this.draft.sheetCategory ? [this.draft.sheetCategory] : [];
    }
    const dates = this.draft.allocations.map(row => row.date).filter(isLeaveDate).sort();
    if (dates.length && !this.draft.form.sheetRange) { this.draft.start = dates[0]; this.draft.end = dates.at(-1)!; }
    const times = this.draft.allocations.filter(row => row.startTime && row.endTime).slice().sort((a,b) => a.date.localeCompare(b.date) || a.startTime!.localeCompare(b.startTime!));
    this.draft.form.startTime = times[0]?.startTime ?? ""; this.draft.form.endTime = times.at(-1)?.endTime ?? "";
    if (this.draft.sheetCategories.length > 1 && this.draft.sheetCategory && dates.length) {
      this.draft.form.sheetRange = { category: this.draft.sheetCategory, categories: [...this.draft.sheetCategories], start: this.draft.start, end: this.draft.end };
      this.draft.allocations.forEach(row => { if (!row.category) row.category = this.draft.sheetCategory!; });
    }
  }
  private freeSegment(date: string, hours = 1, after = 9): LeaveAllocation | null {
    if (!isLeaveDate(date)) throw new Error("추가할 날짜를 먼저 선택해 주세요.");
    const rows = this.draft.allocations.filter(row => row.date === date);
    if (rows.some(row => !row.startTime || !row.endTime)) throw new Error("기존 시각 미기재 기록의 실제 시간대를 먼저 확인해 주세요.");
    const candidates = [...Array.from({length:8},(_,i) => i+9)].sort((a,b) => Number(a < after) - Number(b < after) || a-b);
    for (const hour of candidates) {
      if (hour + hours > 17) continue;
      const startTime = `${String(hour).padStart(2,"0")}:00`, endTime = `${String(hour+hours).padStart(2,"0")}:00`;
      if (!rows.some(row => startTime < row.endTime! && endTime > row.startTime!)) return { date, units: hours/2, startTime, endTime };
    }
    return null;
  }
  private addRow(date: string, duplicate?: LeaveAllocation) {
    try {
      const exists = this.draft.allocations.some(row => row.date === date);
      const hours = duplicate ? duplicate.units * 2 : 1;
      const row = exists || duplicate ? this.freeSegment(date, hours, Number(duplicate?.endTime?.slice(0,2) ?? 9)) : allocationForPreset(date,"full");
      if (!row) throw new Error("선택한 날짜에 겹치지 않는 시간대가 없습니다. 다른 날짜를 선택하거나 기존 시간을 조정하세요.");
      this.draft.allocations.push(row); this.addDate = date; this.syncRange(); this.dirty = true; this.render(); this.message("겹치지 않는 날짜·시간대를 추가했습니다.");
    } catch(error) { this.message(error instanceof Error ? error.message : "시간대를 추가하지 못했습니다.", true); }
  }
  private editRow(target: HTMLInputElement | HTMLSelectElement) {
    const host = target.closest<HTMLElement>("[data-row-index]"); if (!host) return;
    const index = Number(host.dataset.rowIndex), row = this.draft.allocations[index]; if (!row) return;
    const field = target.dataset.rowField;
    const category = row.category;
    try {
      if (field === "preset") {
        if (target.value !== "custom" && target.value !== "legacy") this.draft.allocations[index] = allocationForPreset(row.date, target.value as "full"|"morning"|"afternoon"|"quarter"|"hour", ["quarter","hour"].includes(target.value) && row.startTime ? row.startTime : undefined);
        else if (target.value === "legacy" && (row.startTime || row.endTime)) throw new Error("확인한 시간대를 시각 미기재 기록으로 바꾸지 않습니다.");
      } else {
        if (field === "date") row.date = target.value;
        if (field === "startTime" || field === "endTime") {
          row[field] = target.value;
          if (row.startTime && row.endTime && /^\d{2}:00$/.test(row.startTime) && /^\d{2}:00$/.test(row.endTime)) row.units = Math.max(0, (Number(row.endTime.slice(0,2))-Number(row.startTime.slice(0,2)))/2);
        }
      }
      if (category) this.draft.allocations[index].category = category;
      this.dirty = true; this.syncRange(); this.updateLive();
      const duration = host.querySelector("[data-row-duration]"); if (duration) duration.textContent = Number.isFinite(row.units) && row.units >= 0 ? formatLeaveDuration(row.units) : "시간 확인 필요";
      const error = this.root?.querySelector("#leave-row-error"); if (error) error.textContent = this.rowError();
      if (field === "preset" || field === "date") this.render();
    } catch(error) { this.message(error instanceof Error ? error.message : "날짜·시간대를 확인해 주세요.", true); this.render(); }
  }
  private sheetDateError() { return this.draft.rangeError; }
  private editSheetRange(target: HTMLInputElement | HTMLSelectElement) {
    const { draft } = this;
    const sheet = target.closest("[data-leave-sheet]");
    if (!sheet) return;
    if (target.name === "sheetCategory" && isSheetCategory(target.value)) {
      draft.sheetCategories = Array.from(sheet.querySelectorAll<HTMLInputElement>('[name="sheetCategory"]:checked')).map(input => input.value).filter(isSheetCategory);
      draft.sheetCategory = draft.sheetCategories.find(category => ledgerKind(category) === "annual") ?? draft.sheetCategories[0] ?? null;
      const kind = draft.sheetCategory ? ledgerKind(draft.sheetCategory) : draft.form.kind;
      draft.form.kind = kind;
      if (kind !== "annual") draft.form.grantId = null;
      if (draft.sheetCategories.length === 1) Object.assign(draft.form, sheetDefaultTimes(draft.sheetCategories[0]));
    }
    if (target.name === "start") {
      draft.start = parseLeaveSheetDate(target.value);
      if (!draft.rangeExpanded || draft.end < draft.start) draft.end = draft.start;
    }
    if (target.name === "end") draft.end = parseLeaveSheetDate(target.value);
    if (target.name === "sheetStartTime") draft.form.startTime = target.value;
    if (target.name === "sheetEndTime") draft.form.endTime = target.value;
    if (["sheetStartTime", "sheetEndTime"].includes(target.name) && draft.sheetCategories.length === 1 && draft.form.kind === "annual" && draft.form.endTime > draft.form.startTime) {
      const units = (Number(draft.form.endTime.slice(0, 2)) - Number(draft.form.startTime.slice(0, 2))) / 2;
      draft.sheetCategory = sheetCategoryFor({ kind: "annual" } as LeaveForm, [{ date: draft.start, units }]) ?? "hourly";
      draft.sheetCategories = [draft.sheetCategory];
      sheet.querySelectorAll<HTMLInputElement>('[name="sheetCategory"]').forEach(input => { input.checked = input.value === draft.sheetCategory; });
    }
    const endInput = sheet.querySelector<HTMLInputElement>('[name="end"]');
    if (endInput) {
      endInput.min = draft.start || "1900-01-01";
      if (target !== endInput) endInput.value = formatLeaveSheetDate(draft.end);
    }
    const times = sheet.querySelector<HTMLElement>(".leave-sheet-times");
    if (times) times.hidden = !isLeaveDate(draft.start);
    for (const [name, value] of [["sheetStartTime", draft.form.startTime], ["sheetEndTime", draft.form.endTime]]) {
      const input = sheet.querySelector<HTMLSelectElement>(`[name="${name}"]`);
      if (input) input.value = value;
    }
    draft.dayInput = target.name === "requestedDays" && target.value !== "" ? target.value : null;
    draft.rangeError = "";
    delete draft.form.sheetRange;
    const previousRows = draft.allocations;
    draft.allocations = [];
    try {
      if (draft.start || draft.end || draft.dayInput !== null) {
        if (!draft.sheetCategory) throw new Error("연차 구분을 선택해 주세요.");
        const range = { category: draft.sheetCategory, ...(draft.sheetCategories.length > 1 ? { categories: [...draft.sheetCategories] } : {}), start: draft.start, end: draft.end };
        draft.allocations = sheetAllocations(range, draft.dayInput, draft.dayInput === null ? { startTime: draft.form.startTime, endTime: draft.form.endTime } : undefined);
        if (draft.sheetCategories.length > 1) draft.allocations = draft.allocations.map(row => {
          const previous = previousRows.find(old => old.date === row.date && old.startTime === row.startTime);
          const category = previous?.category && draft.sheetCategories.includes(previous.category) ? previous.category : draft.sheetCategory!;
          return { ...row, category };
        });
        if (draft.dayInput !== null && draft.allocations.length) {
          draft.form.startTime = draft.allocations[0].startTime!;
          draft.form.endTime = draft.allocations.at(-1)!.endTime!;
          for (const [name, value] of [["sheetStartTime", draft.form.startTime], ["sheetEndTime", draft.form.endTime]]) {
            const input = sheet.querySelector<HTMLSelectElement>(`[name="${name}"]`);
            if (input) input.value = value;
          }
        }
        draft.form.sheetRange = range;
      }
    } catch (error) {
      draft.rangeError = error instanceof Error ? error.message : "기간과 신청일수를 확인하세요.";
    }
    this.dirty = true;
    for (const name of ["start", "end"] as const) {
      const weekday = sheet.querySelector(`[data-sheet-weekday="${name}"]`);
      const text = leaveSheetWeekday(draft[name]);
      if (weekday) weekday.textContent = text ? `(${text})` : "";
    }
    const days = sheet.querySelector<HTMLInputElement>('[name="requestedDays"]');
    if (days && (target !== days || target.value === "")) days.value = draft.allocations.length ? formatLeaveDays(this.draftUnits()) : "";
    const feedback = sheet.querySelector("[data-sheet-date-error]");
    if (feedback) feedback.textContent = draft.rangeError;
    const rowCategories = sheet.querySelector("[data-sheet-allocation-categories]");
    if (rowCategories) rowCategories.innerHTML = renderLeaveSheetAllocationCategories(draft.allocations, draft.sheetCategories);
    this.updateLive();
  }
  private editSheetAllocationCategory(target: HTMLSelectElement) {
    const row = this.draft.allocations[Number(target.dataset.sheetAllocationCategory)];
    if (!row || !isSheetCategory(target.value) || !this.draft.sheetCategories.includes(target.value)) return;
    row.category = target.value;
    this.dirty = true;
    this.updateLive();
  }
  private generateAllocations(): LeaveAllocation[] {
    if (this.draft.form.kind === "annual") return workingAllocations(this.draft.start, this.draft.end);
    if (!isLeaveDate(this.draft.start) || !isLeaveDate(this.draft.end) || this.draft.end < this.draft.start) throw new Error("시작일과 종료일을 확인해 주세요.");
    const first = Date.parse(this.draft.start + "T00:00:00Z"), last = Date.parse(this.draft.end + "T00:00:00Z");
    if ((last - first) / 86400000 > 365) throw new Error("한 신청의 기간은 1년 이내로 나누어 작성해 주세요.");
    const dates: LeaveAllocation[] = [];
    for (let stamp = first; stamp <= last; stamp += 86400000) dates.push(allocationForPreset(new Date(stamp).toISOString().slice(0, 10), "full"));
    return dates;
  }
  private noticeText() {
    const firstAnnualDate = this.annualDates()[0];
    if (!firstAnnualDate || !isLeaveDate(this.draft.form.appliedOn)) return "제19조④: 연차 사용 14일 전까지 결재를 받는 기준입니다.";
    const days = (Date.parse(firstAnnualDate) - Date.parse(this.draft.form.appliedOn)) / 86400000;
    return days < 14 ? "14일 전 결재 기준을 충족하지 않는 일정입니다. 제출일과 승인일을 담당자가 확인해야 합니다. 원문에는 예외 규정이 없습니다." : "제19조④의 14일 전 결재 기준을 확인해 주세요. 신청일과 실제 승인일은 별도로 기록합니다.";
  }
  private draftUnits() { return this.draft.allocations.reduce((sum, item) => sum + (Number.isInteger(item.units * 2) && item.units > 0 && item.units <= 4 ? item.units : 0), 0); }
  private liveBalance() {
    const grant = this.selectedGrant();
    if (!grant) return '<p class="leave-warning-text">확정 부여분이 없어 잔여 연차를 확정하지 않습니다.</p>';
    const existing = this.snapshot?.requests.find(request => request.id === this.draft.id);
    const balance = leaveBalance(grant, this.snapshot?.requests ?? []);
    const counted = existing && existing.form.kind === "annual" && existing.form.grantId === grant.id && ["approved", "used", "cancelRequested"].includes(existing.status) ? existing.allocations.filter(row => allocationKind(existing.form, row) === "annual").reduce((sum,row) => sum + row.units,0) : 0;
    const annualUnits = this.draft.allocations.filter(row => allocationKind(this.draft.form, row) === "annual").reduce((sum,row) => sum + row.units,0);
    const projected = balance.availableUnits + counted - annualUnits;
    return `<dl class="leave-preview-numbers"><div><dt>현재 신청 가능</dt><dd>${formatLeaveDuration(balance.availableUnits)}</dd></div><div><dt>작성분 반영 후 참고</dt><dd class="${projected < 0 ? "is-negative" : ""}">${formatLeaveDuration(projected)}</dd></div></dl><p class="leave-caption">미제출 작성분은 실제 원장에서 차감되지 않습니다.</p>`;
  }
  private eligibleApprovers(stage: "vice" | "director") {
    const other = stage === "vice" ? this.draft.directorApproverId : this.draft.viceApproverId;
    return (this.snapshot?.approvers ?? []).filter(person => person.stage === stage && person.userId !== this.scope?.userId && person.userId !== other);
  }
  private selectUniqueApprovers() {
    if (!this.draft.viceApproverId) { const choices = this.eligibleApprovers("vice"); if (choices.length === 1) this.draft.viceApproverId = choices[0].userId; }
    if (!this.draft.directorApproverId) { const choices = this.eligibleApprovers("director"); if (choices.length === 1) this.draft.directorApproverId = choices[0].userId; }
  }
  private approvalStrip(request?: LeaveRequest) {
    if (request && (!request.approval || request.approval.stage === "legacy")) return '<div class="leave-approval-legacy">이전 방식의 결재 기록입니다. 작성자·부원장·원장 결재를 소급하여 표시하지 않습니다.</div>';
    const approval = request?.approval;
    return `<ol class="leave-approval-strip" aria-label="작성자·부원장·원장 결재 단계">${([["author","작성자"],["vice","부원장"],["director","원장"]] as const).map(([stage,label]) => {
      const record = approval?.[stage];
      const nominee = stage === "author" ? request?.applicant.displayName || this.myProfile()?.displayName : (this.snapshot?.approvers ?? []).find(person => person.userId === (stage === "vice" ? approval?.viceApproverId || this.draft.viceApproverId : approval?.directorApproverId || this.draft.directorApproverId) && person.stage === stage)?.displayName;
      return `<li data-approval-stage="${stage}" class="${record ? "is-complete" : approval?.stage === stage && request?.status === "submitted" ? "is-current" : ""}"><strong>${label}</strong><span>${esc(record?.displayName || nominee || "지정 전")}</span><small>${record ? esc(seoulTimestamp(record.at)) : stage === "author" && !request?.submittedAt ? "작성 중 · 미제출" : "확인 대기"}</small>${record?.note ? `<details><summary>처리 의견</summary><p>${esc(record.note)}</p></details>` : ""}</li>`;
    }).join("")}</ol>`;
  }
  private approverSelection(request: LeaveRequest | undefined, readonly: boolean) {
    if (readonly) return "";
    const select = (stage: "vice"|"director", label: string) => {
      const value = stage === "vice" ? this.draft.viceApproverId : this.draft.directorApproverId;
      const choices = this.eligibleApprovers(stage);
      return `<label>${label}<select id="leave-${stage}-approver" ${this.pending || this.busy ? "disabled" : ""}><option value="">결재자를 선택하세요</option>${value && !choices.some(person => person.userId === value) ? `<option value="${esc(value)}" selected disabled>기존 지정 · 현재 권한 재확인 필요</option>` : ""}${choices.map(person => `<option value="${esc(person.userId)}" ${person.userId === value ? "selected" : ""}>${esc(person.displayName)}</option>`).join("")}</select></label>`;
    };
    return `<section class="leave-approver-selection"><h3>결재선 확인</h3><p>작성자는 본인 계정입니다. 부원장·원장은 서로 다른 지정 계정으로 확인합니다. 여러 명이면 직접 선택해 주세요.</p><div class="leave-fields">${select("vice","부원장 결재자")}${select("director","원장 결재자")}</div>${this.snapshot?.contractVersion !== "leave-2" ? '<p class="leave-warning-text">연결된 최신 결재 설정을 확인한 뒤 제출할 수 있습니다. 미연결 작성은 인쇄·내려받기로 보관하세요.</p>' : !this.eligibleApprovers("vice").length || !this.eligibleApprovers("director").length ? '<p class="leave-warning-text">서로 다른 부원장·원장 결재자 등록이 필요합니다. 인사 담당자가 기존 직원 계정을 결재 역할에 연결해 주세요.</p>' : ""}</section>`;
  }
  private actorCanApprove(request: LeaveRequest) {
    const approval = request.approval;
    return this.snapshot?.canReview && request.userId !== this.scope?.userId && request.status === "submitted" && !!approval && (approval.stage === "vice" && approval.viceApproverId === this.scope?.userId || approval.stage === "director" && approval.directorApproverId === this.scope?.userId);
  }
  private requestsTable(requests: LeaveRequest[], management = false) {
    if (!requests.length) return '<div class="leave-empty"><strong>등록된 신청이 없습니다.</strong><p>새 신청서를 작성하면 이곳에서 진행 상태를 확인할 수 있습니다.</p></div>';
    return `<div class="leave-table-scroll"><table class="admin-table"><thead><tr>${management ? '<th scope="col">직원</th>' : ""}<th scope="col">종류·기간</th><th scope="col">일수</th><th scope="col">상태</th><th scope="col">확인·처리</th></tr></thead><tbody>${requests.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(request => `<tr>${management ? `<td>${esc(request.applicant.displayName)}</td>` : ""}<td><strong>${esc(kindLabels[request.form.kind])}</strong><small>${esc(dateRange(request))}</small></td><td>${formatLeaveDays(request.units)}일</td><td><span class="leave-badge is-${request.status}">${esc(leaveApprovalStageLabel(request))}</span>${request.decisionNote ? `<small>${esc(request.decisionNote)}</small>` : ""}</td><td><div class="leave-row-actions"><button type="button" class="admin-button is-subtle" data-leave-open="${request.id}">신청서 보기</button>${this.requestActions(request, management)}</div></td></tr>`).join("")}</tbody></table></div>`;
  }
  private requestActions(request: LeaveRequest, management: boolean) {
    const own = request.userId === this.scope?.userId;
    const button = (action: LeaveTransition, label: string) => `<button type="button" class="admin-button is-subtle" data-leave-transition="${action}" data-request="${request.id}" ${this.writable() ? "" : "disabled"}>${label}</button>`;
    if (!management && own) {
      if (["draft","rejected"].includes(request.status)) return button("submit","제출") + button("cancel","작성 취소");
      if (request.status === "submitted") return button("cancel","신청 철회");
      if (["approved","used"].includes(request.status)) return button("requestCancel","취소 요청");
    }
    if (management && this.actorCanApprove(request)) return button("approve",request.approval?.stage === "vice" ? "부원장 확인" : "원장 최종 승인") + button("reject","반려");
    if (management && !own && this.snapshot?.canManage) {
      if (request.status === "approved") return button("markUsed","사용 확정");
      if (request.status === "cancelRequested") return button("confirmCancel","취소 승인") + button("denyCancel","취소 반려");
    }
    return management && own && ["submitted","approved","cancelRequested"].includes(request.status) ? '<small>본인 신청은 지정된 다른 결재자가 처리합니다.</small>' : "";
  }
  private approvalView() {
    const own = `<section class="admin-card leave-card"><h2>내 신청 내역·승인 진행</h2><p>작성본을 다시 열거나 작성자 제출 → 부원장 확인 → 원장 최종 승인 진행을 확인합니다.</p>${this.requestsTable(this.ownRequests(), !!this.snapshot?.canManage)}</section>`;
    if (!this.snapshot?.canManage && !this.snapshot?.canReview) return own;
    return `${own}<section class="admin-card leave-card"><header><div><h2>결재·인사 처리</h2><p>현재 단계에 지정된 결재자만 확인할 수 있습니다. 인사 관리 권한이 결재 역할을 대신하지 않습니다.</p></div></header>${this.requestsTable(this.snapshot.requests.filter(request => request.userId !== this.scope?.userId && ["submitted","approved","cancelRequested"].includes(request.status)),true)}</section>${this.snapshot.canManage ? this.managerView() + this.approverManagement() : ""}`;
  }
  private approverManagement() {
    return `<section class="admin-card leave-card"><h2>부원장·원장 결재자 연결</h2><p>확인된 직원 계정을 각 결재 단계에 연결합니다. 신청자와 두 결재자는 서로 다른 계정이어야 합니다.</p><ul class="leave-approver-roster">${(this.snapshot?.approvers ?? []).map(person => `<li><strong>${person.stage === "vice" ? "부원장" : "원장"}</strong> ${esc(person.displayName)} <code>${esc(person.userId)}</code></li>`).join("") || '<li>아직 지정된 결재자가 없습니다.</li>'}</ul><form id="leave-approver-form" class="leave-form"><div class="leave-fields"><label>기존 직원<select name="userId" required><option value="">선택하세요</option>${(this.snapshot?.profiles ?? []).filter(profile => profile.verified).map(profile => `<option value="${profile.userId}">${esc(profile.displayName)}</option>`).join("")}</select></label><label>결재 역할<select name="stage"><option value="vice">부원장</option><option value="director">원장</option></select></label><label>처리<select name="enabled"><option value="true">결재자로 연결</option><option value="false">결재 역할 해제</option></select></label></div><button type="submit" class="admin-button" ${this.writable() ? "" : "disabled"}>결재자 설정</button></form></section>`;
  }
  private managerView() {
    const profiles = this.snapshot!.profiles;
    return `<div class="leave-columns"><section class="admin-card leave-card"><h2>직원 정보 확인</h2>${profiles.length ? `<ul class="leave-people-list">${profiles.map(profile => `<li><div><strong>${esc(profile.displayName)}</strong><span>${esc(profile.affiliation)} · ${esc(profile.jobTitle)} · 입사 ${esc(profile.hiredOn)}</span><code>${esc(profile.userId)}</code></div>${profile.verified ? '<span class="leave-badge is-approved">확인 완료</span>' : `<button type="button" class="admin-button" data-leave-verify="${profile.userId}" ${this.writable() ? "" : "disabled"}>정보 확인</button>`}</li>`).join("")}</ul>` : '<p class="leave-empty">직원이 본인 정보 확인을 요청하면 표시됩니다.</p>'}<details><summary>인사 담당자 연결·해제</summary><form id="leave-manager-form" class="leave-form"><label>기존 프로젝트 참여자의 계정번호<input name="userId" required pattern="[0-9a-fA-F-]{36}" maxlength="36" placeholder="내 계정의 권한 연결용 계정번호"></label><label>처리<select name="enabled"><option value="true">인사 담당자로 연결</option><option value="false">인사 담당자 해제</option></select></label><button type="submit" class="admin-button" ${this.writable() ? "" : "disabled"}>담당자 변경</button><p class="leave-caption">계정·프로젝트 참여와 서버 권한을 검증합니다. 마지막 담당자는 해제할 수 없습니다.</p></form><p class="leave-caption">현재 담당자 ${this.snapshot!.managerIds.length}명</p></details></section><section class="admin-card leave-card"><h2>연차 부여·기존 사용량 이관</h2><p>참고표와 출근 근거를 대조한 뒤 담당자가 관리 기간과 일수를 확정합니다.</p><label class="leave-existing-grant">부여 기록 선택<select id="leave-grant-existing"><option value="">새 관리 기간 등록</option>${this.snapshot!.grants.map(grant => `<option value="${grant.id}" ${grant.id === this.grant.id ? "selected" : ""}>${esc(profiles.find(profile => profile.userId === grant.userId)?.displayName || "직원")} · ${esc(grant.periodStart)} ~ ${esc(grant.periodEnd)}</option>`).join("")}</select></label><p class="leave-caption">${this.grant.revision ? `기존 부여 기록 정정 · 버전 ${this.grant.revision} · 기간과 직원은 유지되며 변경 전후 이력이 남습니다.` : "새 관리 기간 등록 · 확정 전에 기간과 기준을 확인하세요."}</p><form id="leave-grant-form" class="leave-form"><label>직원<select name="userId" required><option value="">선택하세요</option>${profiles.map(profile => `<option value="${profile.userId}" ${profile.userId === this.grant.userId ? "selected" : ""}>${esc(profile.displayName)}${profile.verified ? "" : " · 확인 전"}</option>`).join("")}</select></label><div class="leave-fields">${htmlField("관리 시작일", "start", this.grant.start, "date", "required")}${htmlField("관리 종료일", "end", this.grant.end, "date", "required")}${htmlField("확정 부여일수", "days", this.grant.days, "number", 'required min="0" max="365" step="0.125"')}</div><label>기존 월별 사용량 (선택)<textarea name="opening" rows="3" placeholder="YYYY-MM=사용일수 형식으로 한 줄에 한 달씩 입력">${esc(this.grant.opening)}</textarea></label><label class="leave-checkbox"><input type="checkbox" name="includesCurrent" ${this.grant.includesCurrent ? "checked" : ""}>이 누계에 현재 작성 중인 미등록 연차 신청분이 포함됨</label><p class="leave-caption">체크하면 작성 중인 본인 신청 중 연차에 해당하는 일수만 해당 월 누계에서 빼고 이전 사용량만 이관합니다. 이후 그 신청을 한 번 등록하세요. 이미 서버에 등록된 신청에는 적용하지 않습니다.</p>${htmlField("발생·출근 확인 기준일", "asOf", this.grant.asOf, "date", "required")}<label>해당 관리 기간의 출근율 확인<select name="attendance80" required><option value="no" ${!this.grant.attendance80 ? "selected" : ""}>확인 · 80% 미만 또는 첫해 월 개근 기준</option><option value="yes" ${this.grant.attendance80 ? "selected" : ""}>확인 · 80% 이상</option></select></label>${htmlField("확인된 개근 개월 수", "confirmedFullMonths", this.grant.confirmedFullMonths, "number", 'required min="0" max="12" step="1"')}<p class="leave-caption">첫해는 기준일까지 실제 완료한 월 개근 일수만 확정합니다. 출근율 80% 미만은 월 개근 기준이며 확인 전 최대 일수를 미리 부여하지 않습니다.</p><label>출근 확인·부여·이관 근거<textarea name="note" rows="3" required maxlength="1000" placeholder="관리 기간의 기준, 개근/출근율 확인, 기존 원장 대조 근거를 기록하세요.">${esc(this.grant.note)}</textarea></label><button type="submit" class="admin-button" ${this.writable() ? "" : "disabled"}>부여·이관 확정</button><p class="leave-caption">확정한 기간은 겹쳐 등록할 수 없습니다. 기존 기록은 위에서 선택해 정정 근거와 함께 갱신합니다. 사용·예약보다 적게 줄일 수 없으며 이전 값은 이력에 남습니다.</p></form></section></div>`;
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
    return `<div class="leave-columns"><section class="admin-card leave-card"><h2>취업규칙의 재직기간별 표</h2><p>2026 직원취업규칙 제19조와 연차 사용 신청서의 단위를 반영했습니다.</p><table class="admin-table"><thead><tr><th scope="col">재직기간</th><th scope="col">표의 일수</th></tr></thead><tbody>${[["1개월 이상 1년 미만", "최대 11일 · 매월 개근 시 1일"], ["1년 이상 3년 미만", "15일"], ["3년 이상 4년 미만", "16일"], ["4년 이상 5년 미만", "17일"], ["5년 이상 6년 미만", "20일"], ["6년 이상", "21일"]].map(([period, days]) => `<tr><td>${period}</td><td>${days}</td></tr>`).join("")}</tbody></table><p>1년 이상은 출근율 80% 기준을 확인합니다. 80% 미만은 제19조②의 월 개근 기준으로 확인합니다. 1년차 11일을 입사일에 일괄 부여하지 않습니다.</p><p class="leave-caption">규칙 근거 ${esc(leavePolicyVersion)}. 첨부 취업규칙의 표이며 전체 공무원 복무규정 적용이나 최종 법정 권리 판정을 대신하지 않습니다.</p></section><section class="admin-card leave-card"><h2>내 재직기간 참고 계산</h2><form id="leave-reference-form" class="leave-form">${htmlField("입사일", "hiredOn", this.referenceHiredOn || this.profile.hiredOn, "date", "required")}${htmlField("계산 기준일", "referenceOn", this.referenceOn, "date", "required")}<label>출근율 80% 이상 여부<select name="attendance"><option value="unknown" ${this.attendance === "unknown" ? "selected" : ""}>아직 확인 전</option><option value="yes" ${this.attendance === "yes" ? "selected" : ""}>확인 · 80% 이상</option><option value="no" ${this.attendance === "no" ? "selected" : ""}>80% 미만 · 월 개근 기준</option></select></label>${htmlField("확인된 개근 개월 수 (해당 기간)", "confirmedMonths", this.confirmedMonths, "number", 'min="0" max="12" step="1"')}<button type="submit" class="admin-button is-subtle">참고 계산</button></form><p class="leave-reference-result" role="status">${esc(reference)}</p><p class="leave-caption">계산값은 확정 부여가 아닙니다. 담당자가 관리 기간·출근 근거를 확인해 원장에 부여해야 합니다.</p></section></div><section class="admin-card leave-card"><h2>사용 전에 함께 확인할 기준</h2><ul class="leave-policy-notes"><li><strong>서식의 단위</strong> 연차 1일, 반차 4시간(0.5일), 반반차 2시간(0.25일), 시간 연차 1시간(0.125일). 확인된 근무 기준은 09:00~17:00 하루 8시간이며 1시간을 0.125일로 함께 표시합니다.</li><li><strong>신청과 승인</strong> 제19조④의 사용 14일 전 결재 기준을 확인합니다. 원문에는 예외 문구가 없으므로 미충족 기록은 담당자 검토가 필요합니다.</li><li><strong>기존 누계 이관</strong> 원본 서식의 사용합계는 당일 신청을 포함합니다. 현재 신청과 기존 사용량이 두 번 차감되지 않게 기준을 선택합니다.</li><li><strong>병가·경조휴가</strong> 제24조(병가), 제22조(경조사 휴가)를 별도로 확인합니다. 병가의 연차 우선사용·유무급·진단서 요건은 담당자가 확인하고, 진단 내용은 통계에서 제외합니다.</li><li><strong>기관 결정이 필요한 항목</strong> 입사일/회계연도 관리 기준, 이월·소멸·수당·사용촉진, 경력·휴직 산입은 확인 전 자동 적용하지 않습니다. 하계·동계 휴가는 실제 지정일과 합의 없이 차감하지 않습니다.</li></ul><button type="button" class="admin-button is-subtle" data-leave-action="feedback">이 화면 개선 의견 남기기</button><p class="leave-caption">개선 의견에는 신청서 사유·연락처·직원 개인정보를 넣지 마세요. 기존 제안·검수에서 화면 개선을 기록합니다.</p></section>`;
  }
  private captureRequest() {
    const form = this.root?.querySelector<HTMLFormElement>("#leave-request-form"); if (!form || form.querySelector("fieldset")?.disabled) return;
    const data = new FormData(form);
    this.draft.start = parseLeaveSheetDate(String(data.get("start") || ""));
    this.draft.end = this.template === "pdf" && !this.draft.rangeExpanded ? this.draft.start : parseLeaveSheetDate(String(data.get("end") || ""));
    const kind = (data.get("kind") || this.draft.form.kind) as LeaveKind;
    if (kind !== this.draft.form.kind) {
      delete this.draft.form.sheetRange;
      this.draft.sheetCategory = sheetCategoryFor({ ...this.draft.form, kind }, this.draft.allocations);
      this.draft.sheetCategories = this.draft.sheetCategory ? [this.draft.sheetCategory] : [];
      this.draft.allocations.forEach(row => { delete row.category; });
      this.draft.rangeError = "";
      this.draft.dayInput = null;
    }
    this.draft.form = { ...this.draft.form, kind, reason: String(data.get("reason") || ""), contact: String(data.get("contact") || ""), appliedOn: parseLeaveSheetDate(String(data.get("appliedOn") || "")), grantId: kind === "annual" ? (data.has("grantId") ? String(data.get("grantId") || "") || null : this.draft.form.grantId) : null };
    if (!this.scope) this.profile = { ...this.profile, displayName: String(data.get("displayName") || ""), affiliation: String(data.get("affiliation") || ""), jobTitle: String(data.get("jobTitle") || ""), hiredOn: String(data.get("hiredOn") || "") };
    this.dirty = true; this.updateLive();
  }
  private updateLive() {
    const sheet = this.root?.querySelector("[data-leave-sheet]");
    if (sheet) {
      const data = this.sheetData();
      const format = (units: number | null) => units === null ? "—" : formatLeaveDays(units) + "일";
      sheet.querySelector("#leave-sheet-total")!.textContent = format(data.totalUnits);
      sheet.querySelector("#leave-sheet-remaining")!.textContent = format(data.remainingUnits);
      sheet.querySelector("#leave-sheet-months")!.innerHTML = renderLeaveSheetMonths(data.months, data.monthNote);
      const signature = sheet.querySelector("[data-sheet-applicant-signature]");
      if (signature) signature.textContent = data.approvals?.author?.displayName || data.person.displayName || "—";
      sheet.querySelectorAll<HTMLInputElement>("[data-sheet-date-picker]").forEach(picker => {
        const name = picker.dataset.sheetDatePicker as "start" | "end" | "appliedOn";
        picker.value = isLeaveDate(data[name]) ? data[name] : "";
        if (name === "end") picker.min = isLeaveDate(data.start) ? data.start : "1900-01-01";
      });
    }
    const units = this.root?.querySelector("#leave-live-units"); if (units) units.textContent = `${formatLeaveDays(this.draftUnits())}일`;
    const hours = this.root?.querySelector("#leave-live-hours"); if (hours) hours.textContent = formatLeaveHours(this.draftUnits());
    const kind = this.root?.querySelector("#leave-live-kind"); if (kind) kind.textContent = `${kindLabels[this.draft.form.kind]} · ${this.draft.form.kind === "annual" ? "확정 연차와 대조" : "연차 사용과 별도 집계"}`;
    const balance = this.root?.querySelector("#leave-live-balance"); if (balance) balance.innerHTML = this.liveBalance();
    const notice = this.root?.querySelector("#leave-notice-days"); if (notice) notice.textContent = this.noticeText();
    const rowError = this.root?.querySelector("#leave-row-error"); if (rowError) rowError.textContent = this.rowError();
    this.root?.querySelector<HTMLButtonElement>('[data-leave-transition="submit"]')?.setAttribute("disabled", "");
  }
  private captureProfile(form: HTMLFormElement) {
    const data = new FormData(form);
    this.profile = { displayName: String(data.get("displayName") || ""), affiliation: String(data.get("affiliation") || ""), jobTitle: String(data.get("jobTitle") || ""), hiredOn: String(data.get("hiredOn") || ""), defaultContact: String(data.get("defaultContact") || "") }; this.profileDirty = true;
  }
  private captureGrant(form: HTMLFormElement) {
    const data = new FormData(form);
    this.grant = { ...this.grant, userId: String(data.get("userId") || ""), start: String(data.get("start") || ""), end: String(data.get("end") || ""), days: String(data.get("days") || ""), opening: String(data.get("opening") || ""), note: String(data.get("note") || ""), includesCurrent: data.has("includesCurrent"), asOf: String(data.get("asOf") || ""), attendance80: data.get("attendance80") === "yes", confirmedFullMonths: String(data.get("confirmedFullMonths") || "") }; this.grantDirty = true;
  }
  private validateDraft() {
    if (this.sheetDateError()) throw new Error(this.sheetDateError());
    const current = this.snapshot?.requests.find(request => request.id === this.draft.id);
    const historicalReadOnly = current && !["draft","rejected"].includes(current.status) && !this.dirty;
    const allocations = historicalReadOnly ? validateAllocations(this.draft.allocations) : validateScheduleAllocations(this.draft.allocations);
    if (!isLeaveDate(this.draft.form.appliedOn)) throw new Error("신청일을 확인해 주세요.");
    if (!this.draft.form.reason.trim()) throw new Error("연차·복무 사유를 작성해 주세요.");
    this.syncRange(false);
    return allocations;
  }
  private printableDraft(): LeaveRequest {
    const allocations = this.validateDraft();
    const current = this.snapshot?.requests.find(request => request.id === this.draft.id);
    const now = new Date().toISOString();
    return { id: this.draft.id, userId: this.scope?.userId ?? "", applicant: profileFields(this.applicantFor(current)), form: { ...this.draft.form, grantId: this.selectedGrant()?.id ?? null }, allocations, units: allocationUnits(allocations), status: current && !this.dirty ? current.status : "draft", approval: current?.approval ?? { stage: "author", viceApproverId: this.draft.viceApproverId || null, directorApproverId: this.draft.directorApproverId || null, author: null, vice: null, director: null }, cancellationFrom: current?.cancellationFrom ?? null, revision: this.draft.revision, submittedAt: current?.submittedAt ?? null, decidedBy: current?.decidedBy ?? null, decidedAt: current?.decidedAt ?? null, decisionNote: current?.decisionNote ?? "", createdAt: current?.createdAt ?? now, updatedAt: current?.updatedAt ?? now };
  }
  private print(record?: LeaveRequest) {
    if (this.scope && !this.active()) { this.message("접근 권한을 다시 확인한 뒤 인쇄해 주세요.", true); return; }
    let html: string;
    if (this.template === "pdf" || record && record.userId !== this.scope?.userId) {
      if (!record && this.sheetDateError()) throw new Error(this.sheetDateError());
      html = renderLeaveSheetPrint(this.sheetData(record));
    } else {
      const request = record ?? this.printableDraft();
      const grant = this.snapshot?.grants.find(item => item.id === request.form.grantId);
      html = renderLeavePrint(request, grant, this.snapshot?.requests, this.snapshot?.grants);
    }
    const popup = window.open("", "_blank");
    if (!popup) {
      this.download("연차-복무-신청서.html", html, "text/html;charset=utf-8");
      this.message("새 창이 차단되어 인쇄용 신청서를 내려받았습니다. 파일을 열어 인쇄하거나 PDF로 저장하세요.");
      return;
    }
    popup.opener = null;
    popup.document.open();
    popup.document.write(html);
    popup.addEventListener("load", () => { popup.focus(); popup.print(); }, { once: true });
    popup.document.close();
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
    const start = request.form.sheetRange?.start ?? request.allocations[0]?.date ?? "", end = request.form.sheetRange?.end ?? request.allocations.at(-1)?.date ?? "";
    const category = sheetCategoryFor(request.form, request.allocations);
    this.draft = { sheetCategory: category, sheetCategories: [...request.form.sheetRange?.categories ?? (category ? [category] : [])], dayInput: null, rangeExpanded: start !== end, rangeError: "", viceApproverId: request.approval?.viceApproverId ?? "", directorApproverId: request.approval?.directorApproverId ?? "", id: request.id, revision: request.revision, form: structuredClone(request.form), allocations: structuredClone(request.allocations), start, end, applicant: profileFields(request.applicant) };
    this.dirty = false; this.nominationDirty = false; this.selectUniqueApprovers(); this.tab = "form"; this.render();
  }
  private saveDraftCommand(): Extract<LeaveCommand, { type: "saveRequest" }> {
    const allocations = this.validateDraft();
    const grantId = this.draft.form.kind === "annual" ? this.selectedGrant()?.id ?? null : null;
    return { type: "saveRequest", id: this.draft.id, expectedRevision: this.draft.revision,
      allocations, form: { ...this.draft.form, grantId } };
  }
  private async submitDraft() {
    if (!this.writable()) return;
    const current = this.ownRequests().find(request => request.id === this.draft.id);
    if (current && !["draft", "rejected"].includes(current.status)) return;
    try {
      if (current && current.revision !== this.draft.revision) throw new Error("다른 창에서 신청서가 변경되었습니다. 최신 작성본을 다시 열어 확인해 주세요.");
      if (this.snapshot?.contractVersion !== "leave-2") throw new Error("최신 결재 설정이 연결된 뒤 제출할 수 있습니다.");
      this.selectUniqueApprovers();
      const { viceApproverId, directorApproverId } = this.draft;
      if (!this.eligibleApprovers("vice").some(p => p.userId === viceApproverId) || !this.eligibleApprovers("director").some(p => p.userId === directorApproverId))
        throw new Error("본인과 서로 다른 부원장·원장 결재자를 선택해 주세요.");
      const needsSave = !current || this.dirty || current.status === "rejected";
      const save = needsSave ? this.saveDraftCommand() : null;
      if (!save && current) validateScheduleAllocations(current.allocations);
      const submit: SubmitCommand = { type: "transition", id: this.draft.id, action: "submit", comment: "",
        expectedRevision: this.draft.revision + (save ? 1 : 0), viceApproverId, directorApproverId };
      if (!window.confirm("이 신청서를 부원장·원장 결재선에 올릴까요?")) return;
      if (save) await this.send(save, false, submit);
      else await this.send(submit);
    } catch (error) { this.message(error instanceof Error ? error.message : "신청 내용을 확인해 주세요.", true); }
  }
  private async transition(id: string, action: LeaveTransition) {
    if (!this.writable()) return;
    const request = this.snapshot?.requests.find(item => item.id === id); if (!request) return;
    if (this.dirty && id === this.draft.id) { this.message("먼저 작성 변경분을 저장한 뒤 처리해 주세요.", true); return; }
    let comment = "";
    if (["reject", "confirmCancel", "denyCancel", "requestCancel", "approve", "markUsed"].includes(action)) {
      const entered = window.prompt(action === "approve" ? (request.approval?.stage === "vice" ? "부원장 확인 의견과 신청 시간대 검토 내용을 남겨 주세요." : "원장 최종 승인 근거와 14일 전 결재 기준 확인 내용을 남겨 주세요.") : action === "markUsed" ? "실제 사용일과 사용 확인 근거를 남겨 주세요." : "검토·취소 사유를 남겨 주세요. (민감한 상세 건강정보 제외)", "");
      if (entered === null) return;
      comment = entered.trim();
      if (!comment) { this.message("처리 근거를 입력해 주세요.", true); return; }
    }
    if (["approve","reject"].includes(action) && !this.actorCanApprove(request)) { this.message("현재 단계에 지정된 결재자만 확인할 수 있습니다.", true); return; }
    if (action === "submit") {
      if (request.id !== this.draft.id) { this.openRequest(request.id); this.message("신청서와 결재선을 확인한 뒤 결재 올리기를 눌러 주세요."); return; }
      await this.submitDraft();
      return;
    }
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
          if (allocationKind(this.draft.form, allocation) !== "annual") continue;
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
    this.root.addEventListener("copy", event => {
      const input = document.activeElement;
      if (!(input instanceof HTMLInputElement) || input.name !== "appliedOn" || !this.root?.contains(input) || !isLeaveDate(input.value) || !event.clipboardData) return;
      event.clipboardData.setData("text/plain", formatLeaveSheetDate(input.value));
      event.preventDefault();
    }, { signal });
    this.root.addEventListener("input", event => {
      const target = event.target as HTMLElement;
      if (target instanceof HTMLInputElement && target.hasAttribute("data-sheet-date-picker")) {
        const name = target.dataset.sheetDatePicker!;
        const input = this.root?.querySelector<HTMLInputElement>(`[name="${name}"]`);
        if (input) {
          input.value = formatLeaveSheetDate(target.value);
          if (name === "appliedOn") this.captureRequest(); else this.editSheetRange(input);
        }
        return;
      }
      if (target instanceof HTMLSelectElement && target.hasAttribute("data-sheet-allocation-category")) { this.editSheetAllocationCategory(target); return; }
      if ((target instanceof HTMLInputElement || target instanceof HTMLSelectElement) && target.closest("[data-leave-sheet]") && ["start", "end", "sheetStartTime", "sheetEndTime", "sheetCategory", "requestedDays"].includes(target.name)) {
        this.editSheetRange(target);
        return;
      }
      if (target.hasAttribute("data-row-field")) { if (target.dataset.rowField !== "date" && target.dataset.rowField !== "preset") this.editRow(target as HTMLInputElement); return; }
      if (target.id === "leave-add-date") { this.addDate = (target as HTMLInputElement).value; return; }
      if (target.closest("#leave-request-form")) this.captureRequest();
      const profileForm = target.closest<HTMLFormElement>("#leave-profile-form"); if (profileForm) this.captureProfile(profileForm);
      const grantForm = target.closest<HTMLFormElement>("#leave-grant-form"); if (grantForm) this.captureGrant(grantForm);
    }, { signal });
    this.root.addEventListener("change", event => {
      const target = event.target as HTMLInputElement | HTMLSelectElement;
      if (target.hasAttribute("data-sheet-date-picker")) return;
      if (target.hasAttribute("data-sheet-allocation-category")) return;
      if (target.id === "leave-template") {
        this.template = target.value === "detailed" ? "detailed" : "pdf";
        this.render();
        return;
      }
      if (target.closest("[data-leave-sheet]") && ["start", "end", "sheetStartTime", "sheetEndTime", "sheetCategory", "requestedDays"].includes(target.name)) return;
      if (target.dataset.rowField) { this.editRow(target); if (["startTime","endTime"].includes(target.dataset.rowField)) this.render(); return; }
      if (target.id === "leave-add-date") { this.addDate = target.value; return; }
      if (target.id === "leave-vice-approver" || target.id === "leave-director-approver") {
        if (target.id === "leave-vice-approver") this.draft.viceApproverId = target.value; else this.draft.directorApproverId = target.value;
        this.nominationDirty = true; this.render(); return;
      }
      if (target.closest("#leave-request-form")) { this.captureRequest(); if (target.name === "kind") this.render(); }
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
      if (form.id === "leave-profile-form") { this.captureProfile(form); if (this.myProfile() && !window.confirm("직원 정보 정정을 저장할까요? 소속·직위·성명·입사일 변경은 담당자 재확인이 필요합니다. 기본 연락처만 바꾸면 확인 상태를 유지하며, 기존 신청서 기록은 바뀌지 않습니다.")) return; void this.send({ type: "saveProfile", expectedRevision: this.profileBaseRevision, profile: profileFields(this.profile) }); }
      if (form.id === "leave-request-form") {
        this.captureRequest();
        try { void this.send(this.saveDraftCommand()); }
        catch (error) { this.message(error instanceof Error ? error.message : "입력을 확인해 주세요.", true); }
      }
      if (form.id === "leave-grant-form") void this.grantSubmit(form);
      if (form.id === "leave-approver-form") { const data = new FormData(form); void this.send({ type: "setApprover", userId: String(data.get("userId") || ""), stage: data.get("stage") === "vice" ? "vice" : "director", enabled: data.get("enabled") === "true" }); }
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
      const origin = event.target;
      if (origin instanceof HTMLInputElement && origin.type === "date" && origin.closest(".leave-sheet-range") && !origin.disabled) {
        try { origin.showPicker?.(); } catch { /* Native keyboard/date input remains available. */ }
        return;
      }
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button"); if (!button || button.disabled || this.busy) return;
      if (button.dataset.rowAction) {
        const rowHost = button.closest<HTMLElement>("[data-row-index]"); const index = Number(rowHost?.dataset.rowIndex); const row = this.draft.allocations[index]; if (!row) return;
        if (button.dataset.rowAction === "remove") { this.draft.allocations.splice(index,1); this.dirty = true; this.syncRange(); this.render(); }
        else this.addRow(row.date,row);
        return;
      }
      if (button.dataset.leaveTab) { this.tab = button.dataset.leaveTab as Tab; this.render(); return; }
      if (button.dataset.leaveOpen) { this.openRequest(button.dataset.leaveOpen); return; }
      if (button.dataset.leaveTransition && button.dataset.request) { void this.transition(button.dataset.request, button.dataset.leaveTransition as LeaveTransition); return; }
      if (button.dataset.leaveVerify) { const profile = this.snapshot?.profiles.find(item => item.userId === button.dataset.leaveVerify); if (profile && window.confirm("성명·입사일과 직원 정보를 원장 근거로 확인했나요?")) void this.send({ type: "verifyProfile", userId: profile.userId, expectedRevision: profile.revision }); return; }
      switch (button.dataset.leaveAction) {
        case "toggle-sheet-range": {
          this.captureRequest();
          this.draft.rangeExpanded = !this.draft.rangeExpanded;
          if (!this.draft.rangeExpanded) {
            this.draft.end = this.draft.start;
            const startInput = this.root?.querySelector<HTMLInputElement>("#leave-sheet-start");
            if (startInput) this.editSheetRange(startInput);
          }
          this.dirty = true; this.render();
          this.root?.querySelector<HTMLButtonElement>("#leave-sheet-toggle-range")?.focus();
          break;
        }
        case "new": if ((this.dirty || this.nominationDirty) && !window.confirm("미저장 작성 내용을 닫고 새 신청서를 작성할까요?")) return; this.draft = this.newDraft(); this.dirty = false; this.nominationDirty = false; this.addDate = koreanToday(); this.selectUniqueApprovers(); this.tab = "form"; this.render(); break;
        case "profile-edit": this.profileEditing = true; this.render(); break;
        case "profile-reset": if (this.profileDirty && !window.confirm("미저장 직원정보를 닫고 최신 조회본으로 다시 시작할까요?")) return; this.profile = this.myProfile() ? profileFields(this.myProfile()!) : emptyProfile(); this.profileBaseRevision = this.myProfile()?.revision ?? 0; this.profileDirty = false; this.profileEditing = false; this.render(); break;
        case "login": this.navigate("내 계정"); break;
        case "feedback": this.navigate("제안·검수"); break;
        case "reload": void this.reload(); break;
        case "reconcile": if (this.pending) void this.send(this.pending.command, true); break;
        case "initialize": if (window.confirm("현재 프로젝트의 인사 관리를 시작하고 본인을 첫 인사 담당자로 등록할까요? 일반 공동개발 역할과 별도인 인사 권한이 생성됩니다.")) void this.send({ type: "initialize" }); break;
        case "generate": this.captureRequest(); try { const existingDates = new Set(this.draft.allocations.map(row => row.date)); const added = this.generateAllocations().filter(row => !existingDates.has(row.date)); this.draft.allocations.push(...added); this.syncRange(); this.dirty = true; this.render(); this.message(`기존 시간대를 유지하고 새 날짜 ${added.length}개를 추가했습니다. 실제 공휴일·근무일을 확인하세요.`); } catch (error) { this.message(error instanceof Error ? error.message : "기간을 확인해 주세요.", true); } break;
        case "add-date": this.captureRequest(); this.addRow(this.addDate); break;
        case "add-segment": this.captureRequest(); { const date = this.draft.allocations.at(-1)?.date || this.addDate; try { const row = this.freeSegment(date); if (!row) throw new Error("같은 날짜에 빈 시간대가 없습니다. 날짜를 추가하거나 기존 시간을 조정하세요."); this.draft.allocations.push(row); this.addDate = date; this.syncRange(); this.dirty = true; this.render(); } catch(error) { this.message(error instanceof Error ? error.message : "시간대를 확인해 주세요.", true); } } break;
        case "submit-draft": void this.submitDraft(); break;
        case "print-draft": try { this.print(); } catch (error) { this.message(error instanceof Error ? error.message : "신청서 입력을 확인해 주세요.", true); } break;
        case "download-draft": this.captureRequest(); try { this.download("연차-복무-작성본.json", JSON.stringify({ format: "leave-form-draft-1", localCopyOnly: true, serverSubmissionNotPerformedByExport: true, preparedAt: new Date().toISOString(), request: this.printableDraft() }, null, 2), "application/json;charset=utf-8"); this.message("개인 작성본을 내려받았습니다. 서버 제출 여부는 원장에서 별도로 확인하세요."); } catch (error) { this.message(error instanceof Error ? error.message : "신청서 입력을 확인해 주세요.", true); } break;
        case "csv": this.csv(); break;
      }
    }, { signal });
  }
}
