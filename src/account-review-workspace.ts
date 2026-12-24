import type { AccessPort } from "./account-access-types";
import type { AccountAccessWorkspace } from "./account-access-workspace";
import { accessUUID } from "./account-access-model";
import { AccountAccessError, type VerifiedAccessRPC } from "./account-access-repository";
import type { PageRequestWorkspace } from "./page-request-workspace";
import { escapePageText as esc } from "./role-page-groups";
import type { RolePageAccessPort } from "./role-page-access-types";
import "./account-review-workspace.css";

const queues = ["signups", "links", "pages", "autoLinks", "changes"] as const;
type Queue = typeof queues[number];
const waiting = queues.slice(0, 3);
const titles = { signups: "가입 승인", links: "강사 명부 연결", pages: "추가 권한", autoLinks: "자동 연결", changes: "계정 변경" };
const paths: Record<Queue, string> = {
  signups: "M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2 M13.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M19 7v6m-3-3h6",
  links: "m2 7 10-4 10 4-10 5-10-5 M6 10v6q6 6 12 0v-6 M22 8v8",
  pages: "M3 4h18v16H3z M3 9h18 M10 9v11 M13 15l2 2 3-4",
  autoLinks: "M10 13a5 5 0 0 0 7 .5l4-4a5 5 0 0 0-7-7l-2.2 2.2M14 11a5 5 0 0 0-7-.5l-4 4a5 5 0 0 0 7 7l2-2",
  changes: "M3 11a9 9 0 1 1 2 7 M3 4v7h6 M12 7v5l4 2",
};
const icon = (path: string) => `<svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${path}"/></svg>`;
const dateTime = new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul", month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hour12:false});
type Activity = { id: string; userId: string; kind: "staff" | "instructor"; name: string; at: string };
type Overview = Record<Queue, number> & { actorId: string; projectId: string; asOf: string; activity: Activity[] };
const validDate = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));

export function readReviewOverview(raw: unknown, actor: string, project: string): Overview {
  const result = raw as Overview;
  if (!result || result.actorId !== actor || result.projectId !== project || !actor || !project || !validDate(result.asOf) ||
      !queues.every(key => Number.isSafeInteger(result[key]) && result[key] >= 0) ||
      !Array.isArray(result.activity) || result.activity.length > 30 ||
      !result.activity.every(row => row && accessUUID(row.id) && accessUUID(row.userId) &&
        (row.kind === "staff" || row.kind === "instructor") && typeof row.name === "string" && validDate(row.at))) {
    throw new Error("Invalid account review response");
  }
  return result;
}

export function accountReviewView() {
  return `<div class="ar-hub">
    <header class="ar-hero">
      <div><h2>관리자 검토</h2><div class="ar-totals"><strong id="ar-total">대기 건수 확인 중</strong><span id="ar-time"></span></div></div>
      <button type="button" id="ar-refresh">${icon("M20 5v6h-6 M4 19v-6h6 M20 11a8 8 0 0 0-14-5 M4 13a8 8 0 0 0 14 5")}새로고침</button>
    </header>
    <div class="ar-grid" role="group" aria-label="검토 업무 선택">${queues.map(key => `<button type="button"
      data-review-queue="${key}" aria-pressed="false" aria-controls="ar-work">
      <span class="ar-symbol">${icon(paths[key])}</span><strong>${titles[key]}</strong>
      <span class="ar-stat"><span>${waiting.includes(key) ? "대기" : "최근 7일"}</span><b>—</b></span>
    </button>`).join("")}</div>
    <p class="ar-warning" id="ar-status" role="status"></p>
    <div id="ar-next" hidden><button type="button"></button></div>
    <div id="ar-work" tabindex="-1" role="region" aria-label="검토할 업무"></div>
  </div>`;
}

/** Move the existing editors so a request always has a single form, draft and write path. */
export class AccountReviewWorkspace {
  private host: HTMLElement | null = null;
  private actor = "";
  private project = "";
  private active = false;
  private selected: Queue | null = null;
  private last: Overview | null = null;
  private generation = 0;
  private restore: (() => void) | null = null;
  private denied = false;
  private events?: AbortController;
  constructor(private readonly rpc: VerifiedAccessRPC | null, private readonly roles: RolePageAccessPort,
    private readonly access: AccessPort, private readonly accounts: AccountAccessWorkspace,
    private readonly pages: PageRequestWorkspace) {
    roles.subscribe(() => this.sync());
    access.subscribe(() => {
      if (!this.active || !this.host?.isConnected) return;
      const state = this.access.state();
      if (state.phase === "denied" || state.actorId !== this.actor || (state.phase === "ready" && state.entry &&
          !state.entry.projects.some(item => item.id === this.project && item.canManage))) {
        this.deactivate();
        this.denied = true;
        this.stats(null);
        this.host.querySelector("#ar-status")!.textContent = "기관 관리자 권한이 확인되지 않아 검토 내용을 닫았습니다.";
      }
    });
  }
  clear() {
    this.events?.abort();
    this.deactivate();
    this.host = null;
    this.actor = this.project = "";
    this.selected = null;
  }
  private deactivate() {
    this.active = false;
    this.generation++;
    this.rpc?.invalidate();
    this.last = null;
    this.restore?.();
    this.restore = null;
    this.work?.replaceChildren();
  }
  private get work() { return this.host?.querySelector<HTMLElement>("#ar-work"); }
  private allowed() {
    const {phase, scope, snapshot} = this.roles.state();
    return this.host?.isConnected && this.host.dataset.activeTab === "review" &&
      phase === "ready" && scope?.userId === this.actor && scope.projectId === this.project &&
      snapshot?.canManage && snapshot.actorId === this.actor && snapshot.projectId === this.project;
  }
  private sync() {
    if (!this.allowed()) {
      if (this.active) {
        this.deactivate();
        this.stats(null);
      }
      return;
    }
    if (this.active) return;
    this.active = true;
    this.denied = false;
    this.host!.querySelector<HTMLButtonElement>("#ar-refresh")!.disabled = false;
    void this.reload();
  }
  private switchPanel() {
    const host = this.host;
    if (!host?.isConnected) return;
    // Release the review slot before moving the shared form to another panel.
    if (host.dataset.activeTab !== "review") this.sync();
    const form = host.querySelector<HTMLElement>("#account-access-workspace");
    const institution = host.dataset.activeTab === "institution";
    const target = host.querySelector<HTMLElement>(institution ? "#aa-panel-institution" : "#aa-panel-people");
    if (form && target && form.parentElement !== target && !form.closest("#ar-work")) {
      target.append(form);
      this.accounts.showReviewQueue(institution ? "institution" : null);
    }
    if (host.dataset.activeTab === "review") this.sync();
  }
  mount(host: HTMLElement, actor: string, project: string) {
    this.clear();
    this.host = host; this.actor = actor; this.project = project;
    const current = new URL(location.href).searchParams.get("reviewQueue");
    this.selected = queues.find(key => key === current) ?? null;
    const controller = this.events = new AbortController();
    const opts = {signal:controller.signal};
    host.addEventListener("access-panel-changed", () => this.switchPanel(), opts);
    host.addEventListener("account-review-updated", () => {
      if (this.active && this.allowed()) void this.reload();
    }, opts);
    host.querySelectorAll<HTMLButtonElement>("[data-review-queue]").forEach(button => {
      button.onclick = () => this.show(button.dataset.reviewQueue as Queue);
    });
    host.querySelector<HTMLButtonElement>("#ar-refresh")!.onclick = () => {
      if (!this.allowed()) return;
      const state = this.access.state();
      if (!state.busy && !state.pendingRequestId && state.mutationOutcome !== "uncertain") void this.access.refresh();
      if (this.selected === "pages") this.pages.openReview();
      if (this.selected === "changes") this.work?.querySelector<HTMLButtonElement>("#ach-reload")?.click();
      if (!this.active) this.sync();
      else void this.reload();
    };
    this.switchPanel();
  }
  private stats(data: Overview | null) {
    if (!this.host) return;
    this.last = data;
    const count = data && waiting.reduce((total,key) => total + data[key], 0);
    this.host.querySelector("#ar-total")!.textContent = data ? `처리 대기 ${count}건` : "대기 건수 확인 필요";
    this.host.querySelector("#ar-time")!.textContent = data ? dateTime.format(new Date(data.asOf)) + " 기준" : "";
    for (const key of queues) {
      const button = this.host.querySelector<HTMLButtonElement>(`[data-review-queue="${key}"]`)!;
      button.querySelector("b")!.textContent = data ? data[key] + "건" : "—";
      button.disabled = this.denied;
    }
    this.next();
  }
  private next() {
    const bar = this.host!.querySelector<HTMLElement>("#ar-next")!;
    const data = this.last;
    const key = data && this.selected && waiting.includes(this.selected) && !data[this.selected] &&
      waiting.find(id => data[id] > 0);
    bar.hidden = !key;
    if (!key) return;
    const button = bar.querySelector("button")!;
    button.textContent = `다음 업무 · ${titles[key]} ${data[key]}건 →`;
    button.onclick = () => {
      this.show(key);
      this.host?.querySelector<HTMLButtonElement>(`[data-review-queue="${key}"]`)?.focus();
    };
  }
  private async reload() {
    if (!this.host || !this.allowed() || !this.rpc) return;
    const id = ++this.generation, host = this.host;
    const current = () => id === this.generation && host === this.host && this.allowed();
    const status = host.querySelector<HTMLElement>("#ar-status")!;
    const refresh = host.querySelector<HTMLButtonElement>("#ar-refresh")!;
    refresh.disabled = true;
    status.textContent = "";
    host.querySelector("#ar-total")!.textContent = "대기 건수 확인 중";
    try {
      const raw = await this.rpc.call(this.actor, this.project, "portal_account_review_overview", {p_project_id:this.project});
      if (!current()) return;
      const data = readReviewOverview(raw, this.actor, this.project);
      this.denied = false;
      this.stats(data);
      const choice = this.selected ?? waiting.find(key => data[key] > 0) ?? "signups";
      if (!this.work?.firstElementChild || choice === "autoLinks") {
        const focused = this.work?.querySelector<HTMLElement>("[data-review-user]:focus")?.dataset.reviewUser;
        this.show(choice);
        if (focused) this.work?.querySelector<HTMLElement>(`[data-review-user="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
      }
    } catch (error) {
      if (!current()) return;
      this.denied = error instanceof AccountAccessError && error.code === "access";
      this.stats(null);
      if (this.denied) {
        this.restore?.(); this.restore = null;
        this.work?.replaceChildren();
        status.textContent = "관리자 권한을 확인할 수 없어 검토 내용을 닫았습니다. 권한을 다시 확인하세요.";
        void this.access.refresh();
      } else {
        status.textContent = "검토 건수를 확인하지 못했습니다. 새로고침으로 다시 확인하세요.";
        if (!this.work?.firstElementChild || this.selected === "autoLinks") this.show(this.selected || "signups");
      }
    } finally { if (id === this.generation) refresh.disabled = false; }
  }
  private show(key: Queue) {
    const host = this.host, work = this.work;
    if (!this.active || !host || !work || !this.allowed() || this.denied || !queues.includes(key)) return;
    if (key === this.selected && work.firstElementChild && key !== "autoLinks") return;
    if (this.selected === "pages" && key !== "pages" && this.pages.saving) {
      host.querySelector("#ar-status")!.textContent = "추가 권한 처리 결과를 확인한 뒤 다른 업무를 선택하세요.";
      return;
    }
    this.restore?.(); this.restore = null; work.replaceChildren();
    this.selected = key;
    const url = new URL(location.href);
    if (url.searchParams.get("view") === "settings-access") {
      url.searchParams.set("reviewQueue",key);
      history.replaceState(history.state, "", url);
    }
    for (const button of Array.from(host.querySelectorAll<HTMLButtonElement>("[data-review-queue]")))
      button.setAttribute("aria-pressed", String(key === button.dataset.reviewQueue));
    work.setAttribute("aria-label",titles[key]); this.next();
    if (key === "autoLinks") { this.activity(work); return; }
    const source = host.querySelector<HTMLElement>(key === "pages" ? "#pr-review" :
      key === "changes" ? "#account-change-history" : "#account-access-workspace")!;
    const slot = document.createComment("review source");
    source.before(slot);
    work.append(source);
    const details = source instanceof HTMLDetailsElement ? source : null;
    const wasOpen = !!details?.open;
    this.restore = () => {
      slot.replaceWith(source);
      if (details) details.open = wasOpen;
      if (key === "signups" || key === "links") this.accounts.showReviewQueue(null);
    };
    if (key === "signups" || key === "links") this.accounts.showReviewQueue(key);
    if (details) { details.open = true; this.pages.openReview(); }
  }
  private activity(work: HTMLElement) {
    const rows = this.last?.activity;
    work.innerHTML = `<section class="ar-log"><h3>자동 연결 내역</h3>
      <p>최근 연결된 계정 30건까지 표시합니다. 직원의 팀별 권한은 업무 계정에서 설정합니다.</p>
      ${rows?.length ? `<ul>${rows.map(row => `<li>
        <div><strong>${esc(row.name)}</strong><span>${row.kind === "staff" ? "직원" : "외부강사"}</span>
        <small>계정번호 끝 ${esc(row.userId.slice(-8))}</small></div>
        <time datetime="${esc(row.at)}">${esc(dateTime.format(new Date(row.at)))}</time>
        <button data-review-user="${esc(row.userId)}" type="button">업무 권한 확인</button>
      </li>`).join("")}</ul>` : `<p>${rows ? "자동으로 연결된 계정이 없습니다." : "연결 내역을 확인할 수 없습니다."}</p>`}
      <p role="status" id="ar-activity-status"></p></section>`;
    work.querySelectorAll<HTMLButtonElement>("[data-review-user]").forEach(button => {
      button.onclick = () => {
        if (!this.allowed() || !button.isConnected) return;
        const id = button.dataset.reviewUser!;
        const state = this.access.state();
        if (state.actorId !== this.actor || state.admin?.projectId !== this.project ||
            state.phase !== "ready" || !state.admin.accounts.some(row => row.userId === id)) {
          work.querySelector("#ar-activity-status")!.textContent = "현재 계정 목록에서 찾을 수 없습니다. 새로고침 후 확인하세요.";
          return;
        }
        this.host?.querySelector<HTMLButtonElement>("#aa-tab-people")?.click();
        this.accounts.focusAccount(id);
      };
    });
  }
}
