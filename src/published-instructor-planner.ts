import { compareEducationPrograms } from "./education-order";
import { spring2027Timetable } from "./timetable-2027-spring";

const days = ["", "월", "화", "수", "목", "금"];
const courses = [...spring2027Timetable].sort(compareEducationPrograms);
type Instructor = { id: string; name: string; phoneSuffix: string };
const sessionKey = "sb-gbqmrsyjxdoyusfcjlna-auth-token";
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const courseIds = new Set(courses.map(course => course.id));

function draftKey() {
  try {
    const id: unknown = JSON.parse(localStorage.getItem(sessionKey) ?? "null")?.user?.id;
    return typeof id === "string" && uuid.test(id) ? `hwasun:2027-1:instructor-drafts:${id}` : "";
  } catch { return ""; }
}

function restoreDraft(key: string): Map<string, string> {
  if (!key) return new Map();
  const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return new Map();
  return new Map(Object.entries(raw).filter((row): row is [string, string] =>
    courseIds.has(row[0]) && typeof row[1] === "string" && uuid.test(row[1]),
  ));
}

export function mountInstructorPlanner(preview: HTMLElement) {
  const panel = document.createElement("details");
  panel.className = "local-instructor-planner";
  panel.innerHTML = `<summary>과목별 강사 임시 배정</summary>
    <p>임시 배정은 이 브라우저 탭에 초안으로 저장됩니다. 새로고침하거나 다른 업무 화면을 열었다 돌아와도 유지됩니다.</p>
    <p data-draft-status role="status"></p>
    <div class="local-instructor-layout"><section><label><input type="checkbox" data-unassigned> 미배정만 보기</label><p data-count role="status"></p><ul data-courses></ul></section>
    <section><h2 data-course-title></h2><p data-directory-status role="status">강사 명부 연결 중</p>
    <label>강사 검색 <input type="search" data-search placeholder="이름 또는 전화번호 끝 네 자리" disabled></label>
    <label>검색 결과 <select data-results disabled size="5"></select></label>
    <div class="local-instructor-actions"><button type="button" data-assign disabled>임시 배정</button><button type="button" data-clear disabled>배정 해제</button><button type="button" data-new disabled>신규 강사 등록</button></div></section></div>
    <dialog class="local-instructor-dialog"><header><strong>공동 강사 명부</strong><button type="button" data-close-directory>예정 시간표로 돌아가기</button></header><div data-directory-frame></div></dialog>`;
  preview.querySelector("[data-preview-grid]")?.before(panel);
  const list = panel.querySelector("[data-courses]")!;
  const query = panel.querySelector<HTMLInputElement>("[data-search]")!;
  const results = panel.querySelector<HTMLSelectElement>("[data-results]")!;
  const onlyUnassigned = panel.querySelector<HTMLInputElement>("[data-unassigned]")!;
  const assign = panel.querySelector<HTMLButtonElement>("[data-assign]")!;
  const clear = panel.querySelector<HTMLButtonElement>("[data-clear]")!;
  const register = panel.querySelector<HTMLButtonElement>("[data-new]")!;
  const dialog = panel.querySelector("dialog")!;
  const frameHost = panel.querySelector<HTMLElement>("[data-directory-frame]")!;
  let assignments = new Map<string, string>();
  let storageKey = "";
  let selected = courses[0]?.id;
  let instructors: Instructor[] = [];
  let directoryReady = false;
  let frame: HTMLIFrameElement | undefined;
  let observer: MutationObserver | undefined;

  function paint() {
    const directory = new Map(instructors.map(item => [item.id, item.name]));
    const assigned = (id: string) => directory.get(assignments.get(id) ?? "");
    const visible = courses.filter(course => !onlyUnassigned.checked || !assigned(course.id));
    if (!visible.some(course => course.id === selected)) selected = visible[0]?.id;
    const courseButtons = visible.map(course => {
      const { title, weekday, startTime, endTime, room } = course.data;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.courseId = course.id;
      button.setAttribute("aria-pressed", String(course.id === selected));
      button.textContent = `${days[weekday]} ${startTime}–${endTime} · ${title} · ${room} · ${directoryReady ? assigned(course.id) ?? "미배정" : "명부 확인 중"}`;
      button.onclick = () => {
        selected = course.id;
        paint();
        list.querySelector<HTMLButtonElement>(`[data-course-id="${CSS.escape(course.id)}"]`)?.focus();
      };
      const row = document.createElement("li");
      row.append(button);
      return row;
    });
    list.replaceChildren(...courseButtons);
    panel.querySelector("[data-count]")!.textContent = directoryReady
      ? `전체 ${courses.length}편성 · 미배정 ${courses.filter(course => !assigned(course.id)).length}편성`
      : `전체 ${courses.length}편성`;
    panel.querySelector("[data-course-title]")!.textContent = courses.find(course => course.id === selected)?.data.title || "선택할 과목이 없습니다";
    const current = results.value || (selected ? assignments.get(selected) : "");
    const search = query.value.normalize("NFC").trim().toLocaleLowerCase("ko-KR");
    results.replaceChildren(...instructors.filter(item => !search || item.name.toLocaleLowerCase("ko-KR").includes(search) || item.phoneSuffix.includes(search)).map(item =>
      new Option(item.name + (item.phoneSuffix ? ` · 연락처 끝 ${item.phoneSuffix}` : ""), item.id, false, item.id === current),
    ));
    query.disabled = results.disabled = !directoryReady || !selected;
    assign.disabled = !directoryReady || !selected || !results.value;
    clear.disabled = !directoryReady || !selected || !assigned(selected);
  }

  function readDirectory() {
    const doc = frame?.contentDocument;
    const workspace = doc?.querySelector("#people-workspace");
    const table = workspace?.querySelector(".pw-instructor-table");
    const previous = directoryReady;
    directoryReady = !!doc?.querySelector("#portal-logout") && !!table;
    if (!directoryReady) {
      storageKey = "";
      if (previous) assignments.clear();
    }
    instructors = directoryReady ? Array.from(table!.querySelectorAll<HTMLTableRowElement>("tr[data-pw-person]"), row => {
      const phone = row.cells[2]?.firstChild?.textContent?.trim() ?? "";
      return { id: row.dataset.pwPerson ?? "", name: row.querySelector("th")?.textContent?.trim().normalize("NFC") ?? "",
        phoneSuffix: /^\+?[\d\s()-]{8,}$/.test(phone) ? phone.replace(/\D/g, "").slice(-4) : "" };
    }).filter(item => item.id && item.name).sort((a, b) => a.name.localeCompare(b.name, "ko")) : [];
    const add = workspace?.querySelector<HTMLButtonElement>("#pw-new");
    register.disabled = !directoryReady || !add || add.disabled;
    const key = directoryReady ? draftKey() : "";
    if (key !== storageKey) {
      storageKey = key;
      try { assignments = restoreDraft(key); }
      catch { assignments = new Map(); }
    }
    panel.querySelector("[data-directory-status]")!.textContent = directoryReady
      ? `공동 강사 명부 ${instructors.length}명 조회` : "강사 명부를 확인 중입니다. 로그인과 명부 열람 권한이 필요합니다.";
    paint();
  }

  panel.ontoggle = () => {
    if (!panel.open || frame) return;
    frame = document.createElement("iframe");
    frame.title = "강사 명부 등록";
    frame.src = "?view=people-instructors&localDirectory=1";
    frame.onload = () => {
      observer?.disconnect();
      const doc = frame?.contentDocument;
      if (!doc?.body) return;
      observer = new MutationObserver(readDirectory);
      observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
      readDirectory();
    };
    frameHost.append(frame);
  };
  panel.querySelector<HTMLButtonElement>("[data-close-directory]")!.onclick = () => dialog.close();
  register.onclick = () => {
    const add = frame?.contentDocument?.querySelector<HTMLButtonElement>("#pw-new");
    if (!add || add.disabled) return;
    dialog.showModal();
    add.click();
  };
  query.oninput = paint;
  onlyUnassigned.onchange = paint;
  results.onchange = () => { assign.disabled = !directoryReady || !selected || !results.value; };
  function saveDraft(courseId: string, instructorId?: string) {
    const status = panel.querySelector("[data-draft-status]")!;
    if (!directoryReady || !storageKey || storageKey !== draftKey()) {
      status.textContent = "로그인과 명부 연결을 다시 확인한 뒤 초안을 저장해 주세요.";
      return;
    }
    try {
      const next = restoreDraft(storageKey);
      if (instructorId) next.set(courseId, instructorId);
      else next.delete(courseId);
      if (next.size) sessionStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(next)));
      else sessionStorage.removeItem(storageKey);
      assignments = next;
      status.textContent = instructorId ? "임시 배정을 초안으로 저장했습니다." : "초안에서 임시 배정을 해제했습니다.";
      paint();
    } catch {
      status.textContent = "브라우저에 초안을 저장하지 못했습니다. 기존 초안을 유지합니다.";
    }
  }
  assign.onclick = () => {
    if (!directoryReady || !selected || !instructors.some(item => item.id === results.value)) return;
    saveDraft(selected, results.value);
  };
  clear.onclick = () => { if (selected) saveDraft(selected); };
  try { if (restoreDraft(draftKey()).size) panel.open = true; }
  catch { /* The first save reports storage restrictions if they persist. */ }
  paint();
}
