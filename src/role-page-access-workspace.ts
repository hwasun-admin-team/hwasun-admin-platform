import { catalog, type AdministrationScreen } from "./administration-catalog";
import { rolePageAvailability, rolePageRequirement, type PageAvailability } from "./role-page-presentation";
import { rolePageMandatoryPages } from "./role-page-access-model";
import { rolePageRoleLabels, rolePageRoles, type RolePageAccessPort, type RolePageAccessRole, type RolePageAccessSnapshot } from "./role-page-access-types";
import { PersonalPageAccess } from "./personal-page-access";
import { commonWorkSection, pageGroups, escapePageText as esc } from "./role-page-groups";
import "./account-access-workspace.css";

type Tab = "people" | "pages" | "personal";
type Policy = string[] | null;
type Draft = { value: Policy; revision: number };

const samePolicy = (a: Policy, b: Policy) => a === null || b === null ? a === b : a.length === b.length && a.every(x => b.includes(x));
const copyPolicy = (value: Policy): Policy => value === null ? null : [...value];
const tabNames: Record<Tab, string> = { people: "사람별 권한 배분", pages: "권한별 페이지 설정", personal: "개인별 추가 권한" };
const tabs: Tab[] = ["people", "pages", "personal"];

/** Keep account edits mounted while switching between the three permission workflows. */
export class RolePageAccessWorkspace {
  private host: HTMLElement | null = null;
  private projectId = "";
  private scopeKey = "";
  private tab: Tab = "people";
  private expanded = new Set<PageAvailability>();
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
    this.role = "education"; this.tab = "people"; this.pending = null; this.drafts.clear(); this.expanded.clear(); this.message = "";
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
    return `<section id="role-page-access-workspace" aria-label="사용자·권한"><h1>사용자·권한</h1><div class="rp-tabs" role="tablist" aria-label="권한 관리 방식">${controls}</div>
      <section id="aa-panel-people" role="tabpanel" aria-labelledby="aa-tab-people" ${this.tab !== "people" ? "hidden" : ""}>${peopleMarkup}</section>
      ${tabs.filter(tab => tab !== "people").map(tab => `<section class="account-access-workspace rp-editor" id="aa-panel-${tab}" role="tabpanel" aria-labelledby="aa-tab-${tab}" ${this.tab !== tab ? "hidden" : ""}></section>`).join("")}</section>`;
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
    const fixed = new Set(rolePageMandatoryPages(this.role, false));
    const stale = !!draft && draft.revision !== snap.revision;
    const selected = new Set(policy ?? stored.defaultPages);
    const options = rolePageRoles.map(role => `<option value="${role}" ${role === this.role ? "selected" : ""}>${esc(rolePageRoleLabels[role])}</option>`).join("");
    const row = (screen: AdministrationScreen) => {
      const availability = rolePageAvailability(this.role, screen);
      const required = fixed.has(screen.view), possible = availability !== "unavailable";
      const note = rolePageRequirement(this.role, screen);
      const checkbox = `<label><input id="rp-page-${esc(screen.view)}" type="checkbox" data-rp-page="${esc(screen.view)}" ${required || possible && selected.has(screen.view) ? "checked" : ""} ${required || !possible || locked || stale ? "disabled" : ""}><span>${esc(screen.title)}${note ? `<small>${note}</small>` : ""}</span></label>`;
      if (possible) return checkbox;
      return `<div class="rp-exception-row">${checkbox}<button type="button" data-rp-customize-page="${esc(screen.view)}" aria-label="${esc(screen.title)} 개인 추가 권한 설정" ${locked ? "disabled" : ""}>개인 추가</button></div>`;
    };
    const groupRows = (availability: PageAvailability) => pageGroups(false, screen => rolePageAvailability(this.role, screen) === availability ? row(screen) : "");
    const common = commonWorkSection(pageGroups(true, row));
    const rows = groupRows("standard");
    const more = (["conditional", "unavailable"] as const).map(section => {
      const blocks = groupRows(section);
      if (!blocks) return "";
      const label = section === "conditional" ? "별도 업무 권한이 필요한 페이지" : "기본 역할에서 제외된 페이지 · 개인 추가 가능";
      return `<details class="rp-more" data-rp-section="${section}" ${this.expanded.has(section) ? "open" : ""}><summary>${label}</summary><div class="rp-groups">${blocks}</div></details>`;
    }).join("");
    const changeStatus = stale ? "다른 관리자가 설정을 변경했습니다. 저장된 설정을 다시 불러온 뒤 선택하세요." :
      draft ? "저장할 변경 사항이 있습니다." : policy === null ? "이 역할의 기본 페이지가 적용되어 있습니다." : "선택한 페이지 설정을 사용합니다.";
    return `<div class="rp-heading"><label for="rp-role">설정할 역할<select id="rp-role" ${locked ? "disabled" : ""}>${options}</select></label>${reload}</div>
      <p>이 역할을 가진 사람에게 기본으로 보일 페이지를 선택하세요. 기본 역할에서 제외된 페이지는 사람을 선택해 개별 추가할 수 있습니다.</p>${notice}
      <div class="rp-actions"><button id="rp-save" type="button" class="primary" ${!draft || stale || locked ? "disabled" : ""}>페이지 설정 저장</button>
      <button id="rp-revert" type="button" ${!draft || locked ? "disabled" : ""}>저장된 설정으로 되돌리기</button>
      <button id="rp-clear" type="button" ${policy?.length === 0 || stale || locked ? "disabled" : ""}>선택 모두 해제</button>
      <button id="rp-default" type="button" ${policy === null || stale || locked ? "disabled" : ""}>기본 업무 범위 사용</button>${retry}</div>
      <p class="rp-change" role="status">${changeStatus}</p>${common}<h3>역할의 기본 업무 페이지</h3><div class="rp-groups">${rows}</div>${more}`;
  }
  private bindEditor(panel: HTMLElement) {
    const active = (element: Element) => this.mounted && this.host!.contains(panel) && !panel.hidden && panel.contains(element) && this.projectId === this.port.state().scope?.projectId;
    const select = panel.querySelector<HTMLSelectElement>("#rp-role");
    if (select) select.onchange = () => {
      if (!active(select) || !rolePageRoles.includes(select.value as RolePageAccessRole)) return;
      this.role = select.value as RolePageAccessRole; this.message = ""; this.expanded.clear(); this.paint();
    };
    const on = (id: string, fn: () => void) => {
      const el = panel.querySelector<HTMLButtonElement>("#" + id);
      if (el) el.onclick = () => { if (active(el) && !el.disabled) fn(); };
    };
    on("rp-refresh", () => { this.message = ""; void this.port.refresh(); });
    on("rp-revert", () => { this.drafts.delete(this.role); this.message = ""; this.paint(); });
    on("rp-default", () => this.edit(null));
    on("rp-clear", () => this.edit([]));
    panel.querySelectorAll<HTMLDetailsElement>("[data-rp-section]").forEach(details => {
      details.ontoggle = () => {
        if (!active(details)) return;
        const section = details.dataset.rpSection as PageAvailability;
        if (details.open) this.expanded.add(section); else this.expanded.delete(section);
      };
    });
    on("rp-save", () => void this.save(false));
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
    for (const box of Array.from(panel.querySelectorAll<HTMLInputElement>("[data-rp-page]"))) {
      box.onchange = () => {
        const snap = this.snapshot(), key = box.dataset.rpPage!;
        if (!active(box) || !snap || snap.revision !== displayed?.revision || box.disabled || rolePageMandatoryPages(this.role, false).includes(key)) { this.paint(); return; }
        const current = snap.roles!.find(x => x.role === this.role)!;
        const prior = this.drafts.get(this.role);
        const choices = new Set((prior ? prior.value : current.allowedPages) ?? current.defaultPages);
        if (box.checked) choices.add(key); else choices.delete(key);
        const next = [...choices].sort();
        this.edit(current.allowedPages === null && samePolicy(next, current.defaultPages) ? null : next);
      };
    }
  }
  private edit(value: Policy) {
    const snap = this.snapshot(), current = snap?.roles?.find(row => row.role === this.role), state = this.port.state();
    if (!snap || !current || state.busy || state.mutationOutcome === "uncertain") return;
    const draft = this.drafts.get(this.role);
    if (draft && draft.revision !== snap.revision) return;
    if (samePolicy(current.allowedPages, value)) this.drafts.delete(this.role);
    else this.drafts.set(this.role, { value, revision: snap.revision });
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
      ok = await this.port.save({ type: "saveRolePages", role: this.role, allowedPages: copyPolicy(draft.value), expectedRevision: draft.revision }, this.pending.id);
    }
    if (this.scope() !== scope || !this.pending) return;
    if (ok) { this.drafts.delete(this.pending.role); this.message = this.port.state().message; }
    if (this.port.state().mutationOutcome !== "uncertain") this.pending = null;
    this.paint();
  }
}
