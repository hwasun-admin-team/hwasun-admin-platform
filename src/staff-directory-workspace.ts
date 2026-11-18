import type { StaffData, StaffDirectoryCommand, StaffDirectoryRepository, StaffDirectoryScope, StaffDirectorySnapshot, StaffRecord } from "./staff-directory-types";
import { StaffDirectoryError } from "./staff-directory-repository";
import { directorySortOptions, sortDirectoryRows, type DirectorySort } from "./directory-presentation";
import "./staff-directory-workspace.css";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const statusNames = { unknown: "미확인", active: "재직", inactive: "퇴직·재직 종료" };
const sortOptions = directorySortOptions.filter(option => !option.value.startsWith("age-") && !option.value.startsWith("imported-"));
const blankData = (): StaffData => ({ employeeNumber: "", name: "", department: "", position: "", hireDate: null, email: "", phone: "", notes: "", status: "unknown" });
type Draft = { id: string; revision: number; data: StaffData; initial: string; requestId: string };
type Pending = { command: StaffDirectoryCommand; requestId: string };
type LifecycleDraft = { id: string; revision: number; name: string; action: "archiveStaff" | "restoreStaff"; reason: string; confirmed: boolean; requestId: string };
type Focus = { id: string; start: number | null; end: number | null };

/** Private employee basics are loaded only through the current institution's checked HR API. */
export class StaffDirectoryWorkspace {
  private host: HTMLElement | null = null;
  private scope: StaffDirectoryScope | null = null;
  private snapshot: StaffDirectorySnapshot | null = null;
  private generation = 0;
  private busy = false;
  private suspended = false;
  private failed = false;
  private message = "로그인과 현재 기관의 인사관리 권한을 확인한 뒤 직원 명부를 이용할 수 있습니다.";
  private draft: Draft | null = null;
  private lifecycle: LifecycleDraft | null = null;
  private pending: Pending | null = null;
  private mode: "directory" | "trash" = "directory";
  private search = "";
  private department = "all";
  private status = "all";
  private order: DirectorySort = "name-asc";

  constructor(private readonly repository: StaffDirectoryRepository | null) {}
  get mounted() { return !!this.host?.isConnected; }
  get hasPendingWork() { return this.busy || !!this.pending || !!this.lifecycle || !!this.draft && JSON.stringify(this.draft.data) !== this.draft.initial; }
  view() { return '<section id="staff-directory-workspace" class="staff-directory-workspace" aria-label="내부 직원 명부"></section>'; }
  mount(host: HTMLElement) { this.host = host; this.draw(); }
  clearPrivate() {
    this.generation++; this.scope = null; this.snapshot = null; this.busy = false; this.suspended = false; this.failed = false;
    this.draft = null; this.lifecycle = null; this.pending = null; this.mode = "directory"; this.search = ""; this.department = "all"; this.status = "all"; this.order = "name-asc";
    this.message = "로그인과 현재 기관의 인사관리 권한을 확인한 뒤 직원 명부를 이용할 수 있습니다."; this.draw();
  }
  suspend() {
    if (!this.scope) return;
    this.generation++; this.snapshot = null; this.busy = false; this.suspended = true;
    this.message = "현재 계정과 기관의 접근 권한을 다시 확인합니다. 작성 내용은 확인 전까지 숨겨 보관합니다."; this.draw();
  }
  connect(scope: StaffDirectoryScope) {
    if (!scope.userId || !scope.projectId) { this.clearPrivate(); return; }
    if (this.scope?.userId === scope.userId && this.scope.projectId === scope.projectId) {
      if (this.suspended && !this.busy) { this.suspended = false; void this.refresh(); }
      return;
    }
    this.clearPrivate(); this.scope = { ...scope }; void this.refresh();
  }
  leave(): boolean {
    if (this.busy || this.pending) { this.message = this.pending ? "이전 저장 결과를 같은 요청으로 확인한 뒤 이동해 주세요." : "요청 확인이 끝난 뒤 이동해 주세요."; this.draw(); return false; }
    if (this.hasPendingWork && !window.confirm("미저장 직원 정보가 있습니다. 작성 내용을 닫고 이동할까요?")) return false;
    this.clearPrivate(); this.host = null; return true;
  }
  private current(generation: number, scope: StaffDirectoryScope) { return generation === this.generation && this.scope?.userId === scope.userId && this.scope.projectId === scope.projectId; }
  private locked() { return this.busy || !!this.pending || !!this.lifecycle; }
  private async refresh() {
    if (!this.repository || !this.scope || this.busy || this.pending) return;
    const generation = this.generation, scope = { ...this.scope };
    this.busy = true; this.snapshot = null; this.failed = false; this.message = "현재 기관의 인사관리 권한과 직원 명부를 확인하고 있습니다."; this.draw();
    try {
      const snapshot = await this.repository.read(scope);
      if (!this.current(generation, scope)) return;
      if (snapshot.projectId !== scope.projectId || snapshot.actorId !== scope.userId) throw new StaffDirectoryError("기관과 계정이 일치하는 응답을 확인하지 못했습니다.", false, true);
      this.snapshot = snapshot; this.suspended = false; this.failed = false; this.message = "서버에 저장된 현재 기관의 직원 기본정보입니다.";
      if (this.draft && snapshot.staff.find(row => row.id === this.draft!.id)?.archivedAt) this.draft = null;
    } catch (error) {
      if (!this.current(generation, scope)) return;
      if (error instanceof StaffDirectoryError && error.denied) { this.clearPrivate(); this.failed = true; this.message = error.message; }
      else { this.snapshot = null; this.failed = true; this.message = error instanceof StaffDirectoryError ? error.message : "직원 명부를 확인하지 못했습니다. 조회 실패를 빈 명부로 표시하지 않습니다."; }
    } finally { if (this.current(generation, scope)) { this.busy = false; this.draw(); } else if (generation + 1 === this.generation && !this.scope) this.draw(); }
  }
  private newStaff() {
    if (!this.snapshot || this.locked()) return;
    if (this.draft && JSON.stringify(this.draft.data) !== this.draft.initial && !window.confirm("현재 미저장 내용을 닫고 새 직원을 등록할까요?")) return;
    const data = blankData(); this.draft = { id: crypto.randomUUID(), revision: 0, data, initial: JSON.stringify(data), requestId: crypto.randomUUID() }; this.mode = "directory";
    this.message = "확인한 사원번호와 성명을 입력하세요. 없는 정보는 비워 두며 재직 상태는 미확인으로 시작합니다."; this.draw(); this.host?.querySelector<HTMLInputElement>("#sd-employeeNumber")?.focus();
  }
  private edit(id: string, force = false) {
    if (!this.snapshot || this.locked()) return;
    const row = this.snapshot.staff.find(item => item.id === id && !item.archivedAt); if (!row) return;
    if (this.draft?.id === id && !force) return;
    if (this.draft && JSON.stringify(this.draft.data) !== this.draft.initial && !window.confirm("현재 미저장 내용을 닫고 저장된 직원 정보를 열까요?")) return;
    this.draft = { id: row.id, revision: row.revision, data: structuredClone(row.data), initial: JSON.stringify(row.data), requestId: crypto.randomUUID() };
    this.message = "수정한 기본정보는 저장 버튼으로 서버에 반영합니다."; this.draw(); this.host?.querySelector<HTMLInputElement>("#sd-employeeNumber")?.focus();
  }
  private async execute(pending: Pending) {
    if (!this.repository || !this.scope || this.busy) return;
    const generation = this.generation, scope = { ...this.scope };
    this.pending = structuredClone(pending); this.busy = true; this.message = "직원 정보 처리 결과를 확인하고 있습니다."; this.draw();
    let saved = false;
    try {
      await this.repository.command(scope, pending.command, pending.requestId);
      if (!this.current(generation, scope)) return;
      saved = true; this.pending = null; this.draft = null; this.lifecycle = null;
      const snapshot = await this.repository.read(scope);
      if (!this.current(generation, scope)) return;
      if (snapshot.projectId !== scope.projectId || snapshot.actorId !== scope.userId) throw new StaffDirectoryError("기관과 계정이 일치하는 응답을 확인하지 못했습니다.", false, true);
      this.snapshot = snapshot;
      this.failed = false; this.message = pending.command.type === "archiveStaff" ? "직원 명부에서 삭제했습니다. 삭제함에서 이력과 복구를 확인할 수 있습니다." : pending.command.type === "restoreStaff" ? "직원 명부를 복구했습니다. 계정과 업무 권한은 자동 생성되지 않습니다." : pending.command.type === "linkStaffAccount" ? "직원 명부와 로그인 계정 연결을 확인했습니다." : "직원 기본정보 저장을 서버에서 확인했습니다.";
    } catch (error) {
      if (!this.current(generation, scope)) return;
      if (error instanceof StaffDirectoryError && error.denied) { this.clearPrivate(); this.failed = true; this.message = error.message; }
      else if (!saved && (!(error instanceof StaffDirectoryError) || error.uncertain)) { this.snapshot = null; this.failed = true; this.message = "저장 결과가 미확인입니다. 입력을 숨겨 보관하며 같은 요청으로 결과를 확인합니다."; }
      else { this.pending = null; this.failed = true; if (saved) this.snapshot = null; this.message = saved ? "저장은 확인됐지만 명부를 다시 읽지 못했습니다. 명부 새로고침으로 확인하세요." : error instanceof StaffDirectoryError ? error.message : "요청을 처리하지 못했습니다. 입력 정보를 확인해 주세요."; }
    } finally { if (this.current(generation, scope)) { this.busy = false; this.draw(); } else if (generation + 1 === this.generation && !this.scope) this.draw(); }
  }
  private save() {
    if (!this.snapshot || !this.draft || this.locked()) return;
    const data = this.draft.data;
    if (!data.employeeNumber.trim() || !data.name.trim()) { this.message = "사원번호와 성명을 입력하세요."; this.failed = true; this.draw(); return; }
    const command: StaffDirectoryCommand = { type: "saveStaff", id: this.draft.id, expectedRevision: this.draft.revision, data: structuredClone(data) };
    void this.execute({ command, requestId: this.draft.requestId });
  }
  private beginLifecycle(id: string, action: "archiveStaff" | "restoreStaff") {
    if (!this.snapshot || this.locked()) return;
    const row = this.snapshot.staff.find(item => item.id === id); if (!row || !!row.archivedAt !== (action === "restoreStaff")) return;
    if (this.draft && JSON.stringify(this.draft.data) !== this.draft.initial && !window.confirm("미저장 기본정보 수정을 닫고 삭제 작업을 진행할까요?")) return;
    this.draft = null; this.lifecycle = { id, revision: row.revision, name: row.data.name, action, reason: "", confirmed: false, requestId: crypto.randomUUID() }; this.draw(); this.host?.querySelector<HTMLInputElement>("#sd-reason")?.focus();
  }
  private confirmLifecycle() {
    if (!this.lifecycle || !this.snapshot || this.busy || this.pending) return;
    if (!this.lifecycle.confirmed || !this.lifecycle.reason.trim()) { this.message = "대상과 영향을 확인하고 삭제·복구 사유를 입력하세요."; this.draw(); return; }
    const { id, revision, action, reason, requestId } = this.lifecycle;
    void this.execute({ command: { type: action, id, expectedRevision: revision, reason: reason.trim() }, requestId });
  }
  private recordSource(row: StaffRecord) {
    return row.source ? `${esc(row.source.sourceName)} · ${esc(row.source.sheet)} · ${esc(row.source.row)}행` : "직접 등록";
  }
  private controls() {
    const disabled = this.locked() ? "disabled" : "", departments = [...new Set(this.snapshot!.staff.map(row => row.data.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko-KR"));
    return `<div class="sd-filters"><label>직원 검색<input id="sd-search" type="search" value="${esc(this.search)}" placeholder="성명·사원번호·이메일·전화번호" ${disabled}></label><label>부서 필터<select id="sd-department" ${disabled}><option value="all">전체 부서</option><option value="unset" ${this.department === "unset" ? "selected" : ""}>부서 미입력</option>${departments.map(value => `<option value="${esc(value)}" ${this.department === value ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label><label>재직 상태 필터<select id="sd-status" ${disabled}><option value="all">전체 상태</option>${Object.entries(statusNames).map(([value, label]) => `<option value="${value}" ${this.status === value ? "selected" : ""}>${label}</option>`).join("")}</select></label><label>목록 정렬<select id="sd-order" ${disabled}>${sortOptions.map(option => `<option value="${option.value}" ${this.order === option.value ? "selected" : ""}>${option.label}</option>`).join("")}</select></label></div>`;
  }
  private list() {
    const query = this.search.trim().toLocaleLowerCase("ko-KR");
    const rows = sortDirectoryRows(this.snapshot!.staff.filter(row => !!row.archivedAt === (this.mode === "trash") && (!query || [row.data.name, row.data.employeeNumber, row.data.email, row.data.phone].join(" ").toLocaleLowerCase("ko-KR").includes(query)) && (this.department === "all" || this.department === "unset" && !row.data.department || row.data.department === this.department) && (this.status === "all" || row.data.status === this.status)).map(row => ({ ...row, source: null })), this.order);
    return `<p class="sd-count">현재 기관 ${this.mode === "trash" ? "삭제함" : "직원 명부"} · 조회 결과 ${rows.length}명</p><div class="sd-table-scroll"><table><caption>${this.mode === "trash" ? "삭제한 내부 직원 기본정보" : "내부 직원 기본정보"}</caption><thead><tr><th scope="col">사원번호</th><th scope="col">성명</th><th scope="col">부서</th><th scope="col">직위·직급</th><th scope="col">입사일자</th><th scope="col">재직 상태</th><th scope="col">관리</th></tr></thead><tbody>${rows.length ? rows.map(row => `<tr${this.draft?.id === row.id ? ' class="sd-selected"' : ""}><td>${esc(row.data.employeeNumber)}</td><th scope="row">${esc(row.data.name)}</th><td>${esc(row.data.department || "미입력")}</td><td>${esc(row.data.position || "미입력")}</td><td>${esc(row.data.hireDate || "미입력")}</td><td>${statusNames[row.data.status]}</td><td><button type="button" data-sd-${this.mode === "trash" ? "restore" : "edit"}="${esc(row.id)}" ${this.locked() ? "disabled" : ""}>${this.mode === "trash" ? "복구" : "상세·수정"}</button></td></tr>`).join("") : `<tr><td colspan="7">${query || this.department !== "all" || this.status !== "all" ? "조건에 맞는 직원 정보가 없습니다." : this.mode === "trash" ? "삭제한 직원 명부가 없습니다." : "등록된 직원 정보가 없습니다."}</td></tr>`}</tbody></table></div>`;
  }
  private accountLink(row: StaffRecord, disabled: boolean) {
    const accounts = this.snapshot?.accounts;
    if (row.accountUserId) {
      const email = accounts?.find(account => account.userId === row.accountUserId)?.email;
      return `<p>연결 계정 · ${esc(email ?? "현재 이용할 수 없는 계정")}</p>`;
    }
    if (!accounts || row.archivedAt || row.data.status === "inactive") return "";
    const available = accounts.filter(account => !this.snapshot?.staff.some(staff => staff.accountUserId === account.userId));
    return available.length ? `<form id="sd-link-form"><fieldset ${disabled ? "disabled" : ""}>
      <legend>로그인 계정 연결</legend>
      <label>연결할 계정<select name="accountUserId" required><option value="">계정 선택</option>
      ${available.map(account => `<option value="${esc(account.userId)}">${esc(account.email)}</option>`).join("")}
      </select></label><button type="submit">선택한 계정 연결</button>
    </fieldset></form>` : "<p>연결할 수 있는 계정이 없습니다.</p>";
  }
  private editor() {
    const draft = this.draft; if (!draft || this.pending) return "";
    const row = this.snapshot!.staff.find(item => item.id === draft.id), stale = !!row && row.revision !== draft.revision;
    const input = (key: keyof StaffData, label: string, type = "text", max = 120) => `<label>${label}<input id="sd-${key}" data-sd-field="${key}" type="${type}" value="${esc(draft.data[key] || "")}" maxlength="${max}" ${key === "employeeNumber" || key === "name" ? "required" : ""}></label>`;
    return `<section class="sd-card sd-editor" aria-label="직원 기본정보 수정"><div class="sd-heading"><h2>${draft.revision ? "직원 기본정보 수정" : "직원 등록"}</h2><button type="button" id="sd-close" ${this.locked() ? "disabled" : ""}>편집 닫기</button></div>${row ? `<p>기록 버전 ${row.revision} · 원본 ${this.recordSource(row)}</p>` : '<p>새 직원 명부입니다. 로그인 계정과 권한은 별도로 관리합니다.</p>'}${stale ? '<p class="sd-warning" role="alert">다른 담당자가 이 정보를 변경했습니다. 작성 내용은 유지했습니다. 최신 저장값을 확인한 뒤 다시 수정하세요.</p>' : ""}<form id="sd-form"><fieldset ${this.locked() ? "disabled" : ""}><legend class="sd-visually-hidden">직원 기본정보</legend><div class="sd-form-grid">${input("employeeNumber", "사원번호", "text", 80)}${input("name", "성명")}${input("department", "부서")}${input("position", "직위·직급")}${input("hireDate", "입사일자", "date")}${input("email", "이메일", "email", 254)}${input("phone", "전화번호", "tel", 80)}<label>재직 상태<select id="sd-data-status" data-sd-field="status">${Object.entries(statusNames).map(([value, label]) => `<option value="${value}" ${draft.data.status === value ? "selected" : ""}>${label}</option>`).join("")}</select></label><label class="sd-wide">업무 메모<textarea id="sd-notes" data-sd-field="notes" maxlength="2000">${esc(draft.data.notes)}</textarea></label></div><p class="sd-help">확인한 기본정보만 입력하세요. 주민등록번호·계좌번호·비밀번호는 입력하지 않습니다. 직원 등록만으로 로그인 계정·결재 직책·접근 권한이 생기지 않습니다.</p><div class="sd-actions"><button type="submit" class="primary" ${stale ? "disabled" : ""}>기본정보 저장</button>${row ? '<button type="button" id="sd-reopen">최신 저장값으로 다시 열기</button><button type="button" id="sd-archive" class="sd-danger">직원 명부에서 삭제</button>' : ""}</div></fieldset></form>${row ? this.accountLink(row, stale || this.locked()) : ""}</section>`;
  }
  private lifecycleView() {
    const draft = this.lifecycle; if (!draft || this.pending) return "";
    const restore = draft.action === "restoreStaff";
    return `<section class="sd-card" aria-label="직원 명부 삭제·복구 확인"><h2>${restore ? "직원 명부 복구" : "직원 명부 삭제"}</h2><p><strong>${esc(draft.name)}</strong> · 기록 버전 ${draft.revision}</p><p>${restore ? "직원 기본정보를 복구합니다. 로그인 계정·접근 권한·결재 직책을 자동 생성하거나 변경하지 않습니다." : "이 직원을 일반 명부에서 숨기고 삭제함에 보관합니다. 원본 식별자와 업무 이력은 유지하며 로그인 계정과 권한은 바뀌지 않습니다."}</p><label>삭제·복구 사유<input id="sd-reason" value="${esc(draft.reason)}" maxlength="500" ${this.busy ? "disabled" : ""}></label><label class="sd-check"><input id="sd-confirm" type="checkbox" ${draft.confirmed ? "checked" : ""} ${this.busy ? "disabled" : ""}>대상과 영향을 확인했습니다</label><div class="sd-actions"><button type="button" id="sd-lifecycle-confirm" class="${restore ? "primary" : "sd-danger"}" ${this.busy || !draft.confirmed || !draft.reason.trim() ? "disabled" : ""}>${restore ? "복구 확정" : "삭제 확정"}</button><button type="button" id="sd-lifecycle-cancel" ${this.busy ? "disabled" : ""}>취소</button></div></section>`;
  }
  private content() {
    const ready = !!this.snapshot && !this.suspended, disabled = this.busy || !!this.pending;
    return `<header class="sd-heading"><div><p class="eyebrow">STAFF DIRECTORY</p><h1>직원·업무분장</h1><p>내부 직원의 기본정보를 확인하고 수정·보관합니다.</p></div><div class="sd-actions"><button type="button" id="sd-refresh" ${disabled || !this.scope ? "disabled" : ""}>명부 새로고침</button>${ready ? `<button type="button" id="sd-new" class="primary" ${this.locked() ? "disabled" : ""}>직원 등록</button>` : ""}</div></header><p id="sd-notice" class="sd-notice${this.failed ? " sd-warning" : ""}" role="status" aria-live="polite">${esc(this.message)}</p>${this.pending ? `<aside class="sd-card sd-warning"><p>이전 저장 결과가 미확인입니다. 같은 입력과 요청 번호를 유지하며 결과를 먼저 확인합니다.</p><button type="button" id="sd-retry" ${this.busy ? "disabled" : ""}>같은 요청으로 결과 확인</button></aside>` : ""}${!ready ? '<p class="sd-empty">현재 기관의 로그인·인사관리 권한을 확인한 명부만 표시합니다. 조회 실패와 등록된 직원이 없는 상태를 구분합니다.</p>' : `<p class="sd-help">명부와 로그인 계정은 별도입니다. 업무분장·대리 지정은 아직 연결되지 않았으며, 이 화면에서는 직원 기본정보를 관리합니다. 미입력 정보와 재직 상태는 추정하지 않습니다.</p><nav class="sd-actions" aria-label="직원 명부 구분"><button type="button" id="sd-directory" aria-pressed="${this.mode === "directory"}" ${this.locked() ? "disabled" : ""}>직원 명부</button><button type="button" id="sd-trash" aria-pressed="${this.mode === "trash"}" ${this.locked() ? "disabled" : ""}>삭제함</button></nav>${this.lifecycleView()}${this.controls()}${this.list()}${this.mode === "directory" ? this.editor() : ""}`}`;
  }
  private draw() {
    if (!this.host) return;
    const active = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null;
    const focus: Focus | null = active && this.host.contains(active) ? { id: active.id, start: active.type === "text" || active.type === "search" || active.tagName === "TEXTAREA" || active.type === "tel" ? active.selectionStart : null, end: active.type === "text" || active.type === "search" || active.tagName === "TEXTAREA" || active.type === "tel" ? active.selectionEnd : null } : null;
    this.host.setAttribute("aria-busy", String(this.busy)); this.host.innerHTML = this.content(); this.bind();
    if (focus?.id) {
      const target = this.host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${focus.id}`);
      if (target && !target.disabled) { target.focus({ preventScroll: true }); if (focus.start !== null && focus.end !== null) target.setSelectionRange(focus.start, focus.end); }
    }
  }
  private bind() {
    if (!this.host) return;
    const on = (id: string, handler: () => void) => { const button = this.host!.querySelector<HTMLButtonElement>(`#${id}`); if (button) button.onclick = handler; };
    on("sd-refresh", () => { void this.refresh(); }); on("sd-new", () => this.newStaff()); on("sd-retry", () => { if (this.pending) void this.execute(this.pending); });
    on("sd-directory", () => { if (this.locked()) return; this.mode = "directory"; this.draw(); });
    on("sd-trash", () => { if (this.locked()) return; if (this.draft && JSON.stringify(this.draft.data) !== this.draft.initial && !window.confirm("미저장 내용을 닫고 삭제함으로 이동할까요?")) return; this.draft = null; this.mode = "trash"; this.draw(); });
    on("sd-close", () => { if (this.locked()) return; if (this.draft && JSON.stringify(this.draft.data) !== this.draft.initial && !window.confirm("미저장 직원 정보 편집을 닫을까요?")) return; this.draft = null; this.draw(); });
    on("sd-reopen", () => { if (this.draft) this.edit(this.draft.id, true); });
    on("sd-archive", () => { if (this.draft) this.beginLifecycle(this.draft.id, "archiveStaff"); });
    on("sd-lifecycle-cancel", () => { if (!this.busy && !this.pending) { this.lifecycle = null; this.draw(); } }); on("sd-lifecycle-confirm", () => this.confirmLifecycle());
    this.host.querySelectorAll<HTMLButtonElement>("[data-sd-edit]").forEach(button => button.onclick = () => this.edit(button.dataset.sdEdit!));
    this.host.querySelectorAll<HTMLButtonElement>("[data-sd-restore]").forEach(button => button.onclick = () => this.beginLifecycle(button.dataset.sdRestore!, "restoreStaff"));
    const search = this.host.querySelector<HTMLInputElement>("#sd-search"); if (search) search.oninput = () => { if (this.locked()) return; this.search = search.value; this.draw(); };
    for (const [id, change] of [["sd-department", (value: string) => { this.department = value; }], ["sd-status", (value: string) => { this.status = value; }], ["sd-order", (value: string) => { this.order = value as DirectorySort; }]] as const) {
      const select = this.host.querySelector<HTMLSelectElement>(`#${id}`); if (select) select.onchange = () => { if (this.locked()) return; change(select.value); this.draw(); this.host?.querySelector<HTMLSelectElement>(`#${id}`)?.focus(); };
    }
    this.host.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("[data-sd-field]").forEach(input => {
      const update = () => { if (!this.draft || this.locked()) return; const key = input.dataset.sdField as keyof StaffData; if (key === "status") this.draft.data.status = input.value as StaffData["status"]; else if (key === "hireDate") this.draft.data.hireDate = input.value || null; else this.draft.data[key] = input.value; this.draft.requestId = crypto.randomUUID(); };
      input.oninput = update; input.onchange = update;
    });
    const form = this.host.querySelector<HTMLFormElement>("#sd-form"); if (form) form.onsubmit = event => { event.preventDefault(); this.save(); };
    const linkForm = this.host.querySelector<HTMLFormElement>("#sd-link-form");
    if (linkForm) linkForm.onsubmit = event => {
      event.preventDefault();
      if (!this.snapshot || !this.draft || this.locked()) return;
      const row = this.snapshot.staff.find(item => item.id === this.draft?.id);
      const account = this.snapshot.accounts?.find(item => item.userId === new FormData(linkForm).get("accountUserId"));
      if (!row || row.revision !== this.draft.revision || !account) return;
      if (!window.confirm(`${row.data.name} (${row.data.employeeNumber}) 직원 기록을 ${account.email} 계정에 연결할까요? 연결하면 해당 계정의 연차 신청서에서 직원 정보를 사용합니다. 편집 중인 기본정보는 연결과 함께 저장되지 않습니다.`)) return;
      void this.execute({ command: { type: "linkStaffAccount", id: row.id, expectedRevision: row.revision, accountUserId: account.userId }, requestId: crypto.randomUUID() });
    };
    const reason = this.host.querySelector<HTMLInputElement>("#sd-reason"); if (reason) reason.oninput = () => { if (this.lifecycle && !this.busy && !this.pending) { this.lifecycle.reason = reason.value; this.draw(); } };
    const confirm = this.host.querySelector<HTMLInputElement>("#sd-confirm"); if (confirm) confirm.onchange = () => { if (this.lifecycle && !this.busy && !this.pending) { this.lifecycle.confirmed = confirm.checked; this.draw(); this.host?.querySelector<HTMLInputElement>("#sd-confirm")?.focus(); } };
  }
}
