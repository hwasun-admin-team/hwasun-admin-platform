import { seoulToday } from "./directory-presentation";
import type { DutyChecklistItem, DutyPlan, DutyTask, DutyWorkType } from "./staff-duty-model";
import { dutyDateAdd, dutyScheduleLabel, dutyWeekRange, listDutyOccurrences, toggleDutyChecklistItem, toggleDutyOccurrence, type DutyOccurrence } from "./staff-duty-progress";
import { placeDutyOnDate, removeDutyFromDate, resolveDutyPlacementKind } from "./staff-duty-calendar-actions";
import { buildDutyAgenda } from "./staff-duty-agenda";
import "./staff-duty-calendar-workspace.css";

type RepeatKind = "weekly" | "monthly" | "dates";
type Context = { roleId: string; referenceDate: string; readonly: boolean };
type Selection = { taskId: string; itemId?: string };
type AgendaItem = ReturnType<typeof buildDutyAgenda>["upcoming"][number];
type Options = {
  getPlan: () => DutyPlan;
  apply: (next: DutyPlan, message: string) => void;
  isBlocked: () => boolean;
  editTask: (taskId: string) => void;
  editChecklist: (taskId: string, itemId?: string) => void;
  onDateChange: (date: string) => void;
};
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const typeLabel = (type: DutyWorkType) => type === "primary" ? "주업무" : type === "secondary" ? "부업무" : "구분 미지정";
const typeKey = (type: DutyWorkType) => type ?? "unset";
const priority = (type: DutyWorkType) => type === "primary" ? 0 : type === null ? 1 : 2;
const dayNames = ["월", "화", "수", "목", "금", "토", "일"];
const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const formatDate = (date: string) => `${date.slice(0, 4)}.${date.slice(5, 7)}.${date.slice(8, 10)}`;

/** Recovered calendar templates with reconstructed bindings. All changes are local planning commands. */
export class DutyCalendarWorkspace {
  private host: HTMLElement | null = null;
  private context: Context = { roleId: "", referenceDate: "", readonly: false };
  private mode: "month" | "week" = "month";
  private selected: Selection | null = null;
  private selectedDate = "";
  private viewDate = "";
  private horizonDays: 7 | 14 | 30 = 7;
  private selectedOccurrence: string | null = null;
  private repeatMode: RepeatKind | "" = "";
  private dragging: Selection | null = null;
  private message = "업무 박스를 날짜로 바로 끌어 놓거나, 업무를 선택한 뒤 날짜의 ＋ 버튼을 누르세요. 미설정 업무는 해당 날짜에 한 번 배치합니다.";
  private failed = false;
  private calendarScroll = { left: 0, top: 0 };
  private trayScroll = 0;
  constructor(private readonly options: Options) {}
  view() { return '<div id="staff-duty-calendar-workspace" class="duty-calendar" aria-label="직책별 업무 캘린더"></div>'; }
  mount(host: HTMLElement, context: Context) {
    if (this.context.roleId !== context.roleId) { this.selected = null; this.repeatMode = ""; this.dragging = null; this.selectedOccurrence = null; this.trayScroll = 0; }
    if (!this.selectedDate || this.context.referenceDate !== context.referenceDate) { this.selectedDate = context.referenceDate; this.viewDate = context.referenceDate; }
    this.context = { ...context }; this.host = host; this.draw();
  }
  unmount() { this.host = null; this.dragging = null; }
  clearPrivate() {
    if (this.host) this.host.replaceChildren();
    this.host = null; this.context = { roleId: "", referenceDate: "", readonly: false }; this.mode = "month";
    this.selected = null; this.selectedDate = ""; this.viewDate = ""; this.horizonDays = 7; this.selectedOccurrence = null; this.repeatMode = ""; this.dragging = null;
    this.message = "업무 박스를 날짜로 바로 끌어 놓거나, 업무를 선택한 뒤 날짜의 ＋ 버튼을 누르세요. 미설정 업무는 해당 날짜에 한 번 배치합니다.";
    this.failed = false; this.calendarScroll = { left: 0, top: 0 }; this.trayScroll = 0;
  }
  private blocked() { return this.context.readonly || this.options.isBlocked(); }
  private placementLabel() {
    const task = this.tasks().find(task => task.id === this.selected?.taskId);
    if (!task) return "업무를 고르면 자동으로 맞춥니다";
    if (!this.selected?.itemId && task.schedule.kind === "daily") return "일 단위 반복 유지";
    return this.repeatMode === "weekly" ? "기존 주간 반복 유지" : this.repeatMode === "monthly" ? "기존 월간 반복 유지" : "이번만 · 지정 날짜";
  }
  private tasks() { return this.options.getPlan().tasks.filter(task => task.roleId === this.context.roleId).sort((a, b) => priority(a.workType) - priority(b.workType) || a.title.localeCompare(b.title, "ko-KR")); }
  private dateRange() {
    const from = dutyWeekRange(this.mode === "month" ? `${this.viewDate.slice(0, 7)}-01` : this.viewDate).from;
    return { from, to: dutyDateAdd(from, this.mode === "month" ? 41 : 6) };
  }
  private selectedTitle() {
    const task = this.tasks().find(task => task.id === this.selected?.taskId);
    const item = task?.checklist.find(item => item.id === this.selected?.itemId);
    return task ? `${task.title}${item ? ` › ${item.title}` : ""}` : "업무를 선택해 주세요";
  }
  private changeDate(date: string) { this.selectedDate = date; this.viewDate = date; this.selectedOccurrence = null; this.options.onDateChange(date); }
  private showDate(date: string) {
    this.selectedDate = date; this.selectedOccurrence = null;
    const range = this.dateRange(); if (date < range.from || date > range.to) this.viewDate = date;
    this.draw(); this.revealSelectedDetails();
  }
  private revealSelectedDetails() {
    const details = this.host?.querySelector<HTMLElement>("#dc-selected-details");
    details?.focus({ preventScroll: true });
    details?.scrollIntoView({ block: "nearest" });
  }
  private selectTask(selection: Selection, redraw = true) {
    const task = this.tasks().find(task => task.id === selection.taskId);
    if (!task || selection.itemId && !task.checklist.some(item => item.id === selection.itemId)) return;
    this.selected = selection;
    this.repeatMode = resolveDutyPlacementKind(this.options.getPlan(), selection.taskId, selection.itemId);
    this.message = selection.itemId ? "선택한 하위업무만 날짜에 배치합니다. 상위·형제 업무의 일정은 바꾸지 않습니다."
      : task.schedule.kind === "daily" ? "일 단위 반복은 그대로 유지합니다. 기존 작업일에 놓으면 해당 일정을 확인합니다. 반복 범위를 바꾸려면 상위 일정 설정을 이용하세요."
      : task.checklist.length ? "상위 업무를 날짜에 배치합니다. 상위 일정을 사용하는 하위업무는 함께 따르고, 개별 일정이 있는 하위업무는 유지됩니다."
      : "놓은 날짜에 업무를 배치합니다. 기존 주·월 반복은 유지하고, 미설정 업무는 이번 날짜에 한 번 배치합니다.";
    this.failed = false;
    if (redraw) {
      this.draw();
      const button = Array.from(this.host?.querySelectorAll<HTMLButtonElement>("[data-dc-select-task]") ?? []).find(button => button.dataset.dcSelectTask === selection.taskId && (button.dataset.dcSelectItem || undefined) === selection.itemId);
      button?.focus({ preventScroll: true });
    }
    else {
      const repeat = this.host?.querySelector<HTMLOutputElement>("#dc-repeat-mode"); if (repeat) { repeat.value = this.placementLabel(); repeat.dataset.placementKind = this.repeatMode; }
      const title = this.host?.querySelector<HTMLElement>("#dc-selected-task"); if (title) title.textContent = this.selectedTitle();
      const note = this.host?.querySelector<HTMLElement>("#dc-notice"); if (note) note.textContent = this.message;
    }
  }
  private navigate(direction: number) {
    if (this.mode === "week") return this.changeDate(dutyDateAdd(this.viewDate, direction * 7));
    const date = new Date(`${this.viewDate.slice(0, 7)}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + direction); this.changeDate(date.toISOString().slice(0, 10));
  }
  private card(task: DutyTask, item?: DutyChecklistItem) {
    const selected = this.selected?.taskId === task.id && this.selected.itemId === item?.id;
    const workType = item?.workType ?? task.workType;
    const canDrag = !this.blocked();
    return `<article class="dc-task-card${item ? " dc-subtask-card" : ""}${selected ? " is-selected" : ""}" data-work-type="${typeKey(workType)}" draggable="${canDrag}" data-dc-drag-task="${esc(task.id)}" data-dc-drag-item="${esc(item?.id ?? "")}"><button type="button" class="dc-task-select" data-dc-select-task="${esc(task.id)}" data-dc-select-item="${esc(item?.id ?? "")}" aria-pressed="${selected}" ${this.blocked() ? "disabled" : ""}><strong>${esc(item?.title ?? task.title)}</strong><span class="dc-kind type-${typeKey(workType)}">${typeLabel(workType)}</span><small data-dc-child-schedule="${item ? item.schedule === null ? "inherited" : "custom" : "parent"}">${item ? item.schedule === null ? "상위 일정 사용 · " : "개별 일정 · " : ""}${esc(dutyScheduleLabel(item?.schedule ?? task.schedule))}</small></button><button type="button" data-dc-edit-task="${esc(task.id)}" ${item ? `data-dc-edit-item="${esc(item.id)}"` : ""} aria-label="${esc(item?.title ?? task.title)} 설정" ${this.blocked() ? "disabled" : ""}>${item ? "하위업무 설정" : "상위 일정"}</button></article>`;
  }
  private tray() {
    if (this.context.readonly) return "";
    const tasks = this.tasks(), children = tasks.reduce((sum, task) => sum + task.checklist.length, 0);
    return `<aside class="dc-tray" aria-label="날짜에 배치할 업무 박스"><h3>나의 업무 박스 <span>상위 ${tasks.length}개 · 하위 ${children}개</span></h3><p>제목 아래 하위업무를 직접 선택하거나 날짜로 끌어 놓으세요. 하위업무의 날짜만 바뀌며 상위 반복 방식은 유지됩니다.</p>${tasks.length ? tasks.map(task => `<section class="dc-task-group" data-dc-parent-task="${esc(task.id)}">${this.card(task)}${task.checklist.length ? `<div class="dc-subtasks" aria-label="${esc(task.title)} 하위업무">${task.checklist.map(item => this.card(task, item)).join("")}</div>` : ""}</section>`).join("") : '<p class="dc-empty">이 직책에 배정된 업무가 없습니다. 업무분장표에서 먼저 배정하세요.</p>'}</aside>`;
  }
  private event(occurrence: DutyOccurrence, date: string, start: number, span: number, lane: number) {
    const includesDeadline = !!occurrence.dueDate && occurrence.dueDate >= date && occurrence.dueDate <= dutyDateAdd(date, span - 1);
    return `<button type="button" class="dc-event${occurrence.done ? " is-done" : ""}" data-work-type="${typeKey(occurrence.workType)}" data-dc-occurrence="${esc(occurrence.key)}" data-dc-event-date="${date}" style="grid-column:${start + 1}/span ${span};grid-row:${lane + 1}" aria-label="${esc(occurrence.taskTitle)} ${shortDate(date)} 업무 상세${includesDeadline ? ` · ${shortDate(occurrence.dueDate!)} 마감` : ""}"><span>${esc(occurrence.taskTitle)}</span><small>${occurrence.completedCount}/${occurrence.totalCount}${includesDeadline ? " · 마감" : ""}</small></button>`;
  }
  private week(weekStart: string, occurrences: DutyOccurrence[]) {
    const dates = Array.from({ length: 7 }, (_, index) => dutyDateAdd(weekStart, index));
    const own = occurrences.filter(item => item.workDates.some(date => dates.includes(date)));
    const limit = this.mode === "month" ? 4 : 30, shown = own.slice(0, limit), lanes = Math.max(shown.length, 1);
    const events = shown.map((occurrence, lane) => {
      let index = 0, html = "";
      while (index < 7) {
        if (!occurrence.workDates.includes(dates[index])) { index++; continue; }
        const start = index;
        while (index + 1 < 7 && occurrence.workDates.includes(dates[index + 1])) index++;
        html += this.event(occurrence, dates[start], start, index - start + 1, lane); index++;
      }
      return html;
    }).join("");
    return `<section class="dc-week" data-dc-week-start="${weekStart}" style="--dc-lanes:${lanes}"><div class="dc-week-days">${dates.map((date, index) => {
      const currentMonth = date.slice(0, 7) === this.viewDate.slice(0, 7);
      const count = own.filter(item => item.workDates.includes(date)).length;
      const hiddenCount = own.slice(limit).filter(item => item.workDates.includes(date)).length;
      const allowed = Number(date.slice(0, 4)) === this.options.getPlan().year;
      return `<div class="dc-day${currentMonth ? "" : " is-outside"}${date === this.selectedDate ? " is-selected" : ""}${date === seoulToday() ? " is-today" : ""}${index >= 5 ? " is-weekend" : ""}" data-dc-day="${date}"><div class="dc-day-heading"><button type="button" data-dc-select-date="${date}" aria-label="${formatDate(date)} 업무 보기" aria-pressed="${date === this.selectedDate}">${Number(date.slice(8, 10))}</button>${!this.context.readonly ? `<button type="button" class="dc-day-add" data-dc-add-date="${date}" aria-label="선택한 업무를 ${formatDate(date)}에 추가" ${this.blocked() || !allowed ? "disabled" : ""}>＋</button>` : ""}</div>${hiddenCount ? `<button type="button" class="dc-more" data-dc-select-date="${date}">전체 ${count}개 보기</button>` : ""}</div>`;
    }).join("")}</div><div class="dc-week-events">${events}</div></section>`;
  }
  private instructionView(taskId: string) {
    const entries = this.options.getPlan().instructions.filter(item => item.taskId === taskId && item.toRoleId === this.context.roleId).slice(-5).reverse();
    return entries.length ? `<aside class="dc-instructions"><strong>관리자 지시 · 브라우저 계획</strong>${entries.map(item => `<p>${esc(item.message)} <small>${esc(item.byRoleTitle)}</small></p>`).join("")}</aside>` : "";
  }
  private agendaRow(item: AgendaItem, section: "overdue" | "upcoming" | "unscheduled") {
    const dates = section === "upcoming" ? item.upcomingDates : item.workDates;
    const disabled = this.blocked() || !item.canComplete;
    return `<li class="dc-agenda-row${item.done ? " is-done" : ""}" data-dc-agenda-item="${esc(item.itemId ?? item.taskId)}" data-dc-agenda-occurrence="${esc(item.occurrenceKey)}"><div class="dc-agenda-name">${item.itemId ? `<small>상위 업무 · ${esc(item.taskTitle)}</small>` : ""}<strong>${esc(item.title)}</strong><span>${section === "unscheduled" ? "날짜 미정·상시 · 날짜가 자동 배정되지 않습니다." : `${item.inheritsSchedule && item.itemId ? "상위 일정 사용 · " : ""}${item.dueDate ? `마감 ${formatDate(item.dueDate)}` : "마감 미정"}`}</span></div>${dates.length ? `<div class="dc-agenda-dates" aria-label="${esc(item.title)} 예정 작업일">${dates.map(date => `<button type="button" data-dc-agenda-date="${date}" aria-label="${esc(item.title)} ${formatDate(date)} 작업 보기">${shortDate(date)}</button>`).join("")}</div>` : ""}<div class="dc-agenda-actions">${section !== "upcoming" ? `<label><input type="checkbox" data-dc-agenda-complete="${esc(item.occurrenceKey)}" data-dc-agenda-checklist="${esc(item.itemId ?? "")}" aria-label="${esc(item.title)} ${section === "overdue" ? "지난 회차" : "상시 업무"} 완료" ${item.done ? "checked" : ""} ${disabled ? "disabled" : ""}><span>${item.done ? "완료" : "완료 체크"}</span></label>` : '<span class="dc-agenda-planned">예정 · 작업일 전에 확인</span>'}<button type="button" data-dc-edit-task="${esc(item.taskId)}" ${item.itemId ? `data-dc-edit-item="${esc(item.itemId)}"` : ""} ${this.blocked() ? "disabled" : ""}>일정 설정</button></div></li>`;
  }
  private agenda() {
    if (this.context.readonly) return "";
    const agenda = buildDutyAgenda(this.options.getPlan(), { roleId: this.context.roleId, referenceDate: this.context.referenceDate, horizonDays: this.horizonDays, includeCompleted: true });
    const overdue = agenda.overdue.filter(item => !item.done);
    // A current cycle can be in progress today and still have real future work
    // dates. Include that cycle once, without counting each date as another task.
    const upcoming = [...new Map([...agenda.upcoming, ...agenda.selected]
      .filter(item => !item.done && item.upcomingDates.length > 0)
      .map(item => [item.key, item])).values()]
      .sort((a, b) => a.upcomingDates[0].localeCompare(b.upcomingDates[0]) || a.title.localeCompare(b.title, "ko-KR") || a.key.localeCompare(b.key));
    const units = [...new Map([...overdue, ...upcoming, ...agenda.unscheduled].map(item => [item.key, item])).values()];
    return `<section class="dc-agenda" aria-label="기한이 지난 업무와 앞으로의 예정 업무"><header class="dc-agenda-heading"><div><h3>놓치지 않도록 미리 확인</h3><p>기준일 ${formatDate(this.context.referenceDate)}의 다음 ${this.horizonDays}일 · ${formatDate(agenda.from)} ~ ${formatDate(agenda.to)}</p></div><label>미리 볼 기간<select id="dc-lookahead" aria-label="예정 업무 미리 볼 기간">${([7, 14, 30] as const).map(days => `<option value="${days}" ${days === this.horizonDays ? "selected" : ""}>다음 ${days}일</option>`).join("")}</select></label></header><p id="dc-agenda-counts" class="dc-agenda-counts" data-leaf-total="${units.length}" data-leaf-done="${units.filter(item => item.done).length}">기한 지남 ${overdue.length}회차 · 예정 ${upcoming.length}회차 · 날짜 미정·상시 ${agenda.unscheduled.length}개</p><p class="dc-agenda-note">하위업무가 있으면 하위업무 회차만 셉니다. 같은 회차의 여러 작업일을 중복 업무로 더하지 않습니다. 이 화면의 안내이며 알림을 보내지 않습니다.</p><div class="dc-agenda-grid"><section id="dc-overdue-agenda" class="dc-agenda-section is-overdue"><h4>기한이 지난 업무 <span>${overdue.length}</span></h4>${overdue.length ? `<ul>${overdue.map(item => this.agendaRow(item, "overdue")).join("")}</ul>` : '<p class="dc-agenda-empty">미완료 상태로 기한이 지난 업무가 없습니다.</p>'}</section><section id="dc-upcoming-agenda" class="dc-agenda-section"><h4>미리 보는 예정 업무 <span>${upcoming.length}</span></h4>${upcoming.length ? `<ul>${upcoming.map(item => this.agendaRow(item, "upcoming")).join("")}</ul>` : '<p class="dc-agenda-empty">이 기간에 등록된 예정 업무가 없습니다.</p>'}</section></div><details id="dc-unscheduled-agenda" class="dc-unscheduled"><summary>날짜 미정·상시 업무 ${agenda.unscheduled.length}개</summary><p>아직 작업일을 정하지 않은 하위업무와 상시 업무입니다. 날짜를 추정해 캘린더에 넣지 않습니다.</p>${agenda.unscheduled.length ? `<ul>${agenda.unscheduled.map(item => this.agendaRow(item, "unscheduled")).join("")}</ul>` : '<p class="dc-agenda-empty">날짜 미정·상시 업무가 없습니다.</p>'}</details></section>`;
  }
  private detail(occurrences: DutyOccurrence[]) {
    const own = occurrences.filter(item => item.key === this.selectedOccurrence || (item.checklist.length ? item.checklist.some(child => child.workDates.includes(this.selectedDate)) : item.workDates.includes(this.selectedDate))).sort((a, b) => priority(a.workType) - priority(b.workType) || a.taskTitle.localeCompare(b.taskTitle, "ko-KR"));
    const leaves = own.flatMap(item => item.checklist.length ? item.checklist.filter(child => item.key === this.selectedOccurrence || child.workDates.includes(this.selectedDate)).map(child => child.done) : [item.done]);
    const completed = leaves.filter(Boolean).length;
    return `<section id="dc-selected-details" class="dc-details" tabindex="-1" aria-label="선택한 날짜의 업무와 세부 체크리스트" data-leaf-total="${leaves.length}" data-leaf-done="${completed}"><header><h3>${formatDate(this.selectedDate)} ${this.selectedDate === seoulToday() ? "오늘 업무" : "선택일 업무"} <span>${leaves.length}개 · ${completed}/${leaves.length} 완료</span></h3><p>${this.selectedOccurrence ? "선택한 회차의 하위업무 전체를 표시합니다." : "이 날짜에 실제 작업일이 있는 하위업무만 표시합니다."} 기준일 ${formatDate(this.context.referenceDate)} 이전에 표시된 회차부터 완료 체크할 수 있습니다.</p></header>${own.length ? own.map(occurrence => this.occurrenceDetail(occurrence)).join("") : '<p class="dc-empty">이 날짜에 등록된 작업일이 없습니다. 왼쪽 업무 박스를 날짜에 놓거나 아래 예정 날짜를 선택하세요.</p>'}</section>`;
  }
  private occurrenceDetail(occurrence: DutyOccurrence) {
    const task = this.options.getPlan().tasks.find(task => task.id === occurrence.taskId)!;
    const canRemove = ["weekly", "monthly", "dates"].includes(task.schedule.kind);
    const disabled = this.blocked() || occurrence.visibleFrom > this.context.referenceDate;
    const shownChildren = occurrence.checklist.filter(item => occurrence.key === this.selectedOccurrence || item.workDates.includes(this.selectedDate));
    const dates = occurrence.workDates.map(date => `<span class="dc-date-chip${date === occurrence.dueDate ? " is-deadline" : ""}" data-dc-work-date="${date}">${shortDate(date)}${date === occurrence.dueDate ? " 마감" : ""}</span>`).join("");
    return `<article class="dc-occurrence-detail" data-dc-detail-occurrence="${esc(occurrence.key)}" data-work-type="${typeKey(occurrence.workType)}"><div class="dc-detail-heading"><div><span class="dc-kind type-${typeKey(occurrence.workType)}">${typeLabel(occurrence.workType)}</span><h4>${esc(occurrence.taskTitle)}</h4></div><strong class="dc-progress-count">회차 전체 ${occurrence.completedCount}/${occurrence.totalCount} 완료</strong></div><div class="dc-work-dates">${dates}</div><p class="dc-occurrence-meta">${esc(occurrence.scheduleLabel)}${occurrence.dueDate ? ` · 마감 <time data-dc-occurrence-deadline="${occurrence.dueDate}">${formatDate(occurrence.dueDate)}</time>` : ""}</p>${this.instructionView(occurrence.taskId)}${occurrence.checklist.length ? `<ul class="dc-checklist">${shownChildren.map(item => {
      const itemDisabled = this.blocked() || item.visibleFrom > this.context.referenceDate;
      const schedule = task.checklist.find(entry => entry.id === item.id)?.schedule ?? task.schedule;
      return `<li data-dc-checklist-item="${esc(item.id)}"><label><input type="checkbox" data-dc-complete-item="${esc(item.id)}" data-dc-occurrence-key="${esc(occurrence.key)}" aria-label="${esc(item.title)} 완료" ${item.done ? "checked" : ""} ${itemDisabled ? "disabled" : ""}><span><strong>${esc(item.title)}</strong><small>${item.workDates.map(shortDate).join(" · ") || "날짜 미정·상시"}${task.checklist.find(entry => entry.id === item.id)?.schedule === null ? " · 상위 일정 사용" : " · 개별 일정"}${item.done ? " · 완료" : ""}</small></span></label><div class="dc-item-actions"><button type="button" data-dc-edit-task="${esc(occurrence.taskId)}" data-dc-edit-item="${esc(item.id)}" aria-label="${esc(item.title)} 세부업무 수정" ${this.blocked() ? "disabled" : ""}>수정</button>${!this.context.readonly && ["weekly", "monthly", "dates"].includes(schedule.kind) && item.workDates.includes(this.selectedDate) ? `<button type="button" data-dc-remove-task="${esc(occurrence.taskId)}" data-dc-remove-item="${esc(item.id)}" data-dc-remove-date="${this.selectedDate}" ${this.blocked() ? "disabled" : ""}>이 날짜 빼기</button>` : ""}</div></li>`;
    }).join("")}</ul>` : `<label class="dc-single-check"><input type="checkbox" data-dc-complete-task="${esc(occurrence.key)}" aria-label="${esc(occurrence.taskTitle)} 완료" ${occurrence.done ? "checked" : ""} ${disabled ? "disabled" : ""}><span>이 업무 완료</span></label>`}<div class="dc-detail-actions">${shownChildren.length < occurrence.checklist.length ? `<button type="button" data-dc-show-cycle="${esc(occurrence.key)}">이 회차의 하위업무 전체 보기 (${occurrence.checklist.length}개)</button>` : ""}<button type="button" data-dc-add-item="${esc(occurrence.taskId)}" ${this.blocked() ? "disabled" : ""}>＋ 세부업무 추가</button><button type="button" data-dc-edit-task="${esc(occurrence.taskId)}" ${this.blocked() ? "disabled" : ""}>업무 설정</button>${!this.context.readonly && canRemove && occurrence.workDates.includes(this.selectedDate) ? `<button type="button" data-dc-remove-task="${esc(occurrence.taskId)}" data-dc-remove-date="${this.selectedDate}" title="상위 업무의 반복 요일·날짜에서도 제외합니다. 별도로 배치한 세부업무 일정은 유지됩니다." ${this.blocked() ? "disabled" : ""}>이 날짜 빼기</button>` : ""}</div></article>`;
  }
  private draw() {
    const host = this.host; if (!host) return;
    // Drag ownership belongs to the rendered cards; replacing them cancels it.
    this.dragging = null;
    if (this.selected) {
      const selected = this.selected;
      const task = this.tasks().find(task => task.id === selected.taskId);
      if (!task || selected.itemId && !task.checklist.some(item => item.id === selected.itemId)) { this.selected = null; this.repeatMode = ""; }
      else this.repeatMode = resolveDutyPlacementKind(this.options.getPlan(), selected.taskId, selected.itemId);
    }
    const scroll = host.querySelector<HTMLElement>(".dc-calendar-scroll");
    const scrollPosition = { left: scroll?.scrollLeft ?? this.calendarScroll.left, top: scroll?.scrollTop ?? this.calendarScroll.top };
    const oldTray = host.querySelector<HTMLElement>(".dc-tray"); if (oldTray) this.trayScroll = oldTray.scrollTop;
    const range = this.dateRange();
    let occurrences: DutyOccurrence[];
    try { occurrences = listDutyOccurrences(this.options.getPlan(), range.from, range.to).filter(item => item.roleId === this.context.roleId); }
    catch (error) { host.innerHTML = `<p role="alert" class="dc-notice is-error">${esc(error instanceof Error ? error.message : "업무 일정을 확인하지 못했습니다.")}</p>`; return; }
    const weeks = Array.from({ length: this.mode === "month" ? 6 : 1 }, (_, index) => dutyDateAdd(range.from, index * 7));
    host.innerHTML = `<div class="dc-toolbar"><div class="dc-month-nav"><button type="button" id="dc-previous" aria-label="이전 ${this.mode === "month" ? "달" : "주"}">‹</button><h3>${this.mode === "month" ? `${this.viewDate.slice(0, 4)}년 ${Number(this.viewDate.slice(5, 7))}월` : `${formatDate(range.from)} ~ ${shortDate(range.to)}`}</h3><button type="button" id="dc-next" aria-label="다음 ${this.mode === "month" ? "달" : "주"}">›</button><button type="button" id="dc-today">오늘</button></div><div class="dc-view-buttons" aria-label="캘린더 표시 단위"><button type="button" id="dc-view-month" aria-pressed="${this.mode === "month"}">월</button><button type="button" id="dc-view-week" aria-pressed="${this.mode === "week"}">주</button></div></div>${!this.context.readonly ? `<div class="dc-placement"><label for="dc-repeat-mode">자동 배치 방식<output id="dc-repeat-mode" data-placement-kind="${this.repeatMode}">${esc(this.placementLabel())}</output></label><div><span>날짜에 배치할 업무</span><strong id="dc-selected-task">${esc(this.selectedTitle())}</strong>${this.selected?.itemId ? '<small>선택한 하위업무만 배치 · 상위·형제 일정 유지</small>' : '<small>업무를 고른 뒤 날짜로 끌기 · 또는 날짜의 ＋ 선택</small>'}</div></div>` : ""}<p id="dc-notice" class="dc-notice${this.failed ? " is-error" : ""}" role="status" aria-live="polite">${this.context.readonly ? "선택한 직책의 작업일·마감·세부업무 진행을 읽기 전용으로 확인합니다." : esc(this.message)}</p><div class="dc-layout${this.context.readonly ? " is-readonly" : ""}">${this.tray()}<div class="dc-main"><div class="dc-calendar-scroll" role="region" aria-label="업무 캘린더 가로·세로 스크롤" tabindex="0"><div class="dc-calendar"><div class="dc-weekday-header">${dayNames.map(day => `<span>${day}</span>`).join("")}</div>${weeks.map(start => this.week(start, occurrences)).join("")}</div></div><p class="dc-calendar-note">연속된 작업일은 하나의 막대로 이어 표시합니다. 월간 업무 마감은 등록된 작업일 중 가장 늦은 날입니다.</p>${this.detail(occurrences)}${this.agenda()}</div></div>`;
    this.bind();
    const nextScroll = host.querySelector<HTMLElement>(".dc-calendar-scroll"); if (nextScroll) { nextScroll.scrollLeft = scrollPosition.left; nextScroll.scrollTop = scrollPosition.top; nextScroll.onscroll = () => this.calendarScroll = { left: nextScroll.scrollLeft, top: nextScroll.scrollTop }; }
    const tray = host.querySelector<HTMLElement>(".dc-tray"); if (tray) tray.scrollTop = this.trayScroll;
  }
  private error(error: unknown) { this.failed = true; this.message = error instanceof Error ? error.message : "업무 변경을 확인하지 못했습니다."; this.draw(); }
  private place(date: string, selection = this.selected) {
    if (this.blocked()) return;
    try {
      if (!selection || !this.tasks().some(task => task.id === selection.taskId && (!selection.itemId || task.checklist.some(item => item.id === selection.itemId)))) throw new Error("날짜에 놓을 업무 박스를 먼저 선택하세요.");
      const plan = this.options.getPlan();
      const kind = resolveDutyPlacementKind(plan, selection.taskId, selection.itemId);
      this.repeatMode = kind;
      const next = placeDutyOnDate(plan, selection.taskId, date, kind, selection.itemId);
      this.selected = { ...selection }; this.selectedDate = date; this.failed = false; this.message = JSON.stringify(next) === JSON.stringify(plan) ? `${formatDate(date)}에 이미 등록된 작업일을 확인했습니다. 기존 일정은 유지됩니다.` : `${formatDate(date)} 작업일을 추가했습니다. 같은 브라우저의 계획에 반영됩니다.`;
      this.options.apply(next, this.message); this.draw();
    } catch (error) { this.error(error); }
  }
  private complete(key: string, done: boolean, itemId?: string) {
    if (this.blocked()) return;
    try {
      const plan = this.options.getPlan(), at = new Date().toISOString();
      const next = itemId ? toggleDutyChecklistItem(plan, key, itemId, done, this.context.roleId, at, this.context.referenceDate) : toggleDutyOccurrence(plan, key, done, this.context.roleId, at, this.context.referenceDate);
      this.message = done ? "이 회차의 완료 체크를 남겼습니다." : "완료 체크 해제 기록을 남겼습니다."; this.failed = false; this.options.apply(next, this.message); this.draw();
      const target = Array.from(this.host?.querySelectorAll<HTMLInputElement>("[data-dc-complete-item],[data-dc-complete-task]") ?? []).find(input => itemId ? input.dataset.dcCompleteItem === itemId && input.dataset.dcOccurrenceKey === key : input.dataset.dcCompleteTask === key); target?.focus({ preventScroll: true });
    } catch (error) { this.error(error); }
  }
  private bind() {
    const host = this.host; if (!host) return;
    const current = (node: Node) => host === this.host && host.isConnected && host.contains(node);
    const on = (id: string, action: () => void) => { const button = host.querySelector<HTMLButtonElement>(`#${id}`); if (button) button.onclick = () => { if (current(button)) action(); }; };
    on("dc-previous", () => this.navigate(-1)); on("dc-next", () => this.navigate(1)); on("dc-today", () => this.changeDate(seoulToday()));
    on("dc-view-month", () => { this.mode = "month"; this.draw(); }); on("dc-view-week", () => { this.mode = "week"; this.draw(); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-select-task]").forEach(button => button.onclick = () => { if (!current(button)) return; this.selectTask({ taskId: button.dataset.dcSelectTask!, ...(button.dataset.dcSelectItem ? { itemId: button.dataset.dcSelectItem } : {}) }); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-select-date]").forEach(button => button.onclick = () => { if (current(button)) this.showDate(button.dataset.dcSelectDate!); });
    const lookahead = host.querySelector<HTMLSelectElement>("#dc-lookahead"); if (lookahead) lookahead.onchange = () => { if (!current(lookahead)) return; const days = Number(lookahead.value); if (days === 7 || days === 14 || days === 30) this.horizonDays = days; this.draw(); this.host?.querySelector<HTMLSelectElement>("#dc-lookahead")?.focus(); };
    host.querySelectorAll<HTMLButtonElement>("[data-dc-agenda-date]").forEach(button => button.onclick = () => { if (current(button)) this.showDate(button.dataset.dcAgendaDate!); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-show-cycle]").forEach(button => button.onclick = () => { if (!current(button)) return; this.selectedOccurrence = button.dataset.dcShowCycle!; this.draw(); });
    host.querySelectorAll<HTMLInputElement>("[data-dc-agenda-complete]").forEach(input => input.onchange = () => { if (current(input)) this.complete(input.dataset.dcAgendaComplete!, input.checked, input.dataset.dcAgendaChecklist || undefined); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-add-date]").forEach(button => button.onclick = () => { if (current(button)) this.place(button.dataset.dcAddDate!); });
    host.querySelectorAll<HTMLElement>("[data-dc-drag-task]").forEach(card => {
      // The surrounding planning board owns a different drag namespace and
      // cancels unknown sources. Keep calendar gestures inside this component.
      card.ondragstart = event => { event.stopPropagation(); if (!current(card) || this.blocked() || card.getAttribute("draggable") !== "true") { event.preventDefault(); return; } this.dragging = { taskId: card.dataset.dcDragTask!, ...(card.dataset.dcDragItem ? { itemId: card.dataset.dcDragItem } : {}) }; this.selectTask(this.dragging, false); if (event.dataTransfer) { event.dataTransfer.effectAllowed = "copy"; event.dataTransfer.setData("application/x-staff-duty", JSON.stringify(this.dragging)); } card.classList.add("is-dragging"); };
      card.ondragend = event => { event.stopPropagation(); if (!current(card)) return; this.dragging = null; card.classList.remove("is-dragging"); host.querySelectorAll(".is-drop-target").forEach(node => node.classList.remove("is-drop-target")); };
    });
    host.querySelectorAll<HTMLElement>("[data-dc-day]").forEach(day => {
      day.ondragover = event => { if (current(day) && !this.blocked() && this.dragging) { event.stopPropagation(); event.preventDefault(); day.classList.add("is-drop-target"); if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"; } };
      day.ondragleave = event => { if (current(day) && (!(event.relatedTarget instanceof Node) || !day.contains(event.relatedTarget))) day.classList.remove("is-drop-target"); };
      day.ondrop = event => { event.stopPropagation(); if (!current(day)) return; event.preventDefault(); day.classList.remove("is-drop-target"); const selected = this.dragging; this.dragging = null; if (selected) this.place(day.dataset.dcDay!, selected); };
    });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-occurrence]").forEach(button => button.onclick = () => { if (!current(button)) return; this.selectedOccurrence = button.dataset.dcOccurrence!; this.selectedDate = button.dataset.dcEventDate!; this.draw(); this.revealSelectedDetails(); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-edit-task]").forEach(button => button.onclick = () => { if (!current(button)) return; if (this.blocked()) return; if (button.dataset.dcEditItem) this.options.editChecklist(button.dataset.dcEditTask!, button.dataset.dcEditItem); else this.options.editTask(button.dataset.dcEditTask!); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-add-item]").forEach(button => button.onclick = () => { if (!current(button)) return; if (!this.blocked()) this.options.editChecklist(button.dataset.dcAddItem!); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-remove-task]").forEach(button => button.onclick = () => { if (!current(button)) return; if (this.blocked()) return; try { const next = removeDutyFromDate(this.options.getPlan(), button.dataset.dcRemoveTask!, button.dataset.dcRemoveDate!, button.dataset.dcRemoveItem); this.message = "선택한 날짜를 해당 업무의 반복 요일·날짜에서 제외했습니다."; this.failed = false; this.options.apply(next, this.message); this.draw(); } catch (error) { this.error(error); } });
    host.querySelectorAll<HTMLInputElement>("[data-dc-complete-task]").forEach(input => input.onchange = () => { if (current(input)) this.complete(input.dataset.dcCompleteTask!, input.checked); });
    host.querySelectorAll<HTMLInputElement>("[data-dc-complete-item]").forEach(input => input.onchange = () => { if (current(input)) this.complete(input.dataset.dcOccurrenceKey!, input.checked, input.dataset.dcCompleteItem!); });
  }
}
