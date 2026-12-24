import { IndividualPageRoles } from "./individual-page-roles";
import { findScreen, groupForPage, sidebarPageTitle } from "./administration-catalog";
import { sidebarMenuPreview } from "./administration-shell";
import { accessRouteAllowed } from "./account-routing";
import { staffDutyScope } from "./staff-duty-access";
import { rolePageRoleLabels } from "./role-page-access-types";
import { inheritedRolePages, rolePageMandatoryPages } from "./role-page-access-model";
import type { RolePageAccessPort, RolePageAccessSnapshot, RolePageAssignment, RolePagePolicy } from "./role-page-access-types";
import type { SignupKind, SignupProfile } from "./signup-profile";
import { accessCategories, type AccessAccount, type AccessAdmin, type AccessCategory, type AccessCommand, type AccessPermissions, type AccessPort, type AccessRequest, type AccessState } from "./account-access-types";
import { accessUUID } from "./account-access-model";
import type { VerifiedAccessRPC } from "./account-access-repository";
import { signupKindLabels } from "./signup-form-view";
import { emptyAccessPermissions, parseAccessCommand } from "./account-access-model";
import { accessPermissionPresets, buildAccessPresetPermissions, diffAccessPermissions, matchingAccessPreset, type AccessPresetInventory } from "./account-access-presets";
import type { OpsWorkspacePort } from "./operations-types";
import type { PeoplePort } from "./people-types";
import "./account-access-workspace.css";
import "./account-directory.css";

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
// Some data permissions span several sidebar menus (e.g. documents and education journals).
const categoryMenus = Object.fromEntries(accessCategories.map(category => [
  category, [...new Set(categoryScreens[category].map(id => groupForPage(id)!.label))].join(" · "),
])) as Record<AccessCategory, string>;
// Display only. Never connect a workspace or reuse the manager's own allowed pages for another account.
function savedMenuGroups(account: AccessAccount, snapshot: RolePageAccessSnapshot | null, assignment?: RolePageAssignment, policy?: RolePagePolicy) {
  if (!snapshot || account.status !== "active" || !assignment || !policy || assignment.accountRevision !== account.revision) return [];
  const pages = inheritedRolePages(assignment, policy);
  for (const view of assignment.extraPages) if (!policy.blockedPages.includes(view)) pages.add(view);
  const pagePolicy: RolePageAccessSnapshot = {
    contractVersion: snapshot.contractVersion, revision: snapshot.revision, projectId: snapshot.projectId,
    actorId: account.userId, role: assignment.role, canManage: false, legacyWorkspace: false,
    allowedPages: [...pages], personalPages: assignment.extraPages, roleExceptionPages: policy.roleExceptionPages,
    blockedPages: policy.blockedPages, mandatoryPages: rolePageMandatoryPages(assignment.role),
  };
  const approvedVolunteer = assignment.role === "volunteer";
  const staffDutyAccess = assignment.canAssign && !!staffDutyScope({
    userId: account.userId, projectId: snapshot.projectId, mode: account.kind, approvedVolunteer,
  }, pagePolicy);
  return sidebarMenuPreview({
    role: account.kind, staffFocus: assignment.role === "admin" ? "finance" : "education", verified: true,
    staffDutyAccess, developmentAccess: false, pagePolicy, approvedVolunteer,
    accountMode: account.kind, accountPermissions: account.permissions, instructorId: account.instructorId,
  });
}
const actionNames = { read: "조회", write: "수정·등록", delete: "삭제·복구", receive: "물품 등록·입고 확정" };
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
  protected clearFocus() { this.focus = null; }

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

type LinkChoice = { kind: "instructor" | "staff"; name: string; confirmation: string; requestId: string };
type LinkOptions = {
  rpc: VerifiedAccessRPC | null;
  connected: () => boolean;
  onLinked: (actor: string) => void;
  bindWait: (actor: string, button: HTMLButtonElement, requestId: string) => void;
};

export class AccountEntryWorkspace extends AccessWorkspaceBase {
  private draft: { institutionCode: string; name?: string; phone?: string; kind?: SignupKind } = { institutionCode: "" };
  private draftId = "";
  private match: LinkChoice | null = null;
  private checking = false;
  private recheck = false;
  constructor(port: AccessPort, private readonly applicant: () => SignupProfile | null = () => null,
    private readonly link?: LinkOptions) { super(port); }
  protected resetDrafts() {
    this.draft = { institutionCode: "" }; this.draftId = ""; this.match = null;
    this.checking = false; this.recheck = false; this.link?.rpc?.invalidate();
  }
  protected dirty() { return !!this.draft.name || !!this.draft.phone || !!this.draft.kind; }
  protected saved() { this.resetDrafts(); }
  protected accessChanged(state: AccessState) {
    if (!this.ready(state) || state.entry?.projects.length || !state.entry?.requests.some(r => r.id === this.match?.requestId && r.status === "pending")) this.match = null;
  }
  view() { return `<section id="account-entry-workspace" class="account-access-workspace" aria-label="내 계정 권한 연결">${this.content()}</section>`; }
  mount(host: HTMLElement) { this.attach(host); }
  private async lookup(confirm: boolean) {
    const { actorId, entry } = this.port.state();
    const request = entry?.requests.find(r => r.status === "pending" && r.source === "verified_signup");
    if (!this.link?.rpc || !actorId || !this.ready() || !request || entry?.projects.length || this.link.connected() || this.frozen() || this.recheck) return;
    const proof = confirm ? this.match : null;
    if (confirm && proof?.requestId !== request.id) return;
    this.match = null;
    const generation = this.generation;
    this.localBusy = this.checking = true;
    this.notice = confirm ? "기본 권한을 연결하고 있습니다." : "교육원 명부를 확인하고 있습니다.";
    this.paint();
    let linked = false;
    try {
      const result = await this.link.rpc.call(actorId, null, "portal_account_auto_link", { p_confirmation: proof?.confirmation ?? null }, confirm);
      if (generation !== this.generation || this.port.state().actorId !== actorId) return;
      const data = result as Record<string, unknown> | null;
      const current = this.port.state().entry?.requests.find(r => r.id === request.id);
      if (data?.status === "linked" && confirm && data.projectId === request.projectId && accessUUID(data.projectId)) {
        linked = true;
        this.notice = "연결한 업무 권한을 다시 확인합니다.";
      } else if (data?.status === "waiting" || current?.status !== "pending" || current.revision !== request.revision) {
        this.notice = "자동으로 연결할 수 없습니다. 교육원 담당자가 신청 정보를 확인한 뒤 권한을 설정합니다.";
      } else if (!confirm && data?.status === "match" && (data.kind === "instructor" || data.kind === "staff") &&
          data.kind === request.signupKind && data.name === request.name && typeof data.confirmation === "string" && /^[a-f0-9]{64}$/.test(data.confirmation)) {
        this.match = { requestId: request.id, kind: data.kind, name: request.name, confirmation: data.confirmation };
        this.notice = "";
      } else throw new Error();
    } catch {
      if (generation !== this.generation) return;
      this.recheck = confirm;
      this.notice = confirm ? "연결 결과를 확인하지 못했습니다. 상태를 새로고침한 뒤 다시 확인하세요." : "명부를 확인하지 못했습니다. 다시 시도하거나 관리자 승인을 기다려 주세요.";
    } finally {
      if (generation === this.generation) {
        this.localBusy = this.checking = false;
        this.paint();
        if (linked) this.link.onLinked(actorId);
        else this.root?.querySelector<HTMLElement>(this.match ? "#ae-question" : "#ae-notice")?.focus();
      }
    }
  }
  protected content() {
    const state = this.port.state(), entry = state.entry;
    const frozen = this.frozen(), lock = frozen ? "disabled" : "";
    const header = `<header class="aa-heading"><h2>내 계정 권한 연결</h2><button id="ae-refresh" type="button" ${state.busy || this.localBusy || !state.actorId ? "disabled" : ""}>연결 상태 새로고침</button></header>`;
    const message = this.notice || (!this.ready(state) || state.mutationOutcome !== "none" ? state.message : "");
    const note = message ? `<p id="ae-notice" class="aa-notice" tabindex="-1" role="status">${esc(message)}</p>` : "";
    if (!this.ready(state) || !entry) return header + note + this.retry("ae");
    const pending = entry.requests.find(r => r.status === "pending" && r.source === "verified_signup") || entry.requests.find(r => r.status === "pending");
    const profile = this.applicant();
    const linked = this.link?.connected() || !!entry.projects.length;
    const kind = pending?.signupKind || profile?.kind || this.draft.kind;
    const canMatch = !!this.link?.rpc && pending?.source === "verified_signup" && (kind === "staff" || kind === "instructor");
    const manualKind = !entry.supportsVerifiedSignups || profile ? "" : `<label>신청 구분<select id="ae-kind"><option value="">기존 강사 명부 연결</option>${Object.entries(signupKindLabels).map(([id, name]) => `<option value="${id}" ${id === kind ? "selected" : ""}>${name}</option>`).join("")}</select></label>`;
    const selected = this.draft.institutionCode || (profile && entry.institutions.some(i => i.code === "hwasun") ? "hwasun" : entry.institutions.length === 1 ? entry.institutions[0].code : "");
    let body = "";
    if (linked) {
      body = entry.projects.some(p => p.mode === "instructor" && p.instructorId)
        ? '<p>강사 명부와 연결됐습니다. 수업이 보이지 않으면 교육원에 배정을 확인하고, 교육일지 메뉴가 필요하면 ‘추가 권한 요청’을 이용하세요.</p>'
        : '<p>업무 권한이 연결되어 있습니다. 다른 화면을 이용하려면 ‘추가 권한 요청’에서 신청하세요.</p>';
    } else if (pending) {
      const institution = entry.institutions.find(i => i.projectId === pending.projectId)?.label || "화순장애인평생교육원";
      body = `<p>${canMatch ? "가입 정보와 교육원 명부가 일치하면 본인 확인 후 기본 권한으로 시작할 수 있습니다." : "교육원 담당자가 신청 정보를 확인한 뒤 업무 권한을 설정합니다."}</p>
        <dl class="ae-facts"><div><dt>신청 기관</dt><dd>${esc(institution)}</dd></div><div><dt>가입 구분</dt><dd>${kind ? signupKindLabels[kind] : "강사"}</dd></div><div><dt>이름</dt><dd>${esc(pending.name)}</dd></div><div><dt>가입 전화번호</dt><dd>${esc(pending.phone)}</dd></div></dl>
        ${this.match ? `<div class="ae-confirm" role="group" aria-labelledby="ae-question">
          <h3 tabindex="-1" id="ae-question">${this.match.kind === "instructor" ? "강사" : "직원"} ${esc(this.match.name)} 님이 맞습니까?</h3>
          <p>${this.match.kind === "instructor" ? "본인 명부와 연결하면 배정된 수업을 확인할 수 있습니다. 교육일지는 해당 수업만 작성할 수 있습니다." : "직원 기본 권한을 연결합니다. 팀별 업무 권한은 관리자가 설정합니다."}</p>
          <div class="aa-actions"><button type="button" id="ae-confirm" class="primary" ${lock}>예, 연결합니다</button><button type="button" id="ae-decline" ${lock}>아니요</button></div>
        </div>` : `<div class="aa-actions">
          ${canMatch ? `<button id="ae-lookup" class="primary" type="button" ${frozen || this.recheck ? "disabled" : ""}>${this.checking ? "확인 중…" : "권한 연결 신청"}</button>` : ""}
          ${this.link ? `<button type="button" id="request-access" data-locked="${frozen}" ${lock}>관리자 승인 기다리기</button><p id="access-alert-result" role="status"></p>` : ""}
        </div>`}`;
    } else if (!entry.institutions.length || !entry.supportsVerifiedSignups && profile && profile.kind !== "instructor") {
      body = '<p>현재 연결할 수 있는 신청이 없습니다. 교육원 담당자에게 권한 설정을 요청해 주세요.</p>';
    } else {
      const readOnly = profile ? "readonly" : "";
      body = `<p>${kind === "instructor" || !entry.supportsVerifiedSignups ? "강사 명부의 이름과 전화번호를 확인한 뒤 권한 연결을 신청하세요. 명부 연결과 수업 배정 후 교육일지를 작성할 수 있습니다." : "교육원 담당자에게 권한을 요청하세요. 연결 승인 전에는 내부 자료를 열 수 없습니다."}</p>
        <form id="ae-link-form"><fieldset ${lock}><legend>본인 정보 확인</legend>${manualKind}
        ${profile ? `<p>가입 구분 <strong>${signupKindLabels[profile.kind]}</strong></p>` : ""}
        <div class="aa-grid"><label>기관<select id="ae-institution" required ${profile && selected === "hwasun" ? "disabled" : ""}><option value="">기관 선택</option>${entry.institutions.map(i => `<option value="${esc(i.code)}" ${i.code === selected ? "selected" : ""}>${esc(i.label)}</option>`).join("")}</select></label>
        <label>이름<input id="ae-name" autocomplete="name" required maxlength="120" ${readOnly} value="${esc(profile?.name ?? this.draft.name)}"></label>
        <label>전체 전화번호<input id="ae-phone" type="tel" autocomplete="tel" required maxlength="80" ${readOnly} value="${esc(profile?.phone ?? this.draft.phone)}"></label></div>
        <button id="ae-submit" type="submit" class="primary">권한 연결 신청</button></fieldset></form>`;
    }
    const history = entry.requests.length ? `<section class="ae-history"><h3>내 연결 신청 내역</h3>${entry.requests.map(r => `<div data-ae-request="${esc(r.id)}">
      <div><strong>${esc(entry.institutions.find(i => i.projectId === r.projectId)?.label || entry.projects.find(p => p.id === r.projectId)?.label || "신청 기관")}</strong>
      <small>${r.signupKind ? signupKindLabels[r.signupKind] + " · " : ""}${esc(date(r.createdAt))}</small></div><span>${requestStatus[r.status]}</span>
      ${r.status === "pending" ? `<button type="button" data-ae-cancel="${esc(r.id)}" ${lock}>신청 취소</button>` : ""}</div>`).join("")}</section>` : "";
    return header + body + note + this.retry("ae") + history;
  }
  protected bind() {
    this.bindRetry("ae"); const root = this.root!;
    const { actorId, entry } = this.port.state();
    const pending = entry?.requests.find(r => r.status === "pending" && r.source === "verified_signup") || entry?.requests.find(r => r.status === "pending");
    const wait = root.querySelector<HTMLButtonElement>("#request-access");
    if (wait && pending && actorId) this.link?.bindWait(actorId, wait, pending.id);
    root.querySelector<HTMLButtonElement>("#ae-refresh")?.addEventListener("click", async () => {
      const generation = this.generation;
      this.match = null; this.notice = "";
      if (await this.port.refresh() && this.generation === generation) { this.recheck = false; this.paint(); }
      this.root?.querySelector<HTMLButtonElement>("#ae-refresh")?.focus({preventScroll:true});
    });
    root.querySelector("#ae-lookup")?.addEventListener("click", () => void this.lookup(false));
    root.querySelector("#ae-confirm")?.addEventListener("click", () => void this.lookup(true));
    root.querySelector("#ae-decline")?.addEventListener("click", () => {
      this.match = null; this.notice = "권한을 연결하지 않았습니다. 신청은 그대로 유지됩니다."; this.paint();
      this.root?.querySelector<HTMLElement>("#ae-lookup")?.focus();
    });
    root.querySelector<HTMLSelectElement>("#ae-institution")?.addEventListener("change", event => { if (!this.frozen()) this.draft.institutionCode = (event.target as HTMLSelectElement).value; });
    root.querySelector<HTMLSelectElement>("#ae-kind")?.addEventListener("change", event => {
      if (!this.frozen()) this.draft.kind = (event.target as HTMLSelectElement).value as SignupKind;
    });
    for (const field of ["name", "phone"] as const) root.querySelector<HTMLInputElement>(`#ae-${field}`)?.addEventListener("input", event => { if (!this.frozen()) this.draft[field] = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLFormElement>("#ae-link-form")?.addEventListener("submit", event => {
      event.preventDefault(); if (!this.ready() || this.frozen()) return;
      const code = root.querySelector<HTMLSelectElement>("#ae-institution")!.value;
      const profile = this.applicant(), kind = profile?.kind || this.draft.kind;
      const name = profile?.name ?? root.querySelector<HTMLInputElement>("#ae-name")!.value, phone = profile?.phone ?? root.querySelector<HTMLInputElement>("#ae-phone")!.value;
      this.draft.institutionCode = code; this.draftId ||= crypto.randomUUID();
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

type StaffConversion = {
  instructorId: string;
  previousPermissions: AccessPermissions;
  previousAdvanced: boolean;
  confirmed?: string;
};
type AccountDraft = { userId: string; name: string; kind: "staff" | "instructor"; status: "active" | "suspended"; instructorId: string | null; permissions: AccessPermissions; revision: number; initial: string; requestId: string; advancedOpen: boolean; receivingEdited?: boolean; comparison?: AccessAccount; conversion?: StaffConversion };
function canConvertInstructor(account?: AccessAccount): account is AccessAccount & { instructorId: string } {
  return account?.kind === "instructor" && !!account.instructorId && (account.status === "active" || account.status === "suspended");
}
type InstitutionDraft = { code: string; label: string; enabled: boolean; revision: number; initial: string; requestId: string };
type AdminRequest = AccessAdmin["requests"][number];
const alertStatusLabels: Record<NonNullable<AdminRequest["alertStatus"]>, string> = {
  unrequested: "요청 전", pending: "발송 대기", sent: "발송 완료", failed: "발송 실패", unconfirmed: "결과 미확인",
};
function alertStatusView(row: AdminRequest) {
  const status = row.alertStatus;
  if (!status) return "";
  const help = status === "failed" || status === "unconfirmed"
    ? '<small class="aa-alert-help">메일 발송 결과와 관계없이 여기서 승인할 수 있습니다.</small>' : "";
  return `<div class="aa-alert-status"><span data-aa-alert="${esc(status)}">관리자 메일 · ${alertStatusLabels[status]}</span>${help}</div>`;
}
type VerifiedRow = AdminRequest & { signupKind: SignupKind };
function isQuickSignup(row: AdminRequest): row is VerifiedRow {
  return row.signupKind === "staff" || row.signupKind === "volunteer" || row.signupKind === "instructor" && row.source === "verified_signup";
}
type SignupChoice = { fingerprint: string; preset: "" | "education" | "admin"; confirmed: boolean; reason: string };
type ReviewDraft = { revision: number; instructorId: string; confirmed: boolean; reason: string; fingerprint: string; rejectionOpen: boolean };
export type AccountAccessWorkspaceOptions = { testAlert?: (projectId: string, actor: string) => Promise<string>; rolePages?: RolePageAccessPort; operations?: Pick<OpsWorkspacePort, "state" | "subscribe" | "refresh">; people?: Pick<PeoplePort, "state" | "subscribe" | "refresh"> };

export class AccountAccessWorkspace extends AccessWorkspaceBase {
  private projectId = "";
  private readonly pageRoles?: IndividualPageRoles;
  private account: AccountDraft | null = null;
  private institution: InstitutionDraft | null = null;
  private reviews = new Map<string, ReviewDraft>();
  private signupChoices = new Map<string, SignupChoice>();
  private selectedRequestId = "";
  private reviewQueue: "signups" | "links" | "institution" | null = null;
  private signupSearch = "";
  private signupKind = "";
  private requestSearch = "";
  private instructorSearch = "";
  private inspectedInstructorId = "";
  private accountSearch = "";
  private directoryKind = "";
  private directoryStatus = "";
  private directoryPage = 0;
  private readonly directoryPageSize = 20;
  private directoryExpanded = "";
  private directoryTarget = "";
  private directoryMenu = "";
  private queueRefreshTimer: number | null = null;
  private alertCheck = { sending: false, message: "" };
  constructor(port: AccessPort, private readonly options: AccountAccessWorkspaceOptions = {}) {
    super(port);
    if (options.rolePages) this.pageRoles = new IndividualPageRoles(options.rolePages, () => {
      const actor = this.port.state().actorId;
      return this.admin() && actor ? { projectId: this.projectId, userId: actor } : null;
    }, () => this.paint());
    options.operations?.subscribe(() => this.paint());
    options.people?.subscribe(() => this.paint());
  }
  showReviewQueue(queue: "signups" | "links" | "institution" | null) {
    if (queue === this.reviewQueue) return;
    this.reviewQueue = queue;
    this.clearFocus();
    if (!this.pending && !this.localBusy) this.notice = "";
    this.paint();
  }
  focusAccount(userId: string): boolean {
    const admin = this.admin();
    if (!admin || !this.root?.isConnected || !admin.accounts.some(row => row.userId === userId)) return false;
    this.directoryTarget = this.directoryExpanded = userId;
    this.clearFocus();
    this.paint();
    const edit = this.root.querySelector<HTMLButtonElement>("#aa-account-edit-" + CSS.escape(userId));
    const target = edit && !edit.disabled ? edit : this.root.querySelector<HTMLElement>("#aa-toggle-" + CSS.escape(userId));
    if (!target) return false;
    this.clearFocus();
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
    return true;
  }
  private clearDirectoryFilters() {
    this.accountSearch = this.directoryKind = this.directoryStatus = "";
    this.directoryPage = 0;
  }
  private resetDirectory() {
    this.clearDirectoryFilters();
    this.directoryExpanded = this.directoryTarget = this.directoryMenu = "";
  }
  protected resetDrafts() { this.reviewQueue = null; this.signupSearch = ""; this.signupKind = ""; this.alertCheck = { sending: false, message: "" }; this.pageRoles?.reset(); this.account = null; this.institution = null; this.reviews?.clear(); this.signupChoices?.clear(); this.selectedRequestId = ""; this.requestSearch = ""; this.instructorSearch = ""; this.inspectedInstructorId = ""; this.resetDirectory(); }
  protected dirty() { return !!this.pageRoles?.dirty || !!this.signupChoices && [...this.signupChoices.values()].some(draft => draft.confirmed || !!draft.preset || !!draft.reason) || !!this.account && this.account.initial !== this.accountSignature(this.account) || !!this.institution && this.institution.initial !== this.institutionSignature(this.institution) || !!this.reviews && [...this.reviews.values()].some(review => !!review.reason || review.confirmed); }
  protected accessChanged(state: AccessState) {
    if (state.entry && this.projectId && !state.entry.projects.some(project => project.id === this.projectId && project.canManage)) this.reset();
  }
  protected saved(context: string) {
    if (context === "account" || context === "staffConversion") {
      this.account = null;
      void this.options.rolePages?.refresh();
    }
    if (context.startsWith("approveSignup:") || context.startsWith("rejectSignup:")) this.signupChoices.delete(context.split(":")[2]);
    if (context === "institution") this.institution = null;
    if (context.startsWith("request:")) this.reviews.delete(context.slice(8));
    if (/^(approveSignup:|rejectSignup:|request:)/.test(context)) {
      this.root?.dispatchEvent(new CustomEvent("account-review-updated", {bubbles:true}));
      if (this.reviewQueue) queueMicrotask(() => {
        const result = this.root?.querySelector<HTMLElement>("#aa-notice");
        if (result && this.mounted && this.reviewQueue && document.activeElement === document.body) {
          result.tabIndex = -1; result.focus();
        }
      });
    }
  }
  protected successNotice(context: string) {
    const [action, kind] = context.split(":");
    if (!this.admin()) return super.successNotice(context);
    if (action === "staffConversion") return "직원 권한을 저장하고 강사 계정 연결을 해제했습니다. 업무 계정 목록에서 적용된 페이지 역할을 확인하세요.";
    if (action === "approveSignup") return signupKindLabels[kind as SignupKind] + " 가입을 승인했습니다. 업무 계정에서 적용된 권한을 확인할 수 있습니다.";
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
      void this.port.refresh().then(ok => {
        if (ok && this.mounted && this.root?.closest("#role-page-access-workspace")?.getAttribute("data-active-tab") === "review")
          this.root.dispatchEvent(new CustomEvent("account-review-updated", {bubbles:true}));
      });
    }, 60_000);
  }
  leave() {
    if (this.pageRoles?.saving) return false;
    if (!super.leave()) return false;
    this.reviewQueue = null; this.stopQueueRefresh(); return true;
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
    const refresh = `<button id="aa-refresh" type="button" aria-label="권한 정보 새로고침" ${state.busy || this.localBusy || !this.projectId ? "disabled" : ""}>새로고침</button>`;
    if (!admin) {
      if (state.phase === "loading" || state.busy && state.phase === "ready")
        return '<p role="status" id="aa-notice" class="aa-notice">기관과 관리 권한을 확인하고 있습니다.</p>';
      return `<div class="aa-heading">${notice}${refresh}</div>` + this.retry("aa") +
        this.gate("선택한 기관의 전체 관리자만 계정과 권한을 관리할 수 있습니다.");
    }
    const update = this.notice || this.localBusy || state.mutationOutcome === "uncertain" ? notice : "";
    const feedback = update + this.retry("aa");
    if (this.reviewQueue === "signups") return feedback + this.verifiedQueue(admin);
    if (this.reviewQueue === "links") return feedback + this.requestCards(admin);
    if (this.reviewQueue === "institution") return feedback + this.institutionForm(admin, refresh);
    return feedback + this.accountForm(admin) + this.accountList(admin);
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
      if (admin.inventoryReceiveDefaults) options += '<p class="aa-help">물품 등록·입고 확정은 소속이 확인된 활성 직원에게 적용됩니다.</p>';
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
      <p>${esc(row.email)}<br>${esc(row.phone)}</p><small>접수 ${esc(date(row.createdAt))}</small>${alertStatusView(row)}</div>
      <div class="aa-signup-policy">${options}</div>
      <div class="aa-signup-actions"><button type="button" class="primary" data-aa-signup-approve="${id}" ${ready && !disabled ? "" : "disabled"}>${action}</button>
      <details ${draft.reason ? "open" : ""}><summary>반려</summary><form data-aa-signup-reject="${id}"><label>반려 사유<textarea id="aa-signup-reason-${id}" data-aa-signup-reason="${id}" rows="2" required maxlength="1000" ${disabled ? "disabled" : ""}>${esc(draft.reason)}</textarea></label><button type="submit" class="danger" ${disabled ? "disabled" : ""}>가입 신청 반려</button></form></details></div></article>`;
  }
  private async checkAlert() {
    const admin = this.admin(), actor = this.port.state().actorId, check = this.alertCheck;
    if (!actor || !this.options.testAlert || admin?.institution?.code !== "hwasun" || check.sending || this.frozen()) return;
    check.sending = true;
    check.message = "교육원 알림 메일을 보내고 있습니다.";
    this.paint();
    const messages: Record<string, string> = {
      sent: "메일 서버가 발송을 접수했습니다. 지정된 수신함과 스팸함을 확인하세요.",
      busy: "마지막 테스트 후 1분이 지나면 다시 보낼 수 있습니다.",
      denied: "관리자 권한을 확인해 주세요.",
      settings: "알림 전용 메일 설정을 확인해 주세요.",
      login: "교육원 발신 계정과 알림용 앱 비밀번호를 확인해 주세요.",
      connection: "메일 서버 연결에 실패했습니다. 잠시 후 다시 시도하세요.",
      rejected: "메일 서버가 발송을 거부했습니다. 발신 설정을 확인하세요.",
      temporary: "메일 서버가 일시적으로 발송을 보류했습니다. 잠시 후 다시 시도하세요.",
      unconfirmed: "발송 결과를 확인할 수 없습니다. 다시 보내기 전에 수신함을 확인하세요.",
    };
    const status = await this.options.testAlert(admin.projectId, actor).catch(() => "unconfirmed");
    if (check !== this.alertCheck || actor !== this.port.state().actorId || admin.projectId !== this.projectId) return;
    check.message = Object.hasOwn(messages, status) ? messages[status] : messages.unconfirmed;
    check.sending = false;
    this.paint();
  }
  private verifiedQueue(admin: AccessAdmin) {
    const rows = admin.requests.filter(isQuickSignup).filter(row => row.status === "pending" && row.projectId === admin.projectId);
    const title = '<h2 id="aa-verified-title">인증 완료 · 가입 승인 대기</h2>';
    if (!admin.supportsVerifiedSignups) return `<section class="aa-card" id="aa-verified-queue" tabindex="-1" aria-labelledby="aa-verified-title">${title}<p class="aa-empty">이 기관의 인증 가입 목록을 확인할 수 없습니다. 관리자 검토에서 새로고침을 눌러 주세요.</p></section>`;
    const pendingIds = new Set(rows.map(row => row.id));
    for (const id of this.signupChoices.keys()) if (!pendingIds.has(id)) this.signupChoices.delete(id);
    const term = accountSearchText(this.signupSearch);
    const selected = rows.filter(row => (!this.signupKind || row.signupKind === this.signupKind) &&
      accountSearchText([row.name, row.email, row.phone].join(" ")).includes(term))
      .sort((a,b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const filters = rows.length || term || this.signupKind ? `<div class="ar-filters">
      <label>신청자 찾기<input type="search" id="ar-signup-search" value="${esc(this.signupSearch)}" placeholder="이름·이메일·전화번호" maxlength="120" autocomplete="off"></label>
      <label>가입 구분<select id="ar-signup-kind"><option value="">전체</option>${Object.entries(signupKindLabels).map(([id,label]) =>
        `<option value="${id}" ${this.signupKind === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <button type="button" id="ar-signup-reset">초기화</button></div>` : "";
    return `<section id="aa-verified-queue" class="aa-card" aria-labelledby="aa-verified-title" tabindex="-1">
      <div class="aa-heading"><h2 id="aa-verified-title">가입 승인 대기</h2><span class="aa-count">${selected.length}명</span></div>
      ${filters}${selected.map(row => this.signupCard(admin,row)).join("") || `<p class="aa-empty">${rows.length ? "조건에 맞는 신청자가 없습니다." : "현재 가입 승인 대기 중인 계정이 없습니다."}</p>`}
    </section>`;
  }
  private institutionForm(admin: AccessAdmin, refresh: string) {
    if (!this.institution) {
      const data = admin.institution || { code: "", label: this.port.state().entry?.projects.find(p => p.id === this.projectId)?.label || "", enabled: false, revision: 0 };
      this.institution = { ...data, initial: "", requestId: crypto.randomUUID() }; this.institution.initial = this.institutionSignature(this.institution);
    }
    const d = this.institution;
    return `<section class="aa-card" id="aa-institution-settings" aria-labelledby="aa-institution-title">
      <header class="aa-heading"><h2 id="aa-institution-title">기관 연결 설정</h2>${refresh}</header>
      <form id="aa-institution-form"><fieldset ${this.frozen() ? "disabled" : ""}><legend>새 계정이 선택할 기관 정보</legend><div class="aa-grid"><label>기관 연결 코드<input id="aa-code" required maxlength="40" value="${esc(d.code)}" autocomplete="off" spellcheck="false"></label><label>기관 표시 이름<input id="aa-label" required maxlength="160" value="${esc(d.label)}"></label><label class="aa-check"><input id="aa-enabled" type="checkbox" ${d.enabled ? "checked" : ""}>이 기관의 연결 신청 받기</label></div><p class="aa-help">연결 코드는 기관을 찾는 표시이며 업무 권한은 승인 후 적용됩니다.</p><div class="aa-actions"><button id="aa-institution-save" type="submit" class="primary">기관 설정 저장</button><button id="aa-institution-reload" type="button">저장된 기관 설정 다시 읽기</button></div></fieldset></form>
    </section>
    <section class="aa-card aa-related" aria-labelledby="aa-links-title"><h3 id="aa-links-title">연결 관리</h3>
      <div class="aa-actions"><button type="button" data-go="기관·조직">기관·조직과 강사·프로그램 연결 현황</button>
        ${this.options.testAlert && admin.institution?.code === "hwasun" ? `<button type="button" id="aa-alert-check" ${this.frozen() || this.alertCheck.sending ? "disabled" : ""}>권한 요청 알림 테스트 발송</button>
        <span class="aa-help" role="status" id="aa-alert-result">${esc(this.alertCheck.message)}</span>` : ""}
      </div></section>`;
  }
  private requestCards(admin: AccessAdmin) {
    const pending = admin.requests.filter(request => request.projectId === admin.projectId && request.status === "pending" && !isQuickSignup(request));
    const search = this.requestSearch.trim().toLocaleLowerCase("ko-KR");
    const requests = pending.filter(request => [request.name, request.phone, request.email].join(" ").toLocaleLowerCase("ko-KR").includes(search));
    if (!requests.some(request => request.id === this.selectedRequestId)) this.selectedRequestId = requests[0]?.id || "";
    const selected = requests.find(request => request.id === this.selectedRequestId);
    return `<section class="aa-card aa-review-workroom" id="aa-instructor-review" tabindex="-1"><div class="aa-heading"><h2>강사 연결 신청 확인 <span class="aa-count">${pending.length}건</span></h2></div>${pending.length ? `<p>서버가 대조한 한 명의 후보와 신청자의 본인 여부를 확인한 뒤 승인하세요.</p><label class="aa-search-label">연결 신청 검색<input id="aa-request-search" type="search" value="${esc(this.requestSearch)}" placeholder="이름·전화번호·이메일"></label><div class="aa-review-layout"><aside class="aa-request-picker" aria-label="확인할 연결 신청"><p class="aa-help">검색 결과 ${requests.length}건</p>${requests.map(request => `<button type="button" class="aa-request-choice" data-aa-open-request="${esc(request.id)}" aria-pressed="${request.id === selected?.id}" ${this.frozen() ? "disabled" : ""}><strong>${esc(request.name)}</strong><span>${esc(request.phone)}</span><small>${esc(date(request.createdAt))}</small></button>`).join("") || '<p class="aa-empty">검색 조건에 맞는 신청이 없습니다.</p>'}</aside><div class="aa-request-detail-area">${selected ? this.requestDetail(admin, selected) : '<p class="aa-empty">왼쪽에서 확인할 신청을 선택하세요.</p>'}</div></div>` : '<p class="aa-empty">확인 대기 중인 강사 연결 신청이 없습니다.</p>'}</section>`;
  }
  private requestDetail(admin: AccessAdmin, request: AccessAdmin["requests"][number]) {
    const draft = this.review(request), candidates = admin.instructors.filter(person => request.candidateIds.includes(person.id));
    const candidate = candidates.length === 1 && request.candidateIds.length === 1 ? candidates[0] : undefined;
    return `<article class="aa-request" data-aa-request="${esc(request.id)}"><div class="aa-heading"><h3 id="aa-request-detail" tabindex="-1">${esc(request.name)} · 연결 신청 확인</h3><button type="button" data-aa-directory-refresh ${this.port.state().busy || this.localBusy ? "disabled" : ""}>명부·프로그램 다시 확인</button></div><small>신청 ${esc(date(request.createdAt))} · 확인 버전 ${request.revision}</small>${alertStatusView(request)}<div class="aa-identity-comparison"><section class="aa-identity-card"><h4>신청한 계정</h4><dl><dt>이름</dt><dd>${esc(request.name)}</dd><dt>실제 전화번호</dt><dd>${esc(request.phone)}</dd><dt>로그인 이메일</dt><dd>${esc(request.email)}</dd></dl></section>${candidate ? this.instructorDetail(admin, candidate.id) : `<section class="aa-identity-card aa-match-blocked"><h4>명부 대조 결과</h4><p>${candidates.length ? `같은 정보의 활성 강사가 ${candidates.length}명입니다. 정확한 한 사람을 구분하기 전에는 승인할 수 없습니다.` : '정확히 일치하는 활성 강사 정보가 없습니다.'}</p><p>아래 명부 조회에서 저장된 정보를 확인하고, 필요한 보완 내용을 이 화면에서 신청자에게 반려할 수 있습니다.</p></section>`}</div><fieldset ${this.frozen() ? "disabled" : ""}><legend>연결 승인 범위</legend><div class="aa-scope"><strong>강사 기본 권한</strong><p>${esc(accessPermissionPresets.find(preset => preset.id === "instructor")!.summary)}. 교육생 전체 명부·구매·예산 권한은 포함하지 않습니다.</p></div>${candidate ? `<label>서버가 대조한 강사<select id="aa-candidate-${esc(request.id)}" data-aa-candidate="${esc(request.id)}"><option value="${esc(candidate.id)}">${esc(candidate.name)} · ${esc(candidate.phone)}</option></select></label><label class="aa-check"><input id="aa-confirm-${esc(request.id)}" type="checkbox" data-aa-confirm="${esc(request.id)}" ${draft.confirmed ? "checked" : ""}>이름·실제 전화번호와 신청자의 본인 여부를 확인했습니다.</label>` : '<p class="aa-help">명부 조회에서 다른 강사를 선택해도 서버의 일치 후보를 변경하거나 승인하지 않습니다.</p>'}<div class="aa-actions"><button type="button" class="primary" data-aa-approve="${esc(request.id)}" ${!candidate || !draft.confirmed ? "disabled" : ""}>명부 연결 승인</button></div></fieldset>${this.instructorFinder(admin, candidate?.id)}<details class="aa-rejection" data-aa-rejection="${esc(request.id)}" ${draft.rejectionOpen ? "open" : ""}><summary>정보 보완 요청·반려</summary><fieldset ${this.frozen() ? "disabled" : ""}><legend>신청자가 수정할 내용</legend><label>반려 사유<textarea id="aa-reason-${esc(request.id)}" data-aa-reason="${esc(request.id)}" rows="2" maxlength="1000">${esc(draft.reason)}</textarea></label><button type="button" data-aa-reject="${esc(request.id)}">보완 요청·반려</button></fieldset></details></article>`;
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
      documents: teacher ? "공유된 수업 자료를 조회합니다. 교육일지 작성을 위해 프로그램 조회와 교육일지 메뉴도 허용하세요." : "기초자료와 교육일지에 적용됩니다. 일지 관리에는 프로그램 조회와 프로그램 또는 문서 수정 권한이 필요합니다.",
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
        const note = unconfirmed ? "물품 등록은 같은 기관의 승인·활성 상태와 소속을 확인한 뒤 설정할 수 있습니다." : receipt?.scopeNote ?? preset.scopeNote;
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
    try { changes = diffAccessPermissions(original?.permissions || emptyAccessPermissions(), draft.permissions, draft.kind, original?.kind); matched = matchingAccessPreset(draft.permissions, draft.kind, inventoryAccess); }
    catch { return '<section id="aa-permission-summary" class="aa-comparison"><h3>저장할 권한 확인</h3><p>현재 권한 조합을 확인해 주세요. 수강배정 조회에는 필요한 교육과정·교육생 조회가 함께 선택되어야 합니다.</p></section>'; }
    const modern = original?.inventoryReceiveDefault !== undefined;
    const override = draft.permissions.inventory.receive;
    const receiving = override !== undefined || original?.inventoryReceiveDefault
      ? `<li><strong>물품관리</strong><span>${actionNames.receive}${modern ? ` · ${receivingSetting(override)}` : ""}${draft.status === "suspended" ? " · 이용 정지" : ""}</span></li>` : "";
    const learnerNotice = draft.permissions.learners.read
      ? '<p class="aa-data-notice">교육생 관리 조회에는 교육생과 보호자의 연락처가 포함됩니다. 업무상 필요한 계정인지 확인하세요.</p>' : "";
    const summary = accessCategories.map(category => {
      const actions = (["read", "write", "delete"] as const).filter(action => draft.permissions[category][action]).map(action => actionNames[action]);
      return actions.length ? `<li><strong>${esc(categoryMenus[category])}<small>${esc(categoryNames[category])}</small></strong><span>${actions.join(" · ")}</span></li>` : "";
    }).join("") + receiving;
    const preview = changes.map(change => {
      if (change.action === "receive" && modern) {
        const style = change.after === false ? "aa-removed" : "aa-added";
        return `<span class="${style}">${actionNames.receive} · ${receivingSetting(change.before)} → ${receivingSetting(change.after)}</span>`;
      }
      const name = change.action === "receive" ? "물품관리" : categoryNames[change.category];
      return `<span class="${change.after ? "aa-added" : "aa-removed"}">${change.after ? "+" : "−"} ${esc(name)} ${actionNames[change.action]}</span>`;
    }).join("");
    return `<section id="aa-permission-summary" class="aa-permission-summary" aria-label="저장 전 권한 요약"><div class="aa-heading"><h3>저장할 권한 확인</h3><strong>${esc(matched ? `${matched.label} 기본` : "사용자 지정")}</strong></div><ul>${summary || '<li>허용된 업무 없음</li>'}</ul>${learnerNotice}${draft.kind === "instructor" ? '<p class="aa-help">연결된 담당 프로그램과 허용된 교육자료에 적용됩니다.</p>' : ""}<p>${changes.length ? `저장하면 권한 ${changes.length}개가 변경됩니다.` : original ? "저장된 권한과 같습니다." : "선택된 업무 권한이 없습니다."}</p>${preview ? `<div class="aa-change-list" aria-label="저장값과 달라진 권한">${preview}</div>` : ""}</section>`;
  }
  private presetInventoryAccess(admin: AccessAdmin, account?: AccessAccount): AccessPresetInventory {
    if (account?.inventoryReceiveDefault === true) return "team-default";
    return account?.inventoryReceiveEligible ? "receive" : admin.inventoryReceiveDefaults ? "none" : "legacy";
  }
  private conversionCurrent(draft: AccountDraft, original?: AccessAccount) {
    return !!draft.conversion && canConvertInstructor(original) && original.revision === draft.revision &&
      original.userId === draft.userId && original.instructorId === draft.conversion.instructorId;
  }
  private conversionPanel(draft: AccountDraft, original?: AccessAccount) {
    if (!draft.conversion && !canConvertInstructor(original)) return "";
    if (original?.revision !== draft.revision || (draft.conversion && !this.conversionCurrent(draft, original))) {
      return '<p class="aa-comparison" role="alert">계정 정보가 변경되었습니다. 편집을 닫고 최신 계정에서 다시 선택하세요.</p>';
    }
    if (!draft.conversion) return `<section class="aa-team-switch" aria-labelledby="aa-team-heading">
      <h3 id="aa-team-heading">직원으로 전환</h3>
      <p>교육팀 또는 행정팀 권한을 선택한 뒤 세부 권한을 조정할 수 있습니다. 저장 전까지 외부강사로 유지됩니다.</p>
      <div class="aa-preset-grid">
        <button type="button" data-aa-staff-team="education"><strong>교육팀</strong><span>교육과정·교육생·수강배정 관리</span></button>
        <button type="button" data-aa-staff-team="admin"><strong>행정팀</strong><span>강사·교육자료 열람 및 행정 업무</span></button>
      </div>
    </section>`;
    return `<section class="aa-team-switch" aria-labelledby="aa-team-heading">
      <div class="aa-heading"><h3 id="aa-team-heading">외부강사에서 직원으로 전환</h3>
        <button type="button" id="aa-conversion-cancel">전환 취소</button></div>
      <p>기존 로그인 계정을 유지합니다. 저장하면 강사 계정 연결이 해제되고 강사 명부와 수업 배정 기록은 남습니다. 강사로 다시 연결하려면 명부 확인과 승인이 필요합니다.</p>
      <p class="aa-help">페이지 역할에 따라 담당자 배정과 팀 공유 업무의 범위가 달라집니다. 세부 권한을 조정했다면 저장 후 페이지 역할도 확인하세요. 물품 입고는 별도 자격을 따릅니다.</p>
    </section>`;
  }
  private accountForm(admin: AccessAdmin) {
    const d = this.account;
    if (!d) return "";
    const original = admin.accounts.find(account => account.userId === d.userId), linked = admin.instructors.find(person => person.id === d.instructorId);
    const current = original?.revision === d.revision ? original : undefined;
    const inventoryAccess = this.presetInventoryAccess(admin, d.status === "active" ? current : undefined);
    const kind = d.conversion ? "직원 · 전환 예정" : d.kind === "instructor" ? "기존 명부에 연결된 강사" : this.approvedSignupKinds(admin).get(d.userId) === "volunteer" ? "자원봉사자" : "부분 권한 직원";
    const confirmed = this.conversionCurrent(d, original) && d.conversion?.confirmed === this.accountSignature(d);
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
        ${this.conversionPanel(d, original)}
        ${linkedInstructor}${this.presetPreview(d, inventoryAccess)}
        <details id="aa-advanced-permissions" class="aa-advanced-permissions" ${d.advancedOpen ? "open" : ""}>
          <summary>세부 권한 직접 조정</summary>${this.permissions(d, inventoryAccess, current)}
        </details>
        ${this.permissionSummary(d, inventoryAccess, original)}
        ${d.conversion ? `<label class="aa-check aa-conversion-check"><input type="checkbox" id="aa-conversion-confirm" required
          ${confirmed ? "checked" : ""} ${this.conversionCurrent(d, original) ? "" : "disabled"}>
          <span>${esc(original?.name)} 계정의 강사 연결을 해제하고 위 직원 권한을 적용합니다.${d.status === "suspended" ? " 계정은 이용 정지 상태로 유지됩니다." : ""}</span></label>` : ""}
        <div class="aa-actions aa-save-actions">
          <button id="aa-account-save" type="submit" class="primary" ${d.conversion && !confirmed ? "disabled" : ""}>계정 권한 저장</button>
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
      return receive ? "물품 등록·입고 확정 권한 저장됨 · 물품관리 메뉴 제한" : "";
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
  // The base workspace already restores text selections. Preserve row-button
  // focus as well when an access update replaces the directory markup.
  protected paint() {
    const active = this.root?.isConnected ? document.activeElement : null;
    const button = active instanceof HTMLElement && this.root?.contains(active) && active.closest("#aa-account-list") &&
      active.matches("button[id],summary[id]") ? active : null;
    const row = button?.closest<HTMLElement>("[data-aa-account]")?.dataset.aaAccount;
    if (button) this.clearFocus();
    super.paint();
    if (button && this.root?.isConnected && document.activeElement === document.body) {
      const same = this.root.querySelector<HTMLElement>("#" + CSS.escape(button.id) + ":not(:disabled)");
      const role = row && this.root.querySelector<HTMLElement>("#aa-role-" + CSS.escape(row) + ":enabled");
      const toggle = row && this.root.querySelector<HTMLElement>("#aa-toggle-" + CSS.escape(row));
      (same || role || toggle || null)?.focus({ preventScroll: true });
    }
  }
  private accountList(admin: AccessAdmin) {
    const signupKinds = this.approvedSignupKinds(admin);
    const snap = this.pageRoles?.snapshot() ?? null;
    const pageAssignments = new Map(snap?.assignments?.map(row => [row.userId, row]));
    const pagePolicies = new Map(snap?.roles?.map(policy => [policy.role, policy]));
    const terms = accountSearchText(this.accountSearch).split(/\s+/u).filter(Boolean);
    const nameCounts = new Map<string, number>();
    const all = admin.accounts.map(account => {
      const name = accountSearchText(account.name);
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
      const assignment = pageAssignments.get(account.userId);
      const policy = assignment ? pagePolicies.get(assignment.role) : undefined;
      const kind = account.kind === "instructor" ? "강사" : signupKinds.get(account.userId) === "volunteer" ? "자원봉사자" : "직원";
      const role = assignment && assignment.accountRevision === account.revision ? rolePageRoleLabels[assignment.role] : "미확인";
      const state = account.status === "active" ? "활성" : account.status === "suspended" ? "이용 정지" : "연결 해제";
      return { account, assignment, policy, kind, role, state };
    }).sort((a, b) => accountNameOrder.compare(a.account.name, b.account.name) || a.account.userId.localeCompare(b.account.userId));
    const presetFor = (account: AccessAccount) => matchingAccessPreset(account.permissions, account.kind, this.presetInventoryAccess(admin, account))?.label || "사용자 지정";
    let accounts = all.filter(({ account, kind, role, state, assignment, policy }) => {
      if (this.directoryKind && kind !== this.directoryKind || this.directoryStatus && account.status !== this.directoryStatus) return false;
      if (!terms.length) return true;
      const basic = accountSearchText([account.name, account.email, account.userId.slice(-6), kind, role, state].join(" "));
      if (terms.every(term => basic.includes(term))) return true;
      const searchable = accountSearchText([basic, presetFor(account),
        ...savedMenuGroups(account, snap, assignment, policy).flatMap(menu => [menu.label, ...menu.titles]),
        ...accessCategories.filter(category => account.permissions[category].read).flatMap(category => [categoryMenus[category], categoryNames[category]]),
      ].join(" "));
      return terms.every(term => searchable.includes(term));
    });
    if (this.directoryTarget) {
      const matches = (row: typeof all[number]) => row.account.userId === this.directoryTarget;
      if (!accounts.some(matches)) { this.clearDirectoryFilters(); accounts = all; }
      this.directoryPage = Math.max(0, Math.floor(accounts.findIndex(matches) / this.directoryPageSize));
      this.directoryTarget = "";
    }
    const pages = Math.max(1, Math.ceil(accounts.length / this.directoryPageSize));
    this.directoryPage = Math.min(pages - 1, Math.max(0, this.directoryPage));
    const start = this.directoryPage * this.directoryPageSize;
    const visible = accounts.slice(start, start + this.directoryPageSize);
    const details = ({ account, assignment, policy }: typeof all[number]) => {
      const id = esc(account.userId), preset = presetFor(account);
      const menus = savedMenuGroups(account, snap, assignment, policy);
      const menuSummary = menus.length ? `<details class="aa-menu-summary" data-aa-menu="${id}" ${this.directoryMenu === account.userId ? "open" : ""}><summary id="aa-menu-${id}">메뉴 확인 · ${menus.length}개 그룹</summary>
        <p>저장된 메뉴 기준입니다. 민감정보와 비공개 자료는 별도 권한이 필요합니다.</p>
        ${menus.map(menu => `<div><strong>${esc(menu.label)}</strong><small>${esc(menu.titles.join(" · "))}</small></div>`).join("")}</details>` : "";
      const receivingStatus = this.inventoryReceivingStatus(account);
      const inventoryStatus = receivingStatus || this.inventoryLedgerStatus(account, assignment, policy);
      const allowed = accessCategories.flatMap(category => {
        const { read, write, delete: canDelete } = account.permissions[category];
        if (category === "inventory" && inventoryStatus && !receivingStatus) return [];
        const actions = read ? [write ? "수정" : "조회"] : [];
        if (canDelete) actions.push("삭제");
        const labels = actions.length ? [[categoryNames[category], ...actions].join(" · ")] : [];
        if (category === "inventory" && !receivingStatus && account.permissions.inventory.receive) labels.push(`물품관리 · ${actionNames.receive}`);
        return labels.map(label => `<div class="aa-data-scope"><strong>${esc(categoryMenus[category])}</strong><small>${esc(label)}</small></div>`);
      }).join("");
      const instructor = account.instructorId ? admin.instructors.find(person => person.id === account.instructorId) : undefined;
      return `<div class="aa-directory-detail">
        <div class="aa-directory-identity">
          <div><strong>${esc(account.email || "이메일 미등록")}</strong>
            <small>${esc(preset)}${account.instructorId ? " · " + esc(instructor?.name || "기존 강사 연결") : ""}</small>
            ${account.status === "revoked" ? "<small>연결 해제 · 재승인 필요</small>" : ""}</div>
          <div class="aa-actions">
            <button type="button" id="aa-account-edit-${id}" data-aa-edit="${id}" class="primary" ${this.frozen() || account.status === "revoked" ? "disabled" : ""}>업무 권한 수정</button>
            ${this.pageRoles && canConvertInstructor(account) ? `<button type="button" class="aa-role-switch" id="aa-switch-${id}" data-aa-switch-staff="${id}"
              aria-label="${esc(account.name)} 직원으로 전환" ${this.frozen() ? "disabled" : ""}>직원으로 전환</button>` : ""}
          </div>
        </div>
        <div><h3>업무 권한 · 자료</h3>
          ${allowed || (inventoryStatus ? "" : "허용된 업무 없음")}
          ${inventoryStatus ? `<small data-aa-inventory-status>${esc(inventoryStatus)}</small>` : ""}
          ${account.kind === "instructor" ? "<small>담당 프로그램 범위만</small>" : ""}
        </div>
        ${this.pageRoles ? `<div><h3>페이지 역할 · 메뉴</h3>${this.pageRoles.cell(account, assignment, snap)}${menuSummary}</div>` : ""}
      </div>`;
    };
    const rows = visible.map(row => {
      const { account, kind, role, state } = row;
      const id = esc(account.userId), expanded = this.directoryExpanded === account.userId;
      const action = expanded ? "접기" : "상세";
      const suffix = nameCounts.get(accountSearchText(account.name))! > 1 ? esc(account.userId.slice(-6)) : "";
      const pending = this.pageRoles?.dirtyFor(account.userId) ? " · 저장 전" : "";
      return `<tr data-aa-account="${id}" role="listitem"><td role="presentation">
        <button type="button" id="aa-toggle-${id}" class="aa-directory-toggle" data-aa-disclosure="${id}" data-disclosure=""
          aria-label="${esc(account.name)}${suffix ? " 계정 끝 " + suffix : ""} ${action}" aria-expanded="${expanded}" aria-controls="aa-details-${id}"
          aria-describedby="aa-kind-${id} aa-role-label-${id} aa-state-${id}">
          <span class="aa-directory-name">${esc(account.name)}${suffix ? ` <small class="aa-account-suffix" title="계정번호 끝 6자리">· ${suffix}</small>` : ""}</span>
          <span class="aa-directory-kind" id="aa-kind-${id}">${kind}</span>
          <span class="aa-directory-role" id="aa-role-label-${id}">${esc(role)}${pending}</span>
          <span class="aa-account-state" id="aa-state-${id}" data-account-state="${account.status}">${state}</span>
          <span class="aa-directory-link">상세</span>
        </button>
        <div id="aa-details-${id}" ${expanded ? "" : "hidden"}>${expanded ? details(row) : ""}</div>
      </td></tr>`;
    }).join("");
    const empty = admin.accounts.length ? "검색 조건에 맞는 업무 계정이 없습니다." : "등록된 부분 업무 계정이 없습니다.";
    const status = accounts.length === all.length ? `총 ${all.length}명` : `검색 결과 ${accounts.length}명 / 전체 ${all.length}명`;
    return `<section class="aa-card aa-account-list" id="aa-account-list" tabindex="-1" aria-labelledby="aa-account-list-title">
      <div class="aa-heading"><h2 id="aa-account-list-title">업무 계정<span class="aa-directory-total" aria-hidden="true">${all.length}명</span></h2>
        <div class="aa-actions">
          <button id="aa-refresh" type="button" aria-label="권한 정보 새로고침" ${this.port.state().busy || this.localBusy || !this.projectId ? "disabled" : ""}>새로고침</button>
          <button id="aa-new-staff" type="button" class="primary" ${this.frozen() ? "disabled" : ""}>직원 계정 권한 등록</button>
        </div>
      </div>
      <div class="aa-directory-filters">
        <label class="aa-directory-search"><span class="aa-visually-hidden">업무 계정 찾기</span>
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="8" cy="8" r="5.6"/><path d="m12 12 5.4 5.4"/></svg>
          <input id="aa-account-search" type="search" value="${esc(this.accountSearch)}" placeholder="이름·이메일·역할·메뉴명" autocomplete="off" maxlength="120" aria-controls="aa-account-results"></label>
        <select id="aa-account-kind-filter" aria-label="계정 분류로 찾기" aria-controls="aa-account-results">
          <option value="">전체 분류</option>
          ${["직원","강사","자원봉사자"].map(kind => `<option ${this.directoryKind === kind ? "selected" : ""}>${kind}</option>`).join("")}
        </select>
        <select id="aa-account-state-filter" aria-label="계정 상태로 찾기" aria-controls="aa-account-results">
          <option value="">전체 상태</option>
          ${[["active","활성"],["suspended","이용 정지"],["revoked","연결 해제"]].map(([value, label]) => `<option value="${value}" ${this.directoryStatus === value ? "selected" : ""}>${label}</option>`).join("")}
        </select>
        <button id="aa-account-reset" type="button" aria-label="계정 검색 조건 초기화">초기화</button>
      </div>
      ${this.pageRoles?.notice() || ""}
      <div class="aa-directory-results">
        <div class="aa-directory-columns" aria-hidden="true"><span>이름</span><span>분류</span><span>페이지 역할</span><span>상태</span><span>관리</span></div>
        <table id="aa-account-results" role="presentation"><tbody role="list" aria-label="계정과 권한 목록">
          ${rows || `<tr role="listitem"><td class="aa-directory-empty" role="presentation">${empty}</td></tr>`}
        </tbody></table>
      </div>
      <div class="aa-directory-footer">
        <p role="status" aria-live="polite">${status}${pages > 1 ? ` · ${start + 1}–${start + visible.length}번째` : ""}</p>
        ${pages > 1 ? `<nav aria-label="업무 계정 목록 페이지">
          <button id="aa-directory-prev" type="button" ${this.directoryPage === 0 ? "disabled" : ""}>이전</button>
          <span>${this.directoryPage + 1} / ${pages}</span>
          <button id="aa-directory-next" type="button" ${this.directoryPage + 1 === pages ? "disabled" : ""}>다음</button>
        </nav>` : ""}
      </div>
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
    root.querySelector("#aa-alert-check")?.addEventListener("click", () => void this.checkAlert());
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
    this.bindRetry("aa"); const root = this.root!; this.bindSignups(root);
    const directoryAdmin = this.admin();
    if (directoryAdmin) this.pageRoles?.bind(root, directoryAdmin.accounts);
    root.querySelector<HTMLButtonElement>("#aa-refresh")?.addEventListener("click", () => { void Promise.allSettled([this.port.refresh(), this.options.people?.refresh(), this.options.operations?.refresh(), this.options.rolePages?.refresh()]); });
    const signupSearch = root.querySelector<HTMLInputElement>("#ar-signup-search");
    if (signupSearch) {
      const search = () => {
        if (root.contains(signupSearch) && this.signupSearch !== signupSearch.value) {
          this.signupSearch = signupSearch.value;
          this.paint();
        }
      };
      signupSearch.oninput = event => { if (!(event as InputEvent).isComposing) search(); };
      signupSearch.addEventListener("compositionend", search);
    }
    root.querySelector<HTMLSelectElement>("#ar-signup-kind")?.addEventListener("change", event => {
      this.signupKind = (event.target as HTMLSelectElement).value;
      this.paint(); root.querySelector<HTMLElement>("#ar-signup-kind")?.focus({preventScroll:true});
    });
    root.querySelector("#ar-signup-reset")?.addEventListener("click", () => {
      this.signupSearch = this.signupKind = ""; this.paint();
      root.querySelector<HTMLElement>("#ar-signup-search")?.focus({preventScroll:true});
    });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-disclosure]").forEach(button => {
      button.onclick = () => {
        const id = button.dataset.aaDisclosure;
        if (!id || !root.contains(button) || !this.admin()?.accounts.some(account => account.userId === id)) return;
        this.directoryExpanded = this.directoryExpanded === id ? "" : id;
        this.clearFocus();
        this.paint();
        const current = root.querySelector<HTMLElement>("#" + CSS.escape(button.id));
        current?.focus({ preventScroll: true });
        current?.scrollIntoView({ block: "nearest" });
      };
    });
    const menu = root.querySelector<HTMLDetailsElement>("[data-aa-menu]");
    if (menu) menu.ontoggle = () => {
      if (root.contains(menu)) this.directoryMenu = menu.open ? menu.dataset.aaMenu || "" : "";
    };
    const kindFilter = root.querySelector<HTMLSelectElement>("#aa-account-kind-filter");
    const stateFilter = root.querySelector<HTMLSelectElement>("#aa-account-state-filter");
    if (kindFilter && stateFilter) kindFilter.onchange = stateFilter.onchange = () => {
      if (!root.contains(kindFilter)) return;
      this.directoryKind = kindFilter.value;
      this.directoryStatus = stateFilter.value;
      this.directoryPage = 0;
      this.paint();
    };
    root.querySelector("#aa-account-reset")?.addEventListener("click", () => {
      this.clearDirectoryFilters();
      this.clearFocus();
      this.paint();
      root.querySelector<HTMLElement>("#aa-account-search")?.focus({ preventScroll: true });
    });
    for (const [id, delta] of [["#aa-directory-prev", -1], ["#aa-directory-next", 1]] as const) {
      root.querySelector<HTMLButtonElement>(id)?.addEventListener("click", () => {
        this.directoryPage += delta;
        this.clearFocus();
        this.paint();
        root.querySelector<HTMLElement>("[data-aa-disclosure]")?.focus({ preventScroll: true });
        root.querySelector<HTMLElement>("#aa-account-list")?.scrollIntoView({ block: "start" });
      });
    }
    root.querySelectorAll<HTMLButtonElement>("[data-aa-save-page-role], [data-aa-role-reset], [data-aa-person-pages]").forEach(button => {
      const key = button.dataset.aaSavePageRole ? "save" : button.dataset.aaRoleReset ? "reset" : "pages";
      button.id = "aa-directory-" + key + "-" + this.directoryExpanded;
    });
    const accountSearch = root.querySelector<HTMLInputElement>("#aa-account-search");
    if (accountSearch) {
      const searchAccounts = () => {
        if (!root.contains(accountSearch) || this.accountSearch === accountSearch.value) return;
        this.accountSearch = accountSearch.value;
        this.directoryPage = 0;
        this.paint();
      };
      accountSearch.oninput = event => { if (!(event as InputEvent).isComposing) searchAccounts(); };
      accountSearch.addEventListener("compositionend", searchAccounts);
    }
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
    root.querySelector<HTMLButtonElement>("#aa-new-staff")?.addEventListener("click", () => {
      if (!this.admin() || this.frozen()) return;
      if (this.account && this.account.initial !== this.accountSignature(this.account)) {
        this.notice = "작성 중인 계정 권한을 저장하거나 편집을 닫은 뒤 다른 계정을 선택하세요.";
      } else {
        const draft: AccountDraft = { userId: "", name: "", kind: "staff", status: "active", instructorId: null, permissions: emptyAccessPermissions(), revision: 0, initial: "", requestId: crypto.randomUUID(), advancedOpen: false };
        draft.initial = this.accountSignature(draft);
        this.account = draft;
      }
      this.clearFocus();
      this.paint();
      root.querySelector<HTMLElement>("#aa-account-form")?.scrollIntoView({ block: "start" });
      root.querySelector<HTMLInputElement>(this.account?.revision ? "#aa-account-name" : "#aa-user-id")?.focus({ preventScroll: true });
    });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-edit], [data-aa-switch-staff]").forEach(button => { button.onclick = () => {
      if (this.frozen() || !root.contains(button)) return;
      const switchTeam = button.dataset.aaSwitchStaff;
      const row = this.admin()?.accounts.find(account => account.userId === (switchTeam || button.dataset.aaEdit));
      if (!row || row.status === "revoked" || (switchTeam && !canConvertInstructor(row))) return;
      if (!this.account || this.account.userId !== row.userId) {
        if (this.account && this.account.initial !== this.accountSignature(this.account)) {
          this.notice = "작성 중인 계정 권한을 저장하거나 편집을 닫은 뒤 다른 계정을 선택하세요.";
          this.paint();
          root.querySelector("#aa-account-form")?.scrollIntoView({ block: "start" });
          return;
        }
        const draft: AccountDraft = {
          userId: row.userId, name: row.name, kind: row.kind, status: row.status, instructorId: row.instructorId,
          permissions: structuredClone(row.permissions), revision: row.revision, initial: "", requestId: crypto.randomUUID(), advancedOpen: false,
        };
        draft.initial = this.accountSignature(draft);
        this.account = draft;
      }
      this.notice = "";
      this.paint();
      const focus = switchTeam ? "[data-aa-staff-team], #aa-conversion-cancel" : "#aa-account-name";
      root.querySelector("#aa-account-form")?.scrollIntoView({ block: "start" });
      root.querySelector<HTMLElement>(focus)?.focus();
    }; });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-staff-team]").forEach(button => { button.onclick = () => {
      const d = this.account, admin = this.admin(), team = button.dataset.aaStaffTeam;
      if (!d || !admin || this.frozen() || !root.contains(button) || d.kind !== "instructor" ||
          (team !== "education" && team !== "admin")) return;
      const current = admin.accounts.find(row => row.userId === d.userId && row.revision === d.revision);
      if (!canConvertInstructor(current) || current.instructorId !== d.instructorId) return;
      d.conversion = { instructorId: current.instructorId, previousPermissions: d.permissions, previousAdvanced: d.advancedOpen };
      d.kind = "staff";
      d.instructorId = null;
      d.permissions = buildAccessPresetPermissions(team, "staff", this.presetInventoryAccess(admin, current));
      d.requestId = crypto.randomUUID();
      d.advancedOpen = false;
      this.notice = "저장 전 변경입니다. 새 업무 권한과 강사 연결 해제를 확인해 주세요.";
      this.paint();
      root.querySelector<HTMLElement>(".aa-team-switch")?.scrollIntoView({block:"start"});
      root.querySelector<HTMLButtonElement>("#aa-preset-" + team)?.focus({preventScroll:true});
    }; });
    root.querySelector<HTMLButtonElement>("#aa-conversion-cancel")?.addEventListener("click", () => {
      const d = this.account;
      if (!d?.conversion || this.frozen()) return;
      d.kind = "instructor";
      d.instructorId = d.conversion.instructorId;
      d.permissions = d.conversion.previousPermissions;
      d.advancedOpen = d.conversion.previousAdvanced;
      d.receivingEdited = undefined;
      d.conversion = undefined;
      d.requestId = crypto.randomUUID();
      this.notice = "직원 전환을 취소했습니다. 강사 연결이 유지됩니다.";
      this.paint();
      root.querySelector<HTMLButtonElement>("[data-aa-staff-team]")?.focus();
    });
    const confirm = root.querySelector<HTMLInputElement>("#aa-conversion-confirm");
    confirm?.addEventListener("change", () => {
      const d = this.account, original = this.admin()?.accounts.find(a => a.userId === d?.userId);
      if (!d?.conversion || !this.conversionCurrent(d, original) || this.frozen() || !root.contains(confirm)) return;
      d.conversion.confirmed = confirm.checked ? this.accountSignature(d) : undefined;
      const save = root.querySelector<HTMLButtonElement>("#aa-account-save");
      if (save) save.disabled = !confirm.checked;
    });
    root.querySelector<HTMLInputElement>("#aa-user-id")?.addEventListener("input", event => { if (this.account && !this.account.revision && !this.frozen()) this.account.userId = (event.target as HTMLInputElement).value; });
    root.querySelector<HTMLInputElement>("#aa-account-name")?.addEventListener("input", event => {
      if (!this.account || this.frozen()) return;
      this.account.name = (event.target as HTMLInputElement).value;
      if (this.account.conversion && confirm?.checked) {
        confirm.checked = false;
        confirm.dispatchEvent(new Event("change"));
      }
    });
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
      if (d.conversion && (!this.conversionCurrent(d, saved) || d.conversion.confirmed !== this.accountSignature(d))) return;
      const inherits = saved?.inventoryReceiveDefault !== undefined && saved.permissions.inventory.receive !== undefined &&
        d.receivingEdited && d.permissions.inventory.receive === undefined;
      const command: AccessCommand = { type: "saveAccount", userId: d.userId, name: d.name, kind: d.kind, status: d.status,
        instructorId: d.instructorId, permissions: structuredClone(d.permissions), expectedRevision: d.revision,
        ...(inherits ? { inheritInventoryReceiving: true } : {}) };
      const converted = !!d.conversion;
      void this.execute({ command, projectId: this.projectId, requestId: d.requestId, context: converted ? "staffConversion" : "account" })
        .then(ok => {
          if (!ok || !this.mounted || !this.admin() || this.reviewQueue) return;
          if (!this.focusAccount(d.userId)) root.querySelector<HTMLElement>("#aa-notice")?.scrollIntoView({block:"center"});
        });
    });
    root.querySelector<HTMLButtonElement>("#aa-account-close")?.addEventListener("click", () => {
      if (this.frozen()) return;
      const account = this.account;
      this.account = null;
      if (account?.revision && this.focusAccount(account.userId)) return;
      this.paint();
      root.querySelector<HTMLElement>("#aa-new-staff")?.focus();
    });
    root.querySelector<HTMLButtonElement>("#aa-account-compare")?.addEventListener("click", () => { void this.compareAccount(); });
    root.querySelector<HTMLButtonElement>("#aa-account-rebase")?.addEventListener("click", () => {
      const d = this.account, latest = d?.comparison;
      if (!d || !latest || this.frozen()) return;
      if (d.conversion || latest.kind !== d.kind || latest.instructorId !== d.instructorId || latest.status === "revoked") {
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
  constructor(port: AccessPort, private readonly canOpenJournal: () => boolean = () => false) { super(port); }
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
    if (!allowed || !data) return header + this.gate(state.busy || state.phase === "loading"
      ? "담당 프로그램을 확인하고 있습니다."
      : "내 계정에서 ‘권한 연결 신청’을 확인하세요. 이미 연결했다면 교육원에 강사 명부와 담당 수업을 확인해 주세요.");
    const assigned = data.programs.some(p => p.data.active);
    const hasJournalAccess = accessRouteAllowed(project, "교육일지 작업실");
    const journal = assigned && hasJournalAccess && this.canOpenJournal()
      ? '<button type="button" class="primary" data-go="교육일지 작업실">교육일지 작성·이어쓰기</button>' : "";
    const materials = project.permissions.documents.read
      ? '<button type="button" data-go="기초자료 연결">공유된 담당 교육자료 보기</button>' : "";
    const request = !assigned || journal ? "" : hasJournalAccess
      ? '<p class="aa-help">교육일지 메뉴가 필요하면 <button type="button" data-go="내 계정">내 계정</button>에서 ‘추가 권한 요청’을 선택하세요.</p>'
      : '<p class="aa-help">교육일지를 작성하려면 교육원에 담당 프로그램과 교육자료 조회 권한을 요청하세요.</p>';
    return header + `<p class="aa-scope"><strong>${esc(data.instructorName)}</strong> 선생님의 담당 프로그램입니다.</p>${request}
      ${journal || materials ? `<div class="aa-actions">${journal}${materials}</div>` : ""}
      ${data.programs.map(program => `<article class="aa-card aa-program" data-tp-program="${esc(program.id)}"><div class="aa-heading"><h2>${esc(program.data.title)}</h2><span>${program.data.active ? "운영 프로그램" : "비활성 이력"}</span></div><dl><dt>학기</dt><dd>${program.data.academicYear}년 ${program.data.semester}학기</dd><dt>수업 편성</dt><dd>${["", "월", "화", "수", "목", "금", "토", "일"][program.data.weekday] || "요일 확인 필요"}요일 · ${esc(program.data.startTime)}–${esc(program.data.endTime)}</dd><dt>강의실</dt><dd>${esc(program.data.room || "미입력")}</dd>${program.data.scheduleMode === "specific_dates" ? `<dt>지정 날짜</dt><dd>${esc(program.data.sessionDates.join(", ") || "확인 필요")}</dd>` : ""}</dl>${project.permissions.enrollments.read ? `<div class="aa-table-scroll" tabindex="0"><table><caption>이 프로그램의 교육생 · 필요한 기본 정보</caption><thead><tr><th>기관 번호</th><th>이름</th><th>배정 상태</th></tr></thead><tbody>${program.learners.map(learner => `<tr data-tp-learner="${esc(learner.id)}"><td>${esc(learner.institutionNumber)}</td><th scope="row">${esc(learner.name)}</th><td>${learner.enrollmentStatus === "active" ? "배정" : learner.enrollmentStatus === "waitlisted" ? "대기" : "배정 종료"}${learner.status === "inactive" ? " · 명부 비활성" : ""}</td></tr>`).join("") || '<tr><td colspan="3">이 프로그램에서 확인할 수 있는 교육생이 없습니다.</td></tr>'}</tbody></table></div>` : '<p class="aa-empty">현재 계정에는 교육생 배정 목록 조회가 허용되지 않았습니다.</p>'}</article>`).join("") || '<p class="aa-empty">현재 접근할 수 있는 담당 프로그램이 없습니다. 운영자에게 프로그램 배정을 확인해 주세요.</p>'}`;
  }
  protected bind() { this.root?.querySelector<HTMLButtonElement>("#tp-refresh")?.addEventListener("click", () => { void this.port.refresh(); }); }
}
