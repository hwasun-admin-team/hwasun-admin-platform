import type { AccessAccount } from "./account-access-types";
import { staffAssignablePageRoles, rolePageRoleLabels, type RolePageAccessPort, type RolePageAccessSnapshot, type RolePageAssignment, type StaffPageRole } from "./role-page-access-types";

type Choice = StaffPageRole | null;
type Draft = { role: Choice; revision: number; accountRevision: number };
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Edits the menu role for an existing account independently of its data permissions. */
export class IndividualPageRoles {
  private drafts = new Map<string, Draft>();
  private pending: { id: string; userId: string } | null = null;
  private identity = "";

  constructor(private readonly port: RolePageAccessPort, private readonly scope: () => { userId: string; projectId: string } | null, private readonly repaint: () => void, observe = true) {
    if (!observe) return;
    const initial = port.state().scope;
    this.identity = initial ? initial.userId + ":" + initial.projectId : "";
    port.subscribe(() => {
      const state = port.state(), current = state.scope ? state.scope.userId + ":" + state.scope.projectId : "";
      if (current !== this.identity || state.phase === "denied" || state.phase === "disconnected" || state.snapshot && !state.snapshot.canManage) this.reset();
      this.identity = current;
      repaint();
    });
  }
  get dirty() { return this.drafts.size > 0 || !!this.pending; }
  dirtyFor(userId: string) { return this.drafts.has(userId) || this.pending?.userId === userId; }
  get saving() { return !!this.pending && this.port.state().busy; }
  reset() { this.drafts.clear(); this.pending = null; }
  snapshot(): RolePageAccessSnapshot | null {
    const expected = this.scope(), state = this.port.state(), snap = state.snapshot;
    return expected && state.phase === "ready" && snap?.canManage && snap.assignments &&
      state.scope?.projectId === expected.projectId && state.scope?.userId === expected.userId &&
      snap.projectId === expected.projectId && snap.actorId === expected.userId ? snap : null;
  }
  retryButton(personal = false) {
    const state = this.port.state();
    return this.pending && state.pendingRequestId === this.pending.id && state.mutationOutcome === "uncertain"
      ? `<button type="button" data-aa-role-retry id="${personal ? "rp-person-role-retry" : "aa-role-retry"}">같은 배정 요청으로 결과 확인</button>` : "";
  }
  notice() {
    return `<p id="aa-role-notice" role="status">${escape(this.port.state().message)}</p>${this.retryButton()}`;
  }
  cell(account: AccessAccount, row: RolePageAssignment | undefined, snap: RolePageAccessSnapshot | null) {
    if (!row || !snap) return '<small>페이지 역할 미확인</small>';
    const state = this.port.state(), locked = state.busy || state.mutationOutcome === "uncertain";
    const customize = row.canCustomize && account.status === "active" && row.accountRevision === account.revision
      ? `<button type="button" data-aa-person-pages="${escape(row.userId)}" aria-label="${escape(account.name)} 개인별 페이지 접근 권한 추가" ${locked ? "disabled" : ""}>개인 메뉴 설정${row.extraPages.length ? " · " + row.extraPages.length + "개" : ""}</button>` : "";
    const title = `<strong>${rolePageRoleLabels[row.role]}</strong><small>${row.source === "assigned" ? "직접 배정" : "기본 역할"}</small>`;
    if (!row.canAssign || account.kind !== "staff" || account.status !== "active" || row.accountRevision !== account.revision) return title + customize;
    return title + this.form(row, snap, account.name, false, locked) + customize;
  }
  form(row: RolePageAssignment, snap: RolePageAccessSnapshot, displayName: string, personal: boolean, locked: boolean) {
    const original = row.source === "assigned" ? row.role : null;
    const id = escape(row.userId), name = escape(displayName);
    const selectId = personal ? "rp-person-role" : "aa-role-" + id;
    const draft = this.drafts.get(row.userId), value = draft ? draft.role : personal ? row.role : original;
    const stale = !!draft && (draft.revision !== snap.revision || draft.accountRevision !== row.accountRevision);
    const options = staffAssignablePageRoles.map(role => `<option value="${role}" ${role === value ? "selected" : ""}>${rolePageRoleLabels[role]}</option>`).join("");
    const hint = stale ? "<small>최신 상태가 변경되었습니다. 다시 선택하세요.</small>" : draft
      ? '<small role="status">저장 전 변경 · 팀 공유 업무와 담당자 배정 범위가 달라질 수 있습니다. 자료 권한은 따로 설정하세요.</small>' : "";
    return `<form class="aa-role-choice" data-aa-role-form="${id}">
      <label for="${selectId}">${personal ? "기본 역할 선택" : "배정할 페이지 역할"}<select id="${selectId}" data-aa-page-role="${id}" aria-label="${name} ${personal ? "기본 역할" : "페이지 역할"}" ${locked || stale ? "disabled" : ""}>
        <option value="" ${value === null ? "selected" : ""}>${personal && original === null ? "자동 배정 · " + rolePageRoleLabels[row.role] : "기본 역할 사용"}</option>${options}</select></label>
      ${hint}<button type="submit" ${personal ? 'id="rp-person-role-save"' : ""} data-aa-save-page-role="${id}" ${locked || !draft || stale ? "disabled" : ""}>${personal ? "기본 역할 저장" : "페이지 역할 저장"}</button>
      ${draft ? `<button type="button" data-aa-role-reset="${id}" ${locked ? "disabled" : ""}>변경 취소</button>` : ""}</form>`;
  }
  bind(root: HTMLElement, accounts: readonly AccessAccount[]) {
    this.bindRows(root, new Map(accounts.filter(a => a.kind === "staff" && a.status === "active").map(a => [a.userId, a.revision])));
  }
  bindRows(root: HTMLElement, activeAccounts: Map<string, number>, blocked = false) {
    const snap = this.snapshot(), rows = new Map(snap?.assignments?.map(row => [row.userId, row]));
    if (snap) for (const id of this.drafts.keys()) {
      if (!activeAccounts.has(id) || !rows.get(id)?.canAssign) this.drafts.delete(id);
    }
    const editable = (element: HTMLElement, id: string) => {
      const row = rows.get(id), current = this.snapshot(), state = this.port.state();
      if (blocked || !row?.canAssign || !root.isConnected || !root.contains(element) || !current || current.revision !== snap?.revision || current.actorId !== snap.actorId || current.projectId !== snap.projectId ||
        current.assignments?.find(person => person.userId === id)?.accountRevision !== row.accountRevision ||
        activeAccounts.get(id) !== row.accountRevision || state.busy || state.mutationOutcome === "uncertain") return null;
      return { row, snap: current };
    };
    root.querySelectorAll<HTMLSelectElement>("[data-aa-page-role]").forEach(input => {
      input.onchange = () => {
        const id = input.dataset.aaPageRole!, info = editable(input, id);
        if (!info || input.disabled) { this.repaint(); return; }
        const role = input.value || null;
        if (role !== null && !staffAssignablePageRoles.some(option => option === role)) return;
        if (role === (info.row.source === "assigned" ? info.row.role : null)) this.drafts.delete(id);
        else this.drafts.set(id, { role: role as Choice, revision: info.snap.revision, accountRevision: info.row.accountRevision });
        this.repaint();
      };
    });
    root.querySelectorAll<HTMLButtonElement>("[data-aa-role-reset]").forEach(button => {
      button.onclick = () => { if (root.contains(button) && !button.disabled) { this.drafts.delete(button.dataset.aaRoleReset!); this.repaint(); } };
    });
    root.querySelectorAll<HTMLFormElement>("[data-aa-role-form]").forEach(form => {
      form.onsubmit = event => {
        event.preventDefault();
        const id = form.dataset.aaRoleForm!, info = editable(form, id), draft = this.drafts.get(id);
        if (!info || !draft || info.snap.revision !== draft.revision || draft.accountRevision !== info.row.accountRevision || this.pending) return;
        const request = { id: crypto.randomUUID(), userId: id };
        this.pending = request;
        const result = this.port.save({ type: "assignPageRole", userId: id, role: draft.role, expectedRevision: draft.revision, expectedAccountRevision: draft.accountRevision }, request.id);
        void this.settled(request, result);
      };
    });
    const retry = root.querySelector<HTMLButtonElement>("[data-aa-role-retry]");
    if (retry) retry.onclick = () => {
      const req = this.pending, state = this.port.state();
      if (root.contains(retry) && req && req.id === state.pendingRequestId && state.mutationOutcome === "uncertain" && !state.busy) void this.settled(req, this.port.retry());
    };
  }
  private async settled(request: { id: string; userId: string }, result: Promise<boolean>) {
    const ok = await result;
    if (this.pending !== request) return;
    if (ok) this.drafts.delete(request.userId);
    if (this.port.state().mutationOutcome !== "uncertain") this.pending = null;
    this.repaint();
  }
}
