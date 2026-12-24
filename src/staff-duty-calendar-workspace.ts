import { seoulToday } from "./directory-presentation";
import { effectiveDutyWorkType, type DutyChecklistItem, type DutyPlan, type DutyTask, type DutyWorkType } from "./staff-duty-model";
import { dutyDateAdd, isDutyWorkDate, listDutyOccurrences, toggleDutyChecklistItem, toggleDutyOccurrence, type DutyOccurrence } from "./staff-duty-progress";
import { canRemoveDutyDate, moveDutyWorkDate, placeDutyOnDate, removeDutyFromDate, resolveDutyPlacementKind } from "./staff-duty-calendar-actions";
import { calendarWeekStart, indexDutyWorkdayRuns, type DutyWorkdayRun } from "./staff-duty-calendar-days";
import { dutyCycleTiming, indexDutyCardTimings } from "./staff-duty-card-timing";
import { buildDutyAgenda } from "./staff-duty-agenda";
import { DutyCalendarPopup } from "./staff-duty-calendar-popup";
import "./staff-duty-calendar-workspace.css";

type RepeatKind = "weekly" | "monthly" | "dates";
type Context = { roleId: string; referenceDate: string; readonly: boolean };
type Selection = { taskId: string; itemId?: string };
type CalendarEntry = {
  runKey: string;
  occurrence: DutyOccurrence;
  task: DutyTask;
  item: DutyOccurrence["checklist"][number] | null;
  workDates: string[];
  startDate: string | null;
  dueDate: string;
};
type DateMove = { taskId: string; itemId?: string; occurrenceKey: string; from: string; to: string; role: string; selectedDay: string; error: string };
type AgendaItem = ReturnType<typeof buildDutyAgenda>["upcoming"][number];
type Options = {
  getPlan: () => DutyPlan;
  apply: (next: DutyPlan, message: string) => void;
  isBlocked: () => boolean;
  editTask: (taskId: string) => void;
  editChecklist: (taskId: string, itemId?: string) => void;
  editSubtitle: (button: HTMLButtonElement) => void;
  onDateChange: (date: string) => void;
};
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const typeKey = (type: DutyWorkType) => type ?? "unset";
const priority = (type: DutyWorkType) => type === "primary" ? 0 : type === null ? 1 : 2;
const placementHint = "업무 박스를 원하는 날짜로 끌어 놓으세요. 업무를 선택하고 날짜의 ＋ 버튼을 눌러도 됩니다.";
const dayNames = ["일", "월", "화", "수", "목", "금", "토"];
const weekdayClass = (column: number) => column === 0 ? "is-sunday" : column === 6 ? "is-saturday" : "";
const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const formatDate = (date: string) => `${date.slice(0, 4)}.${date.slice(5, 7)}.${date.slice(8, 10)}`;

function cardTiming(start?: string | null, due?: string | null): string {
  if (!start && !due) return '<span class="dc-card-timing">일정 미정</span>';
  const dateLabel = (label: string, date: string) => `<span>${label} <time datetime="${date}" title="${formatDate(date)}">${shortDate(date)}</time></span>`;
  const dates = start && start === due
    ? dateLabel("시작·마감", start)
    : [start && dateLabel("시작", start), due && dateLabel("마감", due)].filter(Boolean).join("");
  return `<span class="dc-card-timing">${dates}</span>`;
}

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
  private expandedCycle: { date: string; key: string } | null = null;
  private repeatMode: RepeatKind = "dates";
  private stopDrag: (() => void) | null = null;
  private message = placementHint;
  private failed = false;
  private dateMove: DateMove | null = null;
  private calendarScroll = { left: 0, top: 0 };
  private trayScroll = 0;
  private readonly popup = new DutyCalendarPopup({
    plan: () => this.options.getPlan(), role: () => this.context.roleId,
    blocked: () => this.blocked(), referenceDate: () => this.context.referenceDate,
    apply: (plan, message) => this.options.apply(plan, message),
    complete: (key, done, itemId) => this.complete(key, done, itemId),
    dates: (entry, date) => {
      this.selectedDate = date; this.selectedOccurrence = entry.occurrence.key;
      this.draw();
      const buttons = Array.from(this.host?.querySelectorAll<HTMLButtonElement>("#dc-selected-details [data-dc-move-date]") ?? []);
      const matching = buttons.filter(button => !button.disabled && button.dataset.dcMoveTask === entry.task.id
        && (button.dataset.dcMoveItem || null) === (entry.item?.id ?? null));
      const chip = matching.find(button => button.dataset.dcMoveDate === date) ?? matching[0];
      if (chip) { chip.focus(); chip.scrollIntoView({ block: "nearest" }); }
      else this.revealSelectedDetails();
    },
  });
  constructor(private readonly options: Options) {}
  view() { return '<div id="staff-duty-calendar-workspace" class="duty-calendar" aria-label="직책별 업무 캘린더"></div>'; }
  mount(host: HTMLElement, context: Context) {
    if (this.context.roleId !== context.roleId || this.context.readonly !== context.readonly) this.popup.close(false);
    if (this.context.roleId !== context.roleId) { this.selected = null; this.repeatMode = "dates"; this.selectedOccurrence = null; this.trayScroll = 0; }
    if (!this.selectedDate || this.context.referenceDate !== context.referenceDate) {
      this.selectedDate = context.referenceDate;
      this.viewDate = context.referenceDate;
      this.selectedOccurrence = null;
    }
    this.context = { ...context }; this.host = host; this.draw();
  }
  unmount() { this.popup.close(false); this.stopDrag?.(); this.stopDrag = null; this.host = null; }
  clearPrivate() {
    this.dateMove = null;
    if (this.host) this.host.replaceChildren();
    this.unmount(); this.context = { roleId: "", referenceDate: "", readonly: false }; this.mode = "month";
    this.selected = null; this.selectedDate = ""; this.viewDate = ""; this.horizonDays = 7; this.selectedOccurrence = null; this.repeatMode = "dates";
    this.message = placementHint;
    this.failed = false; this.expandedCycle = null; this.calendarScroll = { left: 0, top: 0 }; this.trayScroll = 0;
  }
  private blocked() { return this.context.readonly || this.options.isBlocked(); }
  private placementOptions() {
    const task = this.tasks().find(task => task.id === this.selected?.taskId);
    const recurrence = task && resolveDutyPlacementKind(this.options.getPlan(), task.id, this.selected?.itemId);
    const once = '<option value="dates">이번만 · 지정 날짜</option>';
    if (recurrence !== "weekly" && recurrence !== "monthly") return once;
    return once + `<option value="${recurrence}" ${this.repeatMode === recurrence ? "selected" : ""}>${recurrence === "weekly" ? "주간" : "월간"} 반복에 추가</option>`;
  }
  private tasks() { return this.options.getPlan().tasks.filter(task => task.roleId === this.context.roleId).sort((a, b) => priority(a.workType) - priority(b.workType) || a.title.localeCompare(b.title, "ko-KR")); }
  private dateRange() {
    const from = calendarWeekStart(this.mode === "month" ? `${this.viewDate.slice(0, 7)}-01` : this.viewDate);
    return { from, to: dutyDateAdd(from, this.mode === "month" ? 41 : 6) };
  }
  private selectedTitle() {
    const task = this.tasks().find(task => task.id === this.selected?.taskId);
    const item = task?.checklist.find(item => item.id === this.selected?.itemId);
    return item?.title ?? task?.title ?? "업무를 선택해 주세요";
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
  private selectTask(selection: Selection) {
    const task = this.tasks().find(task => task.id === selection.taskId);
    if (!task || selection.itemId && !task.checklist.some(item => item.id === selection.itemId)) return;
    if (this.selected?.taskId !== selection.taskId || this.selected.itemId !== selection.itemId) this.repeatMode = "dates";
    this.selected = selection;
    this.message = selection.itemId ? "선택한 세부업무를 원하는 날짜에 놓으세요." : placementHint;
    this.failed = false;
    // Keep the title button in place so a second click can deliver a native double-click.
    const repeat = this.host?.querySelector<HTMLSelectElement>("#dc-repeat-mode");
    if (repeat) { repeat.innerHTML = this.placementOptions(); repeat.value = this.repeatMode; repeat.dataset.placementKind = this.repeatMode; }
    const title = this.host?.querySelector<HTMLElement>("#dc-selected-task"); if (title) title.textContent = title.title = this.selectedTitle();
    const note = this.host?.querySelector<HTMLElement>("#dc-notice");
    if (note) { note.textContent = this.message; note.classList.remove("is-error"); }
    this.host?.querySelectorAll<HTMLElement>("[data-dc-drag-task]").forEach(card => {
      const selected = card.dataset.dcDragTask === selection.taskId && (card.dataset.dcDragItem || undefined) === selection.itemId;
      card.classList.toggle("is-selected", selected);
      card.querySelector(":scope > .dc-task-select")?.setAttribute("aria-pressed", String(selected));
    });
  }
  private navigate(direction: number) {
    if (this.mode === "week") return this.changeDate(dutyDateAdd(this.viewDate, direction * 7));
    const date = new Date(`${this.viewDate.slice(0, 7)}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + direction); this.changeDate(date.toISOString().slice(0, 10));
  }
  private card(task: DutyTask, timings: ReturnType<typeof indexDutyCardTimings>, item?: DutyChecklistItem): string {
    const selected = this.selected?.taskId === task.id && this.selected.itemId === item?.id;
    const workType = effectiveDutyWorkType(task, item);
    const canEdit = !this.blocked();
    const disabled = canEdit ? "" : "disabled";
    const taskId = esc(task.id), itemId = esc(item?.id), title = esc(item?.title ?? task.title);
    const descriptionId = `dc-card-meta/${taskId}/${itemId}`;
    const hasChildren = !item && task.checklist.length > 0;
    const timing = hasChildren ? undefined : timings.get(task.id, item?.id);
    const tag = item ? "li" : "article";
    const children = hasChildren
      ? `<ul class="dc-subtasks" aria-label="${title} 세부업무">${[...task.checklist]
        .sort((a, b) => priority(effectiveDutyWorkType(task, a)) - priority(effectiveDutyWorkType(task, b)))
        .map(child => this.card(task, timings, child)).join("")}</ul>` : "";
    const kind = workType === "primary" ? "주업무" : workType === "secondary" ? "부업무" : "";
    return `<${tag} class="dc-task-card ${item ? "dc-subtask-card" : "dc-task-group"}${hasChildren ? " has-children" : ""}${selected ? " is-selected" : ""}"
        ${item ? "" : `data-dc-parent-task="${taskId}"`} data-work-type="${typeKey(workType)}"
        draggable="${canEdit}" data-dc-drag-task="${taskId}" data-dc-drag-item="${itemId}">
      <button type="button" class="dc-task-select" data-dc-select-task="${taskId}" data-dc-select-item="${itemId}"
        data-edit-kind="${item ? "checklist" : "task"}" data-edit-id="${item ? itemId : taskId}" data-parent-task-id="${taskId}"
        aria-describedby="${descriptionId}" aria-pressed="${selected}" aria-keyshortcuts="F2" title="더블클릭 또는 F2로 이름 수정" ${disabled}>
        <strong class="${item ? "dc-subtask-title" : "dc-task-title"}">${title}</strong>
        <span data-dc-drag-handle aria-hidden="true">⠿</span>
      </button>
      <div id="${descriptionId}" class="dc-card-meta">${kind ? `<span class="sd-visually-hidden">${kind}</span>` : ""}${hasChildren ? "" : cardTiming(timing?.startDate, timing?.dueDate)}</div>
      ${children}
      <div class="dc-card-actions">
        ${item ? "" : `<button type="button" data-edit-kind="checklist" data-parent-task-id="${taskId}" data-edit-id=""
          data-dc-add-subtitle="${taskId}" aria-label="${title} 세부업무 추가" ${disabled}>＋ 세부업무</button>`}
        <button type="button" data-dc-edit-task="${taskId}" ${item ? `data-dc-edit-item="${itemId}"` : ""} aria-label="${title} 일정 설정" ${disabled}>${hasChildren ? "상위 일정" : "일정 설정"}</button>
      </div>
    </${tag}>`;
  }
  private tray(occurrences: DutyOccurrence[]) {
    if (this.context.readonly) return "";
    const tasks = this.tasks();
    const timings = indexDutyCardTimings(occurrences, this.context.referenceDate, tasks);
    return `<aside class="dc-tray" aria-label="날짜에 배치할 업무 박스"><h3>나의 업무 박스</h3><p>업무를 날짜로 끌어 놓으세요. 제목을 더블클릭하거나 F2를 누르면 이름을 바꿀 수 있습니다.</p><div class="dc-tray-legend" aria-label="업무 구분"><span data-work-type="primary">주업무</span><span data-work-type="secondary">부업무</span></div>${tasks.length ? tasks.map(task => this.card(task, timings)).join("") : '<p class="dc-empty">이 직책에 배정된 업무가 없습니다.</p>'}</aside>`;
  }
  private calendarEntries(occurrences: DutyOccurrence[]) {
    const tasks = new Map(this.options.getPlan().tasks.map(task => [task.id, task]));
    const entries: CalendarEntry[] = [];
    for (const occurrence of occurrences) {
      const task = tasks.get(occurrence.taskId)!;
      const childDates = new Set<string>();
      const add = (item: CalendarEntry["item"], workDates: string[], cycleDates: string[]) => {
        if (!workDates.length) return;
        const timing = dutyCycleTiming(task, item?.id ?? null, cycleDates, cycleDates[cycleDates.length - 1]);
        if (!timing) return;
        entries.push({ runKey: JSON.stringify([task.id, item?.id ?? null]), occurrence, task, item, workDates,
          startDate: timing.startDate, dueDate: timing.dueDate });
      };
      for (const item of occurrence.checklist) {
        add(item, item.workDates, item.workDates);
        for (const day of item.workDates) childDates.add(day);
      }
      // Parent-only days stay on the calendar without creating an extra checklist item.
      const remaining = occurrence.workDates.filter(date => !childDates.has(date));
      if (remaining.length) {
        const parentDates = occurrence.workDates.filter(date => isDutyWorkDate(task, date));
        add(null, remaining, parentDates);
      }
    }
    return entries.sort((a, b) => priority(a.item?.workType ?? a.task.workType) - priority(b.item?.workType ?? b.task.workType)
      || (a.item?.title ?? a.task.title).localeCompare(b.item?.title ?? b.task.title, "ko-KR"));
  }

  private event(entry: CalendarEntry, date: string, start: number, span: number, lane: number, run?: DutyWorkdayRun) {
    const { task, item, occurrence, startDate, dueDate } = entry;
    const end = dutyDateAdd(date, span - 1);
    const multipleDays = run && run.count > 1;
    const duration = multipleDays ? `${run.count}일 연속` : "";
    const continuation = multipleDays ? `${date > run.start ? " continues-before" : ""}${end < run.end ? " continues-after" : ""}` : "";
    const title = item?.title ?? task.title;
    const done = item ? item.done : !task.checklist.length && occurrence.done;
    const timing = startDate === dueDate ? `시작·마감 ${shortDate(dueDate)}`
      : [startDate && `시작 ${shortDate(startDate)}`, `마감 ${shortDate(dueDate)}`].filter(Boolean).join(" · ");
    const detailLabel = [title, item && `상위 업무 ${task.title}`, timing, duration, done && "완료", `${formatDate(date)} 업무 상세`].filter(Boolean).join(" · ");
    return `<button type="button" class="dc-event${done ? " is-done" : ""}${multipleDays ? " is-multiday" : ""}" data-work-type="${typeKey(item?.workType ?? task.workType)}"
      aria-haspopup="dialog" data-dc-occurrence="${esc(occurrence.key)}" data-dc-event-item="${esc(item?.id)}" data-dc-event-date="${date}"
      ${startDate ? `data-dc-start-date="${startDate}"` : ""} data-dc-due-date="${dueDate}"
      style="grid-column:${start + 1}/span ${span};grid-row:${lane + 1}" aria-label="${esc(detailLabel)}" title="${esc(detailLabel)}">
      <span class="dc-event-title">${esc(title)}${done ? " ✓" : ""}</span>${multipleDays ? `<span class="dc-run-length${continuation}">${duration}</span>` : ""}<small class="dc-event-dates">${timing}</small></button>`;
  }
  private week(weekStart: string, byDate: Map<string, CalendarEntry[]>, runs: ReturnType<typeof indexDutyWorkdayRuns>) {
    const dates = Array.from({ length: 7 }, (_, index) => dutyDateAdd(weekStart, index));
    const byDay = dates.map(date => byDate.get(date) ?? []);
    const limit = this.mode === "month" ? 4 : 30;
    const busiestDay = Math.max(...byDay.map(day => day.length));
    const laneCount = Math.min(limit, Math.max(1, busiestDay));
    const lanes = Array.from({ length: laneCount }, () => new Array<CalendarEntry | undefined>(7));
    byDay.forEach((entries, column) => {
      const visible = entries.slice(0, limit);
      // Bars for continuing occurrences keep their row. A new date can reuse
      // the row of an ended occurrence even when the rest of the week is busy.
      for (const item of visible) {
        const previous = lanes.find(lane => lane[column - 1] === item);
        if (previous) previous[column] = item;
      }
      for (const item of visible) {
        if (!lanes.some(lane => lane[column] === item)) lanes.find(lane => !lane[column])![column] = item;
      }
    });
    const events = lanes.map((entries, lane) => {
      let html = "";
      for (let column = 0; column < 7; column++) {
        const occurrence = entries[column];
        if (!occurrence) continue;
        const start = column, date = dates[start];
        while (column < 6 && entries[column + 1] === occurrence) column++;
        html += this.event(occurrence, date, start, column - start + 1, lane, runs.get(occurrence.runKey)?.get(date));
      }
      return html;
    }).join("");
    return `<section class="dc-week" data-dc-week-start="${weekStart}" style="--dc-lanes:${laneCount}"><div class="dc-week-days">${dates.map((date, index) => {
      const currentMonth = date.slice(0, 7) === this.viewDate.slice(0, 7);
      const count = byDay[index].length;
      const allowed = Number(date.slice(0, 4)) === this.options.getPlan().year;
      return `<div class="dc-day ${weekdayClass(index)}${currentMonth ? "" : " is-outside"}${date === this.selectedDate ? " is-selected" : ""}${date === seoulToday() ? " is-today" : ""}" data-dc-day="${date}" ${allowed && !this.blocked() ? `data-dc-drop-date="${date}"` : ""}><div class="dc-day-heading"><button type="button" data-dc-select-date="${date}" aria-label="${formatDate(date)} 업무 보기" aria-pressed="${date === this.selectedDate}">${Number(date.slice(8, 10))}</button>${!this.context.readonly ? `<button type="button" class="dc-day-add" data-dc-add-date="${date}" aria-label="선택한 업무를 ${formatDate(date)}에 추가" ${this.blocked() || !allowed ? "disabled" : ""}>＋</button>` : ""}</div>${allowed && !this.blocked() ? '<span class="dc-drop-hint" aria-hidden="true">업무를 여기에 놓으세요</span>' : ""}${count > limit ? `<button type="button" class="dc-more" data-dc-select-date="${date}">전체 ${count}개 보기</button>` : ""}</div>`;
    }).join("")}</div><div class="dc-week-events">${events}</div></section>`;
  }
  private instructionView(taskId: string) {
    const entries = this.options.getPlan().instructions.filter(item => item.taskId === taskId && item.toRoleId === this.context.roleId).slice(-5).reverse();
    return entries.length ? `<aside class="dc-instructions"><strong>관리자 지시</strong>${entries.map(item => `<p>${esc(item.message)} <small>${esc(item.byRoleTitle)}</small></p>`).join("")}</aside>` : "";
  }
  private agendaRow(item: AgendaItem, section: "overdue" | "upcoming" | "unscheduled", tasks: Map<string, DutyTask>) {
    const dates = section === "upcoming" ? item.upcomingDates : item.workDates;
    const disabled = this.blocked() || !item.canComplete;
    const timing = dutyCycleTiming(tasks.get(item.taskId)!, item.itemId, item.workDates, item.dueDate);
    return `<li class="dc-agenda-row${item.done ? " is-done" : ""}" data-work-type="${typeKey(item.workType)}" data-dc-agenda-item="${esc(item.itemId ?? item.taskId)}" data-dc-agenda-occurrence="${esc(item.occurrenceKey)}"><div class="dc-agenda-name"><strong>${esc(item.title)}</strong>${cardTiming(timing?.startDate, timing?.dueDate)}${item.itemId ? `<small>상위 업무 · ${esc(item.taskTitle)}</small>` : ""}</div>${dates.length ? `<div class="dc-agenda-dates" aria-label="${esc(item.title)} 예정 작업일">${dates.map(date => `<button type="button" data-dc-agenda-date="${date}" aria-label="${esc(item.title)} ${formatDate(date)} 작업 보기">${shortDate(date)}</button>`).join("")}</div>` : ""}<div class="dc-agenda-actions">${section !== "upcoming" ? `<label><input type="checkbox" data-dc-agenda-complete="${esc(item.occurrenceKey)}" data-dc-agenda-checklist="${esc(item.itemId ?? "")}" aria-label="${esc(item.title)} ${section === "overdue" ? "지난 회차" : "상시 업무"} 완료" ${item.done ? "checked" : ""} ${disabled ? "disabled" : ""}><span>${item.done ? "완료" : "완료 체크"}</span></label>` : '<span class="dc-agenda-planned">예정 · 작업일 전에 확인</span>'}<button type="button" data-dc-edit-task="${esc(item.taskId)}" ${item.itemId ? `data-dc-edit-item="${esc(item.itemId)}"` : ""} ${this.blocked() ? "disabled" : ""}>일정 설정</button></div></li>`;
  }
  private agenda() {
    if (this.context.readonly) return "";
    const agenda = buildDutyAgenda(this.options.getPlan(), { roleId: this.context.roleId, referenceDate: this.context.referenceDate, horizonDays: this.horizonDays, includeCompleted: true });
    const tasks = new Map(this.options.getPlan().tasks.map(task => [task.id, task]));
    const overdue = agenda.overdue.filter(item => !item.done);
    // A current cycle can be in progress today and still have real future work
    // dates. Include that cycle once, without counting each date as another task.
    const upcoming = [...new Map([...agenda.upcoming, ...agenda.selected]
      .filter(item => !item.done && item.upcomingDates.length > 0)
      .map(item => [item.key, item])).values()]
      .sort((a, b) => a.upcomingDates[0].localeCompare(b.upcomingDates[0]) || a.title.localeCompare(b.title, "ko-KR") || a.key.localeCompare(b.key));
    const units = [...new Map([...overdue, ...upcoming, ...agenda.unscheduled].map(item => [item.key, item])).values()];
    return `<section class="dc-agenda" aria-label="기한이 지난 업무와 앞으로의 예정 업무"><header class="dc-agenda-heading"><div><h3>놓치지 않도록 미리 확인</h3><p>기준일 ${formatDate(this.context.referenceDate)}의 다음 ${this.horizonDays}일 · ${formatDate(agenda.from)} ~ ${formatDate(agenda.to)}</p></div><label>미리 볼 기간<select id="dc-lookahead" aria-label="예정 업무 미리 볼 기간">${([7, 14, 30] as const).map(days => `<option value="${days}" ${days === this.horizonDays ? "selected" : ""}>다음 ${days}일</option>`).join("")}</select></label></header><p id="dc-agenda-counts" class="dc-agenda-counts" data-leaf-total="${units.length}" data-leaf-done="${units.filter(item => item.done).length}">기한 지남 ${overdue.length}회차 · 예정 ${upcoming.length}회차 · 날짜 미정·상시 ${agenda.unscheduled.length}개</p><p class="dc-agenda-note">예정 날짜를 누르면 그날의 세부업무를 확인할 수 있습니다.</p><div class="dc-agenda-grid"><section id="dc-overdue-agenda" class="dc-agenda-section is-overdue"><h4>기한이 지난 업무 <span>${overdue.length}</span></h4>${overdue.length ? `<ul>${overdue.map(item => this.agendaRow(item, "overdue", tasks)).join("")}</ul>` : '<p class="dc-agenda-empty">미완료 상태로 기한이 지난 업무가 없습니다.</p>'}</section><section id="dc-upcoming-agenda" class="dc-agenda-section"><h4>미리 보는 예정 업무 <span>${upcoming.length}</span></h4>${upcoming.length ? `<ul>${upcoming.map(item => this.agendaRow(item, "upcoming", tasks)).join("")}</ul>` : '<p class="dc-agenda-empty">이 기간에 등록된 예정 업무가 없습니다.</p>'}</section></div><details id="dc-unscheduled-agenda" class="dc-unscheduled"><summary>날짜 미정·상시 업무 ${agenda.unscheduled.length}개</summary><p>아직 작업일을 정하지 않은 하위업무와 상시 업무입니다. 날짜를 추정해 캘린더에 넣지 않습니다.</p>${agenda.unscheduled.length ? `<ul>${agenda.unscheduled.map(item => this.agendaRow(item, "unscheduled", tasks)).join("")}</ul>` : '<p class="dc-agenda-empty">날짜 미정·상시 업무가 없습니다.</p>'}</details></section>`;
  }
  private detail(entries: CalendarEntry[]) {
    if (this.expandedCycle && (this.expandedCycle.date !== this.selectedDate
      || !entries.some(entry => entry.occurrence.key === this.expandedCycle!.key))) this.expandedCycle = null;
    const groups = new Map<DutyOccurrence, CalendarEntry[]>();
    const leaves = entries.filter(entry => entry.item || !entry.task.checklist.length);
    const completed = leaves.filter(entry => entry.item ? entry.item.done : entry.occurrence.done).length;
    for (const entry of entries) {
      const group = groups.get(entry.occurrence);
      if (group) group.push(entry); else groups.set(entry.occurrence, [entry]);
    }
    const ordered = [...groups.entries()].sort(([a], [b]) => Number(b.key === this.selectedOccurrence) - Number(a.key === this.selectedOccurrence));
    const count = leaves.length ? `${completed}/${leaves.length} 완료` : entries.length ? "상위 일정" : "0개";
    return `<section id="dc-selected-details" class="dc-details" tabindex="-1" aria-label="선택한 날짜의 업무와 세부 체크리스트" data-leaf-total="${leaves.length}" data-leaf-done="${completed}">
      <header><h3>${formatDate(this.selectedDate)} ${this.selectedDate === seoulToday() ? "오늘 업무" : "선택일 업무"} <span>${count}</span></h3></header>
      ${entries.length ? ordered.map(([, group]) => this.occurrenceDetail(group)).join("") : '<p class="dc-empty">이 날짜에 배치된 업무가 없습니다.</p>'}</section>`;
  }
  private removeButton(task: DutyTask, itemId?: string) {
    if (this.context.readonly || !canRemoveDutyDate(task, this.selectedDate, itemId)) return "";
    const target = task.checklist.find(item => item.id === itemId) ?? task;
    const kind = target.extraDates?.includes(this.selectedDate) ? "extra" : (target.schedule ?? task.schedule).kind;
    const label = kind === "weekly" ? "주간 반복에서 이 요일 빼기" : kind === "monthly" ? "월간 반복에서 이 작업일 빼기" : kind === "extra" ? "추가한 지정일 빼기" : "이 날짜 빼기";
    return `<button type="button" data-dc-remove-task="${esc(task.id)}" ${itemId ? `data-dc-remove-item="${esc(itemId)}"` : ""} data-dc-remove-date="${this.selectedDate}" data-dc-remove-kind="${kind}" ${this.blocked() ? "disabled" : ""}>${label}</button>`;
  }
  private workDateChips(entry: CalendarEntry) {
    const { task, item, occurrence, startDate, dueDate } = entry;
    const datesFor = (cycle: DutyOccurrence) => item ? cycle.checklist.find(child => child.id === item.id)?.workDates ?? []
      : cycle.workDates.filter(day => isDutyWorkDate(task, day));
    const dates = datesFor(occurrence);
    const days = [...new Set([...dates, ...(startDate ? [startDate] : []), dueDate])].sort();
    const label = esc(item?.title ?? task.title);
    const chip = (day: string) => {
      const kind = day === startDate && day === dueDate ? "시작·마감" : day === startDate ? "시작" : day === dueDate ? "마감" : "";
      // A due-only duty may display a start or deadline that belongs to another actual cycle.
      const cycle = dates.includes(day) ? occurrence : listDutyOccurrences(this.options.getPlan(), day, day, { includePlacedGroups: true })
        .find(other => other.taskId === task.id && other.roleId === this.context.roleId && datesFor(other).includes(day));
      const content = `${kind ? `<span>${kind}</span> ` : ""}<time datetime="${day}">${shortDate(day)}</time>`;
      if (!cycle || this.blocked()) return `<span class="dc-work-day" data-dc-work-date="${day}">${content}</span>`;
      return `<button type="button" class="dc-work-day" data-dc-work-date="${day}" data-dc-move-date="${day}" data-dc-move-task="${esc(task.id)}"
        data-dc-move-item="${esc(item?.id)}" data-dc-move-occurrence="${esc(cycle.key)}" aria-expanded="false"
        aria-label="${label} ${formatDate(day)} ${kind ? kind + " " : ""}작업일 변경">${content}</button>`;
    };
    const compact = days.length > 10;
    const visible = compact ? days.filter(day => day === startDate || day === dueDate || day === this.selectedDate || day === days[0]) : days;
    const other = compact ? days.filter(day => !visible.includes(day)) : [];
    return `<div class="dc-entry-dates" data-dc-occurrence-deadline="${dueDate}" aria-label="${label} 작업일">
      <div class="dc-date-chips">${visible.map(chip).join("")}</div>
      ${other.length ? `<details class="dc-other-dates"><summary>다른 작업일 ${other.length}개</summary><div class="dc-date-chips">${other.map(chip).join("")}</div></details>` : ""}</div>`;
  }
  private bindDateEditing(host: HTMLElement) {
    const detail = host.querySelector<HTMLElement>("#dc-selected-details");
    if (!detail) return;
    const current = () => this.host === host && host.isConnected && host.contains(detail);
    const buttons = Array.from(detail.querySelectorAll<HTMLButtonElement>("[data-dc-move-date]"));
    const reset = () => {
      detail.querySelector("[data-dc-date-editor]")?.remove();
      buttons.forEach(button => button.setAttribute("aria-expanded", "false"));
    };
    const open = (button: HTMLButtonElement, move: DateMove, focus: boolean) => {
      reset();
      button.setAttribute("aria-expanded", "true");
      const shell = button.closest<HTMLElement>(".dc-entry-dates")!;
      const form = document.createElement("form");
      form.className = "dc-date-editor"; form.dataset.dcDateEditor = "";
      const year = this.options.getPlan().year;
      form.innerHTML = `<label>${shortDate(move.from)} 작업일을 옮길 날짜<input type="date" required data-dc-new-date min="${year}-01-01" max="${year}-12-31" value="${esc(move.to)}"></label>
        <div><button type="submit">변경 저장</button><button type="button" data-dc-cancel-move>취소</button></div>
        <p role="alert" class="dc-move-error">${esc(move.error)}</p>`;
      shell.append(form);
      const input = form.querySelector<HTMLInputElement>("input")!;
      const cancel = () => { if (current()) { this.dateMove = null; reset(); button.focus(); } };
      form.querySelector<HTMLButtonElement>("[data-dc-cancel-move]")!.onclick = cancel;
      form.onkeydown = event => { if (event.key === "Escape") { event.preventDefault(); cancel(); } };
      input.oninput = () => { move.to = input.value; move.error = ""; form.querySelector("[role=alert]")!.textContent = ""; };
      form.onsubmit = event => {
        event.preventDefault();
        if (!current() || this.blocked() || move !== this.dateMove || move.role !== this.context.roleId || !form.reportValidity()) return;
        const changedDay = input.value;
        try {
          const plan = this.options.getPlan();
          if (!plan.tasks.some(task => task.id === move.taskId && task.roleId === this.context.roleId)) throw new Error("현재 직책에 배정된 업무만 변경할 수 있습니다.");
          if (changedDay === move.from) { cancel(); return; }
          const next = moveDutyWorkDate(plan, move.taskId, move.from, changedDay, move.itemId, move.occurrenceKey);
          this.dateMove = null; this.selectedDate = changedDay; this.viewDate = changedDay; this.selectedOccurrence = null;
          this.failed = false; this.message = `${formatDate(move.from)} 작업일을 ${formatDate(changedDay)}로 옮겼습니다.`;
          this.options.apply(next, this.message); this.draw(); this.revealSelectedDetails();
        } catch (error) {
          move.error = error instanceof Error ? error.message : "작업일을 변경하지 못했습니다.";
          form.querySelector("[role=alert]")!.textContent = move.error;
        }
      };
      if (focus) input.focus();
    };
    detail.onclick = event => {
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("[data-dc-move-date]") : null;
      if (!button || !detail.contains(button) || !current() || this.blocked()) return;
      this.dateMove = { role: this.context.roleId, selectedDay: this.selectedDate, taskId: button.dataset.dcMoveTask!, itemId: button.dataset.dcMoveItem || undefined,
        occurrenceKey: button.dataset.dcMoveOccurrence!, from: button.dataset.dcMoveDate!, to: button.dataset.dcMoveDate!, error: "" };
      open(button, this.dateMove, true);
    };
    const move = this.dateMove;
    if (!move) return;
    if (move.role !== this.context.roleId || move.selectedDay !== this.selectedDate || this.context.readonly) { this.dateMove = null; return; }
    if (this.blocked()) return;
    const previous = buttons.find(button => button.dataset.dcMoveOccurrence === move.occurrenceKey && button.dataset.dcMoveDate === move.from
      && (button.dataset.dcMoveItem || undefined) === move.itemId);
    if (previous) open(previous, move, false); else this.dateMove = null;
  }
  private occurrenceDetail(entries: CalendarEntry[]) {
    const { occurrence, task } = entries[0];
    const taskId = esc(task.id), key = esc(occurrence.key);
    const disabled = this.blocked() ? "disabled" : "";
    const otherCount = occurrence.checklist.filter(item => !item.workDates.includes(this.selectedDate)).length;
    const expanded = this.expandedCycle?.key === occurrence.key;
    const renderRow = (entry: CalendarEntry, onSelectedDay: boolean) => {
      const { item } = entry;
      const name = esc(item?.title ?? task.title);
      const timing = this.workDateChips(entry);
      if (!item && task.checklist.length) return `<li><div class="dc-detail-unit"><strong>${name}</strong>${timing}<small class="dc-detail-parent">상위 일정 · 배치된 세부업무 없음</small></div></li>`;
      const completeAttrs = item
        ? `data-dc-complete-item="${esc(item.id)}" data-dc-occurrence-key="${key}"` : `data-dc-complete-task="${key}"`;
      const state = item ?? occurrence;
      const future = state.visibleFrom > this.context.referenceDate;
      return `<li ${item ? `data-dc-checklist-item="${esc(item.id)}"` : ""}>
        <div class="dc-detail-unit"><label><input type="checkbox" ${completeAttrs} aria-label="${name} 완료" ${state.done ? "checked" : ""} ${disabled || (future ? "disabled" : "")}><strong>${name}</strong></label>${timing}</div>
        ${future && !disabled ? `<small>${shortDate(state.visibleFrom)}부터 체크 가능</small>` : ""}
        ${item && !disabled ? `<div class="dc-item-actions"><button type="button" data-dc-edit-task="${taskId}" data-dc-edit-item="${esc(item.id)}" aria-label="${name} 세부업무 수정">수정</button>${onSelectedDay ? this.removeButton(task, item.id) : ""}</div>` : ""}</li>`;
    };
    const rows = entries.map(entry => renderRow(entry, true)).join("");
    const otherRows = expanded && otherCount
      ? this.calendarEntries([occurrence]).filter(entry => entry.item && !entry.workDates.includes(this.selectedDate))
        .map(entry => renderRow(entry, false)).join("") : "";
    return `<article class="dc-occurrence-detail" data-dc-detail-occurrence="${key}" data-work-type="${typeKey(occurrence.workType)}">
      <ul class="dc-checklist">${rows}</ul>
      ${otherCount ? `<button type="button" data-disclosure data-dc-show-cycle="${key}" aria-expanded="${expanded}">${expanded ? "다른 작업일의 세부업무" : `이 회차의 하위업무 전체 보기 (${occurrence.checklist.length}개)`}</button>
      ${expanded ? `<ul class="dc-checklist" aria-label="다른 작업일의 세부업무">${otherRows}</ul>` : ""}` : ""}
      ${entries[0].item ? `<p class="dc-detail-parent">상위 업무 · ${esc(task.title)}</p>` : ""}${this.instructionView(task.id)}
      ${disabled ? "" : `<div class="dc-detail-actions"><button type="button" data-dc-add-item="${taskId}">＋ 세부업무 추가</button>
      <button type="button" data-dc-edit-task="${taskId}">상위 업무 설정</button>${this.removeButton(task)}</div>`}</article>`;
  }
  private draw() {
    const host = this.host; if (!host) return;
    // Drag ownership belongs to the rendered cards; replacing them cancels it.
    this.stopDrag?.(); this.stopDrag = null;
    if (this.selected) {
      const selected = this.selected;
      const task = this.tasks().find(task => task.id === selected.taskId);
      if (!task || selected.itemId && !task.checklist.some(item => item.id === selected.itemId)) { this.selected = null; this.repeatMode = "dates"; }
      else if (this.repeatMode !== "dates" && this.repeatMode !== resolveDutyPlacementKind(this.options.getPlan(), selected.taskId, selected.itemId)) this.repeatMode = "dates";
    }
    const scroll = host.querySelector<HTMLElement>(".dc-calendar-scroll");
    const scrollPosition = { left: scroll?.scrollLeft ?? this.calendarScroll.left, top: scroll?.scrollTop ?? this.calendarScroll.top };
    const oldTray = host.querySelector<HTMLElement>(".dc-tray"); if (oldTray) this.trayScroll = oldTray.scrollTop;
    const range = this.dateRange();
    let occurrences: DutyOccurrence[];
    try {
      const plan = this.options.getPlan();
      occurrences = listDutyOccurrences(plan, `${plan.year}-01-01`, `${plan.year}-12-31`, { includePlacedGroups: true })
        .filter(item => item.roleId === this.context.roleId);
    }
    catch (error) { host.innerHTML = `<p role="alert" class="dc-notice is-error">${esc(error instanceof Error ? error.message : "업무 일정을 확인하지 못했습니다.")}</p>`; return; }
    const calendarEntries = this.calendarEntries(occurrences);
    const runs = indexDutyWorkdayRuns(calendarEntries.map(entry => ({ taskId: entry.runKey, workDates: entry.workDates })));
    const byDate = new Map<string, CalendarEntry[]>();
    for (const entry of calendarEntries) {
      for (const date of entry.workDates) {
        if (date < range.from || date > range.to) continue;
        const entries = byDate.get(date);
        if (entries) entries.push(entry); else byDate.set(date, [entry]);
      }
    }
    const weeks = Array.from({ length: this.mode === "month" ? 6 : 1 }, (_, index) => dutyDateAdd(range.from, index * 7));
    host.innerHTML = `<div class="dc-toolbar"><div class="dc-month-nav"><button type="button" id="dc-previous" aria-label="이전 ${this.mode === "month" ? "달" : "주"}">‹</button><h3>${this.mode === "month" ? `${this.viewDate.slice(0, 4)}년 ${Number(this.viewDate.slice(5, 7))}월` : `${formatDate(range.from)} ~ ${shortDate(range.to)}`}</h3><button type="button" id="dc-next" aria-label="다음 ${this.mode === "month" ? "달" : "주"}">›</button><button type="button" id="dc-today">오늘</button></div><div class="dc-view-buttons" aria-label="캘린더 표시 단위"><button type="button" id="dc-view-month" aria-pressed="${this.mode === "month"}">월</button><button type="button" id="dc-view-week" aria-pressed="${this.mode === "week"}">주</button></div></div>${!this.context.readonly ? `<div class="dc-placement"><label for="dc-repeat-mode">반복 방식<select id="dc-repeat-mode" data-placement-kind="${this.repeatMode}" ${this.blocked() ? "disabled" : ""}>${this.placementOptions()}</select></label><div><span>날짜에 배치할 업무</span><strong id="dc-selected-task" title="${esc(this.selectedTitle())}">${esc(this.selectedTitle())}</strong></div></div>` : ""}<p id="dc-notice" class="dc-notice${this.failed ? " is-error" : ""}" role="status" aria-live="polite">${this.context.readonly ? "선택한 직책의 작업일·마감·세부업무 진행을 읽기 전용으로 확인합니다." : esc(this.message)}</p><div class="dc-layout${this.context.readonly ? " is-readonly" : ""}">${this.tray(occurrences)}<div class="dc-main"><div class="dc-calendar-scroll" role="region" aria-label="업무 캘린더 가로·세로 스크롤" tabindex="0"><div class="dc-calendar"><div class="dc-weekday-header">${dayNames.map((day, index) => `<span class="${weekdayClass(index)}">${day}</span>`).join("")}</div>${weeks.map(start => this.week(start, byDate, runs)).join("")}</div></div><p class="dc-calendar-note">같은 업무의 금·월·화는 3일 연속입니다. 주말은 일정을 넣은 날만 세고, 평일이 비면 연속이 끊깁니다. 월간 마감은 가장 늦은 작업일입니다.</p>${this.detail(byDate.get(this.selectedDate) ?? [])}${this.agenda()}</div></div>`;
    this.bind();
    const nextScroll = host.querySelector<HTMLElement>(".dc-calendar-scroll"); if (nextScroll) { nextScroll.scrollLeft = scrollPosition.left; nextScroll.scrollTop = scrollPosition.top; nextScroll.onscroll = () => this.calendarScroll = { left: nextScroll.scrollLeft, top: nextScroll.scrollTop }; }
    const tray = host.querySelector<HTMLElement>(".dc-tray"); if (tray) tray.scrollTop = this.trayScroll;
    this.popup.refresh(host, calendarEntries, this.context.readonly, this.failed ? this.message : "");
  }
  private error(error: unknown) { this.failed = true; this.message = error instanceof Error ? error.message : "업무 변경을 확인하지 못했습니다."; this.draw(); }
  private place(date: string, selection = this.selected) {
    if (this.blocked()) return;
    try {
      if (!selection || !this.tasks().some(task => task.id === selection.taskId && (!selection.itemId || task.checklist.some(item => item.id === selection.itemId)))) throw new Error("날짜에 놓을 업무 박스를 먼저 선택하세요.");
      const plan = this.options.getPlan();
      const next = placeDutyOnDate(plan, selection.taskId, date, this.repeatMode, selection.itemId);
      const added = this.repeatMode === "weekly" ? "주간 반복에 요일을 추가했습니다." : this.repeatMode === "monthly" ? "월간 반복에 날짜를 추가했습니다." : "작업일을 이번만 추가했습니다.";
      this.selected = { ...selection }; this.selectedDate = date; this.selectedOccurrence = null; this.failed = false;
      this.message = JSON.stringify(next) === JSON.stringify(plan) ? `${formatDate(date)}에 이미 등록된 작업일입니다.` : `${formatDate(date)} · ${added}`;
      this.options.apply(next, this.message); this.draw();
    } catch (error) { this.error(error); }
  }
  private complete(key: string, done: boolean, itemId?: string) {
    if (this.blocked()) return;
    try {
      const plan = this.options.getPlan(), at = new Date().toISOString();
      const next = itemId ? toggleDutyChecklistItem(plan, key, itemId, done, this.context.roleId, at, this.context.referenceDate) : toggleDutyOccurrence(plan, key, done, this.context.roleId, at, this.context.referenceDate);
      this.message = done ? "이 회차의 완료 체크를 남겼습니다." : "완료 체크 해제 기록을 남겼습니다."; this.failed = false; this.options.apply(next, this.message); this.draw();
      if (!this.popup.isOpen) {
        const target = Array.from(this.host?.querySelectorAll<HTMLInputElement>("[data-dc-complete-item],[data-dc-complete-task]") ?? []).find(input => itemId ? input.dataset.dcCompleteItem === itemId && input.dataset.dcOccurrenceKey === key : input.dataset.dcCompleteTask === key); target?.focus({ preventScroll: true });
      }
    } catch (error) { this.error(error); }
  }
  private bindDrag(host: HTMLElement, current: (node: Node) => boolean) {
    let selection: Selection | null = null, source: HTMLElement | null = null, target: HTMLElement | null = null;
    let finger: { id: number; handle: HTMLElement; x: number; y: number } | null = null;
    let frame = 0;
    const calendar = host.querySelector<HTMLElement>(".dc-calendar-scroll")!;
    const highlight = (day: HTMLElement | null) => {
      if (target === day) return;
      target?.classList.remove("is-drop-target");
      target = day;
      target?.classList.add("is-drop-target");
    };
    const finish = () => {
      const pointer = finger;
      finger = null;
      cancelAnimationFrame(frame);
      if (pointer && pointer.handle.hasPointerCapture(pointer.id)) pointer.handle.releasePointerCapture(pointer.id);
      source?.classList.remove("is-dragging");
      host.classList.remove("dc-is-placing");
      source = null; selection = null;
      highlight(null);
    };
    this.stopDrag = finish;
    const start = (card: HTMLElement) => {
      if (!current(card) || this.blocked() || !card.draggable) return false;
      finish();
      selection = { taskId: card.dataset.dcDragTask!, itemId: card.dataset.dcDragItem || undefined };
      source = card;
      this.selectTask(selection);
      card.classList.add("is-dragging"); host.classList.add("dc-is-placing");
      return true;
    };
    const drop = (day: HTMLElement | null) => {
      const chosen = selection, date = day?.dataset.dcDropDate;
      finish();
      if (chosen && day && date && current(day)) this.place(date, chosen);
    };
    const dayAt = (x: number, y: number) => {
      const day = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-dc-drop-date]");
      return day && current(day) ? day : null;
    };
    // Only the touch grip captures the finger. Other parts of the tray scroll
    // normally. At an edge, keep scrolling until the desired day is in reach.
    const edgeStep = (point: number, from: number, to: number) =>
      point < from + 30 ? -8 : point > to - 30 ? 8 : 0;
    const trackFinger = () => {
      if (!finger || !source || !current(source) || this.blocked()) { finish(); return; }
      const { x, y } = finger;
      const bounds = calendar.getBoundingClientRect();
      if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
        calendar.scrollBy(edgeStep(x, bounds.left, bounds.right), edgeStep(y, bounds.top, bounds.bottom));
      }
      const pageStep = edgeStep(y, 0, window.innerHeight);
      if (pageStep) window.scrollBy(0, pageStep);
      highlight(dayAt(x, y));
      frame = requestAnimationFrame(trackFinger);
    };
    host.querySelectorAll<HTMLElement>("[data-dc-drag-task]").forEach(card => {
      // Retain the native drag image and prevent the outer assignment board
      // from consuming this component's internal gesture.
      let fromControl = false;
      card.onpointerdown = event => {
        const element = event.target;
        if (element instanceof Element && element.closest("[data-dc-drag-task]") === card) {
          fromControl = !!element.closest("input,textarea,[contenteditable=true],button:not(.dc-task-select)");
        }
      };
      card.ondragstart = event => {
        event.stopPropagation();
        const interactive = event.target instanceof Element && event.target.closest("input,textarea,[contenteditable=true]");
        if (fromControl || interactive || finger || !start(card)) { event.preventDefault(); return; }
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "copy";
          event.dataTransfer.setData("application/x-staff-duty", card.dataset.dcDragTask!);
        }
      };
      card.ondragend = event => { event.stopPropagation(); if (source === card) finish(); };
      const handle = card.querySelector<HTMLElement>(":scope > .dc-task-select [data-dc-drag-handle]");
      if (!handle) return;
      handle.onpointerdown = event => {
        if (event.pointerType === "mouse" || !event.isPrimary || event.button !== 0 || !start(card)) return;
        event.preventDefault(); event.stopPropagation();
        handle.setPointerCapture(event.pointerId);
        finger = { id: event.pointerId, handle, x: event.clientX, y: event.clientY };
        frame = requestAnimationFrame(trackFinger);
      };
      handle.onpointermove = event => {
        if (finger?.id !== event.pointerId) return;
        finger.x = event.clientX; finger.y = event.clientY;
      };
      handle.onpointerup = event => {
        if (finger?.id === event.pointerId) drop(dayAt(event.clientX, event.clientY));
      };
      handle.onlostpointercapture = handle.onpointercancel = event => { if (finger?.id === event.pointerId) finish(); };
    });
    host.querySelectorAll<HTMLElement>("[data-dc-drop-date]").forEach(day => {
      day.ondragover = event => {
        if (!selection || !current(day) || this.blocked()) return;
        event.stopPropagation(); event.preventDefault(); highlight(day);
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      };
      day.ondragleave = event => {
        if (target === day && (!(event.relatedTarget instanceof Node) || !day.contains(event.relatedTarget))) highlight(null);
      };
      day.ondrop = event => {
        if (!selection || !current(day)) return;
        event.stopPropagation(); event.preventDefault(); drop(day);
      };
    });
  }
  private bind() {
    const host = this.host; if (!host) return;
    const current = (node: Node) => host === this.host && host.isConnected && host.contains(node);
    const on = (id: string, action: () => void) => { const button = host.querySelector<HTMLButtonElement>(`#${id}`); if (button) button.onclick = () => { if (current(button)) action(); }; };
    this.bindDateEditing(host);
    const repeat = host.querySelector<HTMLSelectElement>("#dc-repeat-mode");
    if (repeat) repeat.onchange = () => {
      if (!current(repeat) || this.blocked()) return;
      this.repeatMode = repeat.value === "weekly" || repeat.value === "monthly" ? repeat.value : "dates";
      repeat.dataset.placementKind = this.repeatMode;
    };
    on("dc-previous", () => this.navigate(-1)); on("dc-next", () => this.navigate(1)); on("dc-today", () => this.changeDate(seoulToday()));
    for (const mode of ["month", "week"] as const) {
      on(`dc-view-${mode}`, () => {
        if (this.mode === mode) return;
        this.mode = mode;
        this.viewDate = this.selectedDate;
        this.draw();
      });
    }
    host.querySelectorAll<HTMLButtonElement>("[data-dc-select-task]").forEach(button => {
      const selection = { taskId: button.dataset.dcSelectTask!, itemId: button.dataset.dcSelectItem || undefined };
      button.onclick = () => {
        if (current(button) && !this.blocked()) this.selectTask(selection);
      };
      const editTitle = (event: Event) => {
        if (!current(button) || this.blocked()) return;
        event.preventDefault();
        this.selectTask(selection);
        this.options.editSubtitle(button);
      };
      button.ondblclick = editTitle;
      button.onkeydown = event => { if (event.key === "F2" && !event.isComposing) editTitle(event); };
    });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-add-subtitle]").forEach(button => {
      button.onclick = () => { if (current(button) && !this.blocked()) this.options.editSubtitle(button); };
    });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-select-date]").forEach(button => button.onclick = () => { if (current(button)) this.showDate(button.dataset.dcSelectDate!); });
    const lookahead = host.querySelector<HTMLSelectElement>("#dc-lookahead"); if (lookahead) lookahead.onchange = () => { if (!current(lookahead)) return; const days = Number(lookahead.value); if (days === 7 || days === 14 || days === 30) this.horizonDays = days; this.draw(); this.host?.querySelector<HTMLSelectElement>("#dc-lookahead")?.focus(); };
    host.querySelectorAll<HTMLButtonElement>("[data-dc-agenda-date]").forEach(button => button.onclick = () => { if (current(button)) this.showDate(button.dataset.dcAgendaDate!); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-show-cycle]").forEach(button => button.onclick = () => {
      if (!current(button)) return;
      const key = button.dataset.dcShowCycle!;
      this.expandedCycle = this.expandedCycle?.key === key ? null : { key, date: this.selectedDate };
      this.draw();
      Array.from(this.host?.querySelectorAll<HTMLButtonElement>("[data-dc-show-cycle]") ?? [])
        .find(control => control.dataset.dcShowCycle === key)?.focus({ preventScroll: true });
    });
    host.querySelectorAll<HTMLInputElement>("[data-dc-agenda-complete]").forEach(input => input.onchange = () => { if (current(input)) this.complete(input.dataset.dcAgendaComplete!, input.checked, input.dataset.dcAgendaChecklist || undefined); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-add-date]").forEach(button => button.onclick = () => { if (current(button)) this.place(button.dataset.dcAddDate!); });
    this.bindDrag(host, current);
    host.querySelectorAll<HTMLButtonElement>("[data-dc-occurrence]").forEach(button => button.onclick = event => {
      if (!current(button)) return;
      this.selectedOccurrence = button.dataset.dcOccurrence!;
      this.selectedDate = button.dataset.dcEventDate!;
      // Keyboard activation opens the segment's first day. A pointer opens
      // the day directly beneath it, including within a multi-day bar.
      if (event.detail > 0) {
        const days = button.closest(".dc-week")!.querySelectorAll<HTMLElement>("[data-dc-day]");
        const hit = Array.from(days).find(day => {
          const { left, right } = day.getBoundingClientRect();
          return event.clientX >= left && event.clientX < right;
        });
        if (hit) this.selectedDate = hit.dataset.dcDay!;
      }
      this.failed = false;
      this.popup.show({ occurrence: this.selectedOccurrence, item: button.dataset.dcEventItem || null,
        date: this.selectedDate, segment: button.dataset.dcEventDate! });
      this.draw();
    });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-edit-task]").forEach(button => button.onclick = () => { if (!current(button)) return; if (this.blocked()) return; if (button.dataset.dcEditItem) this.options.editChecklist(button.dataset.dcEditTask!, button.dataset.dcEditItem); else this.options.editTask(button.dataset.dcEditTask!); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-add-item]").forEach(button => button.onclick = () => { if (!current(button)) return; if (!this.blocked()) this.options.editChecklist(button.dataset.dcAddItem!); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-remove-task]").forEach(button => button.onclick = () => { if (!current(button)) return; if (this.blocked()) return; try { const next = removeDutyFromDate(this.options.getPlan(), button.dataset.dcRemoveTask!, button.dataset.dcRemoveDate!, button.dataset.dcRemoveItem); this.message = button.dataset.dcRemoveKind === "weekly" ? "해당 요일을 주간 반복에서 뺐습니다." : button.dataset.dcRemoveKind === "monthly" ? "해당 작업일을 월간 반복에서 뺐습니다." : "추가한 지정일을 뺐습니다."; this.failed = false; this.options.apply(next, this.message); this.draw(); } catch (error) { this.error(error); } });
    host.querySelectorAll<HTMLInputElement>("[data-dc-complete-task]").forEach(input => input.onchange = () => { if (current(input)) this.complete(input.dataset.dcCompleteTask!, input.checked); });
    host.querySelectorAll<HTMLInputElement>("[data-dc-complete-item]").forEach(input => input.onchange = () => { if (current(input)) this.complete(input.dataset.dcOccurrenceKey!, input.checked, input.dataset.dcCompleteItem!); });
  }
}
