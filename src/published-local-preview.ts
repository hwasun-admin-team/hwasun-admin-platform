import { educationTabGroups, navigationCatalog } from "./administration-catalog";
import { mealTabLabels } from "./meals-model";
import { timetableRooms, weeklyTimetable } from "./operations-timetable";
import { spring2027Timetable } from "./timetable-2027-spring";
import { mountInstructorPlanner } from "./published-instructor-planner";

// Runs only on the loopback mirror. Use the published app's authorized controls
// for navigation and meal edits so this preview does not introduce a data path.
const added = "data-local-preview";
const direct = ":scope >";
const navigationSources = new WeakMap<HTMLElement, HTMLElement>();
const button = (label: string, click: () => void, current = false) => {
  const control = document.createElement("button");
  control.type = "button";
  control.textContent = label;
  if (current) control.setAttribute("aria-current", "page");
  control.onclick = click;
  return control;
};

function nav(label: string, controls: HTMLElement[]) {
  const element = document.createElement("nav");
  element.className = "admin-tabs";
  element.setAttribute("aria-label", label);
  element.append(...controls);
  return element;
}

const ordinaryTimetable = "?view=timetable";
const plannedTimetable = `${ordinaryTimetable}&term=2027-1`;
const isPlanned = () => new URLSearchParams(location.search).get("term") === "2027-1";

function renderTimetable(main: HTMLElement, show: boolean) {
  const original = main.querySelector<HTMLElement>("#operations-education");
  const existing = main.querySelector<HTMLElement>(`${direct} [data-local-timetable]`);
  if (!show || !original) {
    original?.removeAttribute("data-local-timetable-source");
    existing?.remove();
    return;
  }
  original.setAttribute("data-local-timetable-source", "");
  if (existing) return;

  const preview = document.createElement("section");
  preview.className = "operations-education";
  preview.setAttribute("data-local-timetable", "");
  preview.innerHTML = `<header class="oe-heading"><div><h1>2027학년도 1학기 예정 시간표</h1><p>2026년 12월 14일자 예정 편성 · 공동 원장과 별도</p></div></header>
    <div class="oe-filters"><label>강의실별 공지<select><option value="">전체 · B4</option><option>강의실 1</option><option>강의실 2</option><option>강의실 3</option></select></label><button type="button">시간표 인쇄</button></div><div data-preview-grid></div>`;
  const room = preview.querySelector("select")!;
  const grid = preview.querySelector("[data-preview-grid]")!;
  const paint = () => {
    const rows = spring2027Timetable.filter(row => !room.value || timetableRooms(row.data.room).includes(room.value));
    grid.innerHTML = weeklyTimetable(rows, "", `2027-1학기 ${room.value || "전체"} 시간표 (예정)`, room.value);
  };
  room.onchange = paint;
  preview.querySelector("button")!.onclick = () => {
    document.body.classList.toggle("oe-room-print", !!room.value);
    window.addEventListener("afterprint", () => document.body.classList.remove("oe-room-print"), { once: true });
    window.print();
  };
  paint();
  original.after(preview);
  mountInstructorPlanner(preview);
}

function organizeEducation(main: HTMLElement) {
  const original = main.querySelector<HTMLElement>(`${direct} .admin-tabs`);
  if (!original) return;
  const controls = new Map(Array.from(original.querySelectorAll<HTMLButtonElement>("button[data-go]"), item => [item.dataset.go, item]));
  const sections = educationTabGroups.map(group => {
    const members = group.screenIds.flatMap(id => {
      const screen = navigationCatalog.find(item => item.id === id);
      const control = screen && controls.get(screen.page);
      return control ? [{ id, control }] : [];
    });
    const preliminary = controls.get("예비수강신청");
    if (group.title === "학기 준비" && preliminary) {
      const recognition = members.findIndex(({ id }) => id === "EDU-10");
      members.splice(recognition < 0 ? members.length : recognition, 0, { id: "preliminary", control: preliminary });
    }
    return { title: group.title, controls: members };
  }).filter(group => group.controls.length);
  const selected = sections.find(group => group.controls.some(({ control }) => control.getAttribute("aria-current") === "page"));
  const mealControls = Array.from(main.querySelectorAll<HTMLButtonElement>(".ml-tabs button[data-ml-tab]"));
  const planned = isPlanned() && selected?.controls.some(({ id, control }) => id === "EDU-01" && control.getAttribute("aria-current") === "page");
  renderTimetable(main, !!planned);
  if (!selected) {
    const learner = controls.get("교육생");
    if (learner && controls.has("상담·지원") && learner.textContent !== "교육생 명부") learner.textContent = "교육생 명부";
    const instructorPages = ["강사·계약", "출강·대체", "강사비"];
    if (controls.has("강사·계약") && [...controls.keys()].every(page => page && instructorPages.includes(page))) {
      const ordered = instructorPages.filter(page => controls.has(page));
      if (ordered.some((page, index) => page !== [...controls.keys()][index])) {
        original.append(...ordered.map(page => controls.get(page)!));
      }
    }
    return;
  }
  mealControls[0]?.closest(".ml-tabs")?.setAttribute("data-local-hidden", "");
  const previous = main.querySelector<HTMLElement>(`${direct} [${added}]`);
  const fingerprint = JSON.stringify([selected.title, planned, [...controls].map(([page, item]) => [page, item.getAttribute("aria-current")]), mealControls.map(item => [item.dataset.mlTab, item.getAttribute("aria-pressed"), item.matches(":disabled")])]);
  const goToSection = (group: typeof selected) => {
    if (planned && group === selected) location.assign(ordinaryTimetable);
    else group.controls[0].control.click();
  };
  const sidebar = document.querySelector<HTMLElement>('#admin-sidebar .admin-nav-submenu[aria-label="교육운영 하위 메뉴"]');
  const sidebarTabs = sidebar?.nextElementSibling;
  if (sidebar && sidebarTabs?.getAttribute("data-local-education-sidebar") !== selected.title) {
    if (sidebarTabs?.hasAttribute("data-local-education-sidebar")) sidebarTabs.remove();
    const groupedSidebar = document.createElement("div");
    groupedSidebar.className = sidebar.className;
    groupedSidebar.setAttribute("role", "group");
    groupedSidebar.setAttribute("aria-label", "교육운영 업무 구분");
    groupedSidebar.setAttribute("data-local-education-sidebar", selected.title);
    groupedSidebar.append(...sections.map((group, index) => button(group.title, () => {
      main.querySelectorAll<HTMLButtonElement>(".local-preview-sections button")[index]?.click();
    }, group === selected)));
    sidebar.setAttribute("data-local-hidden", "");
    sidebar.after(groupedSidebar);
  }
  original.setAttribute("data-local-hidden", "");
  if (previous?.dataset.localPreview === fingerprint && navigationSources.get(previous) === original) return;
  previous?.remove();

  const grouped = document.createElement("div");
  grouped.setAttribute(added, fingerprint);
  navigationSources.set(grouped, original);
  const top = nav("교육운영 업무 구분", sections.map(group => button(group.title, () => goToSection(group), group === selected)));
  top.classList.add("local-preview-sections");
  grouped.append(top);

  const children = selected.controls.flatMap(({ id, control }) => {
    const label = id === "EDU-10" ? "학력인정 검토" : control.textContent?.trim() || "";
    const current = control.getAttribute("aria-current") === "page";
    const go = button(label, () => {
      if (planned && id === "EDU-01") location.assign(ordinaryTimetable);
      else control.click();
    }, current && !planned);
    if (id !== "EDU-01") return [go];
    const link = document.createElement("a");
    link.href = plannedTimetable;
    link.textContent = "예정 시간표";
    link.onclick = event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      history.pushState(history.state, "", link.href);
      enhance();
    };
    if (planned) link.setAttribute("aria-current", "page");
    return [go, link];
  });
  if (selected.controls.some(({ id }) => id === "EDU-11")) {
    grouped.append(nav("급간식 세부 탭", mealControls.map(control => {
      const id = control.dataset.mlTab as keyof typeof mealTabLabels;
      const proxy = button(mealTabLabels[id], () => {
        main.querySelector<HTMLButtonElement>(`.ml-tabs [data-ml-tab="${id}"]`)?.click();
      }, control.getAttribute("aria-pressed") === "true");
      proxy.disabled = control.matches(":disabled");
      return proxy;
    })));
  } else if (children.length > 1) grouped.append(nav(`${selected.title} 세부 탭`, children));

  original.after(grouped);
}

function arrangeDirectorSummary(main: HTMLElement) {
  const grid = main.querySelector(".admin-director-grid");
  const leave = grid?.querySelector("[data-director-leave]")?.closest("section");
  const budget = grid?.querySelector(".admin-finance-summary")?.closest("section");
  if (!grid || !leave || !budget || budget.parentElement !== grid) return;
  const summary = document.createElement("div");
  summary.className = "local-preview-director-summary";
  budget.before(summary);
  summary.append(budget, leave);
}

function enhance() {
  if (window.parent !== window) return;
  const main = document.querySelector<HTMLElement>("main#main");
  if (!main) return;
  const route = new URL(location.href);
  if (!["timetable", "education-calendar"].includes(route.searchParams.get("view") ?? "") && route.searchParams.has("term")) {
    route.searchParams.delete("term");
    history.replaceState(history.state, "", route);
  }
  organizeEducation(main);
  arrangeDirectorSummary(main);
}

let pending = false;
new MutationObserver(() => {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; enhance(); });
}).observe(document.body, { childList: true, subtree: true });
enhance();
window.addEventListener("popstate", enhance);
