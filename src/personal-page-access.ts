import { catalog, findScreen, isCommonWorkGroup, navigationCatalog, navigationGroups, sidebarGroupCaption, sidebarPageTitle, type AdministrationScreen } from "./administration-catalog";
import { IndividualPageRoles } from "./individual-page-roles";
import { inheritedRolePages, rolePageMandatoryPages } from "./role-page-access-model";
import { rolePageRoleLabels, type RolePageAccessPort, type RolePageAccessRole, type RolePageAccessSnapshot, type RolePageAssignment } from "./role-page-access-types";
import { escapePageText as esc, pageMenuLabels, pageMenuSearchTerms, pageMenuSections } from "./role-page-groups";
import "./personal-page-access.css";

type Draft = { pages: Set<string>; revision: number; accountRevision: number; operatorVersion?: string };

function sidebarOptions(selected: string) {
  const areas = new Map<string, string[]>();
  for (const group of navigationGroups) {
    const caption = sidebarGroupCaption(group.key);
    if (!areas.has(caption)) areas.set(caption, []);
    areas.get(caption)!.push(`<option value="${esc(group.key)}" ${selected === group.key ? "selected" : ""}>${esc(group.label)}</option>`);
  }
  return Array.from(areas, ([caption, options]) => `<optgroup label="${esc(caption)}">${options.join("")}</optgroup>`).join("");
}

export class PersonalPageAccess {
  private userId = "";
  private query = "";
  private menu = "";
  private filter = "all";
  private roleExpanded = false;
  private target: { screen: AdministrationScreen; role: RolePageAccessRole | null } | null = null;
  private drafts = new Map<string, Draft>();
  private pending: { id: string; userId: string } | null = null;

  private readonly baseRoles: IndividualPageRoles;
  constructor(private port: RolePageAccessPort, private snapshot: () => RolePageAccessSnapshot | null, private repaint: () => void, private openAccount: (userId: string) => void, private openRole: (role: RolePageAccessRole) => void) {
    this.baseRoles = new IndividualPageRoles(port, () => port.state().scope, repaint, false);
  }
  get dirty() { return this.drafts.size > 0 || !!this.pending || this.baseRoles.dirty; }
  get saving() { return !!this.pending && this.port.state().busy || this.baseRoles.saving; }
  private clearFilters() { this.query = ""; this.menu = ""; this.filter = "all"; }
  reset() { this.baseRoles.reset(); this.target = null; this.userId = ""; this.clearFilters(); this.roleExpanded = false; this.drafts.clear(); this.pending = null; }
  startException(role: RolePageAccessRole, screen: AdministrationScreen) {
    const candidates = this.snapshot()?.assignments?.filter(row => row.canCustomize && row.role === role) ?? [];
    this.target = { role, screen };
    this.clearFilters();
    if (!candidates.some(row => row.userId === this.userId)) this.userId = candidates.length === 1 ? candidates[0].userId : "";
    this.repaint();
  }
  focusTarget(panel: HTMLElement) {
    const checkbox = this.target && panel.querySelector<HTMLInputElement>(`[data-rp-person-page="${CSS.escape(this.target.screen.view)}"]`);
    if (checkbox && !checkbox.disabled) checkbox.focus();
    else (panel.querySelector<HTMLElement>("#rp-person:enabled") ?? panel.querySelector<HTMLElement>("#rp-all-people"))?.focus();
  }
  select(userId: string, keepTarget = false) {
    if (userId && !this.snapshot()?.assignments?.some(row => row.userId === userId && row.canCustomize)) return;
    if (!keepTarget) this.target = null;
    if (this.userId !== userId) { this.clearFilters(); this.roleExpanded = false; }
    this.userId = userId;
    this.repaint();
  }
  private info(snapshot: RolePageAccessSnapshot) {
    const person = snapshot.assignments?.find(row => row.canCustomize && row.userId === this.userId);
    const policy = snapshot.roles?.find(row => row.role === person?.role);
    if (!person || !policy) return null;
    const mandatory = new Set(rolePageMandatoryPages(person.role, person.eligiblePages.includes("settings-access")));
    const inherited = inheritedRolePages(person, policy);
    const blocked = new Set(policy.blockedPages.filter(key => !mandatory.has(key)));
    return { person, inherited, mandatory, blocked };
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
    const notice = `<p id="rp-person-notice" class="rp-person-notice" role="status" aria-live="polite">${esc(state.message)}</p>${this.baseRoles.retryButton(true)}`;
    if (!snapshot?.assignments) return `<div class="rp-heading"><h2>개인별 추가 메뉴</h2>${refresh}</div>${notice}${retry}`;

    const active = snapshot.assignments.filter(row => row.canCustomize);
    const selectedPerson = active.find(row => row.userId === this.userId);
    if (this.target?.role && selectedPerson && this.target.role !== selectedPerson.role) this.target.role = null;
    const role = this.target?.role;
    const accounts = active.filter(row => !role || row.role === role).sort((a, b) => a.displayName.localeCompare(b.displayName, "ko") || a.userId.localeCompare(b.userId));
    for (const userId of this.drafts.keys()) if (!active.some(row => row.userId === userId)) this.drafts.delete(userId);
    if (!accounts.some(row => row.userId === this.userId)) this.userId = "";
    const options = accounts.map((row, i) => {
      const duplicate = accounts[i - 1]?.displayName === row.displayName || accounts[i + 1]?.displayName === row.displayName;
      const name = row.displayName && row.displayName !== row.userId ? row.displayName : "이름 미등록";
      const suffix = duplicate || name === "이름 미등록" ? " · 계정 " + row.userId.slice(-8) : "";
      return `<option value="${esc(row.userId)}" ${this.userId === row.userId ? "selected" : ""}>${esc(name)}${duplicate ? " · " + esc(rolePageRoleLabels[row.role]) : ""}${esc(suffix)}</option>`;
    }).join("");
    const prompt = this.target ? `<div class="rp-exception-prompt"><p><strong>${esc(sidebarPageTitle(this.target.screen))}</strong> ${this.userId ? "페이지의 개인 추가 여부를 확인하세요." : "페이지를 추가할 " + (role ? esc(rolePageRoleLabels[role]) + " " : "") + "계정을 선택하세요."}</p>
      ${role ? '<button type="button" id="rp-all-people">다른 역할의 사람 선택</button>' : ""}
      <button type="button" id="rp-end-target">전체 개인 설정 보기</button></div>` : "";
    let content = prompt + `<div class="rp-heading rp-person-context"><div class="rp-person-name"><label for="rp-person">이름</label><select id="rp-person" ${locked || !accounts.length ? "disabled" : ""}><option value="">사람 선택</option>${options}</select></div>${refresh}</div>${notice}${retry}`;
    const info = this.info(snapshot);
    if (!info) return content + (accounts.length ? '<p class="rp-person-empty">이름을 선택하면 역할에서 받은 페이지와 개인에게 추가된 페이지를 확인할 수 있습니다.</p>' :
      `<p class="rp-person-empty">${role ? "이 역할에" : "현재"} 추가 권한을 설정할 수 있는 활성 계정이 없습니다.</p>`);

    const { person, inherited, mandatory, blocked } = info;
    const draft = this.drafts.get(person.userId), stale = !!draft && this.stale(draft, snapshot, person);
    const roleDraft = this.baseRoles.dirtyFor(person.userId);
    const roleForm = person.canAssign ? this.baseRoles.form(person, snapshot, person.displayName, true, locked || !!draft) : "";
    const extra = draft?.pages ?? new Set(person.extraPages);
    const added = [...extra].filter(key => !person.extraPages.includes(key));
    const removed = person.extraPages.filter(key => !extra.has(key));
    if (!draft && this.filter === "changed") this.filter = "all";
    const changeTitles = (keys: readonly string[]) => keys.map(key => {
      const screen = findScreen(key)!;
      return pageMenuLabels(screen, "", navigationCatalog.filter(item => item.policyView === key)).combinedTitle;
    }).join(", ");
    const row = (screen: AdministrationScreen, menu: string, companions: readonly AdministrationScreen[]) => {
      const key = screen.view;
      const { combinedTitle: title, searchText } = pageMenuLabels(screen, menu, companions);
      const searchLabel = esc(searchText);
      if (screen.accessPolicy === "application") {
        return `<div class="rp-person-row" data-rp-person-state="separate" data-rp-page-search="${searchLabel}">
          <div class="rp-person-choice"><span class="rp-person-page-title">${esc(screen.tabs.join(" · "))}<small class="rp-person-link-note">내부직원 접근 기준 적용</small></span>
          <small class="rp-person-state">별도 권한</small></div></div>`;
      }
      const status = blocked.has(key) ? "blocked" : inherited.has(key) ? "role" : extra.has(key) ? "personal" : "available";
      const checked = status === "role" || status === "personal";
      const disabled = status === "blocked" || status === "role" || locked || stale || roleDraft;
      const change = added.includes(key) ? "추가 예정" : removed.includes(key) ? "회수 예정" : "";
      const label = mandatory.has(key) ? "항상 표시" : status === "role" ? "역할 허용" : status === "blocked" ? "역할 차단" : change || (status === "personal" ? "개인 추가" : "추가 가능");
      const marked = this.target?.screen.view === key;
      const overlap = status === "role" && isCommonWorkGroup(screen.menu);
      const classes = ["rp-person-choice", status === "personal" && "rp-extra-selected", status === "blocked" && "rp-person-blocked", overlap && "rp-person-overlap"].filter(Boolean).join(" ");
      const quickSave = marked && (status === "available" || status === "personal")
        ? `<button type="button" id="rp-target-save" ${!draft || locked || stale ? "disabled" : ""}>변경 저장</button>` : "";
      return `<div class="rp-person-row" data-rp-person-state="${status}" data-rp-page-search="${searchLabel}" ${change ? "data-rp-changed" : ""}>
        <label class="${classes}" ${marked ? `data-rp-target-page="${esc(key)}"` : ""}>
          <input type="checkbox" id="rp-person-page-${esc(key)}" data-rp-person-page="${esc(key)}" aria-describedby="rp-person-scope" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}>
          <span class="rp-person-page-title">${esc(title)}${companions.length ? '<small class="rp-person-link-note">함께 적용</small>' : ""}${overlap ? '<small class="rp-overlap-tag">기본·공통</small>' : ""}</span>
          <small class="rp-person-state">${status === "blocked" ? '<b aria-hidden="true">×</b> ' : ""}${label}</small>
        </label>${quickSave}</div>`;
    };
    const filterOptions = [["all", "전체 상태"], ["available", "추가 가능"], ["personal", "개인 추가"], ["role", "역할 허용"], ["blocked", "역할 차단"], ["separate", "별도 권한"], ["changed", "변경 예정"]];
    content += `<section class="rp-person-base" aria-label="기본 역할">
      <p>현재 기본 역할 <strong id="rp-person-current-role">${esc(rolePageRoleLabels[person.role])}</strong></p>
      <div class="rp-person-links">
        <button type="button" id="rp-person-open-role" ${locked ? "disabled" : ""}>역할 페이지 설정</button>
        ${person.accountRevision > 0 ? `<button type="button" id="rp-person-access" ${locked ? "disabled" : ""}>업무 권한 확인</button>` : ""}
      </div>
      ${roleForm ? `<details id="rp-person-role-editor" ${this.roleExpanded || roleDraft ? "open" : ""}>
        <summary>기본 역할 변경</summary>${roleForm}
        ${roleDraft ? "<small>기본 역할을 저장하거나 변경을 취소한 뒤 개인 페이지를 선택하세요.</small>" : draft ? "<small>개인 페이지 변경을 저장하거나 되돌린 뒤 기본 역할을 변경할 수 있습니다.</small>" : ""}
      </details>` : ""}</section>
      <p class="rp-person-help" id="rp-person-scope">이 계정에서 열 메뉴를 선택하세요. 개인정보 등 자료의 조회·수정 권한은 ${person.accountRevision > 0 ? "‘업무 권한 확인’에서 관리합니다." : "별도 업무 권한을 따릅니다."}</p>
      ${person.extrasSource === "legacy_v1" && person.extraPages.length ? `<p class="rp-change">종전 관리자 페이지 중 기본 역할을 넘는 ${person.extraPages.length}개를 개인 추가로 옮겼습니다. 체크를 풀고 저장하면 회수됩니다.</p>` : ""}
      <div class="rp-person-savebar">
        <div class="rp-person-saveinfo"><p id="rp-person-change" role="status" aria-live="polite">${draft
          ? `저장 전 변경 · 추가 ${added.length}개 · 회수 ${removed.length}개` : `저장된 개인 추가 ${person.extraPages.length}개`}</p>
          ${draft && (added.length || removed.length) ? `<dl class="rp-person-changes">
            ${added.length ? `<div><dt>추가</dt><dd>${esc(changeTitles(added))}</dd></div>` : ""}
            ${removed.length ? `<div><dt>회수</dt><dd>${esc(changeTitles(removed))}</dd></div>` : ""}
          </dl>` : ""}
          ${stale ? '<p class="rp-person-stale" role="status">권한이 변경되었습니다. 저장된 설정으로 되돌린 뒤 다시 선택하세요.</p>' : ""}
        </div>
        <div class="rp-actions">${draft ? '<button type="button" id="rp-person-review" aria-controls="rp-person-catalog">변경만 보기</button>' : ""}
        <button type="button" id="rp-person-revert" ${!draft || locked ? "disabled" : ""}>저장된 설정으로 되돌리기</button>
        <button type="button" class="primary" id="rp-person-save" aria-describedby="rp-person-change" ${!draft || locked || stale ? "disabled" : ""}>개인 추가 권한 저장</button></div>
      </div>
      <div class="rp-person-filters">
        <label for="rp-person-menu">상위 메뉴<select id="rp-person-menu" aria-controls="rp-person-catalog"><option value="">전체 메뉴</option>${sidebarOptions(this.menu)}</select></label>
        <label for="rp-person-page-search">페이지 찾기<input type="search" id="rp-person-page-search" value="${esc(this.query)}" placeholder="시간표, 도서관리 등" autocomplete="off" aria-controls="rp-person-catalog"></label>
        <label for="rp-person-state">접근 상태<select id="rp-person-state" aria-controls="rp-person-catalog">${filterOptions.map(([value, name]) => `<option value="${value}" data-rp-label="${name}" ${this.filter === value ? "selected" : ""}>${name}</option>`).join("")}</select></label>
        <button type="button" id="rp-person-clear-filters">검색 초기화</button>
      </div>
      <p class="rp-person-results" id="rp-person-results" role="status"></p>
      <div class="rp-person-catalog" id="rp-person-catalog">${pageMenuSections(row)}</div>
      ${draft ? `<div class="rp-end-save"><button type="button" class="primary" id="rp-person-save-end" aria-describedby="rp-person-change" ${locked || stale ? "disabled" : ""}>개인 추가 권한 저장</button></div>` : ""}`;
    return content;
  }
  bind(panel: HTMLElement) {
    const displayed = this.snapshot(), displayedId = this.userId;
    const assignable = displayed?.assignments?.filter(row => row.canAssign) ?? [];
    this.baseRoles.bindRows(panel, new Map(assignable.map(row => [row.userId, row.accountRevision])), this.drafts.has(displayedId));
    const active = (element: HTMLElement) => panel.isConnected && !panel.hidden && panel.contains(element);
    const roleEditor = panel.querySelector<HTMLDetailsElement>("#rp-person-role-editor");
    if (roleEditor) roleEditor.ontoggle = () => {
      if (active(roleEditor)) this.roleExpanded = roleEditor.open;
    };
    const select = panel.querySelector<HTMLSelectElement>("#rp-person");
    if (select) select.onchange = () => {
      if (!active(select) || select.disabled) return;
      this.select(select.value, true);
      if (this.target && this.userId) this.focusTarget(panel);
    };
    const on = (id: string, action: () => void) => {
      const button = panel.querySelector<HTMLButtonElement>("#" + id);
      if (button) button.onclick = () => { if (active(button) && !button.disabled) action(); };
    };
    const search = panel.querySelector<HTMLInputElement>("#rp-person-page-search");
    const menu = panel.querySelector<HTMLSelectElement>("#rp-person-menu");
    const filter = panel.querySelector<HTMLSelectElement>("#rp-person-state");
    const list = panel.querySelector<HTMLElement>("#rp-person-catalog");
    if (search && menu && filter && list) {
      const update = () => {
        if (!active(search)) return;
        this.query = search.value;
        this.menu = menu.value;
        this.filter = filter.value;
        const terms = pageMenuSearchTerms(this.query);
        const counts = new Map<string, number>();
        const increment = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
        let visible = 0;
        for (const section of Array.from(list.querySelectorAll<HTMLElement>("[data-rp-section]"))) {
          let matches = 0;
          const inMenu = !this.menu || this.menu === section.dataset.rpSection;
          for (const row of Array.from(section.querySelectorAll<HTMLElement>("[data-rp-person-state]"))) {
            const searchable = row.dataset.rpPageSearch?.toLocaleLowerCase("ko") ?? "";
            const inScope = inMenu && terms.every(term => searchable.includes(term));
            const changed = row.hasAttribute("data-rp-changed");
            if (inScope) {
              increment("all");
              increment(row.dataset.rpPersonState!);
              if (changed) increment("changed");
            }
            row.hidden = !inScope || (this.filter === "changed" ? !changed : this.filter !== "all" && this.filter !== row.dataset.rpPersonState);
            if (!row.hidden) matches++;
          }
          const count = section.querySelector<HTMLElement>("[data-rp-section-count]");
          if (count) count.textContent = matches + "개";
          section.hidden = matches === 0;
          visible += matches;
        }
        list.querySelectorAll<HTMLElement>("[data-rp-menu-area]").forEach(area => {
          area.hidden = !area.querySelector("[data-rp-section]:not([hidden])");
        });
        for (const option of Array.from(filter.options)) {
          option.textContent = `${option.dataset.rpLabel} (${counts.get(option.value) ?? 0})`;
        }
        const note = panel.querySelector<HTMLElement>("#rp-person-results");
        if (note) note.textContent = visible ? `페이지 ${visible}개` : "조건에 맞는 페이지가 없습니다.";
        const clear = panel.querySelector<HTMLButtonElement>("#rp-person-clear-filters");
        if (clear) clear.disabled = !this.query && !this.menu && this.filter === "all";
      };
      search.oninput = update;
      menu.onchange = update;
      filter.onchange = update;
      const showAllMenus = (state: string) => { search.value = ""; menu.value = ""; filter.value = state; update(); };
      on("rp-person-review", () => { showAllMenus("changed"); filter.focus(); });
      on("rp-person-clear-filters", () => { showAllMenus("all"); search.focus(); });
      update();
    }
    on("rp-all-people", () => {
      if (this.target) this.target.role = null;
      this.repaint();
      panel.querySelector<HTMLElement>("#rp-person")?.focus();
    });
    on("rp-end-target", () => { this.target = null; this.repaint(); panel.querySelector<HTMLElement>("#rp-person")?.focus(); });
    on("rp-person-refresh", () => { void this.port.refresh(); });
    on("rp-person-open-role", () => {
      const snap = this.snapshot();
      if (!snap || snap.actorId !== displayed?.actorId || snap.projectId !== displayed.projectId || this.userId !== displayedId) return;
      const person = snap.assignments?.find(row => row.canCustomize && row.userId === displayedId);
      if (person) this.openRole(person.role);
    });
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
      if (!info || this.baseRoles.dirtyFor(this.userId) || draft && this.stale(draft, snap, info.person)) return null;
      return { ...info, snap, draft };
    };
    for (const box of Array.from(panel.querySelectorAll<HTMLInputElement>("[data-rp-person-page]"))) {
      const key = box.dataset.rpPersonPage!;
      box.onchange = () => {
        if (!active(box) || box.disabled) return;
        const data = editable();
        if (!data || data.blocked.has(key) || data.inherited.has(key) || !catalog.some(screen => screen.view === key)) { this.repaint(); return; }
        const visibleBoxes = Array.from(panel.querySelectorAll<HTMLInputElement>("[data-rp-person-state]:not([hidden]) input[data-rp-person-page]:enabled"));
        const index = visibleBoxes.indexOf(box);
        const neighbor = visibleBoxes[index + 1] ?? visibleBoxes[index - 1];
        const restoreFocus = document.activeElement === box && this.filter !== "all";
        const pages = new Set(data.draft?.pages ?? data.person.extraPages);
        if (box.checked) pages.add(key); else pages.delete(key);
        if (pages.size === data.person.extraPages.length && data.person.extraPages.every(page => pages.has(page))) this.drafts.delete(this.userId);
        else this.drafts.set(this.userId, { pages, revision: data.snap.revision, accountRevision: data.person.accountRevision, operatorVersion: data.person.operatorVersion });
        this.repaint();
        if (restoreFocus && !panel.querySelector(`#${CSS.escape(box.id)}`)?.closest("[data-rp-person-state]:not([hidden])")) {
          (neighbor && panel.querySelector<HTMLElement>("#" + CSS.escape(neighbor.id)) || panel.querySelector<HTMLElement>("#rp-person-state"))?.focus({ preventScroll: true });
        }
      };
    }
    const save = () => {
      const data = editable();
      if (!data?.draft || this.pending || [...data.draft.pages].some(key => data.blocked.has(key) || data.inherited.has(key))) return;
      const request = { id: crypto.randomUUID(), userId: this.userId };
      this.pending = request;
      const result = this.port.save({ type: "savePersonPages", userId: this.userId, extraPages: [...data.draft.pages].sort(),
        expectedRevision: data.draft.revision, expectedAccountRevision: data.draft.accountRevision,
        ...(data.draft.operatorVersion ? { expectedOperatorVersion: data.draft.operatorVersion } : {}) }, request.id);
      void this.settled(request, result);
    };
    on("rp-person-save", save);
    on("rp-person-save-end", save);
    on("rp-target-save", save);
  }
  private async settled(request: { id: string; userId: string }, result: Promise<boolean>) {
    const ok = await result;
    if (this.pending !== request) return;
    if (ok) this.drafts.delete(request.userId);
    if (this.port.state().mutationOutcome !== "uncertain") this.pending = null;
    this.repaint();
  }
}
