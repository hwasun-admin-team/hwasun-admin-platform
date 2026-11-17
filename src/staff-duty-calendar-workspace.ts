import { seoulToday } from "./directory-presentation";
import type { DutyChecklistItem, DutyPlan, DutyTask, DutyWorkType } from "./staff-duty-model";
import { dutyDateAdd, dutyScheduleLabel, dutyWeekRange, listDutyOccurrences, toggleDutyChecklistItem, toggleDutyOccurrence, type DutyOccurrence } from "./staff-duty-progress";
import { placeDutyOnDate, removeDutyFromDate } from "./staff-duty-calendar-actions";
import "./staff-duty-calendar-workspace.css";

type RepeatKind = "weekly" | "monthly" | "dates";
type Context = { roleId: string; referenceDate: string; readonly: boolean };
type Selection = { taskId: string; itemId?: string };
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
  private selectedOccurrence: string | null = null;
  private repeatMode: RepeatKind | "" = "";
  private dragging: Selection | null = null;
  private message = "반복 방식을 선택한 뒤 업무 박스를 날짜로 끌어 놓거나, 업무와 날짜의 ＋ 버튼을 선택하세요.";
  private failed = false;
  private calendarScroll = { left: 0, top: 0 };
  private trayScroll = 0;
  constructor(private readonly options: Options) {}
  view() { return '<div id="staff-duty-calendar-workspace" class="duty-calendar" aria-label="직책별 업무 캘린더"></div>'; }
  mount(host: HTMLElement, context: Context) {
    if (this.context.roleId !== context.roleId) { this.selected = null; this.dragging = null; this.selectedOccurrence = null; this.trayScroll = 0; }
    if (!this.selectedDate || this.context.referenceDate !== context.referenceDate) this.selectedDate = context.referenceDate;
    this.context = { ...context }; this.host = host; this.draw();
  }
  unmount() { this.host = null; this.dragging = null; }
  clearPrivate() {
    if (this.host) this.host.replaceChildren();
    this.host = null; this.context = { roleId: "", referenceDate: "", readonly: false }; this.mode = "month";
    this.selected = null; this.selectedDate = ""; this.selectedOccurrence = null; this.repeatMode = ""; this.dragging = null;
    this.message = "반복 방식을 선택한 뒤 업무 박스를 날짜로 끌어 놓거나, 업무와 날짜의 ＋ 버튼을 선택하세요.";
    this.failed = false; this.calendarScroll = { left: 0, top: 0 }; this.trayScroll = 0;
  }
  private blocked() { return this.context.readonly || this.options.isBlocked(); }
  private tasks() { return this.options.getPlan().tasks.filter(task => task.roleId === this.context.roleId).sort((a, b) => priority(a.workType) - priority(b.workType) || a.title.localeCompare(b.title, "ko-KR")); }
  private dateRange() {
    const from = dutyWeekRange(this.mode === "month" ? `${this.context.referenceDate.slice(0, 7)}-01` : this.context.referenceDate).from;
    return { from, to: dutyDateAdd(from, this.mode === "month" ? 41 : 6) };
  }
  private selectedTitle() {
    const task = this.tasks().find(task => task.id === this.selected?.taskId);
    const item = task?.checklist.find(item => item.id === this.selected?.itemId);
    return task ? `${task.title}${item ? ` › ${item.title}` : ""}` : "업무를 선택해 주세요";
  }
  private changeDate(date: string) { this.selectedDate = date; this.selectedOccurrence = null; this.options.onDateChange(date); }
  private navigate(direction: number) {
    if (this.mode === "week") return this.changeDate(dutyDateAdd(this.context.referenceDate, direction * 7));
    const date = new Date(`${this.context.referenceDate.slice(0, 7)}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + direction); this.changeDate(date.toISOString().slice(0, 10));
  }
  private card(task: DutyTask, item?: DutyChecklistItem) {
    const selected = this.selected?.taskId === task.id && this.selected.itemId === item?.id;
    return `<article class="dc-task-card${item ? " dc-subtask-card" : ""}${selected ? " is-selected" : ""}" data-work-type="${typeKey(task.workType)}" draggable="${!this.blocked()}" data-dc-drag-task="${esc(task.id)}" data-dc-drag-item="${esc(item?.id ?? "")}"><button type="button" class="dc-task-select" data-dc-select-task="${esc(task.id)}" data-dc-select-item="${esc(item?.id ?? "")}" aria-pressed="${selected}" ${this.blocked() ? "disabled" : ""}><strong>${esc(item?.title ?? task.title)}</strong><span class="dc-kind type-${typeKey(task.workType)}">${typeLabel(task.workType)}</span><small>${esc(dutyScheduleLabel(item?.schedule ?? task.schedule))}</small></button><button type="button" data-dc-edit-task="${esc(task.id)}" ${item ? `data-dc-edit-item="${esc(item.id)}"` : ""} aria-label="${esc(item?.title ?? task.title)} 설정" ${this.blocked() ? "disabled" : ""}>설정</button></article>`;
  }
  private tray() {
    if (this.context.readonly) return "";
    const tasks = this.tasks();
    return `<aside class="dc-tray" aria-label="날짜에 배치할 업무 박스"><h3>나의 업무 박스 <span>${tasks.length}개</span></h3><p>주업무를 먼저 표시합니다. 같은 업무를 여러 날짜에 놓으면 작업일이 추가됩니다.</p>${tasks.length ? tasks.map(task => `${this.card(task)}${task.checklist.length ? `<details class="dc-subtasks"><summary>세부업무 ${task.checklist.length}개</summary>${task.checklist.map(item => this.card(task, item)).join("")}</details>` : ""}`).join("") : '<p class="dc-empty">이 직책에 배정된 업무가 없습니다. 업무분장표에서 먼저 배정하세요.</p>'}</aside>`;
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
      const currentMonth = date.slice(0, 7) === this.context.referenceDate.slice(0, 7);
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
  private detail(occurrences: DutyOccurrence[]) {
    const own = occurrences.filter(item => item.workDates.includes(this.selectedDate) || item.key === this.selectedOccurrence).sort((a, b) => priority(a.workType) - priority(b.workType) || a.taskTitle.localeCompare(b.taskTitle, "ko-KR"));
    return `<section id="dc-selected-details" class="dc-details" aria-label="선택한 날짜의 업무와 세부 체크리스트"><header><h3>${formatDate(this.selectedDate)} 업무 <span>${own.length}개</span></h3><p>세부업무를 한 번씩 체크하면 같은 브라우저의 관리자 현황 진행률에도 반영됩니다.</p></header>${own.length ? own.map(occurrence => this.occurrenceDetail(occurrence)).join("") : '<p class="dc-empty">등록된 작업일이 없습니다. 업무 박스를 날짜에 놓으면 이곳에 체크리스트가 표시됩니다.</p>'}</section>`;
  }
  private occurrenceDetail(occurrence: DutyOccurrence) {
    const task = this.options.getPlan().tasks.find(task => task.id === occurrence.taskId)!;
    const canRemove = ["weekly", "monthly", "dates"].includes(task.schedule.kind);
    const disabled = this.blocked() || occurrence.visibleFrom > this.context.referenceDate;
    const dates = occurrence.workDates.map(date => `<span class="dc-date-chip${date === occurrence.dueDate ? " is-deadline" : ""}" data-dc-work-date="${date}">${shortDate(date)}${date === occurrence.dueDate ? " 마감" : ""}</span>`).join("");
    return `<article class="dc-occurrence-detail" data-dc-detail-occurrence="${esc(occurrence.key)}" data-work-type="${typeKey(occurrence.workType)}"><div class="dc-detail-heading"><div><span class="dc-kind type-${typeKey(occurrence.workType)}">${typeLabel(occurrence.workType)}</span><h4>${esc(occurrence.taskTitle)}</h4></div><strong class="dc-progress-count">${occurrence.completedCount}/${occurrence.totalCount} 완료</strong></div><div class="dc-work-dates">${dates}</div><p class="dc-occurrence-meta">${esc(occurrence.scheduleLabel)}${occurrence.dueDate ? ` · 마감 <time data-dc-occurrence-deadline="${occurrence.dueDate}">${formatDate(occurrence.dueDate)}</time>` : ""}</p>${this.instructionView(occurrence.taskId)}${occurrence.checklist.length ? `<ul class="dc-checklist">${occurrence.checklist.map(item => {
      const itemDisabled = this.blocked() || item.visibleFrom > this.context.referenceDate;
      const schedule = task.checklist.find(entry => entry.id === item.id)?.schedule ?? task.schedule;
      return `<li data-dc-checklist-item="${esc(item.id)}"><label><input type="checkbox" data-dc-complete-item="${esc(item.id)}" data-dc-occurrence-key="${esc(occurrence.key)}" aria-label="${esc(item.title)} 완료" ${item.done ? "checked" : ""} ${itemDisabled ? "disabled" : ""}><span><strong>${esc(item.title)}</strong><small>${item.workDates.map(shortDate).join(" · ") || "부모 업무 일정"}${item.done ? " · 완료" : ""}</small></span></label><div class="dc-item-actions"><button type="button" data-dc-edit-task="${esc(occurrence.taskId)}" data-dc-edit-item="${esc(item.id)}" aria-label="${esc(item.title)} 세부업무 수정" ${this.blocked() ? "disabled" : ""}>수정</button>${!this.context.readonly && ["weekly", "monthly", "dates"].includes(schedule.kind) && item.workDates.includes(this.selectedDate) ? `<button type="button" data-dc-remove-task="${esc(occurrence.taskId)}" data-dc-remove-item="${esc(item.id)}" data-dc-remove-date="${this.selectedDate}" ${this.blocked() ? "disabled" : ""}>이 날짜 빼기</button>` : ""}</div></li>`;
    }).join("")}</ul>` : `<label class="dc-single-check"><input type="checkbox" data-dc-complete-task="${esc(occurrence.key)}" aria-label="${esc(occurrence.taskTitle)} 완료" ${occurrence.done ? "checked" : ""} ${disabled ? "disabled" : ""}><span>이 업무 완료</span></label>`}<div class="dc-detail-actions"><button type="button" data-dc-add-item="${esc(occurrence.taskId)}" ${this.blocked() ? "disabled" : ""}>＋ 세부업무 추가</button><button type="button" data-dc-edit-task="${esc(occurrence.taskId)}" ${this.blocked() ? "disabled" : ""}>업무 설정</button>${!this.context.readonly && canRemove && occurrence.workDates.includes(this.selectedDate) ? `<button type="button" data-dc-remove-task="${esc(occurrence.taskId)}" data-dc-remove-date="${this.selectedDate}" title="상위 업무의 반복 요일·날짜에서도 제외합니다. 별도로 배치한 세부업무 일정은 유지됩니다." ${this.blocked() ? "disabled" : ""}>이 날짜 빼기</button>` : ""}</div></article>`;
  }
  private draw() {
    const host = this.host; if (!host) return;
    const scroll = host.querySelector<HTMLElement>(".dc-calendar-scroll");
    const scrollPosition = { left: scroll?.scrollLeft ?? this.calendarScroll.left, top: scroll?.scrollTop ?? this.calendarScroll.top };
    const oldTray = host.querySelector<HTMLElement>(".dc-tray"); if (oldTray) this.trayScroll = oldTray.scrollTop;
    const range = this.dateRange();
    let occurrences: DutyOccurrence[];
    try { occurrences = listDutyOccurrences(this.options.getPlan(), range.from, range.to).filter(item => item.roleId === this.context.roleId); }
    catch (error) { host.innerHTML = `<p role="alert" class="dc-notice is-error">${esc(error instanceof Error ? error.message : "업무 일정을 확인하지 못했습니다.")}</p>`; return; }
    const weeks = Array.from({ length: this.mode === "month" ? 6 : 1 }, (_, index) => dutyDateAdd(range.from, index * 7));
    host.innerHTML = `<div class="dc-toolbar"><div class="dc-month-nav"><button type="button" id="dc-previous" aria-label="이전 ${this.mode === "month" ? "달" : "주"}">‹</button><h3>${this.mode === "month" ? `${this.context.referenceDate.slice(0, 4)}년 ${Number(this.context.referenceDate.slice(5, 7))}월` : `${formatDate(range.from)} ~ ${shortDate(range.to)}`}</h3><button type="button" id="dc-next" aria-label="다음 ${this.mode === "month" ? "달" : "주"}">›</button><button type="button" id="dc-today">오늘</button></div><div class="dc-view-buttons" aria-label="캘린더 표시 단위"><button type="button" id="dc-view-month" aria-pressed="${this.mode === "month"}">월</button><button type="button" id="dc-view-week" aria-pressed="${this.mode === "week"}">주</button></div></div>${!this.context.readonly ? `<div class="dc-placement"><label for="dc-repeat-mode">1. 반복 방식<select id="dc-repeat-mode"><option value="">먼저 선택하세요</option><option value="weekly" ${this.repeatMode === "weekly" ? "selected" : ""}>주간 반복</option><option value="monthly" ${this.repeatMode === "monthly" ? "selected" : ""}>월간 반복</option><option value="dates" ${this.repeatMode === "dates" ? "selected" : ""}>이번만 · 지정 날짜</option></select></label><div><span>2. 업무를 날짜로 끌어 놓기</span><strong id="dc-selected-task">${esc(this.selectedTitle())}</strong></div></div>` : ""}<p id="dc-notice" class="dc-notice${this.failed ? " is-error" : ""}" role="status" aria-live="polite">${this.context.readonly ? "선택한 직책의 작업일·마감·세부업무 진행을 읽기 전용으로 확인합니다." : esc(this.message)}</p><div class="dc-layout${this.context.readonly ? " is-readonly" : ""}">${this.tray()}<div class="dc-main"><div class="dc-calendar-scroll" role="region" aria-label="업무 캘린더 가로·세로 스크롤" tabindex="0"><div class="dc-calendar"><div class="dc-weekday-header">${dayNames.map(day => `<span>${day}</span>`).join("")}</div>${weeks.map(start => this.week(start, occurrences)).join("")}</div></div><p class="dc-calendar-note">연속된 작업일은 하나의 막대로 이어 표시합니다. 월간 업무 마감은 등록된 작업일 중 가장 늦은 날입니다.</p>${this.detail(occurrences)}</div></div>`;
    this.bind();
    const nextScroll = host.querySelector<HTMLElement>(".dc-calendar-scroll"); if (nextScroll) { nextScroll.scrollLeft = scrollPosition.left; nextScroll.scrollTop = scrollPosition.top; nextScroll.onscroll = () => this.calendarScroll = { left: nextScroll.scrollLeft, top: nextScroll.scrollTop }; }
    const tray = host.querySelector<HTMLElement>(".dc-tray"); if (tray) tray.scrollTop = this.trayScroll;
  }
  private error(error: unknown) { this.failed = true; this.message = error instanceof Error ? error.message : "업무 변경을 확인하지 못했습니다."; this.draw(); }
  private place(date: string, selection = this.selected) {
    if (this.blocked()) return;
    try {
      if (!this.repeatMode) throw new Error("반복 방식을 먼저 선택해 주세요.");
      if (!selection || !this.tasks().some(task => task.id === selection.taskId && (!selection.itemId || task.checklist.some(item => item.id === selection.itemId)))) throw new Error("날짜에 놓을 업무 박스를 먼저 선택하세요.");
      const next = placeDutyOnDate(this.options.getPlan(), selection.taskId, date, this.repeatMode, selection.itemId);
      this.selected = { ...selection }; this.selectedDate = date; this.failed = false; this.message = `${formatDate(date)} 작업일을 추가했습니다. 같은 브라우저의 계획에 반영됩니다.`;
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
    const on = (id: string, action: () => void) => { const button = host.querySelector<HTMLButtonElement>(`#${id}`); if (button) button.onclick = action; };
    on("dc-previous", () => this.navigate(-1)); on("dc-next", () => this.navigate(1)); on("dc-today", () => this.changeDate(seoulToday()));
    on("dc-view-month", () => { this.mode = "month"; this.draw(); }); on("dc-view-week", () => { this.mode = "week"; this.draw(); });
    const repeat = host.querySelector<HTMLSelectElement>("#dc-repeat-mode"); if (repeat) repeat.onchange = () => { this.repeatMode = repeat.value as RepeatKind | ""; this.message = "업무 박스를 날짜로 끌어 놓거나, 업무를 선택한 뒤 날짜의 ＋ 버튼을 누르세요."; this.failed = false; this.draw(); this.host?.querySelector<HTMLSelectElement>("#dc-repeat-mode")?.focus(); };
    host.querySelectorAll<HTMLButtonElement>("[data-dc-select-task]").forEach(button => button.onclick = () => { this.selected = { taskId: button.dataset.dcSelectTask!, ...(button.dataset.dcSelectItem ? { itemId: button.dataset.dcSelectItem } : {}) }; this.failed = false; this.draw(); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-select-date]").forEach(button => button.onclick = () => { this.selectedDate = button.dataset.dcSelectDate!; this.selectedOccurrence = null; this.draw(); this.host?.querySelector<HTMLElement>("#dc-selected-details")?.scrollIntoView({ block: "nearest" }); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-add-date]").forEach(button => button.onclick = () => this.place(button.dataset.dcAddDate!));
    host.querySelectorAll<HTMLElement>("[data-dc-drag-task]").forEach(card => {
      card.ondragstart = event => { if (this.blocked()) { event.preventDefault(); return; } this.dragging = { taskId: card.dataset.dcDragTask!, ...(card.dataset.dcDragItem ? { itemId: card.dataset.dcDragItem } : {}) }; if (event.dataTransfer) { event.dataTransfer.effectAllowed = "copy"; event.dataTransfer.setData("application/x-staff-duty", JSON.stringify(this.dragging)); } card.classList.add("is-dragging"); };
      card.ondragend = () => { this.dragging = null; card.classList.remove("is-dragging"); host.querySelectorAll(".is-drop-target").forEach(node => node.classList.remove("is-drop-target")); };
    });
    host.querySelectorAll<HTMLElement>("[data-dc-day]").forEach(day => {
      day.ondragover = event => { if (!this.blocked() && this.dragging) { event.preventDefault(); day.classList.add("is-drop-target"); if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"; } };
      day.ondragleave = event => { if (!day.contains(event.relatedTarget as Node | null)) day.classList.remove("is-drop-target"); };
      day.ondrop = event => { event.preventDefault(); day.classList.remove("is-drop-target"); const selected = this.dragging; this.dragging = null; if (selected) this.place(day.dataset.dcDay!, selected); };
    });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-occurrence]").forEach(button => button.onclick = () => { this.selectedOccurrence = button.dataset.dcOccurrence!; this.selectedDate = button.dataset.dcEventDate!; this.draw(); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-edit-task]").forEach(button => button.onclick = () => { if (this.blocked()) return; if (button.dataset.dcEditItem) this.options.editChecklist(button.dataset.dcEditTask!, button.dataset.dcEditItem); else this.options.editTask(button.dataset.dcEditTask!); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-add-item]").forEach(button => button.onclick = () => { if (!this.blocked()) this.options.editChecklist(button.dataset.dcAddItem!); });
    host.querySelectorAll<HTMLButtonElement>("[data-dc-remove-task]").forEach(button => button.onclick = () => { if (this.blocked()) return; try { const next = removeDutyFromDate(this.options.getPlan(), button.dataset.dcRemoveTask!, button.dataset.dcRemoveDate!, button.dataset.dcRemoveItem); this.message = "선택한 날짜를 해당 업무의 반복 요일·날짜에서 제외했습니다."; this.failed = false; this.options.apply(next, this.message); this.draw(); } catch (error) { this.error(error); } });
    host.querySelectorAll<HTMLInputElement>("[data-dc-complete-task]").forEach(input => input.onchange = () => this.complete(input.dataset.dcCompleteTask!, input.checked));
    host.querySelectorAll<HTMLInputElement>("[data-dc-complete-item]").forEach(input => input.onchange = () => this.complete(input.dataset.dcOccurrenceKey!, input.checked, input.dataset.dcCompleteItem!));
  }
}
