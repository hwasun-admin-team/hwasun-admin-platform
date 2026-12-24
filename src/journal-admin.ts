import { seoulToday } from "./directory-presentation";
import { educationSearchText } from "./education-order";
import { journalSessions, type JournalSnapshot, type JournalRecord } from "./journal-model";
import { escapeText as esc } from "./practical-workspace";
import "./journal-admin.css";

type Mode = "status" | "instructors";
const statusFilters = {
  all: "전체", missing: "미제출", returned: "보완 요청", submitted: "검토 대기",
  reviewed: "검토 완료", approved: "승인 완료", future: "수업 예정", undated: "일정 미정",
};
const rosterFilters = { all: "전체", linked: "계정 연결", unlinked: "미연결", unassigned: "수업 미배정" };
type Status = Exclude<keyof typeof statusFilters, "all">;
type Session = {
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
type Teacher = {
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

// Keep the list independent of the printable sheets. A pair may contain two different statuses.
export function journalAdminData(snapshot: JournalSnapshot, today = seoulToday()) {
  const sessions: Session[] = [];
  const teachers = new Map<string, Teacher>();
  if (!snapshot.canManage || !snapshot.actorId || !snapshot.projectId) return { sessions, teachers: [] };
  for (const { id, name, linked } of snapshot.instructors) {
    teachers.set(id, { name, linked, courses: [], submitted: 0, staffSubmissions: 0, missing: 0, returned: 0 });
  }
  const records = new Map<string, Map<number, JournalRecord>>();
  for (const item of snapshot.journals) {
    const key = `${item.programId}:${item.instructorId}`;
    const group = records.get(key) ?? new Map<number, JournalRecord>();
    group.set(item.session, item);
    records.set(key, group);
  }
  for (const program of snapshot.programs) {
    const { title, academicYear, semester, weekday, startTime, sessionDates } = program.data;
    const dates = [...(sessionDates ?? [])].sort();
    const term = `${academicYear}년 ${semester}학기`;
    const time = ["일월화수목금토"[weekday], startTime].filter(Boolean).join(" ");
    const course = [title, time].filter(Boolean).join(" · ");
    const id = program.instructorId;
    const teacher = id ? teachers.get(id) : undefined;
    teacher?.courses.push(`${course} (${term})`);
    const group = id ? records.get(`${program.id}:${id}`) : undefined;
    const count = journalSessions(program);
    // Shortening a term must not hide existing journals or create missing lessons in the gap.
    const numbers = Array.from({ length: count }, (_, i) => i + 1);
    group?.forEach((_, n) => { if (n > count) numbers.push(n); });
    for (const session of numbers) {
      const item = group?.get(session);
      const planned = dates[session - 1];
      const date = item?.sessionDate ?? planned ?? "";
      const rescheduled = session > count || !!item?.sessionDate && item.sessionDate !== planned;
      const status = sessionStatus(item, date, today);
      if (teacher) {
        if (status === "missing" || status === "returned") teacher[status]++;
        if (status === "submitted" || status === "reviewed" || status === "approved") {
          teacher.submitted++;
          if (item?.submittedByStaff) teacher.staffSubmissions++;
        }
      }
      sessions.push({
        programId: program.id, session, date, course, term, status,
        name: teacher?.name || (id ? program.instructorName || "명부 확인 필요" : "미배정"),
        draft: item?.status === "draft", submittedAt: item?.submittedAt ?? null,
        submittedByStaff: item?.submittedByStaff === true, rescheduled,
        action: !item || (item.status === "draft" && !rescheduled) ? null :
          status === "submitted" && snapshot.canReview && item.canReview ? "검토" :
          status === "reviewed" && snapshot.canApprove && item.canApprove ? "승인 검토" : "보기",
      });
    }
  }
  sessions.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) ||
    a.date.localeCompare(b.date) || a.name.localeCompare(b.name, "ko") ||
    a.course.localeCompare(b.course, "ko") || a.session - b.session);
  return { sessions, teachers: [...teachers.values()].sort((a, b) => a.name.localeCompare(b.name, "ko")) };
}

function sessionStatus(item: JournalRecord | undefined, date: string, today: string): Status {
  if (item) return item.status === "draft" ? "missing" : item.status;
  return !date ? "undated" : date > today ? "future" : "missing";
}

const submittedTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const badge = (text: string, tone = "") => `<span class="ja-badge" data-tone="${tone}">${text}</span>`;

function sessionRow(row: Session, index: number) {
  const { status, session, course, name, submittedAt, action } = row;
  const when = submittedAt && Number.isFinite(Date.parse(submittedAt)) ? submittedTime.format(new Date(submittedAt)) : "—";
  const label = row.draft ? "임시저장" : status === "missing" ? "미작성" : statusFilters[status];
  return `<tr>
    <th scope="row">${esc(name)}</th>
    <td>${esc(course)}<small>${esc(row.term)}</small></td>
    <td>${session}강${row.date ? `<small>${esc(row.date)}</small>` : ""}${row.rescheduled ? "<small>일정 변경</small>" : ""}</td>
    <td>${badge(label, status)}</td>
    <td><span class="ja-mobile">제출일시 </span>${when}${row.submittedByStaff ? "<small>직원 대리 제출</small>" : ""}</td>
    <td>${action ? `<button type="button" data-session="${index}" aria-label="${esc(name)} ${esc(course)} ${session}강 ${action}">${action}</button>` : ""}</td>
  </tr>`;
}

function teacherRow(row: Teacher) {
  const progress = row.submitted || row.missing || row.returned
    ? `제출 ${row.submitted} · 미제출 ${row.missing} · 보완 ${row.returned}` : "—";
  return `<tr>
    <th scope="row">${esc(row.name)}</th>
    <td><span class="ja-mobile">계정 </span>${row.linked ? badge("연결", "approved") : badge("미연결", "missing")}</td>
    <td>${row.courses.map(esc).join("<br>") || "수업 미배정"}</td>
    <td>${progress}${row.staffSubmissions ? `<small>직원 대리 제출 ${row.staffSubmissions}건 포함</small>` : ""}</td>
  </tr>`;
}

const initial = () => ({ filter: "all", query: "", term: "", page: 0 });
const destinations = { "강사·계약": "강사 등록·수업 배정", "사용자·권한": "계정 연결 관리" };

export class JournalAdmin {
  private panel: HTMLElement | null = null;
  private scope = "";
  private state = { status: initial(), instructors: initial() };

  clear() {
    this.panel?.remove();
    this.panel = null;
    this.scope = "";
    this.state = { status: initial(), instructors: initial() };
  }

  mount(root: HTMLElement, mode: Mode, snapshot: JournalSnapshot, open: (programId: string, session: number) => void,
    go: (page: string) => void, canOpenPage: (page: string) => boolean = () => false) {
    if (!snapshot.canManage || !snapshot.actorId || !snapshot.projectId) {
      this.clear();
      root.replaceChildren();
      return;
    }
    const scope = `${snapshot.projectId}:${snapshot.actorId}`;
    if (scope !== this.scope) this.clear();
    this.scope = scope;
    this.panel?.remove();
    const panel = this.panel = document.createElement("section");
    const state = this.state[mode];
    const roster = mode === "instructors";
    const { sessions, teachers } = journalAdminData(snapshot);
    const terms = [...new Set(sessions.map(row => row.term))].sort().reverse();
    if (!terms.includes(state.term)) state.term = "";
    const filters = Object.entries(roster ? rosterFilters : statusFilters);
    const links = roster ? Object.entries(destinations).filter(([page]) => canOpenPage(page)) : [];
    const heading = roster ? "강사 명부" : "교육일지 제출 현황";
    const columns = roster ? ["강사", "계정", "담당 수업", "제출 현황"] : ["강사", "과목", "회차", "상태", "제출일시", "일지"];
    panel.className = "journal-admin";
    panel.setAttribute("aria-label", heading);
    panel.innerHTML = `<div class="ja-tools">
      <label>강사·과목 검색<input type="search" autocomplete="off" value="${esc(state.query)}"></label>
      ${!roster && terms.length > 1 ? `<label>학기<select><option value="">전체 학기</option>${terms.map(term =>
        `<option${state.term === term ? " selected" : ""}>${esc(term)}</option>`).join("")}</select></label>` : ""}
      ${links.map(([page, title]) => `<button type="button" data-page="${page}">${title}</button>`).join("")}
    </div>
    <div class="ja-filters" role="group" aria-label="${roster ? "연결 및 배정" : "제출 상태"} 선택">
      ${filters.map(([key, label]) => `<button type="button" data-filter="${key}">${label} <strong></strong></button>`).join("")}
    </div>
    <p class="ja-count" role="status" tabindex="-1"></p>
    <div class="ja-list"></div>`;
    root.replaceChildren(panel);
    const count = panel.querySelector<HTMLElement>(".ja-count")!;
    const list = panel.querySelector<HTMLElement>(".ja-list")!;
    let displayed: (Session | Teacher)[] = [];
    const render = () => {
      const query = educationSearchText(state.query);
      const rows: (Session | Teacher)[] = roster ? teachers.filter(row =>
        educationSearchText([row.name, ...row.courses].join(" ")).includes(query)) : sessions.filter(row =>
        (!state.term || state.term === row.term) && educationSearchText(row.name + row.course).includes(query));
      const matches = (row: Session | Teacher, key: string) => key === "all" || ("status" in row
        ? row.status === key : key === "unassigned" ? !row.courses.length : key === (row.linked ? "linked" : "unlinked"));
      panel.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach(button => {
        const key = button.dataset.filter!;
        button.setAttribute("aria-pressed", String(state.filter === key));
        button.querySelector("strong")!.textContent = String(rows.filter(row => matches(row, key)).length);
      });
      const filtered = rows.filter(row => matches(row, state.filter));
      const pages = Math.ceil(filtered.length / pageSize);
      state.page = Math.max(0, Math.min(pages - 1, state.page));
      displayed = filtered.slice(state.page * pageSize, (state.page + 1) * pageSize);
      count.textContent = `${filtered.length}${roster ? "명" : "건"}${pages > 1 ? ` · ${state.page + 1} / ${pages}쪽` : ""}`;
      list.innerHTML = displayed.length ? `<table aria-label="${heading}">
        <thead><tr>${columns.map(label => `<th scope="col">${label}</th>`).join("")}</tr></thead>
        <tbody>${displayed.map((row, i) => "status" in row ? sessionRow(row, i) : teacherRow(row)).join("")}</tbody>
      </table>${pages > 1 ? `<div class="ja-pager">
        <button type="button" data-move="-1" ${state.page === 0 ? "disabled" : ""}>이전 쪽</button>
        <button type="button" data-move="1" ${state.page === pages - 1 ? "disabled" : ""}>다음 쪽</button>
      </div>` : ""}` : `<p class="ja-empty">${state.query || state.term || state.filter !== "all" ? "조건에 맞는 결과가 없습니다." :
        roster ? "표시할 수 있는 강사가 없습니다." : "표시할 수 있는 수업이 없습니다."}</p>`;
    };
    panel.querySelector("input")!.oninput = event => {
      state.query = (event.currentTarget as HTMLInputElement).value;
      state.page = 0;
      render();
    };
    const select = panel.querySelector("select");
    if (select) select.onchange = () => { state.term = select.value; state.page = 0; render(); };
    panel.onclick = event => {
      if (this.panel !== panel || !snapshot.canManage) return;
      const button = (event.target as Element).closest("button");
      if (!button || button.disabled) return;
      const { filter, move, page, session } = button.dataset;
      if (filter) { state.filter = filter; state.page = 0; render(); }
      if (move) { state.page += Number(move); render(); count.focus(); }
      if (page && links.some(([name]) => name === page) && canOpenPage(page)) go(page);
      if (session !== undefined) {
        const row = displayed[Number(session)];
        if (row && "session" in row && row.action) open(row.programId, row.session);
      }
    };
    render();
  }
}
