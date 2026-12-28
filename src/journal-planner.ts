import { seoulToday } from "./directory-presentation";
import { journalTimeline } from "./journal-editor";
import { journalIndex, journalSessions, openEndedJournal, weeklyJournal, type JournalRecord, type JournalSnapshot } from "./journal-model";
import { escapeText as esc } from "./practical-workspace";
import { createDutySearch, createDutySearchIndex } from "./shared-duty-search";
import "./journal-planner.css";

const statuses = {
  all: "전체", saved: "저장한 일지", returned: "보완 요청", draft: "작성 중", unwritten: "미작성", missing: "미작성·날짜 선택",
  scheduled: "수업 예정", undated: "일정 미정", submitted: "제출 완료", reviewed: "검토 완료", approved: "승인 완료",
};
type Filter = keyof typeof statuses;
type Lesson = {
  id: string; n: number; title: string; term: string; room: string; start: string; end: string; weekday: number;
  weekly: boolean; date: string; topic: string; updated: string; editable: boolean; changed: boolean; byStaff: boolean;
  status: JournalRecord["status"] | "missing" | "scheduled" | "undated";
};
type WeekLesson = Lesson & { proposedDate?: string };
const days = "일월화수목금토";
// Match the dashboard's March–August first semester and September–February second semester.
function termOf(date: string) {
  const month = +date.slice(5, 7);
  return `${+date.slice(0, 4) - Number(month < 3)}년 ${month >= 3 && month <= 8 ? 1 : 2}학기`;
}
const dayOf = (value: string) => new Date(value + "T00:00:00Z").getUTCDay();
const shift = (value: string, n: number) => {
  const date = new Date(value + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
};
const shortDate = (date: string) => `${+date.slice(5, 7)}월 ${+date.slice(8)}일`;
const fullDate = (date: string) => date ? `${date.slice(0, 4)}. ${+date.slice(5, 7)}. ${+date.slice(8)}. (${days[dayOf(date)]})` : "일정 미정";
const time = (row: Lesson) => [row.start, row.end].filter(Boolean).join("–");
const isSaved = (row: Lesson) => !["missing", "scheduled", "undated"].includes(row.status);
const resume = (row: Lesson) => row.status === "returned" || row.status === "draft";
const action = (row: Lesson) => !row.editable ? "보기" : row.status === "returned" ? "보완하기" : row.status === "draft" ? "이어쓰기" : "작성하기";

// Read the same session numbers and original lesson dates as the editor. Never
// index or display the lesson body, correction reason or attachment paths here.
export function plannerRows(data: JournalSnapshot): Lesson[] {
  if (!data.actorId || !data.projectId || data.canManage || data.overviewOnly) return [];
  const result: Lesson[] = [];
  const records = journalIndex(data.journals), today = seoulToday();
  for (const program of data.programs) {
    if (!program.instructorId || !program.data.active ||
        ("instructorId" in data && data.instructorId !== program.instructorId)) continue;
    const { title, room, startTime, endTime, academicYear, semester, weekday } = program.data;
    const weekly = weeklyJournal(program);
    // The editor supplies one additional writable session for an open-ended weekly course.
    const count = openEndedJournal(program) ? 500 : journalSessions(program);
    for (const { n, date, record, due, changed } of journalTimeline(data, program, 0, records(program), today)) {
      if (n > count && !record) continue;
      result.push({
        id: program.id, n, title, room, weekday, start: startTime, end: endTime, term: `${academicYear}년 ${semester}학기`,
        weekly, date: date || "", topic: record?.topic || "", updated: record?.updatedAt || "", changed, byStaff: !!record?.submittedByStaff,
        status: record?.status ?? (!date ? "undated" : due ? "missing" : "scheduled"),
        editable: program.canWrite && due && (!record || record.status === "draft" || record.status === "returned"),
      });
    }
  }
  return result;
}

// Count confirmed dates through today, never weekly placeholders or suggested
// dates. The saved record's actual lesson date takes precedence over a plan.
export function journalProgress(rows: Lesson[], today = seoulToday()) {
  const elapsed = rows.filter(r => r.date && r.date <= today && r.status !== "scheduled" && r.status !== "undated");
  const sent = elapsed.filter(r => r.status === "submitted" || r.status === "reviewed" || r.status === "approved");
  return {
    total: elapsed.length, submitted: sent.length, staff: sent.filter(r => r.byStaff).length,
    // A rounded 100% should never mask a remaining lesson.
    percent: !elapsed.length ? null : sent.length === elapsed.length ? 100 :
      Math.min(99, Math.round(100 * sent.length / elapsed.length)),
    returned: rows.filter(r => r.status === "returned").length,
    draft: rows.filter(r => r.status === "draft").length,
    unwritten: rows.filter(r => r.status === "missing").length,
    scheduled: rows.filter(r => r.status === "scheduled").length,
  };
}

function progressCard(rows: Lesson[]) {
  const info = journalProgress(rows);
  const buttons = (["returned","draft","unwritten","scheduled"] as const).map(key => {
    const value = info[key], name = statuses[key];
    return `<button type="button" data-jp-progress="${key}" ${value ? "" : "disabled"}
      aria-label="${name} ${value}강${value ? " 목록 보기" : ""}">
      <span>${name}</span><strong>${value}<small>강</small></strong>${value ? '<i aria-hidden="true">›</i>' : ""}
    </button>`;
  }).join("");
  const description = !info.total ? (rows.some(r => r.status === "undated") ? "수업일을 저장하면 보여요" : "첫 수업일부터 보여요") :
    info.percent === 100 ? `<strong>${info.total}강 모두 제출했어요</strong>` : `${info.total}강 중 <strong>${info.submitted}강 제출</strong>`;
  return `<section class="jp-summary" aria-label="내 제출 현황">
    <div class="jp-progress">
      <div class="jp-circle" ${info.percent === null ? 'aria-hidden="true"' : `role="img" aria-label="제출률 ${info.percent}%"`}>
        <svg viewBox="0 0 72 72" aria-hidden="true" fill="none" stroke-width="6">
          <circle stroke="#d6ebe3" cx="36" cy="36" r="31"/>
          <circle stroke="currentColor" cx="36" cy="36" r="31" pathLength="100" transform="rotate(-90 36 36)"
            stroke-dasharray="${info.percent ?? 0} 100"/>
        </svg>
        <b>${info.percent === null ? "–" : info.percent + "%"}</b>
      </div>
      <div class="jp-summary-text">
        <h2>내 제출 현황</h2><p>${description}</p>
        <small>오늘까지 · 날짜 미정 제외${info.staff ? `<br>직원 대리 제출 ${info.staff}강 포함` : ""}</small>
      </div>
    </div>
    <div class="jp-counts">${buttons}</div>
  </section>`;
}

function nextAfterLast(rows: Lesson[]) {
  // The course shortcut advances beyond the highest saved session, even if
  // an earlier lesson was edited later. Explicit date buttons never use it.
  const saved = rows.filter(isSaved);
  const last = saved.at(-1);
  const next = rows.find(r => !isSaved(r) && r.n > (last?.n ?? 0));
  return { saved, last, next };
}

function chooseLesson(rows: Lesson[]) {
  const { saved, last, next } = nextAfterLast(rows);
  if (next) return next;
  return saved.find(r => r.status === "returned") ?? saved.find(r => r.status === "draft")
    ?? rows.find(r => !isSaved(r)) ?? last;
}

export function suggestedSession(data: JournalSnapshot, id: string): number {
  return chooseLesson(plannerRows(data).filter(r => r.id === id))?.n ?? 0;
}

function groupCourses(rows: Lesson[]) {
  const groups = new Map<string, Lesson[]>();
  for (const row of rows) {
    const group = groups.get(row.id) ?? [];
    group.push(row);
    groups.set(row.id, group);
  }
  return groups;
}

export function journalWeek(rows: Lesson[], anchor: string) {
  const monday = shift(anchor, -(dayOf(anchor) + 6) % 7);
  const dates = Array.from({ length: 7 }, (_, i) => shift(monday, i));
  const dated = rows.filter(row => row.date);
  const week = dates.map(date => ({ date, lessons: dated.filter(row => row.date === date) as WeekLesson[] }));
  // A recurring card proposes a date. Its session remains undated until saved.
  // A real entry for this day always wins, including an unfinished first lesson.
  for (const lessons of groupCourses(rows.filter(row => row.weekly)).values()) {
    const day = week[(lessons[0].weekday + 6) % 7];
    if (!day || day.lessons.some(row => row.id === lessons[0].id)) continue;
    const next = nextAfterLast(lessons).next ?? lessons.find(row => !isSaved(row));
    if (next) day.lessons.push({ ...next, proposedDate: day.date });
  }
  for (const day of week) day.lessons.sort((a, b) => a.start.localeCompare(b.start) ||
    a.title.localeCompare(b.title, "ko") || b.term.localeCompare(a.term) || a.n - b.n);
  const count = week.reduce((total, day) => total + day.lessons.length, 0);
  const nearest = !count && dated.length ? dated.reduce((best, row) =>
    Math.abs(Date.parse(row.date) - Date.parse(anchor)) < Math.abs(Date.parse(best.date) - Date.parse(anchor)) ? row : best).date : "";
  return { week, count, nearest, monday, sunday: dates[6] };
}

const stateName = (row: Lesson) => row.status === "missing" ? "미작성" : statuses[row.status];
function badge(row: Lesson, text = row.weekly && row.status === "undated" ? "날짜 선택" : stateName(row)) {
  return `<span class="jp-status" data-state="${row.status}">${text}</span>`;
}
function target(row: Lesson, kind: "open" | "suggest" | "resume" = "open") {
  return `type="button" data-jp-${kind}="${esc(row.id)}" data-jp-session="${row.n}"`;
}
function slot(row: WeekLesson, today: string) {
  const proposed = row.proposedDate;
  const state = proposed ? proposed > today ? "수업 예정" : "날짜 확인" : stateName(row);
  const label = [row.weekly && "매주", row.term, fullDate(proposed || row.date), time(row), row.title,
    row.n + "강", state, proposed ? "" : action(row)].filter(Boolean).join(" · ");
  const recurring = row.weekly ? `<span class="jp-term" data-other-term="${row.term !== termOf(today)}">매주 · ${esc(row.term)}</span>` : "";
  return `<button ${target(row)} ${proposed ? `data-jp-proposed="${proposed}"` : ""} class="jp-slot" aria-label="${esc(label)}">
    <span class="jp-clock">${recurring}${esc(time(row))}</span><strong>${esc(row.title)}</strong>
    <small>${row.n}강${row.room ? " · " + esc(row.room) : ""}</small>${badge(row, state)}</button>`;
}

function shortcuts(rows: Lesson[]) {
  const groups = Array.from(groupCourses(rows).values(), lessons => {
    const pick = chooseLesson(lessons)!;
    const pending = lessons.filter(resume).sort((a, b) => Number(b.status === "returned") - Number(a.status === "returned") ||
      b.updated.localeCompare(a.updated));
    const priority = pending[0]?.status === "returned" ? 0 : pending.length ? 1 : pick.editable ? 2 : 3;
    return { pick, pending, priority };
  }).sort((a, b) => a.priority - b.priority || a.pick.title.localeCompare(b.pick.title, "ko") || a.pick.start.localeCompare(b.pick.start));
  return groups.map(({ pick, pending }) => {
    const date = pick.date ? fullDate(pick.date) : pick.weekly ? `매주 ${days[pick.weekday]}요일` : "일정 미정";
    return `<div class="jp-course">
      <button ${target(pick, "suggest")} class="jp-next">
        <span><strong>${esc(pick.title)}</strong><small>${esc([pick.term, date, time(pick)].filter(Boolean).join(" · "))}</small></span>
        <span class="jp-go">${pick.n}강 ${action(pick)} <span aria-hidden="true">›</span></span>
      </button>
      ${pending.filter(row => row !== pick).map(row => `<button ${target(row, "resume")} class="jp-resume" data-state="${row.status}"
        aria-label="${esc(pick.title)} ${row.n}강 ${action(row)}"><span>${row.n}강 · ${fullDate(row.date)}</span><b>${action(row)}</b></button>`).join("")}
    </div>`;
  }).join("");
}

export function weekView(rows: Lesson[], anchor: string, today: string) {
  const { week, monday, sunday, count, nearest } = journalWeek(rows, anchor);
  const recurring = week.some(day => day.lessons.some(row => row.proposedDate));
  const last = (monday.slice(0, 4) !== sunday.slice(0, 4) ? sunday.slice(0, 4) + "년 " : "") + shortDate(sunday);
  return `<section class="jw-card jp-week" data-jp-week="${monday}" aria-label="내 주간 시간표">
    <div class="jp-heading">
      <h2 aria-live="polite" tabindex="-1" data-jp-range>${monday.slice(0, 4)}년 ${shortDate(monday)} – ${last} <small>수업 ${count}건</small></h2>
      <div class="jp-nav">
        <button type="button" data-jp-move="-7" aria-label="이전 주">‹</button>
        <button type="button" data-jp-move="0">이번 주</button>
        <button type="button" data-jp-move="7" aria-label="다음 주">›</button>
      </div>
    </div>
    <div class="jp-days${count ? "" : " jp-empty-week"}">${week.map(({ date, lessons }) =>
      `<section data-jp-weekday="${date}" class="jp-day${lessons.length ? " jp-busy" : ""}">
        <h3><time datetime="${date}" ${today === date ? 'aria-current="date"' : ""}>
          <span>${days[dayOf(date)]}</span><b>${+date.slice(8)}</b></time></h3>
        ${lessons.map(row => slot(row, today)).join("")}
      </section>`).join("")}
    </div>
    ${recurring ? '<p class="jp-date-hint">‘매주’ 수업은 선택한 주의 날짜가 먼저 표시됩니다. 실제 수업일을 확인하고 저장하세요.</p>' : ""}
    ${count ? "" : `<div class="jp-empty"><p>이 주에는 수업 일정이 없습니다.</p>
      ${nearest ? `<button type="button" data-jp-jump="${esc(nearest)}">${fullDate(nearest)} 수업 주로 이동</button>` : ""}</div>`}
  </section>
  <section class="jp-shortcuts"><h2>과목별 바로가기</h2><div class="jp-grid">${shortcuts(rows)}</div></section>`;
}

const priority: Record<Lesson["status"], number> = {
  returned: 0, draft: 1, missing: 2, scheduled: 3, submitted: 4, reviewed: 4, approved: 4, undated: 5,
};
const compareLessons = (a: Lesson, b: Lesson) => priority[a.status] - priority[b.status] ||
  Number(!a.date) - Number(!b.date) || (a.status === "scheduled" ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)) ||
  a.start.localeCompare(b.start) || a.title.localeCompare(b.title, "ko") || a.id.localeCompare(b.id) || a.n - b.n;

function matchesFilter(row: Lesson, filter: Filter) {
  return filter === "all" || filter === row.status || filter === "saved" && isSaved(row) ||
    filter === "unwritten" && row.status === "missing" ||
    filter === "missing" && row.weekly && row.status === "undated";
}

export function journalMatches(rows: Lesson[], filter: Filter, query: string) {
  const scoped = rows.filter(row => matchesFilter(row, filter));
  const index = createDutySearchIndex();
  const matches = createDutySearch(query, index);
  if (!matches) return scoped.sort(compareLessons);
  const key = index(query).value.replace(/\s+/gu, "");
  const ranked: { row: Lesson; rank: number }[] = [];
  for (const row of scoped) {
    const fields = [row.title, row.topic, row.date, row.n + "강", row.term, row.room];
    if (!matches(...fields)) continue;
    const rank = Math.min(...fields.map(field => {
      const value = index(field).value.replace(/\s+/gu, "");
      return value === key ? 0 : value.startsWith(key) ? 1 : value.includes(key) ? 2 : 3;
    }));
    ranked.push({ row, rank });
  }
  return ranked.sort((a, b) => a.rank - b.rank || compareLessons(a.row, b.row)).map(match => match.row);
}

function historyRow(row: Lesson) {
  return `<li><button ${target(row)} class="jp-entry">
    <span><b>${row.weekly && !row.date ? `매주 ${days[row.weekday]}요일` : fullDate(row.date)}</b><small>${esc(time(row))}${row.changed ? " · 일정 변경" : ""}</small></span>
    <span><strong>${esc(row.title)} · ${row.n}강</strong>
      <small>${esc([row.term, row.topic || row.room, row.byStaff && "직원 대리 제출"].filter(Boolean).join(" · "))}</small></span>
    ${badge(row)}<span class="jp-go">${action(row)} <span aria-hidden="true">›</span></span>
  </button></li>`;
}

export class JournalPlanner {
  private scope = "";
  private anchor = "";
  private filter: Filter = "all";
  private query = "";
  reset() {
    this.scope = this.anchor = this.query = "";
    this.filter = "all";
  }

  render(panel: HTMLElement, mode: "week" | "mine", data: JournalSnapshot, open: (id: string, n: number, proposedDate?: string) => void,
      showList: () => void) {
    const scope = JSON.stringify([data.projectId, data.actorId, data.programs.map(p => [p.id, p.instructorId])]);
    if (this.scope !== scope) { this.reset(); this.scope = scope; }
    const rows = plannerRows(data);
    if (!rows.length) {
      panel.innerHTML = '<section class="jw-card"><h2>배정된 수업이 없습니다</h2><p>정규 수업은 교육팀에 배정을 요청하세요. 특강은 ‘특강·활동 일지’에서 작성하세요.</p></section>';
      return;
    }
    panel.innerHTML = progressCard(rows) + '<div class="jp-planner"></div>';
    const host = panel.querySelector<HTMLElement>(".jp-planner")!;
    panel.querySelectorAll<HTMLButtonElement>("[data-jp-progress]").forEach(button => {
      button.onclick = () => {
        if (!host.isConnected || button.disabled) return;
        this.query = "";
        this.filter = button.dataset.jpProgress as Filter;
        showList();
      };
    });
    host.onclick = event => {
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-jp-session]") : null;
      if (!button || !host.isConnected) return;
      const id = button.dataset.jpOpen || button.dataset.jpSuggest || button.dataset.jpResume;
      const n = Number(button.dataset.jpSession);
      const row = rows.find(item => item.id === id && item.n === n);
      if (!row) return;
      if (mode === "week" && button.hasAttribute("data-jp-proposed") && row.weekly && !isSaved(row)) {
        const proposed = shift(this.anchor, (row.weekday + 6) % 7 - (dayOf(this.anchor) + 6) % 7);
        if (proposed === button.dataset.jpProposed) open(row.id, n, proposed);
      } else open(row.id, n);
    };
    if (mode === "mine") { this.history(host, rows); return; }
    const today = seoulToday();
    this.anchor ||= today;
    host.innerHTML = weekView(rows, this.anchor, today);
    host.querySelectorAll<HTMLButtonElement>("[data-jp-move],[data-jp-jump]").forEach(button => {
      button.onclick = () => {
        const { jpMove, jpJump } = button.dataset;
        this.anchor = jpJump || (jpMove === "0" ? seoulToday() : shift(this.anchor, Number(jpMove)));
        this.render(panel, mode, data, open, showList);
        panel.querySelector<HTMLElement>(jpJump ? "[data-jp-range]" : `[data-jp-move="${jpMove}"]`)?.focus();
      };
    });
  }

  private history(host: HTMLElement, rows: Lesson[]) {
    const hasUndated = rows.some(row => row.weekly && row.status === "undated");
    if (!hasUndated && this.filter === "unwritten") this.filter = "missing";
    const counts = (Object.keys(statuses) as Filter[]).filter(key => hasUndated || key !== "unwritten").map(key => {
      const count = rows.filter(row => matchesFilter(row, key)).length;
      return `<option value="${key}" ${this.filter === key ? "selected" : ""}>${key === "missing" && !hasUndated ? "미작성" : statuses[key]} (${count})</option>`;
    });
    host.innerHTML = `<section class="jw-card jp-history" data-jp-mine aria-label="내 교육일지 목록">
      <div class="jp-tools">
        <label>일지 찾기<input type="search" data-jp-search value="${esc(this.query)}" autocomplete="off" maxlength="100" placeholder="과목, 주제, 날짜, 회차"></label>
        <label>상태<select data-jp-filter>${counts.join("")}</select></label>
        <button type="button" data-jp-clear>검색 초기화</button>
      </div>
      <p role="status" data-jp-count></p>
      <ol class="jp-results"></ol>
    </section>`;
    const input = host.querySelector<HTMLInputElement>("[data-jp-search]")!;
    const select = host.querySelector<HTMLSelectElement>("[data-jp-filter]")!;
    const count = host.querySelector<HTMLElement>("[data-jp-count]")!;
    const list = host.querySelector<HTMLElement>(".jp-results")!;
    const update = () => {
      this.query = input.value;
      this.filter = select.value as Filter;
      const matches = journalMatches(rows, this.filter, this.query);
      count.textContent = matches.length ? `전체 ${rows.length}강 중 ${matches.length}강` : "일치하는 일지가 없습니다. 검색어나 상태를 바꿔 주세요.";
      list.innerHTML = matches.map(historyRow).join("");
    };
    input.addEventListener("input", event => { if (!(event as InputEvent).isComposing) update(); });
    input.addEventListener("compositionend", update);
    select.onchange = update;
    host.querySelector<HTMLButtonElement>("[data-jp-clear]")!.onclick = () => {
      input.value = ""; select.value = "all"; update(); input.focus();
    };
    update();
  }
}
