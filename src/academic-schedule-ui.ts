import { academicScheduleSeed } from './academic-schedule-seed';
import {
  LocalScheduleRepository, calendarDays, dateKey, validDate,
  scheduleCategories, scheduleColors, scheduleStorageKey, validateSchedule,
  type ScheduleData, type ScheduleEvent, type ScheduleCategory,
} from './academic-schedule';
import { calendarSourceLabel, isDayOff, type CalendarItem } from './calendar-projection';
import { calendarEntryHint, hasHolidayYear, holidayOverride, type HolidayData } from './shared-duty-business-days';
import { renderHolidayAdmin, type HolidayChange } from './calendar-holiday-admin';
import { institutionKinds, mergeInstitutionEvents, type InstitutionEvent } from './institution-calendar-data';
import { seoulToday } from './directory-presentation';
import { showStatusToast } from './status-toast';
import { bindAcademicGestures } from './academic-calendar-gestures';
import { openAcademicDatePicker } from './academic-date-picker';
import { scheduleDates, scheduleIcon, shiftedPeriod, updatePeriodControls } from './academic-schedule-controls';
import './academic-schedule.css';
import './calendar-sources.css';
import './academic-schedule-editor.css';

function academicSourceLabel(source: CalendarItem['source']) {
  if (source === 'national') return '공휴일';
  if (source === 'draft') return '브라우저 저장';
  return calendarSourceLabel(source);
}

function academicActivityLabel(event: CalendarItem) {
  if (event.source === 'service' || event.source === 'national' || event.kind === 'holiday') return '';
  if (/종\s*강\s*식|방\s*학\s*식/u.test(event.title)) return '행사';
  if (event.kind === 'vacation' || /^(?:(?:여름|겨울|봄|가을|하계|동계)\s*)?방\s*학(?:\s*(?:시작|종료|기간))?(?:\s*\(.*\))?$/u.test(event.title.trim())) return '방학';
  if (event.kind === 'classStart' || event.kind === 'classEnd' || /보\s*강|수\s*업\s*(?:시작|종료)/u.test(event.title)) return '수업';
  return '';
}

export type AcademicCalendarSource = {
  key: string;
  read: (start: string, end: string) => Promise<{ events: InstitutionEvent[]; canManage: boolean; holidayData?: HolidayData }>;
  active: () => boolean;
  save?: (event: InstitutionEvent) => Promise<void>;
  saveHoliday?: (change: HolidayChange) => Promise<void>;
};

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
type ScheduleControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;
const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
const monthKey = (year: number, month: number) => dateKey(year, month, 1).slice(0, 7);
const period = (e: Pick<InstitutionEvent, 'start' | 'end'>) => {
  const short = (date: string) => (e.start.slice(0, 4) === e.end.slice(0, 4) ? date.slice(5) : date).replaceAll('-', '.');
  return short(e.start) + (e.start === e.end ? '' : ' – ' + short(e.end));
};
const serviceKinds = new Set(['leave', 'trip']);
const art = '<svg aria-hidden="true" viewBox="0 0 36 36" width="36" height="36"><rect x="3" y="7" width="30" height="27" rx="7" fill="#abd6c7"/><rect x="3" y="5" width="30" height="26" rx="7" fill="#e2f9f1"/><path d="M3 14v-2q0-7 7-7h16q7 0 7 7v2" fill="#13957c"/><path d="M11 3v5m14-5v5" stroke="#204d44" stroke-width="4" stroke-linecap="round"/><path d="m12 22 4 4 8-8" stroke="#087662" stroke-linecap="round" stroke-linejoin="round" stroke-width="3" fill="none"/></svg>';
export const isSchedulePage = (page: string) => page === '학사일정' || page === '월중행사표';
export const scheduleWorkspaceView = () => '<section id="academic-schedule" aria-label="학사일정"></section>';

export class AcademicScheduleWorkspace {
  private root: HTMLElement | null = null;
  private abort: AbortController | null = null;
  private repository: LocalScheduleRepository | null = null;
  private data: ScheduleData = structuredClone(academicScheduleSeed);
  private loadError = '';
  private source?: AcademicCalendarSource;
  private shared: InstitutionEvent[] = [];
  private canManage = false;
  private sharedError = '';
  private reading = false;
  private generation = 0;
  private annual = false;
  private year = +seoulToday().slice(0, 4);
  private month = +seoulToday().slice(5, 7);
  private selected = '';
  private draft: ScheduleEvent | null = null;
  private sharedDraft: InstitutionEvent | null = null;
  // A single new entry may change destination before saving. Existing entries never change owners.
  private registration: { local: ScheduleEvent; shared: InstitutionEvent } | null = null;
  private existing = false;
  private notesDraft: { key: string; notes: string; teachingDays: string } | null = null;
  private dirty = false;
  private closePicker?: () => void;
  private copied = false;
  private composing = false;
  private busy = false;
  private readonly disabledBeforeSave = new Map<ScheduleControl, boolean>();
  private restoreFocus = '';
  private holidayData?: HolidayData;
  private holidayDirty = false;
  private holidaySaving = false;
  get hasPendingWork() { return this.dirty || this.busy || this.holidayDirty || this.holidaySaving; }

  mount(root: HTMLElement, _page: string, source?: AcademicCalendarSource) {
    if (this.source && source && source.key !== this.source.key) this.unmount();
    if (this.root === root && this.source?.key === source?.key && root.querySelector('.schedule-content')) {
      this.source = source;
      if (source) void this.refresh();
      return;
    }
    if (!this.root) {
      const query = new URL(location.href).searchParams.get('date');
      this.pickDate(validDate(query) ? query : seoulToday());
      this.selected = validDate(query) ? query : '';
      this.annual = false;
      this.readLocal();
    }
    if (!source || source.key !== this.source?.key) {
      this.holidayData = undefined;
      this.shared = []; this.canManage = false; this.sharedError = ''; this.reading = false;
    }
    this.root = root;
    this.source = source;
    this.render();
    void this.refresh();
  }

  private readLocal() {
    try {
      this.repository = new LocalScheduleRepository(window.localStorage);
      this.data = this.repository.load(academicScheduleSeed);
      this.loadError = '';
    } catch {
      this.loadError = '학사일정을 열지 못했습니다. 브라우저의 저장 권한을 확인해 주세요. 기존 자료는 그대로 유지됩니다.';
    }
  }

  // Rebuild only the read-only area. A late response must not replace an editor or its cursor.
  async refresh() {
    const source = this.source;
    const request = ++this.generation;
    if (!this.root || !source || !source.active()) {
      this.holidayData = undefined;
      this.shared = []; this.canManage = false; this.sharedError = ''; this.reading = false;
      this.drawCalendar();
      return;
    }
    this.reading = true;
    const view = this.root.querySelector('.schedule-content > [aria-busy]');
    view?.setAttribute('aria-busy', 'true');
    let changed = true;
    try {
      const payload = await source.read(dateKey(this.year, 1, 1), dateKey(this.year, 12, 31));
      if (request !== this.generation || !source.active()) return;
      const shared = payload.events.filter(e => e.source !== 'draft');
      const canManage = payload.canManage && !!source.save;
      changed = !!this.sharedError || this.canManage !== canManage || JSON.stringify(shared) !== JSON.stringify(this.shared)
        || JSON.stringify(payload.holidayData) !== JSON.stringify(this.holidayData);
      this.holidayData = payload.holidayData;
      this.sharedError = '';
      this.shared = shared; this.canManage = canManage;
    } catch {
      if (request !== this.generation) return;
      this.shared = []; this.canManage = false;
      this.sharedError = '교육원 일정과 직원 복무를 불러오지 못했습니다.';
    } finally {
      if (request === this.generation) {
        if (!source.active()) { this.shared = []; this.canManage = false; this.holidayData = undefined; changed = true; }
        this.reading = false;
        if (changed) this.drawCalendar();
        else this.root?.querySelector('.schedule-content > [aria-busy]')?.setAttribute('aria-busy', 'false');
      }
    }
  }

  unmount() {
    this.generation++;
    this.closePicker?.();
    this.closePicker = undefined;
    this.copied = this.composing = false;
    this.abort?.abort();
    this.root?.replaceChildren();
    this.root = null; this.source = undefined;
    this.holidayData = undefined; this.holidayDirty = this.holidaySaving = false;
    this.shared = []; this.sharedError = ''; this.reading = false; this.canManage = false;
    this.data = structuredClone(academicScheduleSeed); this.repository = null;
    this.registration = null;
    this.draft = null; this.notesDraft = null; this.sharedDraft = null;
    this.dirty = false; this.busy = false; this.restoreFocus = '';
    this.disabledBeforeSave.clear();
  }

  leave() {
    if (this.busy || this.holidaySaving) { this.message('저장 처리 중입니다. 완료된 뒤 이동해 주세요.'); return false; }
    if (this.hasPendingWork && !window.confirm('아직 저장되지 않은 편집이 있습니다. 편집을 취소하고 이동할까요?')) return false;
    this.unmount();
    return true;
  }

  private pickDate(date: string) {
    this.year = +date.slice(0, 4);
    this.month = +date.slice(5, 7);
    this.selected = '';
  }
  private changePeriod(year: number, month: number, focus: string, annual = this.annual) {
    if (!Number.isInteger(year) || year < 1900 || year > 2100 || month < 1 || month > 12) return;
    const needsRefresh = this.year !== year;
    if (this.holidaySaving || (needsRefresh && this.holidayDirty)) {
      this.message('공휴일 정정을 저장하거나 입력 취소 후 연도를 변경하세요.');
      const input = this.root?.querySelector<HTMLInputElement>('#schedule-year');
      if (input) input.value = String(this.year);
      return;
    }
    this.year = year; this.month = month; this.annual = annual; this.selected = '';
    if (needsRefresh) { this.shared = []; this.holidayData = undefined; }
    this.render();
    if (needsRefresh) void this.refresh();
    this.root?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  }

  private render() {
    if (!this.root) return;
    this.closePicker?.();
    this.closePicker = undefined;
    this.abort?.abort(); this.abort = new AbortController();
    const { annual, year, month } = this;
    const previousAdmin = this.root.querySelector<HTMLElement>('[data-holiday-admin]');
    this.root.innerHTML = `
      <header class="schedule-heading">
        <h1>${art} 학사일정</h1>
        <button type="button" class="primary" data-action="add"><span aria-hidden="true">＋</span> 일정 등록</button>
      </header>
      <div class="schedule-controls">
        <div class="schedule-switch" role="group" aria-label="달력 보기">
          <button type="button" data-action="month" aria-pressed="${!annual}">월간</button>
          <button type="button" data-action="year" aria-pressed="${annual}">연간</button>
        </div>
        <button type="button" data-action="print">인쇄</button>
        <details class="schedule-tools"><summary>더보기</summary>
          <div>
            <button type="button" data-action="reload">최신 저장본 불러오기</button>
            <button type="button" data-action="export" ${this.loadError ? 'disabled' : ''}>학사일정 백업 내려받기</button>
            <label class="schedule-import">학사일정 백업 불러오기<input id="schedule-import" type="file" accept=".json,application/json" ${this.loadError ? 'disabled' : ''}></label>
          </div>
        </details>
      </div>
      <div class="schedule-period">
        <button type="button" data-action="previous" aria-label="이전 ${annual ? '해' : '달'}" ${year === 1900 && (annual || month === 1) ? 'disabled' : ''}>‹</button>
        <label><input id="schedule-year" type="number" min="1900" max="2100" value="${year}" aria-label="연도">년</label>
        ${annual ? '' : `<select id="schedule-month" aria-label="월">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${month === i + 1 ? 'selected' : ''}>${i + 1}월</option>`).join('')}</select>`}
        <button type="button" data-action="next" aria-label="다음 ${annual ? '해' : '달'}" ${year === 2100 && (annual || month === 12) ? 'disabled' : ''}>›</button>
        <button type="button" data-action="today">${annual ? '올해' : '이번 달'}</button>
      </div>
      <p class="schedule-warning" data-holiday-year hidden></p>
      <div data-holiday-admin hidden></div>
      <details class="calendar-sources schedule-rules">
        <summary>일정 표시 기준</summary>
        <p>월중행사와 연간 학사일정은 같은 원본을 사용합니다. 연간 보기에는 ‘연간 학사일정에도 표시’를 켠 일정만 포함됩니다.</p>
        <p>공휴일과 교육원 확정 휴일만 업무일 계산에 반영합니다. 같은 날 같은 휴일은 한 번만 표시합니다. 행사·수업은 기간, 분류, 이름이 모두 같을 때만 묶습니다. 복무와 개별 업무는 각각 유지됩니다.</p>
        <p>묶인 일정은 ‘원본 보기’에서 확인하세요. 이 브라우저에 저장된 일정은 여기에서, 교육원 확정 일정은 권한이 있는 담당자가 수정합니다. 복무는 복무 원장에서 정정합니다.</p>
        <p>공휴일 자료를 매주 월요일에 확인합니다. 오류가 있으면 교육원 일정 관리자에게 날짜와 명칭을 알려 주세요. 관리자는 ‘공휴일 관리’에서 직접 정정하고 자동 기준을 복원할 수 있습니다.</p>
      </details>
      <h2 class="schedule-print-title">${year}년 ${annual ? '연간' : month + '월'} 학사일정</h2>
      ${this.loadError ? `<p role="alert" class="schedule-warning">${esc(this.loadError)} <button type="button" data-action="reload">다시 시도</button></p>` : ''}
      <div class="schedule-content"></div>`;
    if (previousAdmin) this.root.querySelector('[data-holiday-admin]')?.replaceWith(previousAdmin);
    this.bind();
    this.drawCalendar();
    if (this.draft || this.notesDraft || this.sharedDraft) this.openDialog();
    this.syncSavingControls();
  }

  private updateHolidayAdmin() {
    const host = this.root?.querySelector<HTMLElement>('[data-holiday-admin]');
    const warning = this.root?.querySelector<HTMLElement>('[data-holiday-year]');
    const year = this.year;
    const source = this.source;
    const data = this.holidayData;
    if (warning) {
      warning.hidden = hasHolidayYear(String(year), data) || this.reading;
      warning.textContent = warning.hidden ? '' : `${year}년은 연간 공휴일 자료를 기다리고 있습니다. 고정 공휴일과 교육원 확정·정정 내역을 표시합니다.`;
    }
    if (!host) return;
    if (!data || !source?.saveHoliday || !source.active() || !this.canManage) {
      host.hidden = true;
      if (!this.sharedError || !source?.active()) {
        this.holidayDirty = false;
        host.replaceChildren();
      }
      return;
    }
    host.hidden = false;
    if (this.holidayDirty || this.holidaySaving) return;
    renderHolidayAdmin(host, year, this.selected || dateKey(year, this.month, 1), data, async change => {
      if (!source.active() || !this.canManage || this.holidaySaving || !source.saveHoliday || this.busy)
        throw new Error('권한과 저장 상태를 확인한 뒤 다시 시도하세요.');
      this.holidaySaving = true;
      try {
        await source.saveHoliday(change);
        if (!source.active() || this.source?.key !== source.key) return;
        this.generation++;
        this.holidayDirty = false;
        const snapshot = this.holidayData ?? data;
        this.holidayData = { ...snapshot, overrides: [
          ...snapshot.overrides.filter(o => o.date !== change.date),
          { date: change.date, title: change.title, active: change.action !== 'reset', revision: change.revision + 1 },
        ] };
        this.holidaySaving = false;
        this.drawCalendar();
        this.message(change.action === 'reset' ? '자동 공휴일 기준을 복원했습니다.' : '교육원 달력에 정정을 반영했습니다.');
        void this.refresh();
      } catch (error) {
        if (source.active()) void this.refresh();
        throw error;
      } finally {
        this.holidaySaving = false;
      }
    }, dirty => {
      if (!host.isConnected || !source.active()) return;
      this.holidayDirty = dirty;
      if (!dirty && this.holidayData !== data) this.updateHolidayAdmin();
    });
  }

  private drawCalendar() {
    const host = this.root?.querySelector<HTMLElement>('.schedule-content');
    if (!host) return;
    const addButton = this.root!.querySelector<HTMLButtonElement>('[data-action=add]')!;
    addButton.disabled = !!this.loadError && !this.canManage;
    this.updateDestination();
    this.updateHolidayAdmin();
    const local = new Map(this.data.events.map(e => ['draft:' + e.id, e]));
    const drafts: InstitutionEvent[] = this.loadError ? [] : this.data.events.filter(e => !this.annual || e.academic).map(e => ({
      id: 'draft:' + e.id, source: 'draft', title: e.text, start: e.start, end: e.end, revision: 0,
      kind: e.category === 'holiday' || e.category === 'event' ? e.category : 'other', academicCategory: e.category,
    }));
    const all = mergeInstitutionEvents(this.shared, drafts, {
      start: dateKey(this.year, 1, 1), end: dateKey(this.year, 12, 31),
    }, this.holidayData);
    const mayEdit = (e: InstitutionEvent) => e.source === 'draft' ? local.has(e.id)
      : e.source === 'academic' && !serviceKinds.has(e.kind) && this.canManage;
    const sourceRow = (original: InstitutionEvent) => {
      const editable = mayEdit(original);
      const tag = editable ? 'button' : 'div';
      return `<${tag} class="calendar-original" ${editable ? `type="button" data-event="${esc(original.id)}"` : ''}>
        <span>${academicSourceLabel(original.source)} · ${period(original)}${editable ? ' · 수정' : ' · 읽기 전용'}</span>
        ${esc(original.title)}</${tag}>`;
    };
    const list = (items: CalendarItem[]) => items.map(e => {
      const draft = e.source === 'draft' ? local.get(e.id) : undefined;
      const partial = e.originals.some(o => o.start !== e.start || o.end !== e.end);
      const grouped = partial || e.originals.length > 1 || (e.source === 'national' && e.originals.length > 0);
      const editable = !grouped && e.originals.length === 1 && mayEdit(e.originals[0]);
      const tag = editable ? 'button' : 'div';
      const badge = e.source === 'national' && holidayOverride(e.start, this.holidayData) ? '관리자 정정'
        : e.source === 'service' ? institutionKinds[e.kind]
        : academicActivityLabel(e) || (draft ? scheduleCategories[draft.category].label : academicSourceLabel(e.source));
      return `<${tag} class="schedule-entry" data-source="${e.source}" ${isDayOff(e) ? 'data-holiday' : ''}
        ${editable ? `type="button" data-event="${esc(e.id)}"` : ''}>
        <span class="schedule-when">${period(e)}<small>${esc(badge)}</small></span>
        <span class="schedule-name"${draft ? ` style="color:${draft.color}"` : ''}>${esc(e.title)}</span>
        ${editable ? scheduleIcon('edit') : ''}
      </${tag}>${grouped ? `<details class="calendar-sources" data-sources="${esc(e.id)}:${e.start}:${e.end}">
        <summary>원본 보기 · ${e.originals.length}건</summary>
        ${e.source === 'national' ? '<p>공휴일 정정은 교육원 일정 관리자가 합니다. 아래 원본의 수정은 공휴일에 영향을 주지 않습니다.</p>' : ''}
        ${partial ? '<p>원본을 수정하면 표시된 구간을 포함한 원래 기간 전체에 적용됩니다.</p>' : ''}
        ${e.originals.map(sourceRow).join('')}
      </details>` : ''}`;
    }).join('');
    const calendar = (month: number) => {
      const key = monthKey(this.year, month);
      const entries = all.filter(e => e.start.slice(0, 7) <= key && key <= e.end.slice(0, 7));
      const days = calendarDays(this.year, month);
      while (!days[days.length - 7]) days.splice(-7);
      const today = seoulToday();
      const day = (date: string | null, index: number) => {
        if (!date) return '<div class="schedule-day empty" aria-hidden="true"></div>';
        const events = entries.filter(e => e.start <= date && date <= e.end)
          .sort((a, b) => Number(isDayOff(b)) - Number(isDayOff(a)));
        const holiday = events.some(isDayOff);
        const hasService = events.some(e => e.source === 'service');
        const span = events.find(e => e.source !== 'service' && e.start !== e.end);
        const single = events.some(e => e.source !== 'service' && e.start === e.end);
        const label = events.length ? `${date} 일정 ${events.length}건 보기` : `${date} 일정 추가`;
        const previews = this.annual ? '' : events.slice(0, 2).map(e => {
          const draft = e.source === 'draft' ? local.get(e.id) : undefined;
          const palette = draft ? `style="color:${draft.color};background:${scheduleCategories[draft.category].fill}"` : '';
          return `<span class="schedule-chip" data-source="${e.source}" ${isDayOff(e) ? 'data-holiday' : ''} data-shape="${e.source === 'service' ? 'service' : e.start === e.end ? 'dot' : 'bar'}" ${palette}>${esc(e.title)}</span>`;
        }).join('');
        return `<button type="button" class="schedule-day schedule-date ${index % 7 === 0 || holiday ? 'sun' : index % 7 === 6 ? 'sat' : ''}"
          data-date="${date}" aria-label="${label}" ${date === today ? 'aria-current="date"' : ''}
          aria-pressed="${date === this.selected}" ${this.annual ? '' : 'aria-controls="schedule-agenda"'}
          ${!events.length && this.loadError && !this.canManage ? 'disabled' : ''}>
          <span class="schedule-day-number">${+date.slice(-2)}</span>
          <span class="schedule-dots" aria-hidden="true">${single ? '<i></i>' : ''}${span ? '<i class="schedule-span"></i>' : ''}${hasService ? '<i class="service"></i>' : ''}</span>
          ${previews}${!this.annual && events.length > 2 ? `<small>+${events.length - 2}건</small>` : ''}
        </button>`;
      };
      const notes = this.data.notes[key];
      const teachingDays = this.data.teachingDays[key];
      const agenda = this.selected ? entries.filter(e => e.start <= this.selected && this.selected <= e.end) : entries;
      return `<section class="schedule-month ${this.annual ? 'annual-month' : 'planner-month'}" aria-label="${this.year}년 ${month}월">
        <div class="schedule-grid">
          ${this.annual ? `<h2><button type="button" data-open-month="${month}" aria-label="${month}월 일정 펼치기">${month}월 <span aria-hidden="true">›</span></button></h2>` : ''}
          <div class="schedule-weekdays">${weekdays.map(d => `<span>${d}</span>`).join('')}</div>
          <div class="schedule-days">${days.map(day).join('')}</div>
          ${this.annual ? '' : `<div class="schedule-legend"><span><i></i>하루 일정</span><span><i class="schedule-span"></i>기간 일정</span>${this.source ? '<span><i class="service"></i>직원 복무</span>' : ''}<span class="schedule-drag-tip">날짜를 끌어 기간 등록</span></div>`}
        </div>
        <div class="schedule-info" ${this.annual ? '' : 'id="schedule-agenda"'}>
          ${this.annual ? '' : `<h2 class="schedule-agenda-heading" tabindex="-1">${month}월 ${this.selected ? Number(this.selected.slice(-2)) + '일 ' : ''}일정 <small>${agenda.length}건</small>
            ${this.selected ? '<button type="button" data-action="all">한 달 보기</button>' : ''}</h2>`}
          ${this.selected && (!this.loadError || this.canManage) ? `<div class="schedule-date-register" role="group" aria-label="이 날짜에 일정 등록">
            <button type="button" data-action="add" data-shape="dot">하루 일정 등록</button>
            <button type="button" data-action="period" data-shape="bar">기간 일정 등록</button>
          </div>` : ''}
          <div class="schedule-month-events">${list(agenda) || '<p>등록된 일정이 없습니다.</p>'}</div>
          ${this.loadError ? '' : `<section class="schedule-remarks">
            <header><h3>수업일수 <span>${esc(teachingDays || '미입력')}</span></h3>
              <button type="button" data-month="${month}"${this.annual ? ` aria-label="${month}월 메모·수업일수 수정"` : ''}>메모 편집</button></header>
            ${notes ? `<p class="schedule-note-text">${esc(notes)}</p>` : ''}
          </section>`}
        </div>
      </section>`;
    };
    const focused = document.activeElement;
    const focusedKey = focused instanceof HTMLButtonElement && host.contains(focused)
      ? ['data-event', 'data-date', 'data-month', 'data-open-month', 'data-action'].find(name => focused.hasAttribute(name))
      : undefined;
    const opened = new Set(Array.from(host.querySelectorAll<HTMLDetailsElement>('details[data-sources][open]'), d => d.dataset.sources));
    const previousTop = host.querySelector('.schedule-month-events')?.scrollTop;
    host.innerHTML = `
      ${this.sharedError ? `<div class="schedule-warning" role="alert">${esc(this.sharedError)} <button type="button" data-action="retry">다시 시도</button></div>` : ''}
      <div class="schedule-${this.annual ? 'annual' : 'monthly'}" aria-busy="${this.reading}">
        ${this.annual ? Array.from({ length: 12 }, (_, i) => calendar(i + 1)).join('') : calendar(this.month)}
      </div>`;
    host.querySelectorAll<HTMLDetailsElement>('details[data-sources]').forEach(d => { d.open = opened.has(d.dataset.sources); });
    if (previousTop && !this.annual && !this.selected) host.querySelector('.schedule-month-events')?.scrollTo(0, previousTop);
    if (focusedKey && focused) {
      const target = CSS.escape(focused.getAttribute(focusedKey)!);
      host.querySelector<HTMLElement>(`[${focusedKey}="${target}"]`)?.focus({ preventScroll: true });
    }
    this.syncSavingControls();
  }
  private message(text: string) { showStatusToast(text); }

  private add(date = this.selected || (seoulToday().startsWith(monthKey(this.year, this.month)) ? seoulToday() : dateKey(this.year, this.month, 1)), end = date, copy?: ScheduleEvent | InstitutionEvent) {
    if (this.busy || (this.loadError && !this.canManage)) return;
    if (copy && 'source' in copy && (!this.canManage || !this.source?.active() || copy.source !== 'academic' || serviceKinds.has(copy.kind))) return;
    const base = { id: crypto.randomUUID(), start: date, end };
    this.registration = {
      local: { ...base, text: '', color: scheduleColors[0], category: 'plan', academic: true },
      shared: { ...base, source: 'academic', title: '', kind: 'event', revision: 0 },
    };
    const shared = this.canManage && (!copy || 'source' in copy);
    if (copy) {
      if ('source' in copy) {
        Object.assign(this.registration.shared, { title: copy.title, kind: copy.kind });
      } else Object.assign(this.registration.local, { ...copy, ...base });
    }
    this.copied = !!copy;
    this.existing = false;
    this.draft = shared ? null : this.registration.local;
    this.sharedDraft = shared ? this.registration.shared : null;
    this.notesDraft = null; this.dirty = !!copy;
    this.openDialog();
  }
  private updateDestination() {
    const selector = this.root?.querySelector<HTMLElement>('.schedule-destination');
    if (!selector || !this.registration || this.busy) return;
    const both = !this.loadError && (this.canManage || !!this.sharedDraft);
    selector.hidden = !both;
    selector.querySelector<HTMLButtonElement>('[data-destination=shared]')!.disabled = !this.canManage;
  }
  private chooseDestination(shared: boolean) {
    const entry = this.registration;
    if (!entry || this.busy || this.loadError || shared === !!this.sharedDraft) return;
    if (shared && (!this.canManage || !this.source?.active())) return;
    const current = this.draft || this.sharedDraft!;
    const { start, end } = current;
    if (shared) {
      Object.assign(entry.shared, { start, end, title: entry.local.text });
    } else {
      Object.assign(entry.local, { start, end, text: entry.shared.title });
    }
    this.sharedDraft = shared ? entry.shared : null;
    this.draft = shared ? null : entry.local;
    this.openDialog();
  }
  private editShared(event: InstitutionEvent) {
    if (this.busy || !this.source?.active() || !this.canManage || event.source !== 'academic' || serviceKinds.has(event.kind)) return;
    this.sharedDraft = { ...event };
    this.notesDraft = null; this.draft = null; this.dirty = false;
    this.openDialog();
  }
  private sharedEditor(e: InstitutionEvent) {
    return `
      <label>일정명<textarea name="title" aria-label="일정명" required rows="2" maxlength="160" placeholder="일정명 입력 (160자 이내)">${esc(e.title)}</textarea></label>
      ${scheduleDates(e.start, e.end)}
      <label class="schedule-setting-select">${scheduleIcon('settings')}구분<select name="kind">${Object.entries(institutionKinds).filter(([key]) => !serviceKinds.has(key)).map(([key, label]) =>
        `<option value="${key}"${key === e.kind ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`;
  }
  private localEditor(e: ScheduleEvent | null, n: typeof this.notesDraft) {
    return `
      ${e ? `<label>행사·계획 내용<textarea name="text" aria-label="행사·계획 내용" rows="2" maxlength="2000" placeholder="행사나 계획을 입력하세요" required>${esc(e.text)}</textarea></label>
        ${scheduleDates(e.start, e.end)}
        <div class="schedule-form-row schedule-style-row">
          <label>분류<select name="category" aria-label="분류">${Object.entries(scheduleCategories).map(([value, c]) =>
            `<option value="${value}" ${e.category === value ? 'selected' : ''}>${c.label}</option>`).join('')}</select></label>
          <label>글자색<input name="color" type="color" value="${e.color}"></label>
        </div>
        <div class="schedule-palette" aria-label="추천 글자색">${scheduleColors.map((c, i) =>
          `<button type="button" data-color="${c}" style="background:${c}" aria-label="${['먹색', '빨강', '파랑', '초록', '보라', '갈색', '분홍'][i]} 글자색"></button>`).join('')}</div>
        <p id="schedule-color-preview" style="color:${e.color}">${esc(e.text || '글자색 미리보기')}</p>
        <label class="schedule-checkbox"><input name="academic" type="checkbox" ${e.academic ? 'checked' : ''}>연간 학사일정에도 표시</label>`
        : `<label><span id="schedule-notes-label">비고 · 다음 달 행사</span>
            <textarea name="notes" aria-labelledby="schedule-notes-label" maxlength="4000" rows="6">${esc(n!.notes)}</textarea></label>
          <label>수업일수(원문 값·직접 입력)<input name="teachingDays" maxlength="100" value="${esc(n!.teachingDays)}"></label>`}
    `;
  }
  private openDialog() {
    if (!this.root) return;
    const dialog = this.root.querySelector('dialog') || document.createElement('dialog');
    const e = this.draft, n = this.notesDraft, shared = this.sharedDraft;
    const heading = this.copied ? '일정 복사' : this.registration ? '일정 등록' : shared ? '교육원 일정 수정' : e ? '학사일정 수정' : n!.key + ' 메모 편집';
    const save = shared ? '교육원에 공유' : '이 브라우저에 저장';
    const note = shared ? '학사일정과 업무 캘린더에 공유됩니다.' : '이 브라우저에만 저장됩니다.';
    this.composing = false;
    dialog.innerHTML = `<form id="schedule-editor">
      <header class="schedule-editor-heading">
        <button type="button" data-action="cancel" aria-label="취소">${scheduleIcon('back')}</button>
        <h2 id="schedule-dialog-title">${heading}</h2>
        <button type="submit" class="primary" aria-label="${save}" title="${save} (Ctrl+Enter)">
          <span>${this.busy ? '저장 중…' : shared ? '공유' : '저장'}</span>
        </button>
      </header>
      <div class="schedule-editor-content">
        ${this.registration ? `<div role="group" class="schedule-destination" aria-label="등록 방식">
          <button type="button" data-destination="shared" aria-pressed="${!!shared}">교육원 일정</button>
          <button type="button" data-destination="local" aria-pressed="${!!e}">이 브라우저에 저장</button>
        </div>` : ''}
        <p class="schedule-scope-note">${this.copied ? '원본을 유지하고 새 일정을 만듭니다. ' : ''}${note}</p>
        <p class="schedule-dialog-status" role="${shared ? 'alert' : 'status'}" aria-live="polite"></p>
        ${shared ? this.sharedEditor(shared) : this.localEditor(e, n)}
        ${shared || e ? `<p class="schedule-filter-hint" aria-live="polite">${this.holidayHint()}</p>` : ''}
        ${!this.registration && !n ? `<button type="button" data-action="copy" class="schedule-setting" aria-haspopup="dialog">
          ${scheduleIcon('copy')}<span>다른 날짜에 복사</span><small></small>${scheduleIcon('next')}</button>` : ''}
        ${shared ? '' : `<div class="schedule-dialog-actions">
          <button type="button" data-action="export">편집 포함 백업</button>
          ${e && this.existing ? '<button type="button" data-action="delete">일정 삭제</button>' : ''}
        </div>`}
      </div>
    </form>`;
    const range = shared || e;
    if (range) updatePeriodControls(dialog.querySelector('form')!, range.start, range.end);
    if (!dialog.open) {
      dialog.className = 'schedule-dialog';
      dialog.setAttribute('aria-labelledby', 'schedule-dialog-title');
      this.root.append(dialog);
      dialog.addEventListener('cancel', event => { event.preventDefault(); this.cancelDialog(); });
      this.updateDestination();
      dialog.showModal();
    } else this.updateDestination();
    this.syncSavingControls();
    dialog.scrollTop = 0;
    const choice = dialog.querySelector<HTMLElement>('.schedule-destination:not([hidden]) [aria-pressed=true]');
    const field = dialog.querySelector<HTMLElement>(shared ? '[name=title]' : e ? '[name=text]' : '[name=notes]');
    if (!this.busy) (choice || field)?.focus({ preventScroll: true });
  }
  private openDay(date: string) {
    const wasAnnual = this.annual;
    this.pickDate(date);
    this.selected = date;
    this.annual = false;
    if (wasAnnual) this.render(); else this.drawCalendar();
    const heading = this.root?.querySelector<HTMLElement>('.schedule-agenda-heading');
    heading?.focus({ preventScroll: true });
    (this.root?.querySelector('.schedule-date-register') || heading)?.scrollIntoView({ block: 'nearest' });
  }
  private closeDay() {
    const date = this.selected;
    this.selected = '';
    this.drawCalendar();
    this.root?.querySelector<HTMLElement>(`[data-date="${date}"]`)?.focus();
  }

  private setEditorDates(start: string, end: string) {
    const form = this.root?.querySelector<HTMLFormElement>('#schedule-editor');
    if (!form || form.hidden || this.busy) return;
    form.querySelector<HTMLInputElement>('[name=start]')!.value = start;
    form.querySelector<HTMLInputElement>('[name=end]')!.value = end;
    form.querySelector('.schedule-dialog-status')!.textContent = '';
    this.capture(form);
  }
  private pickEditorDate(startPeriod = false, copy = false) {
    const event = this.sharedDraft || this.draft;
    const dialog = this.root?.querySelector<HTMLDialogElement>('.schedule-dialog');
    const trigger = dialog?.querySelector<HTMLButtonElement>(copy ? '[data-action=copy]' : '[data-action=pick]');
    if (!dialog?.open || !trigger || !event || this.busy || (copy && this.registration)) return;
    this.closePicker?.();
    this.closePicker = openAcademicDatePicker(dialog, event.start, event.end, trigger, (start, end) => {
      this.closePicker = undefined;
      if (event !== (this.sharedDraft || this.draft) || this.busy) return;
      if (copy) {
        const notice = dialog.querySelector('.schedule-dialog-status')!;
        if ('source' in event && (!this.canManage || !this.source?.active())) {
          notice.textContent = '교육원 일정을 복사할 권한을 확인할 수 없습니다.';
        } else if (event.start === start && event.end === end) {
          notice.textContent = '원본과 다른 날짜를 선택하세요.';
        } else this.add(start, end, event);
      } else if (event.start !== start || event.end !== end) this.setEditorDates(start, end);
    }, startPeriod);
  }

  private resumeEditor() {
    const form = this.root!.querySelector<HTMLFormElement>('#schedule-editor')!;
    form.parentElement!.querySelector('.schedule-leave')?.remove();
    form.parentElement!.setAttribute('aria-labelledby', 'schedule-dialog-title');
    form.hidden = false;
    form.querySelector('textarea')?.focus();
    return form;
  }
  private confirmClose() {
    const form = this.root?.querySelector<HTMLFormElement>('#schedule-editor');
    if (!form) return false;
    if (form.hidden) { this.resumeEditor(); return true; }
    form.hidden = true;
    const panel = document.createElement('section');
    panel.className = 'schedule-leave';
    panel.innerHTML = `<h2 id="schedule-leave-title">저장하지 않은 변경이 있습니다</h2>
      <p>${this.sharedDraft ? '저장하면 교육원 일정으로 공유됩니다.' : '저장하면 이 브라우저에만 남습니다.'}</p>
      <button type="button" class="primary" data-action="resume">계속 작성</button>
      <button type="button" data-action="save-close">저장하고 닫기</button>
      <button type="button" data-action="discard">변경 버리기</button>`;
    form.parentElement!.append(panel);
    form.parentElement!.setAttribute('aria-labelledby', 'schedule-leave-title');
    panel.querySelector('button')!.focus();
    return true;
  }
  private cancelDialog() {
    if (this.busy) return;
    if (this.dirty && this.confirmClose()) return;
    this.closePicker?.(); this.closePicker = undefined;
    this.copied = false;
    this.registration = null;
    this.draft = null; this.sharedDraft = null; this.notesDraft = null; this.dirty = false;
    this.root?.querySelector('dialog')?.close(); this.root?.querySelector('dialog')?.remove();
    const trigger = this.restoreFocus ? this.root?.querySelector<HTMLElement>(this.restoreFocus) : null;
    const group = trigger?.closest('details');
    if (group) group.open = true;
    (trigger || this.root?.querySelector<HTMLElement>('[data-action=add]'))?.focus();
  }
  private holidayHint() {
    const entry = this.sharedDraft || this.draft;
    if (!entry) return '';
    return calendarEntryHint(entry.start, entry.end, 'title' in entry ? entry.title : entry.text,
      ('kind' in entry ? entry.kind : entry.category) === 'holiday', !!this.sharedDraft, this.holidayData);
  }
  private capture(form: HTMLFormElement) {
    const values = new FormData(form);
    if (this.sharedDraft) {
      Object.assign(this.sharedDraft, { title: String(values.get('title')), kind: String(values.get('kind')), start: String(values.get('start')), end: String(values.get('end')) });
    } else if (this.draft) {
      Object.assign(this.draft, { start: String(values.get('start')), end: String(values.get('end')), text: String(values.get('text')), color: String(values.get('color')), category: String(values.get('category')) as ScheduleCategory, academic: values.has('academic') });
      const preview = form.querySelector<HTMLElement>('#schedule-color-preview');
      if (preview) { preview.style.color = this.draft.color; preview.textContent = this.draft.text || '글자색 미리보기'; }
    } else if (this.notesDraft) Object.assign(this.notesDraft, { notes: String(values.get('notes')), teachingDays: String(values.get('teachingDays')) });
    const range = this.sharedDraft || this.draft;
    if (range) updatePeriodControls(form, range.start, range.end);
    const hint = form.querySelector('.schedule-filter-hint');
    const message = this.holidayHint();
    if (hint && hint.textContent !== message) hint.textContent = message;
    this.dirty = true;
  }
  private syncSavingControls() {
    this.root?.setAttribute('aria-busy', String(this.busy));
    if (this.busy) {
      this.root?.querySelectorAll<ScheduleControl>('input, select, textarea, button').forEach(control => {
        if (!this.disabledBeforeSave.has(control)) this.disabledBeforeSave.set(control, control.disabled);
        control.disabled = true;
      });
      return;
    }
    for (const [control, wasDisabled] of this.disabledBeforeSave) control.disabled = wasDisabled;
    this.disabledBeforeSave.clear();
  }
  private async persist(next: ScheduleData) {
    if (this.busy || this.loadError || !this.repository) return false;
    this.busy = true;
    const repository = this.repository;
    const dialog = this.root?.querySelector('dialog');
    this.syncSavingControls();
    try {
      const result = await repository.save(next, navigator.locks);
      if (repository !== this.repository) return false;
      this.data = result;
      this.dirty = false; this.message('이 브라우저에 저장했습니다.');
      return true;
    } catch (error) {
      if (repository !== this.repository) return false;
      this.dirty = true;
      const message = error instanceof Error ? error.message : '저장하지 못했습니다. 편집 내용은 유지됩니다.';
      const notice = dialog?.querySelector('.schedule-dialog-status');
      if (notice) notice.textContent = message; else this.message(message);
      return false;
    } finally {
      if (repository === this.repository) { this.busy = false; this.syncSavingControls(); }
    }
  }
  private async submit(form: HTMLFormElement) {
    if (this.busy) return;
    if (this.composing) return;
    this.capture(form);
    if (this.sharedDraft) return this.submitShared(form, this.sharedDraft);
    let next = structuredClone(this.data);
    try {
      if (this.draft) {
        const e = this.draft;
        next.events = next.events.filter(old => old.id !== e.id).concat({ ...e, text: e.text.trim() });
      } else if (this.notesDraft) {
        const n = this.notesDraft; next.notes[n.key] = n.notes; next.teachingDays[n.key] = n.teachingDays;
      }
      next = validateSchedule(next);
    } catch (error) {
      form.querySelector('.schedule-dialog-status')!.textContent = error instanceof Error ? error.message : '입력값을 확인해 주세요.'; return;
    }
    const date = this.draft?.start;
    if (await this.persist(next)) this.afterSave(date);
  }
  private exportBackup() {
    const backup = structuredClone(this.data);
    if (this.draft?.text.trim()) backup.events = backup.events.filter(e => e.id !== this.draft!.id).concat(this.draft);
    if (this.notesDraft) { backup.notes[this.notesDraft.key] = this.notesDraft.notes; backup.teachingDays[this.notesDraft.key] = this.notesDraft.teachingDays; }
    try { validateSchedule(backup); } catch { this.message('미완성 일정의 날짜·내용을 먼저 확인해 주세요. 저장된 자료를 덮어쓰지 않았습니다.'); return; }
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `화순-학사일정-${this.year}-백업.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  private async submitShared(form: HTMLFormElement, event: InstitutionEvent) {
    const source = this.source;
    const notice = form.querySelector<HTMLElement>('.schedule-dialog-status')!;
    if (!source?.active() || !source.save || !this.canManage || event.source !== 'academic' || serviceKinds.has(event.kind)) {
      notice.textContent = '교육원 일정 저장 권한을 확인할 수 없습니다. 연결 상태를 확인한 뒤 다시 시도하세요.';
      return;
    }
    if (!event.title.trim() || event.title.trim().length > 160 || !Object.hasOwn(institutionKinds, event.kind)) {
      notice.textContent = '구분과 일정명을 확인하세요. 일정명은 160자 이내로 적어 주세요.';
      return;
    }
    if (!validDate(event.start) || !validDate(event.end) || event.end < event.start || Date.parse(event.end) - Date.parse(event.start) > 366 * 86400000) {
      notice.textContent = '시작일과 종료일을 확인하세요. 종료일은 시작일부터 366일 이내로 정해 주세요.';
      return;
    }
    this.busy = true;
    this.syncSavingControls();
    notice.textContent = '저장 중…';
    try {
      await source.save({ ...event, title: event.title.trim() });
      if (event !== this.sharedDraft) return;
      if (!source.active()) throw new Error('저장 상태를 확인하지 못했습니다. 연결을 확인한 뒤 최신 일정을 확인하세요.');
      this.dirty = false;
      this.message('교육원 학사일정에 저장했습니다.');
      this.afterSave(event.start, true);
    } catch (error) {
      if (event !== this.sharedDraft) return;
      const warning = this.root?.querySelector('.schedule-dialog-status');
      if (warning) warning.textContent = error instanceof Error ? error.message : '저장하지 못했습니다. 편집 내용은 유지됩니다.';
    } finally {
      if (event === this.sharedDraft) { this.busy = false; this.syncSavingControls(); }
    }
  }
  private afterSave(date?: string, shared = false) {
    const year = this.year;
    this.registration = null;
    this.copied = false;
    if (date) this.pickDate(date);
    this.busy = false;
    this.draft = null; this.notesDraft = null; this.sharedDraft = null;
    if (year !== this.year) { this.shared = []; this.holidayData = undefined; }
    this.syncSavingControls();
    this.render();
    if (shared || year !== this.year) void this.refresh();
    this.root?.querySelector<HTMLElement>('[data-action=add]')?.focus({ preventScroll: true });
  }
  private bind() {
    const root = this.root!; const signal = this.abort!.signal;
    const tools = root.querySelector<HTMLDetailsElement>('.schedule-tools')!;
    bindAcademicGestures(root, signal, {
      range: (start, end) => {
        this.restoreFocus = `[data-date="${start}"]`;
        this.add(start, end);
      },
      openDay: date => this.openDay(date),
      moveMonth: date => {
        const selector = `[data-date="${date}"]`;
        this.changePeriod(+date.slice(0, 4), +date.slice(5, 7), selector);
        root.querySelector(selector)?.scrollIntoView({ block: 'nearest' });
      },
    });
    root.addEventListener('compositionstart', () => { this.composing = true; }, { signal });
    root.addEventListener('compositionend', () => { this.composing = false; }, { signal });
    root.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || this.composing || event.keyCode === 229 || this.busy) return;
      const form = (event.target as HTMLElement).closest<HTMLFormElement>('#schedule-editor');
      if (form && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (!form.hidden) form.requestSubmit();
      } else if (this.selected && event.key === 'Escape' && !root.querySelector('dialog[open]') &&
          (event.target as HTMLElement).closest('.schedule-content')) {
        event.preventDefault();
        this.closeDay();
      }
    }, { signal });
    document.addEventListener('click', event => {
      if (tools.open && !tools.contains(event.target as Node)) tools.open = false;
    }, { signal });
    tools.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !tools.open) return;
      event.preventDefault();
      tools.open = false;
      tools.querySelector('summary')?.focus();
    }, { signal });
    root.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('button');
      if (!button || (button as HTMLButtonElement).disabled) return;
      if (button.closest('.schedule-tools')) {
        tools.open = false;
        tools.querySelector('summary')?.focus();
      }
      if (!button.closest('dialog')) this.restoreFocus = button.closest('.schedule-info') ? '.schedule-info [data-action=add]' : '';
      if (button.dataset.destination) {
        this.chooseDestination(button.dataset.destination === 'shared');
        return;
      }
      if (button.dataset.openMonth) {
        this.changePeriod(this.year, +button.dataset.openMonth, '[data-action=month]', false);
        root.scrollIntoView({ block: 'start' }); return;
      }
      if (button.dataset.date) { this.openDay(button.dataset.date); return; }
      if (button.dataset.shift) {
        const entry = this.sharedDraft || this.draft;
        if (!entry) return;
        const moved = shiftedPeriod(entry.start, entry.end, Number(button.dataset.shift));
        if (moved) this.setEditorDates(moved.start, moved.end);
        return;
      }
      if (button.dataset.event) {
        const id = button.dataset.event;
        this.restoreFocus = `[data-event="${CSS.escape(id)}"]`;
        const confirmed = this.shared.find(e => e.id === id);
        if (confirmed) { this.editShared(confirmed); return; }
        const found = this.data.events.find(e => 'draft:' + e.id === id);
        if (found && !this.loadError) { this.draft = structuredClone(found); this.notesDraft = null; this.existing = true; this.dirty = false; this.openDialog(); }
        return;
      }
      if (button.dataset.month) {
        const key = monthKey(this.year, +button.dataset.month);
        this.restoreFocus = `[data-month="${button.dataset.month}"]`; this.draft = null;
        this.notesDraft = { key, notes: this.data.notes[key] || '', teachingDays: this.data.teachingDays[key] || '' }; this.dirty = false; this.openDialog(); return;
      }
      if (button.dataset.color && this.draft) {
        const input = root.querySelector<HTMLInputElement>('[name=color]')!; input.value = button.dataset.color;
        this.capture(input.form!); return;
      }
      switch (button.dataset.action) {
        case 'add': this.add(); break;
        case 'retry': void this.refresh(); break;
        case 'all': this.closeDay(); break;
        case 'period':
          this.restoreFocus = '[data-action=period]';
          this.add();
          this.pickEditorDate(true);
          break;
        case 'pick': this.pickEditorDate(); break;
        case 'copy': this.pickEditorDate(false, true); break;
        case 'resume': this.resumeEditor(); break;
        case 'save-close': this.resumeEditor().requestSubmit(); break;
        case 'discard': this.dirty = false; this.cancelDialog(); break;
        case 'year': case 'month':
          this.changePeriod(this.year, this.month, `[data-action="${button.dataset.action}"]`, button.dataset.action === 'year'); break;
        case 'today':
          this.changePeriod(+seoulToday().slice(0, 4), +seoulToday().slice(5, 7), '[data-action=today]'); break;
        case 'cancel': this.cancelDialog(); break;
        case 'delete': if (this.draft && window.confirm('이 일정을 삭제할까요?')) { const next = { ...this.data, events: this.data.events.filter(e => e.id !== this.draft!.id) }; void this.persist(next).then(ok => { if (ok) this.afterSave(); }); } break;
        case 'export': this.exportBackup(); break;
        case 'reload':
          if (!this.hasPendingWork || window.confirm('미저장 편집을 취소하고 최신 저장본을 불러올까요?')) {
            this.readLocal(); this.dirty = false; this.render(); void this.refresh();
            if (!this.loadError) this.message('최신 학사일정을 불러왔습니다.');
          }
          break;
        case 'previous': case 'next': {
          const offset = (button.dataset.action === 'next' ? 1 : -1) * (this.annual ? 12 : 1);
          const date = new Date(Date.UTC(this.year, this.month - 1 + offset, 1));
          this.changePeriod(date.getUTCFullYear(), date.getUTCMonth() + 1, `[data-action="${button.dataset.action}"]`); break;
        }
        case 'print': window.print(); break;
      }
    }, { signal });
    root.addEventListener('input', event => {
      if (this.busy) return;
      const target = event.target as HTMLInputElement;
      if (target.name === 'start' && validDate(target.value)) {
        const before = this.sharedDraft || this.draft;
        const end = target.form?.querySelector<HTMLInputElement>('[name=end]');
        if (end && before?.start === before?.end) end.value = target.value;
      }
      if (target.closest('#schedule-editor')) this.capture(target.form!);
    }, { signal });
    root.addEventListener('change', event => {
      if (this.busy) return;
      const target = event.target as HTMLInputElement;
      if (target.id === 'schedule-year') { const year = +target.value; if (Number.isInteger(year) && year >= 1900 && year <= 2100) { this.changePeriod(year, this.month, "#schedule-year"); } else { target.value = String(this.year); this.message('1900~2100 사이의 연도를 선택해 주세요.'); } }
      if (target.id === 'schedule-month') { this.changePeriod(this.year, +target.value, "#schedule-month"); }
      if (target.id === 'schedule-import' && target.files?.[0]) void this.importBackup(target.files[0]);
      if (target.name === 'start') {
        const end = target.form?.querySelector<HTMLInputElement>('[name=end]');
        if (end && end.value < target.value) end.value = target.value;
      }
      if (target.closest('#schedule-editor')) this.capture(target.form!);
    }, { signal });
    root.addEventListener('submit', event => { const form = event.target as HTMLFormElement; if (form.id === 'schedule-editor') { event.preventDefault(); void this.submit(form); } }, { signal });
    window.addEventListener('storage', event => { if (event.key === scheduleStorageKey) this.message('다른 탭에서 저장한 변경이 있습니다. 현재 편집을 백업한 뒤 최신 저장본을 불러와 주세요.'); }, { signal });
  }
  private async importBackup(file: File) {
    try {
      if (this.busy || file.size > 5 * 1024 * 1024) throw new Error('5 MB 이하의 학사일정 JSON 백업을 선택해 주세요.');
      const root = this.root;
      const backup = validateSchedule(JSON.parse(await file.text()));
      if (!root || root !== this.root || this.busy || this.draft || this.notesDraft || this.sharedDraft) return;
      if (!window.confirm('현재 브라우저의 모든 연도 일정과 메모를 백업 내용으로 교체할까요? 필요한 자료는 먼저 백업해 주세요.')) return;
      if (await this.persist({ ...backup, revision: this.data.revision })) this.render();
    } catch (error) { this.message(error instanceof Error ? error.message : '백업을 불러오지 못했습니다. 기존 자료는 유지했습니다.'); }
  }
}
