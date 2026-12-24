import { groupForPage } from "./administration-catalog";
import { staffDutyPage } from "./staff-duty-access";
import { showStatusToast } from "./status-toast";

export type MobileChoice = { page: string; title: string; shortTitle?: string };
type Bar = { scope: string | null; options: MobileChoice[]; defaults: string[] };

const symbols: Record<string, string> = {
  home: '<path fill="currentColor" d="M3 10.1a2.5 2.5 0 0 1 .92-1.94l6.5-5.3a2.5 2.5 0 0 1 3.16 0l6.5 5.3a2.5 2.5 0 0 1 .92 1.94v8.4a3 3 0 0 1-3 3h-3.2V16a2.8 2.8 0 0 0-5.6 0v5.5H6a3 3 0 0 1-3-3z" stroke="none"/>',
  box: '<path fill="#efb255" d="m12 2 9 4.8V17l-9 5-9-5V6.8z"/><path fill="#ffdb91" d="m3 6.8 9 5 9-5-9-4.8z"/><path d="M12 12v10M7.6 4.5l8.9 5v4"/>',
  calendar: '<rect fill="#fcfdff" x="2.5" y="4.5" width="19" height="17" rx="4"/><path fill="#ff8167" d="M2.5 10V8.5a4 4 0 0 1 4-4h11a4 4 0 0 1 4 4V10z"/><path d="M7.5 2v4M16.5 2v4m-9 8H9m3 0h1.5m3 0h.1m-9 4H9m3 0h1.5"/>',
  bell: '<path fill="#ffcc55" d="M5.1 10.3a6.9 6.9 0 0 1 13.8 0c0 5.1 2.3 4.8 2.3 6.4 0 1.2-1.4 1.8-3.1 1.8H5.9c-1.7 0-3.1-.6-3.1-1.8 0-1.6 2.3-1.3 2.3-6.4z"/><path d="M12 1.6v1.8M9.8 21q2.2 2.1 4.4 0"/><path d="M8 11q0-3 2-4" stroke="white"/>',
  gear: '<path fill="#b5c7d5" d="M10 2h4l.7 2.6 2 .9L19 4.2l2.7 3-1.4 2.2.6 2.1 2.1 1-.9 4-2.6.2-1.4 1.7.4 2.3-3.7 1.6-1.7-2h-2.2l-1.7 2-3.7-1.6.4-2.3-1.4-1.7-2.6-.2-.9-4 2.1-1 .6-2.1-1.4-2.2 2.7-3 2.3 1.3 2-.9z"/><circle cx="12" cy="12" r="3.7" fill="white"/>',
  book: '<path fill="#bba0ee" d="M5 2.5h14a1 1 0 0 1 1 1v14H6a2 2 0 0 0 0 4h14M4 19.5V5a2.5 2.5 0 0 1 2.5-2.5z"/><path d="M8 7h8M8 10h4M18 18v3"/>',
  people: '<circle cx="12" cy="7" r="4" fill="#f8cd9c"/><path d="M4 21v-1a8 6 0 1 1 16 0v1z" fill="#86cde7"/>',
  note: '<rect x="4" y="3" width="16" height="18" rx="3" fill="#cce4fc"/><path d="M8 8h8M8 12h5m-5 4h7"/>',
  check: '<rect x="4" y="3" width="16" height="18" rx="3" fill="#8de2c1"/><path d="m8 12 3 3 5-6"/>',
  chart: '<rect x="3" y="12" width="4" height="9" rx="1.5" fill="#89cce8"/><rect x="10" y="8" width="4" height="13" rx="1.5" fill="#86ddbd"/><rect x="17" y="3" width="4" height="18" rx="1.5" fill="#ffcc63"/>',
  folder: '<path fill="#ffd17e" d="M2 7a3 3 0 0 1 3-3h5l3 3h6a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z"/><path d="M2 10h20"/>',
  clock: '<circle cx="12" cy="12" r="9.5" fill="#cbe7ff"/><path d="M12 6v6l4 2"/>',
  grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="2" fill="#86d3bf"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2" fill="#b1cff8"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2" fill="#fecf71"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" fill="#b7a5ef"/>',
};

const labels: Record<string, string> = {
  "안내": "업무 홈", "구매·물품": "물품관리", [staffDutyPage]: "캘린더", "진행·반려": "내 문서",
  "교육일지 작업실": "교육일지", "교육생·배정": "수강배정", "만족도·모니터링": "만족도",
  "기초자료 연결": "기초자료", "인수인계·변경이력": "인수인계", "업데이트 이력": "업데이트",
  "출결": "출결", "내 계정": "내 계정", "사용자·권한": "권한관리", "결재할 문서": "결재함",
};
const icons: Record<string, string> = {
  "안내": "home", "진행·반려": "folder", "기안하기": "note", "구매·물품": "box", [staffDutyPage]: "calendar", "알림": "bell",
  "도서관리": "book", "학사일정": "calendar", "시간표": "clock",
  "내 계정": "people", "출결": "check", "교육일지 작업실": "note", "공유자료": "folder",
  personal: "people", people: "people", hr: "people", learners: "people", instructors: "people",
  finance: "chart", evaluation: "chart", approval: "check", documents: "folder", education: "book",
  settings: "gear", development: "note",
};
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function icon(name: string) {
  return `<svg aria-hidden="true" class="shortcut-art" data-icon="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round">${symbols[name]}</svg>`;
}
function pair(choice: MobileChoice, full = false) {
  const { page, title } = choice;
  const name = icons[page] || icons[groupForPage(page)?.key || ""] || "grid";
  const short = page === "안내" ? title : choice.shortTitle || labels[page] || title;
  return `${icon(name)}<span>${escape(full ? title : short)}</span>`;
}

// Keep the choices and automatic replacements in the same order. Prefer
// day-to-day work over account, help, or administrative pages.
export function orderShortcuts(options: readonly MobileChoice[], defaults: string[]) {
  const priority = [...new Set([...defaults, staffDutyPage, "학사일정", "시간표", "교육일지 작업실", "출결",
    "도서관리", "진행·반려", "결재할 문서", "교육과정", "공유자료", "출장·복무", "내 계정"])];
  const rank = (page: string) => {
    const index = priority.indexOf(page);
    if (index >= 0) return index;
    const group = groupForPage(page)?.key;
    return priority.length + (group === "personal" ? 1 : group === "settings" || group === "development" ? 2 : 0);
  };
  return [...options].sort((a, b) => rank(a.page) - rank(b.page));
}

// Reserve every still-valid selection before filling vacancies. A saved
// preference never grants access, even when migrating the old monthly page.
export function resolveShortcuts(options: readonly MobileChoice[], defaults: string[], saved: unknown) {
  const available = new Map(options.map(option => [option.page, option]));
  const preferred = Array.isArray(saved) && saved.length >= 2 && saved.length <= defaults.length ? saved : defaults;
  const take = (key: unknown) => {
    if (typeof key !== "string") return;
    const item = available.get(key);
    available.delete(key);
    return item;
  };
  const pinned = defaults.map((_, i) => take(preferred[i] === "월중행사표" ? "학사일정" : preferred[i]));
  const filled = pinned.map((entry, i) => entry || take(defaults[i]));
  if (filled.every(entry => !!entry)) return filled;
  const replacements = orderShortcuts([...available.values()], defaults);
  return filled.map(entry => entry ?? replacements.shift()).filter((v): v is MobileChoice => !!v);
}
function read(bar: Bar) {
  let saved: unknown;
  try { if (bar.scope && typeof window !== "undefined") saved = JSON.parse(window.localStorage.getItem(bar.scope) || "null"); } catch { /* Storage may be disabled. */ }
  return resolveShortcuts(bar.options, bar.defaults, saved);
}

export function shortcutButtons(bar: Bar, current: string, choices = read(bar)) {
  if (!choices.length) return "";
  return choices.map(choice =>
    `<button type="button" data-go="${escape(choice.page)}" title="${escape(choice.title)}"${choice.page === current ? ' aria-current="page"' : ""}>${pair(choice)}</button>`
  ).join("") + `<button type="button" data-shortcut-settings aria-haspopup="dialog">${icon("gear")}<span>설정</span></button>`;
}

export function bindShortcuts(root: HTMLElement, getBar: () => Bar, current: string, navigate: (page: string) => void) {
  const nav = root.querySelector<HTMLElement>(".admin-mobile-nav");
  if (!nav) return;
  const settings = () => nav.querySelector<HTMLButtonElement>("[data-shortcut-settings]");
  nav.onclick = event => {
    const target = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!target || !nav.isConnected) return;
    if (root.classList.contains("admin-menu-open")) root.querySelector<HTMLButtonElement>("#admin-menu-toggle")?.click();
    const bar = getBar();
    const page = target.dataset.go;
    if (page) {
      if (bar.options.some(item => item.page === page)) navigate(page);
      else nav.innerHTML = shortcutButtons(bar, current);
      return;
    }
    if (target !== settings() || !bar.options.length) return;
    const dialog = document.createElement("dialog");
    dialog.className = "shortcut-editor";
    dialog.setAttribute("aria-labelledby", "shortcut-heading");
    dialog.innerHTML = `<header><h2 id="shortcut-heading">하단 바로가기 설정</h2>
      <button type="button" data-close aria-label="닫기"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></header>
      <p>바꿀 자리를 누른 뒤 원하는 메뉴를 선택하세요.</p>
      <div class="shortcut-slots" role="group" aria-label="바꿀 자리"></div>
      <label class="shortcut-search"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input type="search" placeholder="메뉴 검색" aria-label="바로가기 메뉴 검색" autocomplete="off"></label>
      <div class="shortcut-list" role="group" aria-label="선택할 메뉴"></div>
      <div class="shortcut-summary" role="status"></div>
      <div class="shortcut-buttons"><button type="button" data-reset>기본값 복원</button><button type="button" data-save>저장</button></div>`;
    // Keep the editor outside the nav so its controls never trigger page navigation.
    nav.after(dialog);
    const slots = dialog.querySelector<HTMLElement>(".shortcut-slots")!;
    const list = dialog.querySelector<HTMLElement>(".shortcut-list")!;
    const search = dialog.querySelector<HTMLInputElement>("input")!;
    const status = dialog.querySelector<HTMLElement>(".shortcut-summary")!;
    const draft = read(bar);
    let position = 0;
    function refresh() {
      slots.innerHTML = draft.map((item, i) =>
        `<button type="button" data-slot="${i}" aria-pressed="${i === position}" aria-label="${i + 1}번 자리 ${escape(item.title)}">${pair(item)}</button>`).join("");
      const needle = search.value.trim().replaceAll(" ", "").toLowerCase();
      list.innerHTML = bar.options.map((item, index) => {
        const alias = item.page === "학사일정" ? "월중행사표" : "";
        if (!`${item.title} ${item.page} ${labels[item.page] || ""} ${alias}`.replaceAll(" ", "").toLowerCase().includes(needle)) return "";
        const selected = draft.findIndex(choice => choice.page === item.page);
        return `<button type="button" data-option="${index}" aria-pressed="${selected === position}">${pair(item, true)}${selected >= 0 ? `<small>${selected + 1}번</small>` : ""}</button>`;
      }).join("") || '<p>일치하는 메뉴가 없습니다.</p>';
    }
    const activate = (index: number) => {
      position = index;
      search.value = "";
      list.scrollTop = 0;
      refresh();
      slots.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({preventScroll:true});
      status.textContent = `${position + 1}번 자리 · ${draft[position].title}`;
    };
    slots.onclick = event => {
      const item = (event.target as Element).closest<HTMLButtonElement>("[data-slot]");
      if (item) activate(Number(item.dataset.slot));
    };
    list.onclick = event => {
      const button = (event.target as Element).closest<HTMLButtonElement>("[data-option]");
      if (!button) return;
      const next = bar.options[Number(button.dataset.option)];
      const before = draft.findIndex(item => item.page === next.page);
      if (before >= 0) draft[before] = draft[position];
      draft[position] = next;
      activate(position);
      if (before >= 0 && before !== position) status.textContent = `${before+1}번과 ${position+1}번 자리를 맞바꿨습니다.`;
    };
    search.oninput = () => { refresh(); list.scrollTop = 0; };
    const close = () => dialog.close();
    dialog.querySelector<HTMLButtonElement>("[data-close]")!.onclick = close;
    dialog.querySelector<HTMLButtonElement>("[data-reset]")!.onclick = () => {
      draft.splice(0, draft.length, ...resolveShortcuts(bar.options, bar.defaults, null));
      activate(0);
      status.textContent = "기본 구성을 적용하려면 저장을 누르세요.";
    };
    dialog.querySelector<HTMLButtonElement>("[data-save]")!.onclick = () => {
      if (!nav.isConnected || !dialog.open) return;
      if (!bar.scope) {
        status.textContent = "계정과 사용 권한을 확인한 뒤 다시 시도하세요.";
        return;
      }
      const latest = getBar();
      if (latest.scope !== bar.scope || draft.some(choice => !latest.options.some(item => item.page === choice.page))) {
        nav.innerHTML = shortcutButtons(latest, current);
        close();
        showStatusToast("접근 권한이 변경되어 바로가기를 다시 구성했습니다.");
        return;
      }
      try {
        localStorage.setItem(bar.scope, JSON.stringify(draft.map(item => item.page)));
      } catch {
        status.textContent = "저장할 수 없습니다. 브라우저의 저장 권한을 확인하고 다시 시도하세요.";
        return;
      }
      nav.innerHTML = shortcutButtons(bar, current, draft);
      close();
      showStatusToast("이 기기에 바로가기를 저장했습니다.");
    };
    dialog.onclose = () => { dialog.remove(); settings()?.focus({ preventScroll: true }); };
    dialog.onclick = event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    };
    refresh();
    status.textContent = "이 기기에서만 적용됩니다.";
    dialog.showModal();
    slots.querySelector("button")?.focus({preventScroll:true});
  };
}
