import type { SupabaseClient } from "@supabase/supabase-js";
import { accessUUID } from "./account-access-model";
import { AccountAccessError, VerifiedAccessRPC } from "./account-access-repository";
import { catalog, groups, navigationCatalog } from "./administration-catalog";
import { escapePageText as esc, pageMenuLabels, pageMenuSearchTerms } from "./role-page-groups";
import type { RolePageAccessPort } from "./role-page-access-types";
import "./page-request-workspace.css";

const labels = new Map(catalog.map(screen => [
  screen.view, pageMenuLabels(screen, "", navigationCatalog.filter(item => item.policyView === screen.view)).combinedTitle,
]));
const states = { pending: "검토 대기", approved: "승인", rejected: "반려", cancelled: "요청 취소" };
const decisions = { approve: "approved", reject: "rejected", cancel: "cancelled" } as const;
const filters = { all: "전체", pending: "검토 대기", done: "처리 완료" };
type ReviewFilter = keyof typeof filters;
type Decision = keyof typeof decisions;
type Action = "read" | "review" | "request" | Decision;
type Item = {
  id: string; userId: string; name: string; page: string; status: keyof typeof states; createdAt: string; decidedAt: string | null;
};
type Snapshot = { actorId: string; projectId: string; admin: boolean; choices: string[]; items: Item[] };

function validDate(value: unknown) { return typeof value === "string" && Number.isFinite(Date.parse(value)); }
function checkResponse(raw: unknown, actor: string, project: string, admin: boolean): Snapshot {
  const data = raw as Snapshot;
  if (!data || data.actorId !== actor || data.projectId !== project || data.admin !== admin ||
    !Array.isArray(data.choices) || data.choices.some(page => !labels.has(page)) ||
    !Array.isArray(data.items) || data.items.some(row => !row || !accessUUID(row.id) || !accessUUID(row.userId) ||
      !admin && row.userId !== actor || typeof row.name !== "string" || !labels.has(row.page) ||
      !Object.hasOwn(states, row.status) || !validDate(row.createdAt) ||
      (row.status === "pending" ? row.decidedAt !== null : !validDate(row.decidedAt)))) {
    throw new Error("Invalid page request response");
  }
  return data;
}
const date = (value: string) => new Date(value).toLocaleString("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

function requestForm(choices: string[], selected: string) {
  if (!choices.length) return '<p class="pr-empty">현재 추가로 요청할 수 있는 업무 화면이 없습니다.</p>';
  const options = groups.map(group => {
    const pages = catalog.filter(screen => group.screenIds.includes(screen.id) && choices.includes(screen.view));
    return pages.length ? `<optgroup label="${esc(group.label)}">${pages.map(({ view }) =>
      `<option value="${esc(view)}" ${selected === view ? "selected" : ""}>${esc(labels.get(view)!)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  return `<form id="pr-form">
    <label for="pr-page">업무 화면<select id="pr-page" required aria-describedby="pr-scope">
      <option value="">필요한 화면을 선택하세요</option>${options}</select></label>
    <button type="submit" id="pr-submit" class="primary" ${selected ? "" : "disabled"}>권한 요청</button>
  </form>`;
}

function reviewControls(query: string, selected: ReviewFilter) {
  return `<div class="pr-filters">
    <div role="group" aria-label="요청 처리 상태" class="pr-options">
      ${Object.entries(filters).map(([key,label]) => `<button id="pr-filter-${key}" type="button" data-pr-filter="${key}"
        aria-pressed="${selected === key}" aria-controls="pr-history">${label} <span></span></button>`).join("")}
    </div>
    <label for="pr-search" class="pr-search"><span class="aa-visually-hidden">신청자 또는 화면명 검색</span>
      <input type="search" id="pr-search" autocomplete="off" placeholder="신청자 또는 화면명 검색"
        aria-controls="pr-history" value="${esc(query)}">
    </label>
    <button type="button" id="pr-reset">초기화</button>
  </div>
  <p id="pr-count" role="status"></p>
  <p id="pr-empty" class="pr-empty" hidden></p>`;
}

function requestHistory(data: Snapshot) {
  const { items, admin } = data;
  if (!items.length && !admin) return '<p class="pr-empty">아직 요청한 업무 화면이 없습니다.</p>';
  const ordered = admin ? [...items].sort((a,b) => Number(b.status === "pending") - Number(a.status === "pending")) : items;
  return `<ul class="pr-history" id="pr-history">${ordered.map(row => {
    const title = labels.get(row.page)!;
    const applicant = row.name && row.name !== row.userId ? row.name : "계정";
    const name = applicant + " · " + row.userId.slice(-8);
    const button = (action: Decision, label: string) => `<button type="button" data-pr-action="${action}" data-pr-id="${row.id}"
      aria-label="${esc((admin ? name + " " : "") + title + " " + label)}" class="${action === "approve" ? "primary" : ""}">${label}</button>`;
    const controls = !admin ? button("cancel", "요청 취소") : row.userId === data.actorId
      ? "<small>다른 관리자가 처리합니다.</small>" : button("approve","승인") + button("reject","반려");
    return `<li data-pr-item="${row.id}"><div><strong>${esc(title)}</strong>${admin ? `<span>${esc(name)}</span>` : ""}
        <small>요청 ${date(row.createdAt)}${row.decidedAt ? " · 처리 " + date(row.decidedAt) : ""}</small></div>
        <span class="pr-status" data-status="${row.status}">${states[row.status]}</span>
        ${row.status === "pending" ? `<div class="pr-buttons">${controls}</div>` : ""}</li>`;
  }).join("")}</ul>`;
}

/** This panel never derives authority from a chosen page. The same scoped RPC
 * returns current menu choices, the applicant's history or the admin review. */
export class PageRequestWorkspace {
  private readonly rpc: VerifiedAccessRPC | null;
  private host: HTMLElement | null = null;
  private observer: MutationObserver | null = null;
  private admin = false;
  private scope = "";
  private generation = 0;
  private draft = "";
  private data: Snapshot | null = null;
  private message = "";
  private status: "idle" | "reading" | "saving" | "ready" | "failed" = "idle";
  private expanded = false;
  private query = "";
  private filter: ReviewFilter = "all";

  constructor(client: SupabaseClient | null, private readonly roles: RolePageAccessPort) {
    this.rpc = client ? new VerifiedAccessRPC(client) : null;
    roles.subscribe(() => {
      const { scope, phase, snapshot } = roles.state();
      if (!this.scope) return;
      if (!scope || this.scope !== scope.userId + ":" + scope.projectId || phase === "denied" ||
          this.admin && snapshot && !snapshot.canManage) { this.clearPrivate(); return; }
      if (!this.host?.isConnected) return;
      if (phase !== "ready") {
        this.host.replaceChildren();
        if (this.status !== "saving") this.invalidate();
      } else this.show();
    });
  }
  get saving() { return this.status === "saving"; }
  get hasPendingWork() { return this.saving || !!this.draft; }
  private invalidate() {
    this.generation++;
    this.rpc?.invalidate();
    this.data = null;
    this.message = "";
    this.status = "idle";
  }
  clearPrivate() {
    this.invalidate();
    this.scope = this.draft = "";
    this.query = "";
    this.filter = "all";
    this.expanded = false;
    this.host?.replaceChildren();
    this.observer?.disconnect();
    this.host = null;
  }
  leave() {
    if (this.status === "saving") return false;
    this.invalidate();
    this.observer?.disconnect();
    this.host = null;
    this.expanded = false;
    return true;
  }
  view(admin = false) {
    const panel = `<section id="page-request-workspace" class="account-access-workspace" data-review="${admin}" aria-label="${admin ? "업무 화면 요청 검토" : "업무 화면 권한 요청"}"></section>`;
    return admin ? `<details id="pr-review" ${this.expanded ? "open" : ""}><summary>추가 권한 요청 검토</summary>${panel}</details>` : panel;
  }
  mount() {
    this.observer?.disconnect();
    const host = document.getElementById("page-request-workspace");
    const { scope } = this.roles.state();
    if (!host || !scope || !this.rpc) return;
    const id = scope.userId + ":" + scope.projectId;
    const admin = host.dataset.review === "true";
    if (this.scope && this.scope !== id) this.clearPrivate();
    if (this.admin !== admin) this.invalidate();
    this.scope = id;
    this.admin = admin;
    this.host = host;
    this.observe(host);
    this.show();
  }
  /** The same review section moves between the two admin panels. Observe
   * its new ancestors without remounting or interrupting an in-flight save. */
  openReview(): void {
    if (!this.admin || !this.host?.isConnected) return;
    this.observe(this.host);
    if (this.current()) void this.run("review");
  }
  private observe(host: HTMLElement) {
    this.observer?.disconnect();
    const details = host.closest("details");
    this.observer = new MutationObserver(() => {
      if (host !== this.host || !host.isConnected) return;
      if (details) this.expanded = details.open;
      this.show();
    });
    for (let parent = host.parentElement; parent && parent.id !== "main"; parent = parent.parentElement) {
      this.observer.observe(parent, { attributes: true, attributeFilter: ["hidden","open"] });
    }
  }
  private current() {
    const { scope, snapshot, phase } = this.roles.state();
    if (!this.host?.isConnected || this.host.closest("[hidden],details:not([open])") || phase !== "ready" ||
        !scope || this.scope !== scope.userId + ":" + scope.projectId || snapshot?.projectId !== scope.projectId ||
        snapshot.actorId !== scope.userId || this.admin && !snapshot.canManage) return null;
    return scope;
  }
  private show() {
    if (!this.current()) return;
    if (this.roles.state().snapshot?.workScope) {
      this.host!.textContent = "지정된 업무 화면만 이용할 수 있는 계정입니다.";
    } else if (this.status === "idle") void this.run();
    else this.paint();
  }
  private bindReview(host: HTMLElement, data: Snapshot) {
    const search = host.querySelector<HTMLInputElement>("#pr-search")!;
    const reset = host.querySelector<HTMLButtonElement>("#pr-reset")!;
    const buttons = host.querySelectorAll<HTMLButtonElement>("[data-pr-filter]");
    const list = host.querySelectorAll<HTMLElement>("[data-pr-item]");
    const items = new Map(data.items.map(row => [row.id, row]));
    const update = () => {
      if (!search.isConnected || this.host !== host || !this.current()) return;
      this.query = search.value;
      const terms = pageMenuSearchTerms(this.query);
      const counts = { all: 0, pending: 0, done: 0 };
      list.forEach(node => {
        const row = items.get(node.dataset.prItem!)!;
        const text = [row.name, row.userId.slice(-8), labels.get(row.page)].join(" ").normalize("NFC").toLocaleLowerCase("ko");
        const match = terms.every(term => text.includes(term));
        const state = row.status === "pending" ? "pending" : "done";
        if (match) { counts.all++; counts[state]++; }
        node.hidden = !match || (this.filter !== "all" && this.filter !== state);
      });
      buttons.forEach(button => {
        const key = button.dataset.prFilter as ReviewFilter;
        button.setAttribute("aria-pressed", String(key === this.filter));
        button.querySelector("span")!.textContent = String(counts[key]);
      });
      const count = counts[this.filter];
      host.querySelector("#pr-count")!.textContent = terms.length
        ? `검색 결과 ${count}건 · ${filters[this.filter]}` : `${filters[this.filter]} ${count}건`;
      const empty = host.querySelector<HTMLElement>("#pr-empty")!;
      empty.hidden = count > 0;
      empty.textContent = !items.size ? "접수된 추가 권한 요청이 없습니다." : terms.length ? "검색 조건에 맞는 요청이 없습니다."
        : this.filter === "pending" ? "검토를 기다리는 요청이 없습니다." : "처리된 요청이 없습니다.";
      reset.disabled = !this.query && this.filter === "all";
    };
    // Only toggle the rows while typing so IME composition and focus survive.
    search.oninput = update;
    buttons.forEach(button => button.onclick = () => {
      if (!button.isConnected || !this.current()) return;
      this.filter = button.dataset.prFilter as ReviewFilter;
      update();
    });
    reset.onclick = () => {
      if (!reset.isConnected || !this.current()) return;
      this.filter = "all";
      search.value = "";
      update();
      search.focus();
    };
    update();
  }
  private paint() {
    const host = this.host;
    if (!host || !this.current()) return;
    const busy = this.status === "reading" || this.status === "saving";
    const text = this.status === "reading" ? "요청 내역을 확인하고 있습니다." : busy ? "처리하고 있습니다." : this.message;
    const data = this.data;
    const active = host.contains(document.activeElement) ? document.activeElement?.id : "";
    host.innerHTML = `<div class="pr-heading">
        <h2>${this.admin ? "업무 화면 요청" : "추가 권한 요청"}</h2>
        <button type="button" id="pr-refresh" aria-label="요청 내역 새로고침">새로고침</button>
      </div>
      <p id="pr-scope">${this.admin ? "승인하면 신청자에게 해당 메뉴를 추가합니다." : "관리자가 승인하면 선택한 화면이 메뉴에 추가됩니다."} 자료 조회와 수정은 기존 업무 권한을 따릅니다.</p>
      <p id="pr-result" role="status" tabindex="-1" class="${this.status === "failed" ? "pr-error" : ""}">${esc(text)}</p>
      ${data ? `${this.admin ? reviewControls(this.query, this.filter)
        : requestForm(data.choices, this.draft) + `<h3>내 요청 내역 <small>대기 ${data.items.filter(row => row.status === "pending").length}건</small></h3>`}
        ${requestHistory(data)}
        ${data.items.filter(row => row.status !== "pending").length === 50 ? '<small>처리된 요청은 최근 50건까지 표시합니다.</small>' : ""}` : ""}`;
    host.setAttribute("aria-busy", String(busy));
    if (this.admin && data) this.bindReview(host,data);
    if (busy) {
      host.querySelectorAll<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>("button,select,input").forEach(control => control.disabled = true);
      return;
    }
    const refresh = host.querySelector<HTMLButtonElement>("#pr-refresh")!;
    refresh.onclick = () => { if (refresh.isConnected) void this.run(undefined, null, true); };
    const select = host.querySelector<HTMLSelectElement>("#pr-page");
    const form = host.querySelector<HTMLFormElement>("#pr-form");
    if (form && select) {
      select.onchange = () => {
        if (!select.isConnected || !this.current()) return;
        this.draft = select.value;
        form.querySelector<HTMLButtonElement>("#pr-submit")!.disabled = !this.draft;
      };
      form.onsubmit = event => {
        event.preventDefault();
        if (form.isConnected && data?.choices.includes(this.draft)) void this.run("request", crypto.randomUUID());
      };
    }
    host.querySelectorAll<HTMLButtonElement>("[data-pr-action]").forEach(button => {
      button.onclick = () => {
        if (button.isConnected) void this.run(button.dataset.prAction as Decision, button.dataset.prId!);
      };
    });
    if (active) host.querySelector<HTMLElement>("#" + CSS.escape(active))?.focus({preventScroll:true});
  }
  private async run(action: Action = this.admin ? "review" : "read", id: string | null = null, manual = false) {
    const scope = this.current();
    if (!this.rpc || !scope || this.status === "saving" || this.status === "reading") return;
    const generation = ++this.generation;
    const page = action === "request" ? this.draft : null;
    this.status = id ? "saving" : "reading";
    this.message = "";
    this.paint();
    try {
      const raw = await this.rpc.call(scope.userId, scope.projectId, "portal_account_page_requests", {
        p_project_id: scope.projectId, p_action: action, p_id: id, p_page: page,
      }, !!id);
      if (generation !== this.generation) return;
      const data = checkResponse(raw, scope.userId, scope.projectId, this.admin);
      if (id) {
        const row = data.items.find(item => item.id === id);
        if (!row || (action === "request" ? row.page !== page || row.status !== "pending"
          : row.status !== decisions[action as Decision])) throw new Error("Unverified decision");
        if (action === "request") this.draft = "";
        const name = this.admin && row.name && row.name !== row.userId ? row.name + " · " : "";
        this.message = name + labels.get(row.page) + " · " + states[row.status];
      }
      if (!this.admin && !data.choices.includes(this.draft)) this.draft = "";
      this.data = data;
      // Refresh the verified sidebar after approval, including when an
      // applicant explicitly checks whether another person has approved.
      if (action === "approve" || (manual && !this.admin)) {
        this.status = "saving";
        const ok = await this.roles.refresh();
        if (generation !== this.generation) return;
        if (!ok) this.message = "메뉴 권한을 다시 확인해 주세요.";
      }
      this.status = "ready";
    } catch (error) {
      if (generation !== this.generation) return;
      this.data = null;
      this.status = "failed";
      const code = error instanceof AccountAccessError ? error.code : "";
      this.message = code === "access" ? "계정 권한을 다시 확인해 주세요." :
        code === "conflict" || code === "invalid" ? "이미 처리했거나 권한이 변경된 요청입니다. 새로고침 후 다시 확인해 주세요." :
        id ? "처리 결과를 확인하지 못했습니다. 새로고침으로 내역을 확인해 주세요." : "요청 내역을 불러오지 못했습니다. 새로고침으로 다시 시도해 주세요.";
    }
    this.paint();
    if (this.admin && this.status === "ready" && (action === "approve" || action === "reject")) {
      this.host?.dispatchEvent(new CustomEvent("account-review-updated", { bubbles: true }));
    }
    if (this.current() && (manual || id || this.status === "failed") && document.activeElement === document.body) {
      this.host?.querySelector<HTMLElement>(this.message ? "#pr-result" : "#pr-refresh")?.focus({preventScroll:true});
    }
  }
}
