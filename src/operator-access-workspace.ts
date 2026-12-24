import type { OperatorAdmin, OperatorCommand, OperatorPort, OperatorState } from "./operator-access-types";
import { parseOperatorCommand } from "./operator-access-model";
import { sortDirectoryRows } from "./directory-presentation";
import "./operator-access-workspace.css";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const emailLabel = (value: string) => value.trim() ? value : "이메일 미입력";
const nameLabel = (value: string) => value.trim() ? value : "이름 미입력";
type Operator = OperatorAdmin["operators"][number];
type Candidate = OperatorAdmin["candidates"][number];
type Target = Operator | Candidate;
type Draft = { type: "appointOperator" | "revokeOperator"; target: Target; reason: string; confirmed: boolean; stale: boolean; signature: string; comparison?: Target };
type Pending = { command: OperatorCommand; requestId: string };
type Focus = { id: string; start: number | null; end: number | null };
const key = (state: OperatorState) => state.scope ? `${state.scope.userId}:${state.scope.projectId}` : "";
const signature = (target: Target) => JSON.stringify(target);
const ordered = <T extends { userId: string; name: string }>(rows: readonly T[]) => sortDirectoryRows(rows.map(row => ({ id: row.userId, data: { name: row.name }, row })), "name-asc").map(row => row.row);

/** Full operator appointments are explicit checked commands, separate from staff presets. */
export class OperatorAccessWorkspace {
  private root: HTMLElement | null = null;
  private projectId = "";
  private scopeKey = "";
  private search = "";
  private draft: Draft | null = null;
  private pending: Pending | null = null;
  private localBusy = false;
  private uncertain = false;
  private notice = "";
  private generation = 0;
  private cleared = false;

  constructor(private readonly port: OperatorPort) {
    this.scopeKey = key(port.state());
    port.subscribe(() => {
      const state = port.state(), next = key(state);
      if (next !== this.scopeKey || state.phase === "disconnected" || state.phase === "denied") {
        this.reset(); this.scopeKey = next; this.cleared = true;
      }
      if (state.phase === "ready" && !state.busy && state.snapshot && next && state.snapshot.projectId === state.scope?.projectId) this.cleared = false;
      this.reconcile(); this.paint();
    });
  }
  get mounted() { return !!this.root?.isConnected; }
  get hasPendingWork() { return this.localBusy || !!this.pending || !!this.draft && (!!this.draft.reason.trim() || this.draft.confirmed); }
  leave() {
    if (this.localBusy || this.port.state().busy) { this.notice = "전체관리자 변경 결과를 확인한 뒤 이동해 주세요."; this.paint(); return false; }
    this.root = null; return true;
  }
  clearPrivate() { this.reset(); this.scopeKey = ""; this.projectId = ""; this.cleared = true; this.paint(); }
  private reset() { this.generation++; this.search = ""; this.draft = null; this.pending = null; this.localBusy = false; this.uncertain = false; this.notice = ""; }
  private selectProject(projectId: string) {
    const next = projectId.toLowerCase();
    if (next !== this.projectId) { this.reset(); this.projectId = next; }
  }
  private snapshot(): OperatorAdmin | null {
    const state = this.port.state();
    return !this.cleared && state.phase === "ready" && state.scope?.projectId === this.projectId && state.snapshot?.projectId === this.projectId && !!state.scope.userId && state.snapshot.operators.some(operator => operator.userId === state.scope!.userId) ? state.snapshot : null;
  }
  private frozen() { return this.localBusy || this.port.state().busy || !!this.pending || this.port.state().mutationOutcome === "uncertain"; }
  private currentTarget(snapshot = this.snapshot()): Target | undefined {
    return !snapshot || !this.draft ? undefined : (this.draft.type === "appointOperator" ? snapshot.candidates : snapshot.operators).find(row => row.userId === this.draft!.target.userId);
  }
  private reconcile() {
    if (!this.draft || this.pending || this.port.state().busy || !this.snapshot()) return;
    const next = this.currentTarget();
    if (!next || signature(next) !== this.draft.signature) {
      this.draft.confirmed = false; this.draft.stale = true;
      this.notice = next ? "대상 계정의 저장값이 변경됐습니다. 최신 정보와 비교한 뒤 다시 확인하세요." : "현재 목록에서 같은 대상을 확인할 수 없습니다. 새로고침 후 현재 권한을 확인하세요.";
    }
  }
  view(projectId: string) { this.selectProject(projectId); return `<section id="operator-access-workspace" class="operator-access-workspace" aria-labelledby="oa-heading">${this.content()}</section>`; }
  mount(host: HTMLElement, projectId: string) { this.selectProject(projectId); this.root = host; host.classList.add("operator-access-workspace"); this.paint(); }
  private retry() {
    return this.pending && (this.uncertain || this.port.state().mutationOutcome === "uncertain") ? `<aside class="oa-callout oa-retry"><strong>변경 결과 확인 필요</strong><p>원래 대상·사유·요청 번호를 유지했습니다. 같은 요청으로 결과를 먼저 확인하세요.</p><button id="oa-retry" type="button" ${this.localBusy || this.port.state().busy ? "disabled" : ""}>같은 요청으로 결과 확인</button></aside>` : "";
  }
  private content() {
    const state = this.port.state(), snapshot = this.snapshot();
    const header = `<header class="oa-heading"><div><h2 id="oa-heading">전체관리자</h2><p>이 기관의 전체관리자를 임명하거나 해제합니다.</p></div><button id="oa-refresh" type="button" ${state.busy || this.localBusy || !this.projectId ? "disabled" : ""} aria-label="전체관리자 현황 새로고침">새로고침</button></header><p id="oa-notice" class="oa-notice" ${snapshot && !this.notice && !state.busy && state.mutationOutcome === "none" ? "hidden" : ""} role="status" aria-live="polite">${esc(this.notice || state.message)}</p>${this.retry()}`;
    if (!snapshot) return header + `<div class="oa-empty"><p>현재 기관의 전체관리자 권한을 확인한 뒤 목록과 임명 기능을 표시합니다. ${state.phase === "loading" || state.busy ? "확인 중입니다." : "조회가 확인되지 않은 목록은 표시하지 않습니다."}</p><button type="button" data-go="내 계정">내 계정 확인</button></div>`;
    const search = this.search.trim().toLocaleLowerCase("ko-KR"), candidates = ordered(snapshot.candidates).filter(row => [row.name, row.email, row.userId].join(" ").toLocaleLowerCase("ko-KR").includes(search));
    return header + `<details class="oa-scope"><summary>전체관리자가 할 수 있는 일</summary><ul><li>현재 기관의 교육·명부·재고·보호 자료 등 구현된 전체 업무 운영</li><li>계정 연결 검토, 업무 권한 설정, 다른 전체관리자의 임명·해제</li><li>기관의 인사 관리와 운영 설정</li></ul><p>개별 직책의 결재 담당자·서명자는 별도로 지정합니다. 임명은 해당 사람의 직책이나 과거 결재를 다른 사람에게 옮기지 않습니다.</p></details><section class="oa-card" aria-labelledby="oa-current-heading"><h3 id="oa-current-heading">현재 전체관리자 <span class="oa-count">${snapshot.operators.length}명</span></h3><div class="oa-table-scroll"><table><caption>현재 기관의 확인된 전체관리자</caption><thead><tr><th scope="col">계정</th><th scope="col">권한</th><th scope="col">관리</th></tr></thead><tbody>${ordered(snapshot.operators).map(row => `<tr data-oa-operator="${esc(row.userId)}"><th scope="row">${esc(nameLabel(row.name))}${row.userId === state.scope?.userId ? '<span class="oa-badge">내 계정</span>' : ""}<small>${esc(emailLabel(row.email))}</small><details class="oa-id"><summary>계정번호</summary><code>${esc(row.userId)}</code></details></th><td><span class="oa-badge">전체관리자</span><small>기관 전체 운영·권한 관리</small></td><td><button type="button" class="danger" data-oa-demote="${esc(row.userId)}" ${snapshot.operators.length <= 1 || this.frozen() ? "disabled" : ""}>전체관리자 해제</button>${snapshot.operators.length <= 1 ? '<small>마지막 전체관리자는 해제할 수 없습니다.</small>' : ""}</td></tr>`).join("")}</tbody></table></div></section><section class="oa-card" aria-labelledby="oa-candidates-heading"><h3 id="oa-candidates-heading" tabindex="-1">전체관리자 임명</h3><p>현재 기관에 등록되고 본인 계정 확인이 완료된 업무계정에서 선택합니다. 부분 업무 직원과 기존 프로젝트 회원을 포함합니다.</p><label class="oa-search">임명할 계정 검색<input id="oa-search" type="search" value="${esc(this.search)}" placeholder="이름·이메일·계정번호" ${this.frozen() ? "disabled" : ""}></label><p class="oa-help">검색 결과 ${candidates.length}명 · 전체 임명 가능 계정 ${snapshot.candidates.length}명</p><div class="oa-candidates">${candidates.map(row => `<article class="oa-candidate" data-oa-candidate="${esc(row.userId)}"><div><h4>${esc(nameLabel(row.name))}</h4><p>${esc(emailLabel(row.email))}</p><small class="oa-badge" data-oa-source="${esc(row.source)}">${row.source === "legacy" ? "기존 프로젝트 회원" : "부분 업무 직원"}</small><details class="oa-id"><summary>계정번호</summary><code>${esc(row.userId)}</code></details></div><button type="button" class="primary" data-oa-appoint="${esc(row.userId)}" ${this.frozen() ? "disabled" : ""}>전체관리자로 임명</button></article>`).join("") || `<p class="oa-empty">${snapshot.candidates.length ? "검색 조건에 맞는 임명 가능 계정이 없습니다." : "현재 임명 가능한 업무계정이 없습니다. 먼저 현재 기관의 업무계정 또는 프로젝트 회원으로 등록되어 있는지 확인하세요."}</p>`}</div></section>${this.editor(snapshot)}`;
  }
  private editor(snapshot: OperatorAdmin) {
    const d = this.draft; if (!d) return "";
    const revoke = d.type === "revokeOperator", own = revoke && d.target.userId === this.port.state().scope?.userId, blocked = d.stale || revoke && snapshot.operators.length <= 1;
    const comparison = d.comparison ? `<div class="oa-comparison"><h4>최신 저장 정보</h4><p>${esc(nameLabel(d.comparison.name))} · ${esc(emailLabel(d.comparison.email))}</p><p>확인 버전 ${d.comparison.revision}</p><button id="oa-rebase" type="button" ${this.frozen() ? "disabled" : ""}>최신 정보로 다시 검토</button></div>` : "";
    return `<section id="oa-editor" class="oa-card oa-editor" aria-labelledby="oa-editor-heading"><h3 id="oa-editor-heading" tabindex="-1">${revoke ? "전체관리자 해제 확인" : "전체관리자 임명 확인"}</h3><div class="oa-target"><strong>${esc(nameLabel(d.target.name))}</strong><p>${esc(emailLabel(d.target.email))}</p><code>${esc(d.target.userId)}</code><small>현재 확인 버전 ${d.target.revision}</small></div><p class="${revoke ? "oa-effect oa-effect-danger" : "oa-effect"}">${revoke ? "전체관리자 해제 후 이 계정은 업무 권한이 없는 직원 계정으로 전환됩니다. 필요한 업무 권한을 별도로 설정해야 합니다. 로그인 계정과 기존 업무 이력은 보존합니다." : "선택한 계정을 현재 기관의 전체관리자로 임명합니다. 이 계정에 기관 전체 운영·권한 관리 권한을 부여합니다."}</p>${own ? '<p class="oa-effect oa-effect-danger">내 전체관리자 권한을 해제하면 현재 관리 화면을 더 이상 이용할 수 없습니다. 다른 전체관리자가 남아 있는지 확인하세요.</p>' : ""}${d.stale ? '<p class="oa-notice">검토를 시작한 뒤 대상 정보가 변경됐습니다. 최신 저장본을 확인하고 본인 확인을 다시 해 주세요.</p>' : ""}${revoke && snapshot.operators.length <= 1 ? '<p class="oa-notice">현재 마지막 전체관리자입니다. 해제할 수 없습니다.</p>' : ""}${d.stale || this.port.state().mutationOutcome === "conflict" ? `<div class="oa-actions"><button id="oa-compare" type="button" ${this.frozen() ? "disabled" : ""}>최신 저장본 확인</button></div>${comparison}` : ""}<form id="oa-command-form"><fieldset ${this.frozen() ? "disabled" : ""}><legend>대상과 권한 변경 확인</legend><label>임명·해제 사유<textarea id="oa-reason" required maxlength="1000" rows="3" placeholder="업무상 임명 또는 해제 사유">${esc(d.reason)}</textarea></label><label class="oa-check"><input id="oa-confirm" type="checkbox" ${d.confirmed ? "checked" : ""} ${blocked ? "disabled" : ""}><span>${revoke ? "위 계정의 전체관리자 권한을 해제하고 업무 권한 없는 직원으로 전환하는 내용을 확인했습니다." : "위 계정이 임명할 대상이며, 현재 전체관리자와 같은 기관 운영·권한 관리 권한을 부여하는 내용을 확인했습니다."}</span></label><div class="oa-actions"><button id="oa-apply" type="submit" class="${revoke ? "danger" : "primary"}" ${!d.confirmed || blocked ? "disabled" : ""}>${revoke ? "전체관리자 해제 적용" : "전체관리자 임명 적용"}</button><button id="oa-cancel" type="button">검토 닫기</button></div></fieldset></form></section>`;
  }
  private open(type: Draft["type"], userId: string) {
    const snapshot = this.snapshot(); if (!snapshot || this.frozen()) return;
    if (type === "revokeOperator" && snapshot.operators.length <= 1) return;
    const target = (type === "appointOperator" ? snapshot.candidates : snapshot.operators).find(row => row.userId === userId); if (!target) return;
    this.draft = { type, target: structuredClone(target), reason: "", confirmed: false, stale: false, signature: signature(target) }; this.notice = "대상 계정과 권한 변경 내용을 확인하고 사유를 입력하세요."; this.paint();
    const heading = this.root?.querySelector<HTMLElement>("#oa-editor-heading"); heading?.focus({ preventScroll: true }); heading?.scrollIntoView({ block: "nearest" });
  }
  private async compare() {
    if (!this.draft || this.frozen()) return;
    const token = this.generation; this.localBusy = true; this.paint();
    try {
      if (!await this.port.refresh() || token !== this.generation || !this.draft) return;
      this.draft.comparison = this.currentTarget(); this.draft.confirmed = false;
      this.notice = this.draft.comparison ? "최신 계정 정보를 읽었습니다. 내용을 대조하고 다시 검토하세요." : "같은 권한 변경을 진행할 대상을 확인할 수 없습니다. 현재 목록을 확인하고 새로 선택하세요.";
    } finally { if (token === this.generation) { this.localBusy = false; this.paint(); (this.root?.querySelector<HTMLElement>("#oa-rebase") || this.root?.querySelector<HTMLElement>("#oa-editor-heading"))?.focus({ preventScroll: true }); } }
  }
  private async execute(input: Pending) {
    if (this.localBusy || this.port.state().busy) return;
    if (this.pending && JSON.stringify(this.pending) !== JSON.stringify(input)) { this.notice = "미확인 요청의 대상과 내용을 바꿀 수 없습니다. 같은 요청으로 먼저 확인하세요."; this.paint(); return; }
    try { input.command = parseOperatorCommand(input.command); } catch (error) { this.notice = error instanceof Error ? error.message : "입력 정보를 확인하세요."; this.paint(); return; }
    const token = this.generation; this.pending = structuredClone(input); this.localBusy = true; this.uncertain = false; this.paint();
    try {
      const ok = await this.port.execute(structuredClone(input.command), input.requestId);
      if (token !== this.generation) return;
      if (ok) { this.pending = null; this.draft = null; this.uncertain = false; this.notice = this.port.state().message || "전체관리자 변경을 저장했습니다."; }
      else if (this.port.state().mutationOutcome !== "uncertain") { this.pending = null; this.notice = this.port.state().message; if (this.draft) { this.draft.confirmed = false; this.draft.stale = true; delete this.draft.comparison; } }
      else { this.uncertain = true; this.notice = this.port.state().message; }
    } catch { if (token === this.generation) { this.uncertain = true; this.notice = "변경 결과를 확인하지 못했습니다. 같은 요청으로 먼저 확인하세요."; } }
    finally { if (token === this.generation) { this.localBusy = false; this.paint(); } }
  }
  private bind() {
    const root = this.root!;
    root.querySelector<HTMLButtonElement>("#oa-refresh")?.addEventListener("click", () => { if (!this.localBusy && !this.port.state().busy) void this.port.refresh(); });
    root.querySelector<HTMLInputElement>("#oa-search")?.addEventListener("input", event => { if (!this.frozen()) { this.search = (event.target as HTMLInputElement).value; this.paint(); } });
    root.querySelectorAll<HTMLButtonElement>("[data-oa-appoint]").forEach(button => { button.onclick = () => this.open("appointOperator", button.dataset.oaAppoint || ""); });
    root.querySelectorAll<HTMLButtonElement>("[data-oa-demote]").forEach(button => { button.onclick = () => this.open("revokeOperator", button.dataset.oaDemote || ""); });
    root.querySelector<HTMLTextAreaElement>("#oa-reason")?.addEventListener("input", event => { if (this.draft && !this.frozen()) this.draft.reason = (event.target as HTMLTextAreaElement).value; });
    root.querySelector<HTMLInputElement>("#oa-confirm")?.addEventListener("change", event => { if (this.draft && !this.frozen() && !this.draft.stale) { this.draft.confirmed = (event.target as HTMLInputElement).checked; this.paint(); } });
    root.querySelector<HTMLButtonElement>("#oa-cancel")?.addEventListener("click", () => { if (this.frozen()) return; const previous = this.draft; this.draft = null; this.notice = "검토를 닫았습니다. 권한을 변경하지 않았습니다."; this.paint(); const selector = previous ? `[data-oa-${previous.type === "appointOperator" ? "appoint" : "demote"}="${CSS.escape(previous.target.userId)}"]` : "#oa-candidates-heading"; (root.querySelector<HTMLElement>(selector) || root.querySelector<HTMLElement>("#oa-candidates-heading"))?.focus({ preventScroll: true }); });
    root.querySelector<HTMLButtonElement>("#oa-retry")?.addEventListener("click", () => { if (this.pending) void this.execute(structuredClone(this.pending)); });
    root.querySelector<HTMLButtonElement>("#oa-compare")?.addEventListener("click", () => { void this.compare(); });
    root.querySelector<HTMLButtonElement>("#oa-rebase")?.addEventListener("click", () => { if (!this.draft?.comparison || this.frozen()) return; const target = this.currentTarget(); if (!target || signature(target) !== signature(this.draft.comparison)) return; this.draft.target = structuredClone(target); this.draft.signature = signature(target); this.draft.stale = false; this.draft.confirmed = false; delete this.draft.comparison; this.notice = "최신 정보로 검토를 다시 시작했습니다. 대상과 권한 변경을 다시 확인하세요."; this.paint(); this.root?.querySelector<HTMLElement>("#oa-confirm")?.focus({ preventScroll: true }); });
    root.querySelector<HTMLFormElement>("#oa-command-form")?.addEventListener("submit", event => {
      event.preventDefault(); const d = this.draft, snapshot = this.snapshot();
      if (!d || !snapshot || this.frozen() || !d.confirmed || d.stale || d.type === "revokeOperator" && snapshot.operators.length <= 1) return;
      const target = this.currentTarget(); if (!target || signature(target) !== d.signature) { this.reconcile(); this.paint(); return; }
      const reason = d.reason.trim(); if (!reason || reason.length > 1000) { this.notice = "임명·해제 사유를 1~1,000자로 입력하세요."; this.paint(); this.root?.querySelector<HTMLElement>("#oa-reason")?.focus(); return; }
      const command: OperatorCommand = d.type === "appointOperator" ? { type: "appointOperator", userId: d.target.userId, expectedAccountRevision: d.target.revision, expectedOperatorRevision: (d.target as Candidate).operatorRevision, reason } : { type: "revokeOperator", userId: d.target.userId, expectedRevision: d.target.revision, reason };
      void this.execute({ command, requestId: crypto.randomUUID() });
    });
  }
  private paint() {
    if (!this.root?.isConnected) return;
    const active = document.activeElement;
    const focus: Focus | null = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? this.root.contains(active) && active.id && !active.disabled ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null : null;
    this.root.innerHTML = this.content(); this.bind();
    const replacement = focus ? this.root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${CSS.escape(focus.id)}`) : null;
    if (replacement && !replacement.disabled) { replacement.focus({ preventScroll: true }); try { replacement.setSelectionRange(focus!.start, focus!.end); } catch { /* Checkbox fields have no text selection. */ } }
  }
}
