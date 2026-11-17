import { seoulToday } from "./directory-presentation";
import { normalizeDutyRoleTitle, type DutyPlan, type DutyTask } from "./staff-duty-model";
import { dutyDateAdd, dutyScheduleLabel, dutyWeekRange, listDutyOccurrences, toggleDutyOccurrence, toggleDutyChecklistItem, type DutyOccurrence } from "./staff-duty-progress";
import { buildDutyAgenda } from "./staff-duty-agenda";
import { DutyCalendarWorkspace } from "./staff-duty-calendar-workspace";
import "./staff-duty-status-workspace.css";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
type View = "week" | "all" | "completed";
type WorkFilter = "all" | "primary" | "secondary" | "unset";
type StatusMode = "personal" | "admin";
type StatusRow = { task: DutyTask; occurrence: DutyOccurrence | null };
type Options = {
  getPlan: () => DutyPlan;
  apply: (next: DutyPlan, message: string) => void;
  editTask: (id: string) => void;
  editChecklist?: (taskId: string, id?: string) => void;
  instructTask?: (taskId?: string) => void;
  isBlocked: () => boolean;
  openRole?: (roleId: string) => void;
};
const typeLabels = { primary: "주업무", secondary: "부업무", unset: "구분 미지정" };
const fullDate = (date: string) => `${date.slice(0, 4)}.${date.slice(5, 7)}.${date.slice(8, 10)}`;
const timestamp = (iso: string) => {
  try { return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)); }
  catch { return "시각 확인 필요"; }
};

/** Original status templates and contracts, with missing v3 integration reconstructed from the recorded UI. */
export class DutyStatusWorkspace {
  private host: HTMLElement | null = null;
  private mode: StatusMode = "personal";
  private roleId = "";
  private referenceDate = "";
  private initializedYear: number | null = null;
  private dateEdited = false;
  private viewMode: View = "week";
  private displayMode: "calendar" | "list" = "calendar";
  private typeFilter: WorkFilter = "all";
  private search = "";
  private message = "";
  private failed = false;
  private calendar: DutyCalendarWorkspace;
  constructor(private readonly options: Options) {
    this.calendar = new DutyCalendarWorkspace({ getPlan: options.getPlan, apply: options.apply, isBlocked: options.isBlocked, editTask: options.editTask, editChecklist: (taskId, id) => options.editChecklist ? options.editChecklist(taskId, id) : options.editTask(taskId), onDateChange: date => { this.referenceDate = date; this.dateEdited = true; this.draw(); } });
  }
  view() { return '<div id="staff-duty-status-workspace" class="duty-status" aria-label="직책별 업무 현황"></div>'; }
  get selectedRole() { return this.roleId; }
  get selectedDate() { return this.referenceDate; }
  mount(host: HTMLElement, mode: StatusMode) { this.host = host; this.mode = mode; this.initialize(); this.draw(); }
  unmount() { this.calendar.unmount(); this.host = null; }
  clearPrivate() {
    this.calendar.clearPrivate(); if (this.host) this.host.replaceChildren(); this.host = null;
    this.mode = "personal"; this.roleId = ""; this.referenceDate = ""; this.initializedYear = null; this.dateEdited = false;
    this.viewMode = "week"; this.displayMode = "calendar"; this.typeFilter = "all"; this.search = ""; this.message = ""; this.failed = false;
  }
  setRole(roleId: string) {
    if (!this.options.getPlan().roles.some(role => role.id === roleId)) return;
    this.roleId = roleId;
    try { const url = new URL(window.location.href); url.searchParams.set("dutyRole", roleId); window.history.replaceState(window.history.state, "", url); } catch { /* Detached exports can restrict history. */ }
    if (this.host?.isConnected) this.draw();
  }
  private initialize() {
    const plan = this.options.getPlan();
    if (!this.roleId) {
      let query: string | null = null;
      try { query = new URL(window.location.href).searchParams.get("dutyRole"); } catch { /* Use first position in detached exports. */ }
      this.roleId = plan.roles.find(role => role.id === query)?.id ?? plan.roles[0].id;
    }
    if (!plan.roles.some(role => role.id === this.roleId)) this.roleId = plan.roles[0].id;
    if (!this.referenceDate || this.initializedYear !== plan.year && !this.dateEdited) {
      const today = seoulToday(); this.referenceDate = Number(today.slice(0, 4)) === plan.year ? today : `${plan.year}-01-01`;
    }
    this.initializedYear = plan.year;
  }
  private roleRows(plan: DutyPlan, occurrences: DutyOccurrence[], roleId: string, view: View): StatusRow[] {
    const own = occurrences.filter(item => item.roleId === roleId), tasks = plan.tasks.filter(task => task.roleId === roleId);
    const byId = new Map(tasks.map(task => [task.id, task]));
    const asRows = (items: DutyOccurrence[]) => items.map(occurrence => ({ task: byId.get(occurrence.taskId)!, occurrence })).filter(row => !!row.task);
    if (view === "all") return tasks.map(task => {
      const candidates = own.filter(item => item.taskId === task.id), eligible = candidates.filter(item => item.visibleFrom <= this.referenceDate);
      return { task, occurrence: eligible.find(item => !item.done) ?? eligible.at(-1) ?? candidates[0] ?? null };
    });
    const week = dutyWeekRange(this.referenceDate), tomorrow = dutyDateAdd(this.referenceDate, 1);
    const inWeek = (item: DutyOccurrence) => item.dueDate === null || item.workDates.some(date => date >= week.from && date <= week.to);
    if (view === "completed") return asRows(own.filter(item => item.done && inWeek(item)));
    return asRows(own.filter(item => inWeek(item) || !item.done && !!item.dueDate && (item.dueDate < week.from || item.workDates.includes(tomorrow)) && item.visibleFrom <= this.referenceDate));
  }
  private filtered(rows: StatusRow[]) {
    const query = this.search.trim().toLocaleLowerCase("ko-KR");
    return rows.filter(row => {
      const children = row.occurrence?.checklist ?? row.task.checklist;
      const text = [row.task.title, row.task.origin.title, row.task.origin.role, ...children.map(item => item.title)].join(" ").toLocaleLowerCase("ko-KR");
      return (this.typeFilter === "all" || (row.task.workType ?? "unset") === this.typeFilter) && (!query || text.includes(query));
    }).sort((a, b) => Number(b.task.workType === "primary") - Number(a.task.workType === "primary") || a.task.title.localeCompare(b.task.title, "ko-KR"));
  }
  private status(row: StatusRow) {
    const occurrence = row.occurrence;
    if (!occurrence) return { name: "일정 확인", css: "upcoming", eligible: false };
    if (occurrence.done) return { name: "완료", css: "done", eligible: true };
    if (occurrence.visibleFrom > this.referenceDate) return { name: "예정", css: "upcoming", eligible: false };
    if (occurrence.dueDate && occurrence.dueDate < this.referenceDate) return { name: "기한 지남", css: "late", eligible: true };
    return { name: occurrence.completedCount ? "진행 중" : "미완료", css: "pending", eligible: true };
  }
  private summary(rows: StatusRow[]) {
    // A category with children is not an extra execution unit in the totals.
    const units = rows.flatMap(row => row.occurrence ? row.occurrence.checklist.length ? row.occurrence.checklist.map(item => ({ done: item.done, dueDate: item.dueDate, visibleFrom: item.visibleFrom })) : [{ done: row.occurrence.done, dueDate: row.occurrence.dueDate, visibleFrom: row.occurrence.visibleFrom }] : []);
    const done = units.filter(item => item.done).length;
    const late = units.filter(item => !item.done && !!item.dueDate && item.dueDate < this.referenceDate && item.visibleFrom <= this.referenceDate).length;
    const pending = units.filter(item => !item.done && item.visibleFrom <= this.referenceDate).length;
    return { done, pending, late, upcoming: units.length - done - pending, total: units.length, completedItems: done, totalItems: units.length };
  }
  private progressView(done: number, total: number, label: string) { return `<div class="ds-progress" aria-label="${esc(label)}"><progress value="${done}" max="${total || 1}"></progress><span>${done}/${total} 완료</span></div>`; }
  private summaryView(rows: StatusRow[]) {
    const counts = this.summary(rows);
    return `<div class="ds-summary" aria-label="현재 목록의 업무 현황">${[["완료", counts.done], ["해야 할 업무", counts.pending], ["기한 지남", counts.late], ["예정·일정 확인", counts.upcoming]].map(([label, count]) => `<div class="ds-stat"><span>${label}</span><strong>${count}<small>건</small></strong></div>`).join("")}</div>${this.progressView(counts.completedItems, counts.totalItems, "현재 목록 세부 체크 진행")}`;
  }
  private rowView(row: StatusRow, readonly = false) {
    const { task, occurrence } = row, state = this.status(row), kind = task.workType ?? "unset", key = occurrence?.key ?? "";
    const blocked = readonly || !state.eligible || this.options.isBlocked();
    const detail = !occurrence ? "선택한 계획 연도에 해당하는 회차가 없습니다. 일정을 확인하세요." : occurrence.dueDate ? `마감 ${fullDate(occurrence.dueDate)} · 작업일 ${occurrence.workDates.map(fullDate).join(" · ")}` : `${this.options.getPlan().year}년 상시 업무`;
    const content = `<span class="ds-task-text"><strong class="ds-task-title">${esc(task.title)}</strong><span class="ds-task-meta"><span class="ds-work-badge type-${kind}">${typeLabels[kind]}</span><span class="ds-status-badge status-${state.css}">${state.name}</span><span>${esc(dutyScheduleLabel(task.schedule))}</span></span><span class="ds-task-source">${esc(detail)}</span></span>`;
    const children = occurrence?.checklist.length ? `<ul class="ds-child-checklist">${occurrence.checklist.map(item => `<li><label><input type="checkbox" data-ds-complete-item="${esc(item.id)}" data-ds-occurrence="${esc(key)}" aria-label="${esc(item.title)} 완료" ${item.done ? "checked" : ""} ${readonly || this.options.isBlocked() || item.visibleFrom > this.referenceDate ? "disabled" : ""}><span>${esc(item.title)}</span></label></li>`).join("")}</ul>` : "";
    return `<li class="ds-row${occurrence?.done ? " ds-done" : ""}${readonly ? " ds-admin-row" : ""}" data-occurrence-key="${esc(key)}" data-ds-task-id="${esc(task.id)}">${readonly || children ? `<div class="ds-check"><span class="ds-readonly-mark" aria-hidden="true">${occurrence?.done ? "✓" : "○"}</span>${content}</div>` : `<label class="ds-check"><input type="checkbox" data-ds-complete="${esc(key)}" aria-label="${esc(task.title)} ${esc(occurrence?.dueDate ?? "상시")} 완료" ${occurrence?.done ? "checked" : ""} ${blocked ? "disabled" : ""}>${content}</label>`}<div class="ds-actions"><button type="button" data-ds-settings="${esc(task.id)}" aria-label="${esc(task.title)} 업무 설정" ${this.options.isBlocked() ? "disabled" : ""}>업무 설정</button></div>${children}</li>`;
  }
  private checklist(rows: StatusRow[], readonly = false) { return rows.length ? `<ul class="ds-checklist">${rows.map(row => this.rowView(row, readonly)).join("")}</ul>` : '<p class="ds-empty">이 조건에 맞는 업무가 없습니다. 전체 업무나 다른 직책을 확인해 보세요.</p>'; }
  private notifications(_occurrences: DutyOccurrence[]) {
    const agenda = buildDutyAgenda(this.options.getPlan(), { roleId: this.roleId, referenceDate: this.referenceDate, horizonDays: 7 });
    const upcoming = [...new Map([...agenda.upcoming, ...agenda.selected]
      .filter(item => !item.done && item.upcomingDates.length > 0)
      .map(item => [item.key, item])).values()]
      .sort((a, b) => a.upcomingDates[0].localeCompare(b.upcomingDates[0]) || a.title.localeCompare(b.title, "ko-KR") || a.key.localeCompare(b.key));
    return `<aside class="ds-alert ds-upcoming-notice" aria-label="반복 업무 사전 안내"><strong>기한 지남 ${agenda.overdue.length}회차 · 다음 7일 예정 ${upcoming.length}회차</strong><span>기준일 ${fullDate(this.referenceDate)} 다음 7일의 실제 작업일을 미리 확인합니다. 하위업무가 있으면 부모를 중복 집계하지 않습니다.</span><button type="button" id="ds-open-agenda">캘린더에서 예정 날짜·하위업무 보기</button></aside>`;
  }
  private historyView(plan: DutyPlan, roleId: string | null = this.roleId) {
    const events = plan.progress.filter(event => !roleId || event.roleId === roleId).slice(-30).reverse();
    return `<details class="ds-history"><summary>최근 처리 내역 · ${events.length}건</summary><p>완료와 취소를 별도 기록합니다. 조작 시각과 계획을 확인 중인 기준일을 구분합니다.</p>${events.length ? `<ul>${events.map(event => `<li><strong>${esc(event.taskTitle)}</strong><span>${esc(event.roleTitle)} · ${event.done ? "완료" : "완료 취소"} · ${event.dueDate ? `회차 ${fullDate(event.dueDate)}` : `${plan.year}년 상시 회차`}</span><time datetime="${esc(event.at)}">조작 ${esc(timestamp(event.at))}</time><span>미리보기 기준일 ${fullDate(event.referenceDate)}</span></li>`).join("")}</ul>` : '<p>아직 완료 체크 내역이 없습니다.</p>'}</details>`;
  }
  private instructionsView(plan: DutyPlan, occurrences: DutyOccurrence[]) {
    const query = this.search.trim().toLocaleLowerCase("ko-KR");
    const instructions = [...plan.instructions].reverse().filter(item => !query || `${item.message} ${plan.tasks.find(task => task.id === item.taskId)?.title ?? ""}`.toLocaleLowerCase("ko-KR").includes(query));
    return `<section class="ds-section ds-instructions"><div class="ds-admin-toolbar"><h2>지시한 업무 <span>${instructions.length}건</span></h2>${this.options.instructTask ? `<button type="button" id="ds-instruct-task" ${this.options.isBlocked() ? "disabled" : ""}>＋ 업무 지시</button>` : ""}</div><p>명시적으로 지시한 업무만 표시합니다. 실제 직원에게 알림을 보내는 기능은 연결 전이며, 같은 브라우저 계획의 체크 기록을 확인합니다.</p>${instructions.length ? `<ul class="ds-instruction-list">${instructions.slice(0, 40).map(instruction => {
      const task = plan.tasks.find(task => task.id === instruction.taskId), receiver = plan.roles.find(role => role.id === instruction.toRoleId);
      const own = occurrences.filter(item => item.taskId === instruction.taskId && item.roleId === instruction.toRoleId), eligible = own.filter(item => item.visibleFrom <= this.referenceDate);
      const occurrence = eligible.find(item => !item.done) ?? eligible.at(-1) ?? own[0];
      return `<li class="ds-instruction-row" data-ds-instruction-id="${esc(instruction.id)}"><div class="ds-instruction-main"><strong>${esc(task?.title ?? "업무 확인 필요")}</strong><p>${esc(instruction.message)}</p><div class="ds-instruction-meta"><span>지시 ${esc(instruction.byRoleTitle)}</span><span>수신 ${esc(receiver ? normalizeDutyRoleTitle(receiver.title) : "직책 확인 필요")}</span><time datetime="${esc(instruction.at)}">${esc(timestamp(instruction.at))}</time></div></div><div class="ds-instruction-progress">${task?.roleId !== instruction.toRoleId ? `<span>현재 담당과 지시 수신 직책이 다릅니다.</span>` : ""}<span>${occurrence?.done ? "현재 회차 완료" : occurrence && occurrence.completedCount > 0 ? "진행 중" : "진행 대기"}</span>${this.progressView(occurrence?.completedCount ?? 0, occurrence?.totalCount ?? 0, "지시 업무 진행")}<span>${occurrence?.dueDate ? `다음 업무일 ${fullDate(occurrence.dueDate)}` : "다음 업무일 미정"}</span></div><div class="ds-instruction-actions"><button type="button" data-ds-open-role="${esc(instruction.toRoleId)}">수신 직책 업무 보기</button>${task ? `<button type="button" data-ds-settings="${esc(task.id)}">업무 설정</button>` : ""}</div></li>`;
    }).join("")}</ul>${instructions.length > 40 ? '<p>최근 40건을 표시합니다. 검색으로 필요한 지시를 찾을 수 있습니다.</p>' : ""}` : '<p class="ds-empty">아직 지시한 업무가 없습니다. 업무 지시 버튼으로 수신 직책과 내용을 확인한 뒤 추가하세요.</p>'}</section>`;
  }
  private adminView(plan: DutyPlan, occurrences: DutyOccurrence[]) {
    const roleRows = plan.roles.map(role => ({ role, rows: this.filtered(this.roleRows(plan, occurrences, role.id, "week")) }));
    return `${this.summaryView(roleRows.flatMap(item => item.rows))}<section class="ds-section"><h2>직책별 이번 주 진행 현황</h2><p>같은 브라우저의 완료 체크에서 집계합니다. 이 표에서는 체크 상태를 변경하지 않습니다.</p><div class="ds-table-scroll" role="region" aria-label="직책별 업무 현황 표 스크롤" tabindex="0"><table class="ds-admin-table" aria-label="관리자 직책별 업무 진행 현황"><thead><tr><th scope="col">직책</th><th scope="col">완료</th><th scope="col">해야 할 업무</th><th scope="col">기한 지남</th><th scope="col">예정·확인</th><th scope="col">세부 체크</th><th scope="col">다음 업무일</th><th scope="col">최근 체크</th><th scope="col">업무 페이지</th></tr></thead><tbody>${roleRows.map(({ role, rows }) => {
      const counts = this.summary(rows), recent = [...plan.progress].reverse().find(event => event.roleId === role.id), due = rows.flatMap(row => row.occurrence?.workDates ?? []).filter(date => date >= this.referenceDate).sort()[0];
      return `<tr data-ds-role-summary="${esc(role.id)}"><th scope="row">${esc(normalizeDutyRoleTitle(role.title))}</th><td class="ds-number">${counts.done}</td><td class="ds-number">${counts.pending}</td><td class="ds-number">${counts.late}</td><td class="ds-number">${counts.upcoming}</td><td>${this.progressView(counts.completedItems, counts.totalItems, "직책 체크 진행")}</td><td>${due ? fullDate(due) : "미정"}</td><td>${recent ? `${recent.done ? "완료" : "완료 취소"}<br><time datetime="${esc(recent.at)}">${esc(timestamp(recent.at))}</time>` : "기록 없음"}</td><td><button type="button" data-ds-open-role="${esc(role.id)}" class="ds-admin-role-button">업무 현황 보기</button></td></tr>`;
    }).join("")}</tbody></table></div></section>${this.instructionsView(plan, occurrences)}<section class="ds-section ds-admin-detail"><h2>${esc(normalizeDutyRoleTitle(plan.roles.find(role => role.id === this.roleId)!.title))}의 체크리스트</h2><p>주업무를 먼저 표시하고 세부 체크 결과를 읽기 전용으로 확인합니다.</p>${this.checklist(this.filtered(this.roleRows(plan, occurrences, this.roleId, "week")), true)}</section>${this.historyView(plan, null)}`;
  }
  private draw() {
    const host = this.host; if (!host) return;
    const plan = this.options.getPlan(); this.initialize();
    let occurrences: DutyOccurrence[];
    try { occurrences = listDutyOccurrences(plan, `${plan.year}-01-01`, `${plan.year}-12-31`); }
    catch (error) { host.innerHTML = `<p class="ds-alert ds-warning" role="alert">${esc(error instanceof Error ? error.message : "업무 일정을 확인하지 못했습니다.")}</p>`; return; }
    const role = plan.roles.find(role => role.id === this.roleId)!, week = dutyWeekRange(this.referenceDate), rows = this.filtered(this.roleRows(plan, occurrences, this.roleId, this.viewMode));
    const titles: Record<View, string> = { week: "이번 주 해야 할 업무", all: "배정된 전체 업무", completed: "이번 주 완료 업무" };
    const personal = this.displayMode === "calendar" ? this.calendar.view() : `<div class="ds-toolbar"><label class="ds-search"><span class="sd-visually-hidden">업무 현황 검색</span><input type="search" id="ds-search" value="${esc(this.search)}" placeholder="업무명·원문 업무 찾기" aria-label="업무 현황 검색"></label><select id="ds-type" aria-label="주업무·부업무 필터"><option value="all">모든 업무 구분</option>${Object.entries(typeLabels).map(([value, label]) => `<option value="${value}" ${value === this.typeFilter ? "selected" : ""}>${label}</option>`).join("")}</select><nav class="ds-view-tabs" aria-label="업무 현황 기간">${([["week", "이번 주"], ["all", "전체 업무"], ["completed", "완료"]] as const).map(([value, title]) => `<button type="button" data-ds-view="${value}" aria-pressed="${this.viewMode === value}">${title}</button>`).join("")}</nav></div>${this.notifications(occurrences)}${this.summaryView(rows)}<section class="ds-section"><h2>${titles[this.viewMode]} <span class="ds-result-count">${rows.length}건</span></h2><p>반복 회차마다 별도로 체크합니다. 지난 회차의 완료는 다음 회차로 이어지지 않습니다.</p>${this.checklist(rows)}</section>${this.historyView(plan)}`;
    const adminFilters = `<div class="ds-toolbar"><label class="ds-search"><span class="sd-visually-hidden">업무 현황 검색</span><input type="search" id="ds-search" value="${esc(this.search)}" placeholder="업무명·지시 내용 찾기" aria-label="업무 현황 검색"></label><select id="ds-type" aria-label="주업무·부업무 필터"><option value="all">모든 업무 구분</option>${Object.entries(typeLabels).map(([value, label]) => `<option value="${value}" ${value === this.typeFilter ? "selected" : ""}>${label}</option>`).join("")}</select></div>`;
    host.innerHTML = `<header class="ds-heading"><div><h2>${this.mode === "admin" ? "전체 직책의 진행 확인" : `${esc(normalizeDutyRoleTitle(role.title))}의 업무 현황`}</h2></div><span class="ds-preview-tag">브라우저 계획 · 직원 계정 공유 연결 전</span></header><div class="ds-controls"><label for="ds-date">기준일(미리보기)<input id="ds-date" type="date" value="${esc(this.referenceDate)}" min="2000-01-01" max="2200-12-31"></label><button type="button" id="ds-today" class="ds-today">오늘</button><span class="ds-week-range">${fullDate(week.from)} ~ ${fullDate(week.to)}</span></div><p class="ds-date-context">실제 오늘(서울) ${fullDate(seoulToday())} · ${plan.year}년 계획 · ${this.referenceDate === seoulToday() ? "오늘 기준" : `미리보기 기준일 ${fullDate(this.referenceDate)}`}입니다. 오늘 버튼은 실제 오늘 날짜로 이동합니다.</p><nav class="ds-role-tabs" aria-label="직책별 업무 페이지">${plan.roles.map(item => `<button type="button" data-ds-role="${esc(item.id)}" aria-pressed="${this.roleId === item.id}">${esc(normalizeDutyRoleTitle(item.title))}</button>`).join("")}</nav><p class="ds-preview-note">같은 브라우저의 업무분장·관리자 현황에 함께 반영되는 계획입니다. 직책 선택은 실제 직원 인증이 아니며, 다른 기기·직원 계정과의 공유는 연결 전입니다.</p>${this.options.isBlocked() ? '<p class="ds-alert ds-warning" role="status">저장 상태를 먼저 확인해 주세요. 기존 기록을 덮지 않도록 변경과 완료 체크를 잠시 잠갔습니다.</p>' : ""}${this.message ? `<p class="ds-alert${this.failed ? " ds-warning" : ""}" role="status">${esc(this.message)}</p>` : ""}${this.mode === "admin" ? `${adminFilters}${this.adminView(plan, occurrences)}` : `<nav class="ds-display-tabs" aria-label="개인 업무 표시 방식"><button type="button" data-ds-display="calendar" aria-pressed="${this.displayMode === "calendar"}">캘린더</button><button type="button" data-ds-display="list" aria-pressed="${this.displayMode === "list"}">목록·완료 체크</button></nav>${personal}`}`;
    this.bind();
    const calendarHost = host.querySelector<HTMLElement>("#staff-duty-calendar-workspace"); if (calendarHost) this.calendar.mount(calendarHost, { roleId: this.roleId, referenceDate: this.referenceDate, readonly: this.mode === "admin" }); else this.calendar.unmount();
  }
  private complete(key: string, done: boolean, itemId?: string) {
    if (this.mode !== "personal" || this.options.isBlocked()) { this.draw(); return; }
    try {
      const plan = this.options.getPlan(), at = new Date().toISOString();
      const next = itemId ? toggleDutyChecklistItem(plan, key, itemId, done, this.roleId, at, this.referenceDate) : toggleDutyOccurrence(plan, key, done, this.roleId, at, this.referenceDate);
      this.message = done ? "완료 체크를 남겼습니다. 같은 브라우저의 관리자 현황에도 반영됩니다." : "완료 체크를 해제했습니다. 취소 기록을 함께 남겼습니다.";
      this.failed = false; this.options.apply(next, this.message); this.draw();
      const target = Array.from(this.host?.querySelectorAll<HTMLInputElement>("[data-ds-complete],[data-ds-complete-item]") ?? []).find(input => itemId ? input.dataset.dsCompleteItem === itemId && input.dataset.dsOccurrence === key : input.dataset.dsComplete === key); target?.focus({ preventScroll: true });
    } catch (error) { this.failed = true; this.message = error instanceof Error ? error.message : "완료 체크를 확인하지 못했습니다."; this.draw(); }
  }
  private bind() {
    const host = this.host; if (!host) return;
    const date = host.querySelector<HTMLInputElement>("#ds-date"); if (date) date.onchange = () => { if (!/^\d{4}-\d\d-\d\d$/.test(date.value) || !Number.isFinite(Date.parse(`${date.value}T00:00:00Z`))) return; this.referenceDate = date.value; this.dateEdited = true; this.message = ""; this.draw(); };
    const agenda = host.querySelector<HTMLButtonElement>("#ds-open-agenda"); if (agenda) agenda.onclick = () => { this.displayMode = "calendar"; this.draw(); this.host?.querySelector<HTMLElement>(".dc-agenda")?.scrollIntoView({ block: "nearest" }); };
    const today = host.querySelector<HTMLButtonElement>("#ds-today"); if (today) today.onclick = () => { this.referenceDate = seoulToday(); this.dateEdited = true; this.message = ""; this.draw(); };
    host.querySelectorAll<HTMLButtonElement>("[data-ds-role]").forEach(button => button.onclick = () => { this.message = ""; this.setRole(button.dataset.dsRole!); });
    host.querySelectorAll<HTMLButtonElement>("[data-ds-display]").forEach(button => button.onclick = () => { this.displayMode = button.dataset.dsDisplay as "calendar" | "list"; this.draw(); this.host?.querySelector<HTMLButtonElement>(`[data-ds-display="${this.displayMode}"]`)?.focus(); });
    host.querySelectorAll<HTMLButtonElement>("[data-ds-view]").forEach(button => button.onclick = () => { this.viewMode = button.dataset.dsView as View; this.draw(); this.host?.querySelector<HTMLButtonElement>(`[data-ds-view="${this.viewMode}"]`)?.focus(); });
    const search = host.querySelector<HTMLInputElement>("#ds-search"); if (search) { const update = () => { const position = search.selectionStart; this.search = search.value; this.draw(); const next = this.host?.querySelector<HTMLInputElement>("#ds-search"); next?.focus(); if (position !== null) next?.setSelectionRange(position, position); }; search.oninput = event => { if (!(event as InputEvent).isComposing) update(); }; search.addEventListener("compositionend", update); }
    const type = host.querySelector<HTMLSelectElement>("#ds-type"); if (type) type.onchange = () => { this.typeFilter = type.value as WorkFilter; this.draw(); this.host?.querySelector<HTMLSelectElement>("#ds-type")?.focus(); };
    host.querySelectorAll<HTMLButtonElement>("[data-ds-settings]").forEach(button => button.onclick = () => { if (!this.options.isBlocked()) this.options.editTask(button.dataset.dsSettings!); });
    host.querySelectorAll<HTMLButtonElement>("[data-ds-open-role]").forEach(button => button.onclick = () => { this.setRole(button.dataset.dsOpenRole!); this.options.openRole?.(button.dataset.dsOpenRole!); });
    const instruct = host.querySelector<HTMLButtonElement>("#ds-instruct-task"); if (instruct) instruct.onclick = () => { if (!this.options.isBlocked()) this.options.instructTask?.(); };
    host.querySelectorAll<HTMLInputElement>("[data-ds-complete]").forEach(input => input.onchange = () => this.complete(input.dataset.dsComplete!, input.checked));
    host.querySelectorAll<HTMLInputElement>("[data-ds-complete-item]").forEach(input => input.onchange = () => this.complete(input.dataset.dsOccurrence!, input.checked, input.dataset.dsCompleteItem!));
  }
}
