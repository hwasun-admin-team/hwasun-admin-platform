import { seoulToday } from "./directory-presentation";
import { educationSearchText } from "./education-order";
import { journalIndex, journalSessions, weeklyJournal, openEndedJournal, type JournalSnapshot, type JournalRecord } from "./journal-model";
import { escapeText as esc } from "./practical-workspace";
import { rolePageRoleLabels, type RolePageAccessRole } from "./role-page-access-types";
import { createDutySearch, createDutySearchIndex } from "./shared-duty-search";
import "./journal-admin.css";

type Mode = "status" | "instructors";
const statusFilters = {
  all: "전체", missing: "미제출", returned: "보완 요청", submitted: "검토 대기",
  reviewed: "검토 완료", approved: "승인 완료", future: "수업 예정", undated: "일정 미정",
};
const rosterFilters = { all: "전체", linked: "계정 연결", unlinked: "미연결", unassigned: "수업 미배정" };
type Status = Exclude<keyof typeof statusFilters, "all">;
type Assign = (instructorId: string, managerId: string | null, expectedRevision: number) => Promise<void>;
type Assignment = {
  managerId?: string | null;
  managerName: string;
  managerUnavailable: boolean;
};
type Session = Assignment & {
  instructorId: string | null;
  programId: string;
  session: number;
  date: string;
  name: string;
  course: string;
  term: string;
  status: Status;
  draft: boolean;
  submittedAt: string | null;
  submittedByStaff: boolean;
  rescheduled: boolean;
  action: "검토" | "승인 검토" | "보기" | null;
};
type Teacher = Assignment & {
  id: string;
  managerRevision: number;
  name: string;
  linked: boolean;
  courses: string[];
  submitted: number;
  staffSubmissions: number;
  missing: number;
  returned: number;
};
const order: Status[] = ["submitted", "reviewed", "returned", "missing", "approved", "future", "undated"];
const pageSize = 20;

// Keep same-name people distinct in the roster, the assignment confirmation and searches.
function distinctNames(people: { id: string; name: string }[]) {
  const groups = new Map<string, string[]>();
  for (const { id, name } of people) {
    const key = educationSearchText(name);
    const group = groups.get(key) ?? [];
    group.push(id);
    groups.set(key, group);
  }
  const labels = new Map<string, string>();
  for (const { id, name } of people) {
    const group = groups.get(educationSearchText(name))!;
    const suffix = id.slice(-6);
    const tag = group.some(other => other !== id && other.endsWith(suffix)) ? String(group.indexOf(id) + 1) : suffix;
    labels.set(id, group.length > 1 ? `${name} (구분 ${tag})` : name);
  }
  return labels;
}

export function managerMatches(row: Assignment, filter: string, actorId: string) {
  if (filter === "mine") return !!actorId && !row.managerUnavailable && row.managerId === actorId;
  if (filter === "unassigned") return row.managerUnavailable || row.managerId === null;
  return true;
}

// Keep the list independent of the printable sheets. A pair may contain two different statuses.
export function journalAdminData(snapshot: JournalSnapshot, today = seoulToday()) {
  const sessions: Session[] = [];
  const teachers = new Map<string, Teacher>();
  if ((!snapshot.canManage && !snapshot.overviewOnly) || !snapshot.actorId || !snapshot.projectId) return { sessions, teachers: [] };
  // A partial directory can omit an instructor whose assigned class is still visible.
  const people = new Map(snapshot.instructors.map(({ id, name }) => [id, name]));
  for (const p of snapshot.programs) {
    if (p.instructorId && !people.has(p.instructorId)) people.set(p.instructorId, p.instructorName || "명부 확인 필요");
  }
  const names = distinctNames(Array.from(people, ([id, name]) => ({ id, name })));
  const managers = distinctNames(snapshot.managers ?? []);
  for (const person of [...snapshot.instructors].sort((a, b) => a.name.localeCompare(b.name, "ko"))) {
    const { id, linked, managerId, managerName, managerUnavailable, managerRevision } = person;
    teachers.set(id, {
      id, name: names.get(id)!, linked, courses: [], submitted: 0, staffSubmissions: 0, missing: 0, returned: 0,
      managerId: snapshot.overviewOnly && !managerName ? null : managerId,
      managerRevision: managerRevision ?? 0, managerUnavailable: !!managerUnavailable,
      managerName: managerUnavailable ? "재지정 필요" : managerId ? managers.get(managerId) || managerName || "지정됨"
        : managerName || (snapshot.overviewOnly || managerId === null ? "미지정" : "확인 필요"),
    });
  }
  const records = journalIndex(snapshot.journals);
  for (const program of snapshot.programs) {
    const { title, academicYear, semester, weekday, startTime, sessionDates } = program.data;
    const dates = [...(sessionDates ?? [])].sort();
    const term = `${academicYear}년 ${semester}학기`;
    const time = ["일월화수목금토"[weekday], startTime].filter(Boolean).join(" ");
    const course = [title, time].filter(Boolean).join(" · ");
    const id = program.instructorId;
    const teacher = id ? teachers.get(id) : undefined;
    // An assignee may have journal permission without the instructor directory.
    const mine = !!id && !teacher && !snapshot.overviewOnly && program.assignedToMe === true;
    teacher?.courses.push(`${course} (${term})`);
    const group = records(program);
    const count = journalSessions(program);
    // Shortening a term must not hide existing journals or create missing lessons in the gap.
    const numbers = Array.from({ length: count }, (_, i) => i + 1);
    group.forEach((_, n) => { if (n > count) numbers.push(n); });
    for (const session of numbers) {
      const item = group.get(session);
      const planned = dates[session - 1];
      const date = item?.sessionDate ?? planned ?? "";
      const rescheduled = session > count && !openEndedJournal(program) ||
        !!item?.sessionDate && !weeklyJournal(program) && item.sessionDate !== planned;
      const status = sessionStatus(item, date, today);
      if (teacher) {
        if (status === "missing" || status === "returned") teacher[status]++;
        if (status === "submitted" || status === "reviewed" || status === "approved") {
          teacher.submitted++;
          if (item?.submittedByStaff) teacher.staffSubmissions++;
        }
      }
      sessions.push({
        programId: program.id, instructorId: id, session, date, course, term, status,
        name: id ? names.get(id)! : "미배정",
        managerId: mine ? snapshot.actorId : teacher?.managerId, managerUnavailable: !!teacher?.managerUnavailable,
        managerName: mine ? "내 담당" : teacher?.managerName || (id ? "확인 필요" : "—"),
        draft: item?.status === "draft", submittedAt: item?.submittedAt ?? null,
        submittedByStaff: item?.submittedByStaff === true, rescheduled,
        action: snapshot.overviewOnly || !item || (item.status === "draft" && !rescheduled) ? null :
          status === "submitted" && snapshot.canReview && item.canReview ? "검토" :
          status === "reviewed" && snapshot.canApprove && item.canApprove ? "승인 검토" : "보기",
      });
    }
  }
  sessions.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) ||
    a.date.localeCompare(b.date) || a.name.localeCompare(b.name, "ko") ||
    a.course.localeCompare(b.course, "ko") || a.session - b.session);
  return { sessions, teachers: snapshot.overviewOnly ? [] : [...teachers.values()] };
}

function sessionStatus(item: JournalRecord | undefined, date: string, today: string): Status {
  if (item) return item.status === "draft" ? "missing" : item.status;
  return !date ? "undated" : date > today ? "future" : "missing";
}

const submittedTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const badge = (text: string, tone = "") => `<span class="ja-badge" data-tone="${tone}">${text}</span>`;

function managerCell(row: Session | Teacher, assignable = false) {
  const action = row.managerId || row.managerUnavailable ? "변경" : "지정";
  return `<td class="ja-manager"><span class="ja-mobile">담당자 </span><span${row.managerUnavailable ? ' class="ja-warning"' : ""}>${esc(row.managerName)}</span>
    ${assignable && "id" in row ? `<button type="button" data-assign-manager="${esc(row.id)}" aria-label="${esc(row.name)} 담당자 ${action}">담당자 ${action}</button>` : ""}</td>`;
}

function sessionRow(row: Session, index: number, overview: boolean, selected: boolean) {
  const { status, session, course, name, submittedAt, action } = row;
  const when = submittedAt && Number.isFinite(Date.parse(submittedAt)) ? submittedTime.format(new Date(submittedAt)) : "—";
  const label = row.draft ? "임시저장" : status === "missing" ? "미작성" : statusFilters[status];
  return `<tr>
    <th scope="row">${row.instructorId && !selected
      ? `<a href="#ja-breakdown" data-ja-pick="${index}" aria-label="${esc(name)} 강사별 현황">${esc(name)}</a>` : esc(name)}</th>
    ${managerCell(row)}
    <td>${esc(course)}<small>${esc(row.term)}</small></td>
    <td>${session}강${row.date ? `<small>${esc(row.date)}</small>` : ""}${row.rescheduled ? "<small>일정 변경</small>" : ""}</td>
    <td>${badge(label, status)}</td>
    <td><span class="ja-mobile">제출일시 </span>${when}${row.submittedByStaff ? "<small>직원 대리 제출</small>" : ""}</td>
    ${overview ? "" : `<td>${action ? `<div class="ja-row-actions">
      <button type="button" data-session="${index}" aria-label="${esc(name)} ${esc(course)} ${session}강 ${action}">${action}</button>
      ${action === "검토" || action === "승인 검토"
        ? `<button type="button" data-ja-return="${index}" aria-label="${esc(name)} ${esc(course)} ${session}강 보완 요청">보완 요청</button>` : ""}
    </div>` : ""}</td>`}
  </tr>`;
}

function teacherRow(row: Teacher, assignable: boolean) {
  const progress = row.submitted || row.missing || row.returned
    ? `제출 ${row.submitted} · 미제출 ${row.missing} · 보완 ${row.returned}` : "—";
  return `<tr>
    <th scope="row">${esc(row.name)}</th>
    ${managerCell(row, assignable)}
    <td><span class="ja-mobile">계정 </span>${row.linked ? badge("연결", "approved") : badge("미연결", "missing")}</td>
    <td>${row.courses.map(esc).join("<br>") || "수업 미배정"}</td>
    <td>${progress}${row.staffSubmissions ? `<small>직원 대리 제출 ${row.staffSubmissions}건 포함</small>` : ""}</td>
  </tr>`;
}

type DisplayRow = Session | Teacher;
const detailLabels = {
  written: "작성", filed: "제출", unwritten: "미작성", returned: "보완 요청", draft: "임시저장", future: "수업 예정",
};
type Detail = keyof typeof detailLabels;
type Totals = Record<Detail, number> & {
  id: string; name: string; managerName: string;
  due: number; onRecord: number; staff: number;
};

function filed(row: Session) {
  return row.status === "submitted" || row.status === "reviewed" || row.status === "approved";
}
function written(row: Session) {
  return filed(row) || row.status === "returned" || row.draft;
}
export function matchesJournalState(row: DisplayRow, key: string) {
  if (key === "all") return true;
  if (!("status" in row)) return key === "unassigned" ? !row.courses.length : key === (row.linked ? "linked" : "unlinked");
  if (key === "written") return written(row);
  if (key === "filed") return filed(row);
  if (key === "draft") return row.draft;
  if (key === "unwritten" || key === "attention") {
    return row.status === "missing" && !row.draft || key === "attention" && row.status === "returned";
  }
  return row.status === key;
}

// Aggregate authorized, search-scoped lessons before pagination. No notes,
// contact details, lesson text or file paths are needed for this projection.
export function journalTeacherTotals(rows: Session[], today = seoulToday()) {
  const totals = new Map<string, Totals>();
  for (const row of rows) {
    const id = row.instructorId;
    if (!id) continue;
    let t = totals.get(id);
    if (!t) {
      t = { id, name: row.name, managerName: row.managerName, due: 0, onRecord: 0, staff: 0,
        written: 0, filed: 0, unwritten: 0, draft: 0, returned: 0, future: 0 };
      totals.set(id, t);
    }
    const sent = filed(row);
    if (sent) {
      t.filed++;
      if (row.submittedByStaff) t.staff++;
    }
    if (written(row)) t.written++;
    if (row.draft) t.draft++;
    else if (row.status === "missing") t.unwritten++;
    else if (row.status === "returned") t.returned++;
    else if (row.status === "future") t.future++;
    // Same denominator as the instructor's progress view. Preserve older
    // undated saved records in the written count, but not in the percentage.
    if (row.date && row.date <= today && row.status !== "undated" && row.status !== "future") {
      t.due++;
      if (sent) t.onRecord++;
    }
  }
  return [...totals.values()];
}

function searchRank(fields: string[], index: ReturnType<typeof createDutySearchIndex>, key: string) {
  return Math.min(...fields.map(field => {
    const text = index(field).compact;
    return text === key ? 0 : text.startsWith(key) ? 1 : text.includes(key) ? 2 : 3;
  }));
}
export function journalAdminSearch<T extends DisplayRow>(rows: T[], query: string, index = createDutySearchIndex()) {
  const matches = createDutySearch(query, index);
  if (!matches) return rows;
  const key = index(query).compact;
  const result: { row: T; rank: number }[] = [];
  for (const row of rows) {
    const fields = [row.name, row.managerName, ...("status" in row ? [row.course] : row.courses)];
    if (matches(...fields)) result.push({ row, rank: searchRank(fields, index, key) });
  }
  return result.sort((a, b) => a.rank - b.rank).map(r => r.row);
}

function totalsRow(t: Totals, filter: string, selected: boolean) {
  const percent = !t.due ? null : t.due === t.onRecord ? 100 : Math.min(99, Math.round(100 * t.onRecord / t.due));
  const metric = (key: Detail) => {
    const name = detailLabels[key], value = t[key];
    const content = `<span class="ja-metric-label">${name}</span><b>${value}</b>`;
    return `<td data-ja-metric="${key}">${value
      ? `<button type="button" data-ja-detail="${key}" aria-label="${esc(t.name)} ${name} ${value}강 보기"
          aria-pressed="${selected && key === filter}">${content}</button>`
      : `<span class="ja-zero">${content}</span>`}</td>`;
  };
  return `<tr data-ja-id="${esc(t.id)}"><th scope="row">
    ${selected ? esc(t.name) : `<button type="button" data-ja-teacher="${esc(t.id)}"
      title="${t.unwritten + t.returned ? "미작성·보완 요청 보기" : "전체 회차 보기"}">${esc(t.name)}</button>`}
    <small>담당 ${esc(t.managerName)}</small>
  </th>
  <td class="ja-rate">${percent === null ? '<small>산정 전</small>' : `<div><b>${percent}%</b><small>${t.onRecord} / ${t.due}강</small></div>
    <progress aria-label="${esc(t.name)} 제출률" max="${t.due}" value="${t.onRecord}">${percent}%</progress>`}
    ${t.staff ? `<small>대리 제출 ${t.staff}강 포함</small>` : ""}</td>
    ${(Object.keys(detailLabels) as Detail[]).map(metric).join("")}</tr>`;
}

function overviewTable(totals: Totals[], filter: string, teacher: string) {
  const selected = teacher !== "";
  return `<div class="ja-summary-head">
      <h2>${selected ? "강사별 상세" : `강사별 진행 현황 <small>${totals.length}명</small>`}</h2>
      ${selected ? '<button type="button" data-ja-all>← 전체 강사</button>' : '<button type="button" data-ja-skip>회차별 목록 ↓</button>'}
    </div>
    <p>작성은 임시저장·보완 요청·제출을 합한 수예요. 제출률은 오늘까지 수업일이 정해진 강의만 계산해요.</p>
    ${totals.length ? `<div class="ja-scroll">
      <table aria-label="강사별 작성과 제출 건수"><thead><tr>
        <th scope="col">강사</th><th scope="col">제출률</th>
        ${Object.values(detailLabels).map(label => `<th scope="col">${label}</th>`).join("")}
      </tr></thead><tbody>${totals.map(t => totalsRow(t, filter, selected)).join("")}</tbody></table></div>`
      : '<p class="ja-empty">조건에 맞는 강사별 기록이 없습니다.</p>'}`;
}

const initial = () => ({ filter: "all", manager: "all", query: "", term: "", page: 0, teacher: "",
  prior: { filter: "all", page: 0, scroll: 0 } });
const destinations = { "강사·계약": "강사 등록·수업 배정", "사용자·권한": "계정 연결 관리" };

export class JournalAdmin {
  private panel: HTMLElement | null = null;
  private scope = "";
  private saving?: symbol;
  private state = { status: initial(), instructors: initial() };

  clear() {
    this.panel?.remove();
    this.saving = undefined;
    this.panel = null;
    this.scope = "";
    this.state = { status: initial(), instructors: initial() };
  }

  mount(root: HTMLElement, mode: Mode, snapshot: JournalSnapshot, open: (programId: string, session: number, requestReturn?: boolean) => void,
    go: (page: string) => void, canOpenPage: (page: string) => boolean = () => false, assign?: Assign) {
    const overview = snapshot.overviewOnly === true;
    if (!(overview ? mode === "status" : snapshot.canManage) || !snapshot.actorId || !snapshot.projectId) {
      this.clear();
      root.replaceChildren();
      return;
    }
    const scope = `${snapshot.projectId}:${snapshot.actorId}:${overview}`;
    if (scope !== this.scope) this.clear();
    this.scope = scope;
    this.panel?.remove();
    const panel = this.panel = document.createElement("section");
    const state = this.state[mode];
    const roster = mode === "instructors";
    const assignable = roster && snapshot.canAssignManagers === true && !!assign;
    const today = seoulToday();
    const { sessions, teachers } = journalAdminData(snapshot, today);
    const terms = [...new Set(sessions.map(row => row.term))].sort().reverse();
    if (!terms.includes(state.term)) state.term = "";
    const filters = Object.entries(roster ? rosterFilters : statusFilters);
    const links = roster ? Object.entries(destinations).filter(([page]) => canOpenPage(page)) : [];
    const heading = roster ? (assignable ? "강사별 담당자" : "강사 명부") : "전체 제출 현황";
    const columns = roster ? ["강사", "담당자", "계정", "담당 수업", "제출 현황"] :
      ["강사", "담당자", "과목", "회차", "상태", "제출일시", ...(overview ? [] : ["일지"])];
    panel.className = "journal-admin";
    panel.setAttribute("aria-label", heading);
    panel.innerHTML = `${overview ? '<div class="ja-overview"><h2>전체 제출 현황</h2><span class="ja-badge">조회 전용</span></div>' : ""}
    <div class="ja-tools">
      <label>강사·과목·담당자 검색<input type="search" autocomplete="off" value="${esc(state.query)}"></label>
      <label>담당자<select data-manager-filter>
        <option value="all">전체 담당자</option>
        ${overview ? "" : '<option value="mine">내 담당</option>'}
        <option value="unassigned">담당자 미지정</option>
      </select></label>
      ${!roster && terms.length > 1 ? `<label>학기<select data-term><option value="">전체 학기</option>${terms.map(term =>
        `<option${state.term === term ? " selected" : ""}>${esc(term)}</option>`).join("")}</select></label>` : ""}
      ${links.map(([page, title]) => `<button type="button" data-page="${page}">${title}</button>`).join("")}
    </div>
    ${links.some(([page])=>page==="강사·계약") && teachers.some(t=>!t.courses.length) ?
      "<small>수업 배정은 ‘강사 등록·수업 배정’에서 강사의 ‘상세·수정’을 열고 ‘담당 프로그램 연결’을 선택하세요.</small>" : ""}
    ${assignable ? '<small class="ja-tip">담당자를 지정해야 제출 알림이 갑니다. 담당자를 바꾸면 검토 대기 중인 알림도 새 담당자에게 넘어갑니다.</small>' : ""}
    ${roster ? "" : '<section class="ja-summary" aria-label="강사별 진행 현황"></section>'}
    <div class="ja-filters" role="group" aria-label="${roster ? "연결 및 배정" : "제출 상태"} 선택">
      ${filters.map(([key, label]) => `<button type="button" data-filter="${key}">${label} <strong></strong></button>`).join("")}
    </div>
    <p class="ja-count" id="ja-breakdown" role="status" tabindex="-1"></p>
    <p class="ja-confirmed" role="status"></p>
    <div class="ja-list"></div>`;
    root.replaceChildren(panel);
    const count = panel.querySelector<HTMLElement>(".ja-count")!;
    const list = panel.querySelector<HTMLElement>(".ja-list")!;
    const summary = panel.querySelector<HTMLElement>(".ja-summary");
    const searchIndex = createDutySearchIndex();
    let displayed: DisplayRow[] = [];
    let scoped: DisplayRow[] = [];
    let totals: Totals[] = [];
    let current: Totals | undefined;
    const render = (refresh = false) => {
      panel.querySelector(".ja-confirmed")!.textContent = "";
      if (refresh) {
        const allowed = (row: DisplayRow) => managerMatches(row, state.manager, snapshot.actorId);
        if (roster) {
          scoped = journalAdminSearch(teachers.filter(allowed), state.query, searchIndex);
        } else {
          const rows = journalAdminSearch(sessions.filter(row =>
            allowed(row) && (!state.term || state.term === row.term)), state.query, searchIndex);
          scoped = rows;
          totals = journalTeacherTotals(rows, today);
          // Keep the session list's existing order. The default summary sorts
          // by name, but a search must retain exact matches before initials.
          if (!state.query.trim()) totals.sort((a, b) => a.name.localeCompare(b.name, "ko"));
        }
      }
      current = totals.find(t => t.id === state.teacher);
      if (summary && (refresh || state.teacher)) {
        summary.innerHTML = overviewTable(state.teacher ? (current ? [current] : []) : totals, state.filter, state.teacher);
      }
      const rows = state.teacher ? scoped.filter(row => "status" in row && row.instructorId === state.teacher) : scoped;
      const counts = new Map<string, number>();
      for (const row of rows) {
        const key = "status" in row ? row.status : row.linked ? "linked" : "unlinked";
        counts.set(key, (counts.get(key) ?? 0) + 1);
        if ("courses" in row && !row.courses.length) counts.set("unassigned", (counts.get("unassigned") ?? 0) + 1);
      }
      panel.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach(button => {
        const key = button.dataset.filter!;
        button.setAttribute("aria-pressed", String(state.filter === key));
        button.querySelector("strong")!.textContent = String(key === "all" ? rows.length : counts.get(key) ?? 0);
      });
      const filtered = rows.filter(row => matchesJournalState(row, state.filter));
      const pages = Math.ceil(filtered.length / pageSize);
      state.page = Math.max(0, Math.min(pages - 1, state.page));
      displayed = filtered.slice(state.page * pageSize, (state.page + 1) * pageSize);
      const labels: Record<string, string> = { ...statusFilters, ...detailLabels, attention: "미작성·보완 요청" };
      count.textContent = (current ? `${current.name} · ${labels[state.filter]} ` : "") +
        `${filtered.length}${roster ? "명" : "건"}${pages > 1 ? ` · ${state.page + 1} / ${pages}쪽` : ""}`;
      list.innerHTML = displayed.length ? `<table aria-label="${heading}">
        <thead><tr>${columns.map(label => `<th scope="col">${label}</th>`).join("")}</tr></thead>
        <tbody>${displayed.map((row, i) => "status" in row ? sessionRow(row, i, overview, !!state.teacher) : teacherRow(row, assignable)).join("")}</tbody>
      </table>${pages > 1 ? `<div class="ja-pager">
        <button type="button" data-move="-1" ${state.page === 0 ? "disabled" : ""}>이전 쪽</button>
        <button type="button" data-move="1" ${state.page === pages - 1 ? "disabled" : ""}>다음 쪽</button>
      </div>` : ""}` : `<p class="ja-empty">${state.teacher || state.query || state.term || state.filter !== "all" || state.manager !== "all" ? "조건에 맞는 결과가 없습니다." :
        roster ? "표시할 수 있는 강사가 없습니다." : "표시할 수 있는 수업이 없습니다."}</p>`;
    };
    const changeScope = () => {
      if (state.teacher) state.filter = "all";
      state.teacher = "";
      state.page = 0;
      render(true);
    };
    const search = panel.querySelector("input")!;
    const searchChanged = () => {
      if (state.query !== search.value) { state.query = search.value; changeScope(); }
    };
    search.oninput = event => { if (!(event as InputEvent).isComposing) searchChanged(); };
    search.addEventListener("compositionend", searchChanged);
    const manager = panel.querySelector<HTMLSelectElement>("[data-manager-filter]")!;
    manager.value = state.manager;
    manager.onchange = () => { state.manager = manager.value; changeScope(); };
    const select = panel.querySelector<HTMLSelectElement>("[data-term]");
    if (select) select.onchange = () => { state.term = select.value; changeScope(); };
    const showResults = () => {
      count.focus({preventScroll:true});
      count.scrollIntoView({block:"start"});
    };
    const selectTeacher = (id: string, detail?: string) => {
      const t = totals.find(row => row.id === id);
      if (!summary || !t || (detail && !Object.hasOwn(detailLabels, detail))) return;
      if (!state.teacher) {
        state.prior = { filter: state.filter, page: state.page, scroll: summary.querySelector(".ja-scroll")?.scrollTop ?? 0 };
      }
      state.teacher = id;
      state.filter = detail || (t.unwritten + t.returned ? "attention" : "all");
      state.page = 0;
      render();
      showResults();
    };
    panel.onclick = event => {
      if (this.panel !== panel) return;
      const target = event.target as Element;
      const link = target.closest<HTMLAnchorElement>("[data-ja-pick]");
      if (link) {
        event.preventDefault();
        const row = displayed[Number(link.dataset.jaPick)];
        if (row && "instructorId" in row && row.instructorId) selectTeacher(row.instructorId);
        return;
      }
      const button = target.closest("button");
      if (!button || button.disabled) return;
      const { filter, move, page, session, assignManager, jaDetail, jaTeacher, jaAll, jaReturn, jaSkip } = button.dataset;
      if (jaSkip !== undefined) { showResults(); return; }
      if (jaAll !== undefined && summary) {
        const id = state.teacher;
        state.teacher = "";
        state.filter = state.prior.filter;
        state.page = state.prior.page;
        render(true);
        const scroll = summary.querySelector(".ja-scroll");
        if (scroll) scroll.scrollTop = state.prior.scroll;
        const opener = Array.from(summary.querySelectorAll<HTMLButtonElement>("[data-ja-teacher]"))
          .find(b => b.dataset.jaTeacher === id);
        (opener ?? search).focus();
        return;
      }
      if (jaTeacher || jaDetail) {
        selectTeacher(jaTeacher || button.closest<HTMLElement>("[data-ja-id]")?.dataset.jaId || "", jaDetail);
        return;
      }
      if (assignManager && assignable && assign && !this.saving) {
        const teacher = teachers.find(row => row.id === assignManager);
        if (teacher) this.chooseManager(panel, teacher, snapshot.managers ?? [], assign);
      }
      if (filter) { state.filter = filter; state.page = 0; render(); }
      if (move) { state.page += Number(move); render(); count.focus(); }
      if (page && links.some(([name]) => name === page) && canOpenPage(page)) go(page);
      if (!overview && (session !== undefined || jaReturn !== undefined)) {
        const row = displayed[Number(session ?? jaReturn)];
        if (!row || !("session" in row) || !row.action) return;
        if (jaReturn !== undefined && row.action === "보기") return;
        open(row.programId, row.session, jaReturn !== undefined);
      }
    };
    render(true);
  }

  private chooseManager(panel: HTMLElement, teacher: Teacher,
    candidates: NonNullable<JournalSnapshot["managers"]>, assign: Assign) {
    if (panel.querySelector("dialog[open]")) return;
    const names = distinctNames(candidates);
    const stale = teacher.managerUnavailable || (!!teacher.managerId && !names.has(teacher.managerId));
    const current = stale ? "unavailable" : teacher.managerId || "";
    const dialog = document.createElement("dialog");
    dialog.className = "ja-manager-dialog";
    dialog.setAttribute("aria-labelledby", "ja-manager-heading");
    dialog.innerHTML = `<form>
      <h2 id="ja-manager-heading">${esc(teacher.name)} 강사의 담당자</h2>
      <small>${esc(teacher.courses.join(" · ") || "수업 미배정")}</small>
      <p>현재 담당자 <strong>${esc(teacher.managerName)}</strong></p>
      <label>담당자 선택<select data-manager-choice autofocus>
        ${stale ? '<option value="unavailable" disabled>재지정 필요</option>' : ""}
        <option value="">${current ? "지정 해제" : "미지정"}</option>
        ${candidates.map(({ id, role }) => {
          const label = Object.hasOwn(rolePageRoleLabels, role) ? rolePageRoleLabels[role as RolePageAccessRole] : role;
          return `<option value="${esc(id)}">${esc(names.get(id)!)} · ${esc(label)}</option>`;
        }).join("")}
      </select></label>
      <p role="status"></p>
      <p role="alert"></p>
      <div class="ja-actions">
        <button type="button" data-cancel-manager>취소</button>
        <button type="submit" data-save-manager class="jw-primary">담당자 저장</button>
      </div>
    </form>`;
    panel.append(dialog);
    const form = dialog.querySelector("form")!;
    const select = dialog.querySelector("select")!;
    const save = dialog.querySelector<HTMLButtonElement>("[data-save-manager]")!;
    const cancel = dialog.querySelector<HTMLButtonElement>("[data-cancel-manager]")!;
    const note = dialog.querySelector<HTMLElement>('[role="status"]')!;
    const error = dialog.querySelector<HTMLElement>('[role="alert"]')!;
    select.value = current;
    const update = () => {
      error.textContent = "";
      save.disabled = select.value === current || (!!select.value && !names.has(select.value));
      note.textContent = save.disabled ? (candidates.length ? "변경할 담당자를 선택한 뒤 저장하세요." : "지정할 수 있는 직원이 없습니다.")
        : select.value ? `${names.get(select.value)} 님만 검토 대기 중인 일지와 새 제출 건의 알림을 받습니다.`
          : "지정을 해제하면 검토 대기 중인 알림이 사라지고 새 제출 알림도 가지 않습니다.";
    };
    update();
    select.onchange = update;
    cancel.onclick = () => dialog.close();
    dialog.oncancel = event => { if (this.saving) event.preventDefault(); };
    dialog.onclose = () => dialog.remove();
    form.onsubmit = async event => {
      event.preventDefault();
      if (this.saving || this.panel !== panel || !dialog.open || save.disabled) return;
      const next = select.value || null;
      const token = this.saving = Symbol();
      save.disabled = select.disabled = cancel.disabled = true;
      error.textContent = "";
      note.textContent = "담당자를 저장하고 있습니다.";
      try {
        await assign(teacher.id, next, teacher.managerRevision);
        if (this.saving !== token || !this.panel) return;
        if (dialog.isConnected) dialog.close();
        const message = this.panel.querySelector<HTMLElement>(".ja-confirmed")!;
        message.textContent = next ? `${teacher.name} 강사의 담당자를 ${names.get(next)} 님으로 지정했습니다.`
          : `${teacher.name} 강사의 담당자 지정을 해제했습니다.`;
        const buttons = this.panel.querySelectorAll<HTMLButtonElement>("[data-assign-manager]");
        const opener = Array.from(buttons).find(button => button.dataset.assignManager === teacher.id);
        (opener ?? this.panel.querySelector<HTMLElement>(".ja-count"))?.focus();
      } catch (e) {
        if (this.saving !== token || !dialog.isConnected) return;
        select.disabled = cancel.disabled = false;
        update();
        error.textContent = e instanceof Error && e.message ? e.message : "저장하지 못했습니다. 다시 시도해 주세요.";
        select.focus();
      } finally {
        if (this.saving === token) this.saving = undefined;
      }
    };
    dialog.showModal();
  }
}
