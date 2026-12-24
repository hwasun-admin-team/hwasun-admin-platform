import { institutionMark } from "./access-entry";
import { escapePageText as esc } from "./role-page-groups";
import "./account-center.css";

const landscapeUrl = new URL("./account-landscape.svg", import.meta.url).href;

type Section = "profile" | "link" | "pages";
type Identity = { actorId: string; displayName: string; email: string; emailVerified: boolean };
type AccountView = {
  actorId: string;
  email: string;
  name: string;
  role: string;
  restricted: boolean;
  busy: boolean;
  projectControl: string;
  profile: string;
  link: string;
  pages: string;
};
const labels: Record<Section, string> = { profile: "계정 정보 및 보안", link: "권한 연결 신청", pages: "추가 권한 요청" };
const icons: Record<Section, string> = {
  profile: '<circle cx="12" cy="7" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  link: '<path d="M10 13a5 5 0 0 0 7 .5l4-4a5 5 0 0 0-7-7l-2.2 2.2M14 11a5 5 0 0 0-7-.5l-4 4a5 5 0 1 0 7 7l2-2"/>',
  pages: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8m-8 4h4m0 4h4m-2-2v4"/>',
};
const icon = (section: Section) => `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" fill="none">${icons[section]}</svg>`;

/** Keep sibling panes mounted so switching sections doesn't discard an unfinished request. */
export class AccountCenter {
  private section: Section | null = null;
  private identity: Identity | null = null;
  private actor = "";
  private host: HTMLElement | null = null;
  clear() {
    this.section = null;
    this.identity = null;
    this.host = null;
    this.actor = "";
  }
  reflect(profile: Identity) {
    if (profile.actorId !== this.actor) return;
    this.identity = profile;
    if (!this.host?.isConnected) return;
    const title = this.host.querySelector<HTMLElement>("[data-ac-name]");
    const email = this.host.querySelector<HTMLElement>("[data-ac-email]");
    const verified = this.host.querySelector<HTMLElement>("[data-ac-verified]");
    if (title) title.textContent = profile.displayName || title.dataset.fallback || "내 계정";
    if (email) email.textContent = profile.email;
    if (verified) verified.hidden = !profile.emailVerified;
  }
  view(data: AccountView) {
    if (data.actorId !== this.actor) { this.clear(); this.actor = data.actorId; }
    const tabs: Section[] = data.restricted ? ["link", "profile"] : ["profile", "link", "pages"];
    if (!this.section || !tabs.includes(this.section)) this.section = tabs[0];
    const name = this.identity?.displayName || data.name || "내 계정";
    const title = `<span class="ac-title" data-ac-name data-fallback="${esc(data.name)}">${esc(name)}</span>`;
    return `<section class="account-center" aria-label="내 계정" ${data.restricted ? 'id="pending-observer-page"' : ""}>
      ${data.restricted ? `<div class="ac-brand">${institutionMark}<button type="button" id="portal-logout" ${data.busy ? "disabled" : ""}>로그아웃</button></div>` : ""}
      <header class="ac-hero">
        <img class="ac-landscape" src="${esc(landscapeUrl)}" alt="" width="420" height="210">
        <div class="ac-summary">
          <div class="ac-kicker">${icon("profile")} 화순장애인평생교육원</div>
          <h1 id="observer-title">${title}<span class="ac-role">${esc(data.role)}</span></h1>
          <div class="ac-contact"><span data-ac-email>${esc(this.identity?.email || data.email)}</span>
            <span data-ac-verified ${this.identity?.emailVerified ? "" : "hidden"}><svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16"><circle cx="10" cy="10" r="9" fill="currentColor"/><path d="m6 10 3 3 5-6" fill="none" stroke="#104837" stroke-width="2"/></svg>이메일 인증 완료</span>
          </div>
        </div>
      </header>
      <div class="ac-tabs" role="tablist" aria-label="내 계정 메뉴">${tabs.map(t => `<button type="button" id="ac-tab-${t}" role="tab" aria-controls="ac-pane-${t}" aria-selected="${this.section === t}" tabindex="${this.section === t ? 0 : -1}">${icon(t)}${labels[t]}</button>`).join("")}</div>
      ${tabs.map(t => `<section class="ac-pane" id="ac-pane-${t}" role="tabpanel" aria-labelledby="ac-tab-${t}" ${this.section === t ? "" : "hidden"}>
        ${data[t]}
        ${t === "profile" && !data.restricted && data.projectControl ? `<div class="ac-session">${data.projectControl}<button type="button" id="reload-data" ${data.busy ? "disabled" : ""}>프로젝트 새로고침</button></div>` : ""}
      </section>`).join("")}
      ${data.restricted ? `<footer class="ac-support"><span>교육원 문의 <a href="tel:0613728396">061-372-8396</a></span><button id="reload-data" type="button" ${data.busy ? "disabled" : ""}>승인 상태 확인</button></footer>` : ""}
    </section>`;
  }
  mount(host: HTMLElement) {
    this.host = host;
    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>(".ac-tabs > button"));
    const show = (current: HTMLButtonElement) => {
      if (!host.isConnected || host !== this.host) return;
      this.section = current.id.slice("ac-tab-".length) as Section;
      for (const button of buttons) {
        const selected = button === current;
        button.tabIndex = selected ? 0 : -1;
        button.setAttribute("aria-selected", String(selected));
        const pane = host.querySelector<HTMLElement>("#" + button.getAttribute("aria-controls"))!;
        pane.hidden = !selected;
        if (!selected) pane.querySelectorAll<HTMLInputElement>('input[type="password"], input[autocomplete="one-time-code"]').forEach(el => el.value = "");
      }
      current.focus({ preventScroll: true });
    };
    buttons.forEach((button, i) => {
      button.onclick = () => show(button);
      button.onkeydown = event => {
        const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: buttons.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        show(buttons[(next + buttons.length) % buttons.length]);
      };
    });
  }
}
