import { catalog, isCommonWorkGroup, type AdministrationScreen } from "./administration-catalog";
import { rolePageMandatoryPages } from "./role-page-access-model";
import { rolePageRoleLabels, rolePageRoles, type RolePageAccessPort, type RolePageAccessRole, type RolePageAccessSnapshot } from "./role-page-access-types";
import { PersonalPageAccess } from "./personal-page-access";
import { escapePageText as esc, pageMenuLabels, pageMenuSearchTerms, pageMenuSections } from "./role-page-groups";
import "./account-access-workspace.css";
import "./role-page-catalog.css";

type Tab = "people" | "pages" | "personal";
type Policy = string[] | null;
type Draft = { value: Policy; exceptions: string[]; blocked: string[]; revision: number };
const modes = [
  { value: "all", label: "모두 허용" },
  { value: "limited", label: "담당자 허용" },
  { value: "individual", label: "개별 지정" },
  { value: "blocked", label: "차단" },
] as const;
type PageMode = typeof modes[number]["value"];

const samePolicy = (a: Policy, b: Policy) => a === null || b === null ? a === b : a.length === b.length && a.every(x => b.includes(x));
const copyPolicy = (value: Policy): Policy => value === null ? null : [...value];
const tabNames: Record<Tab, string> = { people: "사람별 권한 배분", pages: "권한별 페이지 설정", personal: "개인별 페이지 접근 권한 추가" };
const tabDescriptions: Record<Tab, string> = {
  people: "계정의 기본 역할과 업무 자료의 조회·등록·수정·삭제 범위를 설정합니다.",
  pages: "같은 역할을 가진 사람의 메뉴 접근 기준을 설정합니다.",
  personal: "한 사람에게 필요한 메뉴를 추가합니다. 자료 조회·수정·승인은 업무 권한을 따릅니다.",
};
const tabs: Tab[] = ["people", "pages", "personal"];

/** Keep account edits mounted while switching between the three permission workflows. */
export class RolePageAccessWorkspace {
  private host: HTMLElement | null = null;
  private projectId = "";
  private scopeKey = "";
  private tab: Tab = "people";
  private search = "";
  private role: RolePageAccessRole = "education";
  private drafts = new Map<RolePageAccessRole, Draft>();
  private pending: { id: string; role: RolePageAccessRole } | null = null;
  private message = "";

  private readonly personal: PersonalPageAccess;
  constructor(private readonly port: RolePageAccessPort) {
    this.personal = new PersonalPageAccess(port, () => this.snapshot(), () => this.paint(), userId => {
      this.activate("people");
      const target = this.host?.querySelector<HTMLElement>(`[data-aa-edit="${CSS.escape(userId)}"]`) ?? this.host?.querySelector<HTMLElement>("#aa-tab-people");
      target?.focus();
    }, role => {
      this.role = role; this.search = ""; this.message = "";
      this.activate("pages");
      this.host?.querySelector<HTMLElement>("#rp-role")?.focus();
    });
    this.scopeKey = this.scope();
    port.subscribe(() => {
      const state = port.state(), next = this.scope();
      if (this.scopeKey !== next || state.phase === "denied" || state.phase === "disconnected" || state.snapshot && !state.snapshot.canManage) {
        this.reset();
        this.scopeKey = next;
      }
      this.paint();
    });
  }
  get mounted() { return !!this.host?.isConnected; }
  get hasPendingWork() { return !!this.pending || this.drafts.size > 0 || this.personal.dirty; }
  clearPrivate() { this.reset(); this.scopeKey = ""; this.projectId = ""; this.paint(); }
  leave() {
    if (this.pending && this.port.state().busy || this.personal.saving) return false;
    this.host = null; this.tab = "people";
    return true;
  }
  private scope() {
    const s = this.port.state().scope;
    return s ? s.userId + ":" + s.projectId : "";
  }
  private reset() {
    this.personal.reset();
    this.role = "education"; this.tab = "people"; this.pending = null; this.drafts.clear(); this.search = ""; this.message = "";
  }
  private useProject(projectId: string) {
    if (this.projectId !== projectId) { this.reset(); this.projectId = projectId; }
  }
  private snapshot(): RolePageAccessSnapshot | null {
    const state = this.port.state(), snap = state.snapshot, scope = state.scope;
    return state.phase === "ready" && snap?.canManage && snap.roles && scope?.projectId === this.projectId &&
      snap.actorId === scope.userId && snap.projectId === this.projectId ? snap : null;
  }
  view(projectId: string, peopleMarkup: string) {
    this.useProject(projectId);
    const url = new URL(window.location.href);
    if (url.searchParams.get("view") === "settings-access") {
      this.tab = tabs.find(tab => tab === url.searchParams.get("permissionTab")) ?? "people";
    }
    const controls = tabs.map(tab => `<button type="button" role="tab" id="aa-tab-${tab}" aria-controls="aa-panel-${tab}" aria-selected="${this.tab === tab}" tabindex="${this.tab === tab ? 0 : -1}">${tabNames[tab]}</button>`).join("");
    return `<section id="role-page-access-workspace" aria-labelledby="access-settings-title"><h1 id="access-settings-title">사용자·권한</h1><div class="rp-tabs" role="tablist" aria-label="권한 관리 방식">${controls}</div>
      <p id="rp-tab-purpose" class="rp-tab-purpose">${tabDescriptions[this.tab]}</p>
      <section id="aa-panel-people" role="tabpanel" aria-labelledby="aa-tab-people" aria-describedby="rp-tab-purpose" ${this.tab !== "people" ? "hidden" : ""}>${peopleMarkup}</section>
      ${tabs.filter(tab => tab !== "people").map(tab => `<section class="account-access-workspace rp-editor" id="aa-panel-${tab}" role="tabpanel" aria-labelledby="aa-tab-${tab}" aria-describedby="rp-tab-purpose" ${this.tab !== tab ? "hidden" : ""}></section>`).join("")}</section>`;
  }
  mount(host: HTMLElement, projectId: string) {
    this.useProject(projectId); this.host = host;
    for (const tab of tabs) {
      const button = host.querySelector<HTMLButtonElement>("#aa-tab-" + tab);
      if (!button) continue;
      button.onclick = () => this.activate(tab);
      button.onkeydown = e => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const step = e.key === "ArrowLeft" ? -1 : 1;
        const next = e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[tabs.length - 1] : tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
        this.activate(next); host.querySelector<HTMLElement>("#aa-tab-" + next)?.focus();
      };
    }
    const people = host.querySelector<HTMLElement>("#aa-panel-people");
    if (people) people.onclick = event => {
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("[data-aa-person-pages]") : null;
      if (!button || !host.isConnected || people.hidden || !people.contains(button) || button.disabled) return;
      const id = button.dataset.aaPersonPages!;
      if (!this.snapshot()?.assignments?.some(row => row.userId === id && row.canCustomize)) return;
      this.personal.select(id);
      this.activate("personal");
      host.querySelector<HTMLElement>("#rp-person")?.focus({ preventScroll: true });
    };
    this.paint();
  }
  private activate(tab: Tab) {
    if (this.tab === tab) return;
    this.tab = tab;
    const url = new URL(window.location.href);
    if (url.searchParams.get("view") === "settings-access") {
      if (tab !== "people") url.searchParams.set("permissionTab", tab); else url.searchParams.delete("permissionTab");
      history.replaceState(history.state, "", url);
    }
    this.paint();
  }
  private paint() {
    if (!this.mounted) return;
    const purpose = this.host!.querySelector("#rp-tab-purpose");
    if (purpose) purpose.textContent = tabDescriptions[this.tab];
    for (const tab of tabs) {
      const button = this.host!.querySelector<HTMLElement>("#aa-tab-" + tab);
      const panel = this.host!.querySelector<HTMLElement>("#aa-panel-" + tab);
      button?.setAttribute("aria-selected", String(tab === this.tab));
      if (button) button.tabIndex = tab === this.tab ? 0 : -1;
      if (panel) panel.hidden = tab !== this.tab;
    }
    for (const tab of ["pages", "personal"] as const) {
      const panel = this.host!.querySelector<HTMLElement>("#aa-panel-" + tab);
      if (!panel) continue;
      const active = document.activeElement;
      const id = active instanceof HTMLElement && panel.contains(active) ? active.id : "";
      if (this.tab !== tab) { panel.replaceChildren(); continue; }
      panel.innerHTML = tab === "pages" ? this.editor() : this.personal.render();
      if (tab === "pages") this.bindEditor(panel); else this.personal.bind(panel);
      if (id) {
        const target = panel.querySelector<HTMLElement>("#" + CSS.escape(id));
        if (target && !target.matches(":disabled")) target.focus({ preventScroll: true });
      }
    }
  }
  private editor() {
    const state = this.port.state(), snap = this.snapshot();
    const locked = state.busy || state.mutationOutcome === "uncertain";
    const reload = `<button type="button" id="rp-refresh" ${state.busy ? "disabled" : ""}>다시 조회</button>`;
    const retry = this.pending && state.mutationOutcome === "uncertain" && state.pendingRequestId === this.pending.id
      ? '<button type="button" id="rp-retry">같은 요청으로 결과 확인</button>' : "";
    const notice = `<p id="rp-notice" role="status" aria-live="polite">${esc(!snap || locked ? state.message : this.message || state.message)}</p>`;
    if (!snap || !snap.roles) {
      return `<div class="rp-heading"><h2>권한별 페이지 설정</h2>${reload}</div>${notice}${retry}<p>이 기관의 페이지 권한 설정을 조회하면 편집할 수 있습니다.</p>`;
    }
    const stored = snap.roles.find(row => row.role === this.role);
    if (!stored) return notice + reload;
    const draft = this.drafts.get(this.role);
    const policy = draft ? draft.value : stored.allowedPages;
    const exceptions = new Set(draft?.exceptions ?? stored.roleExceptionPages);
    const blocked = new Set(draft?.blocked ?? stored.blockedPages);
    const fixed = new Set(rolePageMandatoryPages(this.role, false));
    const stale = !!draft && draft.revision !== snap.revision;
    const selected = new Set(policy ?? stored.defaultPages);
    const roleName = rolePageRoleLabels[this.role];
    const options = rolePageRoles.map(role => `<option value="${role}" ${role === this.role ? "selected" : ""}>${esc(rolePageRoleLabels[role])}</option>`).join("");
    const savedPages = new Set([...stored.defaultPages, ...(stored.allowedPages ?? [])]);
    const row = (screen: AdministrationScreen, menu: string, companions: readonly AdministrationScreen[]) => {
      const key = screen.view;
      const { title, combinedTitle, searchText } = pageMenuLabels(screen, menu, companions);
      if (screen.accessPolicy === "application") {
        return `<div class="rp-policy-row" data-rp-row="${esc(key)}" data-rp-search-text="${esc(searchText)}">
          <div class="rp-page-name"><strong>${esc(screen.tabs.join(" · "))}</strong><small class="rp-page-help">승인된 내부직원의 업무 범위에 따라 열립니다.</small></div>
          <span class="rp-fixed-setting">별도 권한</span></div>`;
      }
      const overlap = savedPages.has(key) && isCommonWorkGroup(screen.menu);
      const mode: PageMode = blocked.has(key) ? "blocked" : exceptions.has(key) ? "all" : selected.has(key) ? "limited" : "individual";
      const meta = overlap ? '<span class="rp-overlap-tag">기본 · 공통</span>' : "";
      const shortcut = !fixed.has(key) && mode === "individual" ? `<button type="button" class="rp-person-shortcut" data-rp-customize-page="${esc(key)}" aria-label="${esc(title)} 개인 추가 권한 설정" ${locked || stale || stored.blockedPages.includes(key) ? "disabled" : ""}>대상 선택</button>` : "";
      const recovery = this.role === "operator" && key === "settings-access" ? '<small class="rp-recovery-note">기관 권한 관리자는 항상 열 수 있습니다.</small>' : "";
      const inventory = key === "operations-inventory";
      const inventoryHelp = inventory ? '<small id="rp-inventory-help" class="rp-page-help">물품관리와 도서관리에 같은 메뉴 권한을 적용합니다. 재고 원장을 열려면 메뉴 허용과 사람별 물품관리 조회 권한이 필요합니다. 입고·수정에는 수정·등록 권한도 필요합니다.</small>' : "";
      const view = esc(key);
      const controls = fixed.has(key) ? `<span data-rp-fixed="${view}" class="rp-fixed-setting">항상 허용</span>` :
        `<div class="rp-mode-options" role="radiogroup" aria-labelledby="rp-name-${view}"${inventory ? ' aria-describedby="rp-inventory-help"' : ""}>${modes.map(({ value, label }) => {
          const id = `rp-mode-${view}-${value}`;
          return `<label class="rp-mode-option"><input type="radio" id="${id}" name="rp-mode-${view}" data-rp-page="${view}" value="${value}" aria-label="${esc(title)} ${label}" ${mode === value ? "checked" : ""} ${locked || stale ? "disabled" : ""}><span>${value === "blocked" ? '<b aria-hidden="true">×</b> ' : ""}${label}</span></label>`;
        }).join("")}</div>`;
      return `<div class="rp-policy-row" data-rp-row="${view}" data-rp-overlap="${overlap}" data-rp-search-text="${esc(searchText)}">
        <div class="rp-page-name"><div><strong id="rp-name-${view}">${esc(combinedTitle)}</strong>${meta}${shortcut}</div>${recovery}${inventoryHelp}</div>${controls}</div>`;
    };
    const changeStatus = stale ? "다른 관리자가 설정을 변경했습니다. 저장된 설정을 다시 불러온 뒤 선택하세요." :
      draft ? "저장할 변경 사항이 있습니다." : "";
    return `<div class="rp-heading rp-policy-filters"><label for="rp-role">설정할 역할<select id="rp-role" ${locked ? "disabled" : ""}>${options}</select></label>
      <label for="rp-policy-search">페이지 찾기<input type="search" id="rp-policy-search" value="${esc(this.search)}" placeholder="메뉴 또는 페이지 이름" autocomplete="off" aria-controls="rp-policy-catalog"></label>${reload}</div>
      <dl class="rp-mode-guide">
        <div><dt>모두 허용</dt><dd>${esc(roleName)} 모두 열 수 있습니다.</dd></div>
        <div><dt>담당자 허용</dt><dd>관련 업무 권한이 있으면 열 수 있습니다.</dd></div>
        <div><dt>개별 지정</dt><dd>개인 설정에서 허용한 사람만 엽니다.</dd></div>
        <div class="rp-guide-block"><dt><b aria-hidden="true">×</b> 차단</dt><dd>개인에게 허용해도 열 수 없습니다.</dd></div>
      </dl>
      <p class="rp-record-note">자료 조회·수정·승인은 각 업무 권한을 따릅니다.</p>${notice}
      <div class="rp-policy-toolbar">
        <div class="rp-actions"><button id="rp-save" type="button" class="primary" ${!draft || stale || locked ? "disabled" : ""}>역할별 페이지 설정 저장</button>
        <button id="rp-revert" type="button" ${!draft || locked ? "disabled" : ""}>변경 취소</button>${retry}</div>
        <div class="rp-actions rp-policy-bulk"><button id="rp-clear" type="button" ${policy?.length === 0 || stale || locked ? "disabled" : ""}>역할 허용 모두 해제</button>
        <button id="rp-default" type="button" ${policy === null && !blocked.size || stale || locked ? "disabled" : ""}>차단 포함 기본값 복원</button></div>
      </div>
      <p class="rp-change" role="status">${changeStatus}</p>
      <div id="rp-policy-catalog">${pageMenuSections(row)}</div>
      <p data-rp-search-empty role="status" hidden>조건에 맞는 페이지가 없습니다.</p>
      ${draft ? `<div class="rp-end-save"><button id="rp-save-end" type="button" class="primary" ${stale || locked ? "disabled" : ""}>역할별 페이지 설정 저장</button></div>` : ""}`;
  }
  private bindEditor(panel: HTMLElement) {
    const active = (element: Element) => this.mounted && this.host!.contains(panel) && !panel.hidden && panel.contains(element) && this.projectId === this.port.state().scope?.projectId;
    const select = panel.querySelector<HTMLSelectElement>("#rp-role");
    if (select) select.onchange = () => {
      if (!active(select) || !rolePageRoles.includes(select.value as RolePageAccessRole)) return;
      this.role = select.value as RolePageAccessRole; this.message = ""; this.search = ""; this.paint();
    };
    const on = (id: string, fn: () => void) => {
      const el = panel.querySelector<HTMLButtonElement>("#" + id);
      if (el) el.onclick = () => { if (active(el) && !el.disabled) fn(); };
    };
    on("rp-refresh", () => { this.message = ""; void this.port.refresh(); });
    on("rp-revert", () => { this.drafts.delete(this.role); this.message = ""; this.paint(); });
    on("rp-default", () => this.edit(null, [], []));
    on("rp-clear", () => { const stored = this.snapshot()?.roles?.find(x => x.role === this.role);
      if (stored) this.edit([], [], this.drafts.get(this.role)?.blocked ?? stored.blockedPages);
    });
    const search = panel.querySelector<HTMLInputElement>("#rp-policy-search");
    const filter = () => {
      const terms = pageMenuSearchTerms(this.search);
      let total = 0;
      panel.querySelectorAll<HTMLElement>("[data-rp-section]").forEach(section => {
        let matches = 0;
        section.querySelectorAll<HTMLElement>("[data-rp-search-text]").forEach(row => {
          const searchable = (row.dataset.rpSearchText ?? "").toLocaleLowerCase("ko");
          row.hidden = !terms.every(term => searchable.includes(term));
          if (!row.hidden) matches++;
        });
        section.hidden = matches === 0;
        const count = section.querySelector("[data-rp-section-count]");
        if (count) count.textContent = matches + "개";
        total += matches;
      });
      panel.querySelectorAll<HTMLElement>("[data-rp-menu-area]").forEach(area => {
        area.hidden = !area.querySelector("[data-rp-section]:not([hidden])");
      });
      const empty = panel.querySelector<HTMLElement>("[data-rp-search-empty]");
      if (empty) empty.hidden = total > 0;
    };
    if (search) { search.oninput = () => { this.search = search.value; filter(); }; filter(); }
    on("rp-save", () => void this.save(false));
    on("rp-save-end", () => void this.save(false));
    on("rp-retry", () => void this.save(true));
    const displayed = this.snapshot();
    for (const button of Array.from(panel.querySelectorAll<HTMLButtonElement>("[data-rp-customize-page]"))) {
      button.onclick = () => {
        const snap = this.snapshot(), screen = catalog.find(item => item.view === button.dataset.rpCustomizePage);
        if (!active(button) || button.disabled || !snap || snap.revision !== displayed?.revision || !screen) return;
        this.personal.startException(this.role, screen);
        this.activate("personal");
        const personal = this.host?.querySelector<HTMLElement>("#aa-panel-personal");
        if (personal) this.personal.focusTarget(personal);
      };
    }
    panel.querySelectorAll<HTMLInputElement>("[data-rp-page]").forEach(input => {
      input.onchange = () => {
        const snap = this.snapshot(), current = snap?.roles?.find(rule => rule.role === this.role);
        const key = input.dataset.rpPage!, mode = input.value;
        if (!input.checked || !active(input) || !snap || !current || snap.revision !== displayed?.revision || input.disabled ||
          rolePageMandatoryPages(this.role, false).includes(key) || !modes.some(option => option.value === mode)) return;
        const prior = this.drafts.get(this.role);
        const choices = new Set((prior ? prior.value : current.allowedPages) ?? current.defaultPages);
        const exceptions = new Set(prior?.exceptions ?? current.roleExceptionPages);
        const blocked = new Set(prior?.blocked ?? current.blockedPages);
        choices.delete(key); exceptions.delete(key); blocked.delete(key);
        if (mode === "all" || mode === "limited") choices.add(key);
        if (mode === "all") exceptions.add(key);
        if (mode === "blocked") blocked.add(key);
        const next = [...choices].sort();
        const restoreNull = current.allowedPages === null && !exceptions.size && !blocked.size && samePolicy(next, current.defaultPages);
        this.edit(restoreNull ? null : next, [...exceptions].sort(), [...blocked].sort());
      };
    });
  }
  private edit(value: Policy, exceptions: string[], blocked: string[]) {
    const snap = this.snapshot(), current = snap?.roles?.find(row => row.role === this.role), state = this.port.state();
    if (!snap || !current || state.busy || state.mutationOutcome === "uncertain") return;
    const draft = this.drafts.get(this.role);
    if (draft && draft.revision !== snap.revision) return;
    if (samePolicy(current.allowedPages, value) && samePolicy(current.roleExceptionPages, exceptions) && samePolicy(current.blockedPages, blocked)) this.drafts.delete(this.role);
    else this.drafts.set(this.role, { value, exceptions, blocked, revision: snap.revision });
    this.message = ""; this.paint();
  }
  private async save(retry: boolean) {
    const scope = this.scope(), state = this.port.state(), pending = this.pending;
    if (state.busy || !this.mounted) return;
    let ok: boolean;
    if (retry) {
      if (!pending || pending.id !== state.pendingRequestId) return;
      ok = await this.port.retry();
    } else {
      const draft = this.drafts.get(this.role), snap = this.snapshot();
      if (!draft || !snap || draft.revision !== snap.revision || state.mutationOutcome === "uncertain") return;
      this.pending = { id: crypto.randomUUID(), role: this.role };
      ok = await this.port.save({ type: "saveRolePages", role: this.role, allowedPages: copyPolicy(draft.value), roleExceptionPages: [...draft.exceptions], blockedPages: [...draft.blocked], expectedRevision: draft.revision }, this.pending.id);
    }
    if (this.scope() !== scope || !this.pending) return;
    if (ok) { this.drafts.delete(this.pending.role); this.message = this.port.state().message; }
    if (this.port.state().mutationOutcome !== "uncertain") this.pending = null;
    this.paint();
  }
}
