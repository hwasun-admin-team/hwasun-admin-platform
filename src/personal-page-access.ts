import type { AdministrationScreen } from "./administration-catalog";
import { rolePageMandatoryPages } from "./role-page-access-model";
import { rolePageRoleLabels, type RolePageAccessPort, type RolePageAccessSnapshot, type RolePageAssignment } from "./role-page-access-types";
import { commonWorkSection, escapePageText as esc, pageGroups } from "./role-page-groups";

type Draft = { pages: Set<string>; revision: number; accountRevision: number; operatorVersion?: string };

export class PersonalPageAccess {
  private userId = "";
  private drafts = new Map<string, Draft>();
  private pending: { id: string; userId: string } | null = null;

  constructor(private port: RolePageAccessPort, private snapshot: () => RolePageAccessSnapshot | null, private repaint: () => void, private openAccount: (userId: string) => void) {}
  get dirty() { return this.drafts.size > 0 || !!this.pending; }
  get saving() { return !!this.pending && this.port.state().busy; }
  reset() { this.userId = ""; this.drafts.clear(); this.pending = null; }
  select(userId: string) {
    if (userId && !this.snapshot()?.assignments?.some(row => row.userId === userId && row.canCustomize)) return;
    this.userId = userId;
    this.repaint();
  }
  private info(snapshot: RolePageAccessSnapshot) {
    const person = snapshot.assignments?.find(row => row.canCustomize && row.userId === this.userId);
    const policy = snapshot.roles?.find(row => row.role === person?.role);
    if (!person || !policy) return null;
    const eligible = new Set(person.eligiblePages);
    const mandatory = new Set(rolePageMandatoryPages(person.role, eligible.has("settings-access")));
    const inherited = new Set([...mandatory, ...(policy.allowedPages ?? policy.defaultPages)]);
    return { person, inherited, mandatory, eligible };
  }
  private stale(draft: Draft, snap: RolePageAccessSnapshot, person: RolePageAssignment) {
    return draft.revision !== snap.revision || draft.accountRevision !== person.accountRevision || draft.operatorVersion !== person.operatorVersion;
  }
  render() {
    const state = this.port.state(), snapshot = this.snapshot();
    const locked = state.busy || state.mutationOutcome === "uncertain";
    const refresh = `<button type="button" id="rp-person-refresh" ${state.busy ? "disabled" : ""}>다시 조회</button>`;
    const retry = this.pending && state.pendingRequestId === this.pending.id && state.mutationOutcome === "uncertain"
      ? '<button type="button" id="rp-person-retry">같은 요청으로 결과 확인</button>' : "";
    const notice = `<p id="rp-person-notice" role="status" aria-live="polite">${esc(state.message)}</p>`;
    if (!snapshot?.assignments) return `<div class="rp-heading"><h2>개인별 추가 권한</h2>${refresh}</div>${notice}${retry}`;

    const accounts = snapshot.assignments.filter(row => row.canCustomize).sort((a, b) => a.displayName.localeCompare(b.displayName, "ko") || a.userId.localeCompare(b.userId));
    for (const userId of this.drafts.keys()) if (!accounts.some(row => row.userId === userId)) this.drafts.delete(userId);
    if (!accounts.some(row => row.userId === this.userId)) this.userId = "";
    const options = accounts.map((row, i) => {
      const duplicate = accounts[i - 1]?.displayName === row.displayName || accounts[i + 1]?.displayName === row.displayName;
      const name = row.displayName && row.displayName !== row.userId ? row.displayName : "이름 미등록";
      const suffix = duplicate || name === "이름 미등록" ? " · 계정 " + row.userId.slice(-8) : "";
      return `<option value="${esc(row.userId)}" ${this.userId === row.userId ? "selected" : ""}>${esc(name)} · ${esc(rolePageRoleLabels[row.role])}${esc(suffix)}</option>`;
    }).join("");
    let content = `<div class="rp-heading"><label for="rp-person">추가 권한을 설정할 사람<select id="rp-person" ${locked || !accounts.length ? "disabled" : ""}><option value="">사람 선택</option>${options}</select></label>${refresh}</div>${notice}${retry}`;
    const info = this.info(snapshot);
    if (!info) return content + (accounts.length ? "" : '<p>추가 권한을 설정할 수 있는 활성 계정이 없습니다.</p>');

    const { person, inherited, mandatory, eligible } = info;
    const draft = this.drafts.get(person.userId), stale = !!draft && this.stale(draft, snapshot, person);
    const extra = draft?.pages ?? new Set(person.extraPages);
    const row = (screen: AdministrationScreen, showUnavailable: boolean) => {
      const key = screen.view, permitted = eligible.has(key), fixed = mandatory.has(key);
      const fromRole = fixed || permitted && inherited.has(key);
      const added = permitted && !fromRole && extra.has(key);
      if (!showUnavailable && !permitted && !fromRole) return "";
      const disabled = locked || stale || fromRole || !permitted;
      const label = fixed ? "항상 표시" : fromRole ? "역할 기본" : added ? "개인 추가" : !permitted ? "업무 권한 필요" : "";
      return `<label class="${added ? "rp-extra-selected" : ""}"><input type="checkbox" id="rp-person-page-${esc(key)}" data-rp-person-page="${esc(key)}" ${fromRole || added ? "checked" : ""} ${disabled ? "disabled" : ""}><span>${esc(screen.title)}${label ? `<small>${label}</small>` : ""}</span></label>`;
    };
    content += `<p><strong>${esc(rolePageRoleLabels[person.role])}</strong> 기본 페이지는 자동으로 적용됩니다. 추가한 페이지에는 보라색 체크와 ‘개인 추가’가 표시됩니다.</p>
      ${person.extrasSource === "legacy_v1" && person.extraPages.length ? `<p class="rp-change">종전 관리자 페이지 중 기본 역할을 넘는 ${person.extraPages.length}개를 개인 추가로 옮겼습니다. 체크를 풀고 저장하면 회수됩니다.</p>` : ""}
      <div class="rp-actions"><button type="button" class="primary" id="rp-person-save" ${!draft || locked || stale ? "disabled" : ""}>개인 추가 권한 저장</button>
      <button type="button" id="rp-person-revert" ${!draft || locked ? "disabled" : ""}>저장된 설정으로 되돌리기</button>
      ${person.accountRevision > 0 ? `<button type="button" id="rp-person-access" ${locked ? "disabled" : ""}>사람별 업무 권한 확인</button>` : ""}</div>
      ${stale ? '<p role="status">계정이나 역할 설정이 변경되었습니다. 저장된 설정으로 되돌린 뒤 다시 선택하세요.</p>' : ""}
      ${commonWorkSection(pageGroups(true, screen => row(screen, true)))}
      <h3>업무 페이지</h3><div class="rp-groups">${pageGroups(false, screen => row(screen, false))}</div>`;
    return content;
  }
  bind(panel: HTMLElement) {
    const displayed = this.snapshot(), displayedId = this.userId;
    const active = (element: HTMLElement) => panel.isConnected && !panel.hidden && panel.contains(element);
    const select = panel.querySelector<HTMLSelectElement>("#rp-person");
    if (select) select.onchange = () => { if (active(select) && !select.disabled) this.select(select.value); };
    const on = (id: string, action: () => void) => {
      const button = panel.querySelector<HTMLButtonElement>("#" + id);
      if (button) button.onclick = () => { if (active(button) && !button.disabled) action(); };
    };
    on("rp-person-refresh", () => { void this.port.refresh(); });
    on("rp-person-retry", () => {
      const request = this.pending;
      if (request && this.port.state().pendingRequestId === request.id) void this.settled(request, this.port.retry());
    });
    on("rp-person-access", () => { if (this.snapshot()?.assignments?.some(row => row.canCustomize && row.userId === displayedId)) this.openAccount(displayedId); });
    on("rp-person-revert", () => { this.drafts.delete(this.userId); this.repaint(); });
    const editable = () => {
      const snap = this.snapshot(), state = this.port.state();
      if (!snap || !displayed || snap.projectId !== displayed.projectId || snap.actorId !== displayed.actorId ||
          snap.revision !== displayed.revision || this.userId !== displayedId || state.busy || state.mutationOutcome === "uncertain") return null;
      const info = this.info(snap), draft = this.drafts.get(this.userId);
      if (!info || draft && this.stale(draft, snap, info.person)) return null;
      return { ...info, snap, draft };
    };
    for (const box of Array.from(panel.querySelectorAll<HTMLInputElement>("[data-rp-person-page]"))) {
      box.onchange = () => {
        if (!active(box) || box.disabled) return;
        const data = editable(), key = box.dataset.rpPersonPage!;
        if (!data || data.inherited.has(key) || !data.eligible.has(key)) { this.repaint(); return; }
        const pages = new Set(data.draft?.pages ?? data.person.extraPages);
        if (box.checked) pages.add(key); else pages.delete(key);
        if (pages.size === data.person.extraPages.length && data.person.extraPages.every(page => pages.has(page))) this.drafts.delete(this.userId);
        else this.drafts.set(this.userId, { pages, revision: data.snap.revision, accountRevision: data.person.accountRevision, operatorVersion: data.person.operatorVersion });
        this.repaint();
      };
    }
    on("rp-person-save", () => {
      const data = editable();
      if (!data?.draft || this.pending) return;
      const request = { id: crypto.randomUUID(), userId: this.userId };
      this.pending = request;
      const result = this.port.save({ type: "savePersonPages", userId: this.userId, extraPages: [...data.draft.pages].sort(),
        expectedRevision: data.draft.revision, expectedAccountRevision: data.draft.accountRevision,
        ...(data.draft.operatorVersion ? { expectedOperatorVersion: data.draft.operatorVersion } : {}) }, request.id);
      void this.settled(request, result);
    });
  }
  private async settled(request: { id: string; userId: string }, result: Promise<boolean>) {
    const ok = await result;
    if (this.pending !== request) return;
    if (ok) this.drafts.delete(request.userId);
    if (this.port.state().mutationOutcome !== "uncertain") this.pending = null;
    this.repaint();
  }
}
