import { academicScheduleSeed } from './academic-schedule-seed';
import {
  LocalScheduleRepository, calendarDays, dateKey, eventsOn, eventsInMonth,
  scheduleCategories, scheduleColors, scheduleStorageKey, validateSchedule,
  type ScheduleData, type ScheduleEvent, type ScheduleCategory,
} from './academic-schedule';
import './academic-schedule.css';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
type ScheduleControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;
const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
const period = (e: ScheduleEvent) => `${e.start.slice(5).replace('-', '.')} ${e.start === e.end ? '' : '→ ' + e.end.slice(5).replace('-', '.')}`;
export const isSchedulePage = (page: string) => page === '학사일정' || page === '월중행사표';
export const scheduleWorkspaceView = () => '<section id="academic-schedule" aria-label="학사 일정 편집실"></section>';

export class AcademicScheduleWorkspace {
  private root: HTMLElement | null = null;
  private abort: AbortController | null = null;
  private repository: LocalScheduleRepository | null = null;
  private data: ScheduleData = structuredClone(academicScheduleSeed);
  private loaded = false;
  private loadError = '';
  private page = '학사일정';
  private year = 2026;
  private month = Number(new Intl.DateTimeFormat('en-US', { month: 'numeric', timeZone: 'Asia/Seoul' }).format(new Date()));
  private draft: ScheduleEvent | null = null;
  private existing = false;
  private notesDraft: { key: string; notes: string; teachingDays: string } | null = null;
  private dirty = false;
  private busy = false;
  private readonly disabledBeforeSave = new Map<ScheduleControl, boolean>();
  private status = '학사일정 자료를 불러왔습니다. 날짜나 일정을 눌러 편집하세요.';
  private restoreFocus = '';
  get hasPendingWork() { return this.dirty || this.busy; }

  mount(root: HTMLElement, page: string) {
    this.root = root; this.page = page;
    if (!this.loaded) {
      this.loaded = true;
      try { this.repository = new LocalScheduleRepository(window.localStorage); this.data = this.repository.load(academicScheduleSeed); }
      catch { this.loadError = '저장된 학사일정을 읽을 수 없습니다. 브라우저 저장 허용 상태와 백업 파일을 확인해 주세요. 기존 저장 자료를 덮어쓰지 않았습니다.'; }
    }
    this.render();
  }
  leave() {
    if (this.busy) { this.message('저장 처리 중입니다. 완료된 뒤 이동해 주세요.'); return false; }
    if (this.hasPendingWork && !window.confirm('아직 저장되지 않은 편집이 있습니다. 편집을 취소하고 이동할까요?')) return false;
    this.draft = null; this.notesDraft = null; this.dirty = false;
    this.abort?.abort(); this.root = null;
    return true;
  }
  private day(date: string | null, index: number, annual: boolean): string {
    if (!date) return '<div class="schedule-day empty" aria-hidden="true"></div>';
    const entries = eventsOn(this.data.events, date, annual);
    const day = +date.slice(-2);
    const holiday = entries.some(e => e.category === 'holiday');
    const first = entries[0];
    return `<div class="schedule-day ${index % 7 === 0 || holiday ? 'sun' : index % 7 === 6 ? 'sat' : ''}"${annual && first ? ` style="background:${scheduleCategories[first.category].fill}"` : ''}><button type="button" data-date="${date}" aria-label="${date} 일정 추가" class="schedule-date">${day}<span class="schedule-add" aria-hidden="true">＋</span></button>${annual ? '' : entries.map(e => `<button type="button" data-event="${e.id}" class="schedule-entry ${e.start < date ? 'continued' : ''}" style="color:${e.color};background:${scheduleCategories[e.category].fill}"><span class="sr-only">${esc(scheduleCategories[e.category].label)}: </span>${e.start < date ? '↳ ' : ''}${esc(e.text)}${e.end > date ? ' →' : ''}</button>`).join('')}</div>`;
  }
  private calendar(month: number, annual: boolean) {
    const key = monthKey(this.year, month);
    const events = eventsInMonth(this.data.events, this.year, month, true);
    return `<section class="schedule-month ${annual ? 'annual-month' : 'planner-month'}" aria-label="${this.year}년 ${month}월"><h2>${this.year}년 ${month}월${annual ? `<button type="button" data-month="${month}" aria-label="${month}월 메모·수업일수 수정">메모 편집</button>` : ''}</h2><div class="schedule-weekdays">${weekdays.map((day, i) => `<span class="${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${day}${annual ? '' : ' · ' + ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][i]}</span>`).join('')}</div><div class="schedule-days">${calendarDays(this.year, month).map((d, i) => this.day(d, i, annual)).join('')}</div>${annual ? `<div class="schedule-month-events">${events.map(e => `<button type="button" data-event="${e.id}" style="color:${e.color}"><span aria-hidden="true">${e.category === 'holiday' ? '▷' : e.category === 'event' ? '♣' : '○'}</span> ${period(e)} ${esc(e.text)}</button>`).join('') || '<p>등록된 학사일정이 없습니다.</p>'}${this.data.notes[key] ? `<p class="schedule-note-text">${esc(this.data.notes[key])}</p>` : ''}</div><p class="schedule-teaching">수업일수: ${esc(this.data.teachingDays[key] || '미입력')}</p>` : ''}</section>`;
  }
  private render() {
    if (!this.root) return;
    this.abort?.abort(); this.abort = new AbortController();
    const annual = this.page === '학사일정';
    const key = monthKey(this.year, this.month);
    this.root.innerHTML = `<header class="schedule-heading"><div><p class="eyebrow">ACADEMIC SCHEDULE</p><h1>${annual ? `${this.year}학년도 화순장애인평생교육원 학사일정` : `${this.year}년 ${this.month}월 월중행사표`}</h1><p>${annual ? '연간 달력 · 월별 주요 일정' : '날짜별 행사 · 기간 계획 · 글자색 편집'}</p></div><button type="button" data-action="add" ${this.loadError ? 'disabled' : ''}>＋ 일정 추가</button></header><p class="schedule-storage">이 브라우저에 저장 · 공동 공유·다른 기기 동기화는 제공하지 않습니다. 계정·프로젝트별 저장이 아니며, 실제 교육생 개인정보는 입력하지 마세요.</p><div class="schedule-controls"><label>연도<input id="schedule-year" type="number" min="1900" max="2100" value="${this.year}"></label>${annual ? '' : `<label>월<select id="schedule-month">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${this.month === i + 1 ? 'selected' : ''}>${i + 1}월</option>`).join('')}</select></label><button type="button" data-action="previous" aria-label="이전 달">이전 달</button><button type="button" data-action="next" aria-label="다음 달">다음 달</button>`}<button type="button" data-action="export">백업 내려받기</button><label class="schedule-import">백업 불러오기<input id="schedule-import" type="file" accept=".json,application/json" ${this.loadError ? 'disabled' : ''}></label><button type="button" data-action="reload">최신 저장본 불러오기</button><button type="button" data-action="print">인쇄</button></div><p role="status" aria-live="polite" class="schedule-status">${esc(this.loadError || this.status)}</p>${this.loadError ? '' : `<div class="schedule-legend" aria-label="일정 분류">${Object.entries(scheduleCategories).map(([, c]) => `<span><i style="background:${c.fill}" aria-hidden="true"></i>${esc(c.label)}</span>`).join('')}</div>${annual ? `<div class="schedule-annual">${Array.from({ length: 12 }, (_, i) => this.calendar(i + 1, true)).join('')}</div><p class="schedule-source">초기 자료 표기: 2026 학사일정(수정07.29.). 수정10.16. 원본과의 일치는 아직 확인되지 않았습니다. 최신 일정과 날짜를 확인한 뒤 사용하세요. 자동 공휴일 조회·수업일수 계산이나 HWP 원본 편집 기능은 아닙니다.</p>` : `<div class="schedule-planner-scroll">${this.calendar(this.month, false)}</div><section class="schedule-remarks"><h2>비고 · 다음 달 주요행사</h2><p class="schedule-note-text">${esc(this.data.notes[key] || '아직 메모가 없습니다.')}</p><button type="button" data-month="${this.month}">메모 편집</button></section>`}`}`;
    this.bind();
    if (this.draft || this.notesDraft) this.openDialog();
    this.syncSavingControls();
  }
  private message(text: string) {
    this.status = text;
    const status = this.root?.querySelector<HTMLElement>('.schedule-status');
    if (status) status.textContent = text;
  }
  private add(date = dateKey(this.year, this.month, 1)) {
    if (this.loadError || this.busy) return;
    this.existing = false;
    this.draft = { id: crypto.randomUUID(), start: date, end: date, text: '', color: scheduleColors[0], category: 'plan', academic: this.page === '학사일정' };
    this.notesDraft = null; this.dirty = false;
    this.openDialog();
  }
  private openDialog() {
    if (!this.root) return;
    this.root.querySelector('dialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.className = 'schedule-dialog'; dialog.setAttribute('aria-labelledby', 'schedule-dialog-title');
    const e = this.draft, n = this.notesDraft;
    dialog.innerHTML = `<form id="schedule-editor"><h2 id="schedule-dialog-title">${e ? (this.existing ? '일정 수정' : '일정 추가') : `${n!.key} 메모 편집`}</h2>${e ? `<div class="schedule-form-row"><label>시작일<input name="start" type="date" min="1900-01-01" max="2100-12-31" required value="${e.start}"></label><label>종료일<input name="end" type="date" min="1900-01-01" max="2100-12-31" required value="${e.end}"></label></div><label>행사·계획 내용<textarea name="text" rows="4" maxlength="2000" required>${esc(e.text)}</textarea></label><div class="schedule-form-row"><label>분류<select name="category" aria-label="분류">${Object.entries(scheduleCategories).map(([value, c]) => `<option value="${value}" ${e.category === value ? 'selected' : ''}>${c.label}</option>`).join('')}</select></label><label>글자색<input name="color" type="color" value="${e.color}"></label></div><div class="schedule-palette" aria-label="추천 글자색">${scheduleColors.map((c, i) => `<button type="button" data-color="${c}" style="background:${c}" aria-label="${['먹색', '빨강', '파랑', '초록', '보라', '갈색', '분홍'][i]} 글자색"></button>`).join('')}</div><p id="schedule-color-preview" style="color:${e.color}">${esc(e.text || '글자색 미리보기')}</p><label class="schedule-checkbox"><input name="academic" type="checkbox" ${e.academic ? 'checked' : ''}>연간 학사일정에도 표시</label>` : `<label><span id="schedule-notes-label">비고 · 다음 달 주요행사</span><textarea name="notes" aria-labelledby="schedule-notes-label" maxlength="4000" rows="6">${esc(n!.notes)}</textarea></label><label>수업일수(원문 값·직접 입력)<input name="teachingDays" maxlength="100" value="${esc(n!.teachingDays)}"></label>`}<p class="schedule-dialog-status" role="status" aria-live="polite"></p><div class="schedule-dialog-actions"><button type="submit" class="primary" ${this.busy ? 'disabled' : ''}>${this.busy ? '저장 중…' : '이 브라우저에 저장'}</button><button type="button" data-action="export">편집 포함 백업</button><button type="button" data-action="cancel" ${this.busy ? 'disabled' : ''}>취소</button>${e && this.existing ? `<button type="button" data-action="delete" ${this.busy ? 'disabled' : ''}>일정 삭제</button>` : ''}</div></form>`;
    this.root.append(dialog);
    dialog.addEventListener('cancel', event => { event.preventDefault(); this.cancelDialog(); });
    dialog.showModal();
    this.syncSavingControls();
    if (!this.busy) dialog.querySelector<HTMLElement>(e ? '[name=text]' : '[name=notes]')?.focus();
  }
  private cancelDialog() {
    if (this.busy || this.dirty && !window.confirm('저장하지 않은 편집을 취소할까요?')) return;
    this.draft = null; this.notesDraft = null; this.dirty = false;
    this.root?.querySelector('dialog')?.close(); this.root?.querySelector('dialog')?.remove();
    const trigger = this.restoreFocus ? this.root?.querySelector<HTMLElement>(this.restoreFocus) : null;
    (trigger || this.root?.querySelector<HTMLElement>('[data-action=add]'))?.focus();
  }
  private capture(form: HTMLFormElement) {
    const values = new FormData(form);
    if (this.draft) {
      Object.assign(this.draft, { start: String(values.get('start')), end: String(values.get('end')), text: String(values.get('text')), color: String(values.get('color')), category: String(values.get('category')) as ScheduleCategory, academic: values.has('academic') });
      const preview = form.querySelector<HTMLElement>('#schedule-color-preview');
      if (preview) { preview.style.color = this.draft.color; preview.textContent = this.draft.text || '글자색 미리보기'; }
    } else if (this.notesDraft) Object.assign(this.notesDraft, { notes: String(values.get('notes')), teachingDays: String(values.get('teachingDays')) });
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
    this.message('저장 중입니다. 다른 탭에서 저장 중이면 순서대로 처리합니다.');
    const dialog = this.root?.querySelector('dialog');
    this.syncSavingControls();
    try {
      this.data = await this.repository.save(next, navigator.locks);
      this.dirty = false; this.status = '이 브라우저에 저장했습니다. 다른 기기에서 쓰려면 백업 파일을 내려받으세요.';
      return true;
    } catch (error) {
      this.dirty = true;
      const message = error instanceof Error ? error.message : '저장하지 못했습니다. 편집 내용은 유지됩니다.';
      this.message(message);
      const notice = dialog?.querySelector('.schedule-dialog-status'); if (notice) notice.textContent = message;
      return false;
    } finally {
      this.busy = false;
      this.syncSavingControls();
    }
  }
  private async submit(form: HTMLFormElement) {
    if (this.busy) return;
    this.capture(form);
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
    if (await this.persist(next)) { this.draft = null; this.notesDraft = null; this.render(); this.root?.querySelector<HTMLElement>('[data-action=add]')?.focus(); }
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
  private bind() {
    const root = this.root!; const signal = this.abort!.signal;
    root.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('button');
      if (!button || (button as HTMLButtonElement).disabled) return;
      if (button.dataset.date) { this.restoreFocus = `[data-date="${button.dataset.date}"]`; this.add(button.dataset.date); return; }
      if (button.dataset.event) {
        const found = this.data.events.find(e => e.id === button.dataset.event);
        if (found) { this.restoreFocus = `[data-event="${found.id}"]`; this.draft = structuredClone(found); this.notesDraft = null; this.existing = true; this.dirty = false; this.openDialog(); } return;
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
        case 'cancel': this.cancelDialog(); break;
        case 'delete': if (this.draft && window.confirm('이 일정을 삭제할까요?')) { const next = { ...this.data, events: this.data.events.filter(e => e.id !== this.draft!.id) }; void this.persist(next).then(ok => { if (ok) { this.draft = null; this.render(); } }); } break;
        case 'export': this.exportBackup(); break;
        case 'reload': if (!this.hasPendingWork || window.confirm('미저장 편집을 취소하고 최신 저장본을 불러올까요?')) { try { this.data = this.repository!.load(academicScheduleSeed); this.draft = null; this.notesDraft = null; this.dirty = false; this.loadError = ''; this.status = '최신 저장본을 불러왔습니다.'; this.render(); } catch { this.message('저장본을 읽지 못했습니다. 기존 자료는 유지했습니다.'); } } break;
        case 'previous': case 'next': {
          const date = new Date(Date.UTC(this.year, this.month - 1 + (button.dataset.action === 'next' ? 1 : -1), 1));
          if (date.getUTCFullYear() < 1900 || date.getUTCFullYear() > 2100) return;
          this.year = date.getUTCFullYear(); this.month = date.getUTCMonth() + 1; this.render(); break;
        }
        case 'print': window.print(); break;
      }
    }, { signal });
    root.addEventListener('input', event => {
      if (this.busy) return;
      const target = event.target as HTMLInputElement;
      if (target.closest('#schedule-editor')) this.capture(target.form!);
    }, { signal });
    root.addEventListener('change', event => {
      if (this.busy) return;
      const target = event.target as HTMLInputElement;
      if (target.id === 'schedule-year') { const year = +target.value; if (Number.isInteger(year) && year >= 1900 && year <= 2100) { this.year = year; this.render(); } else { target.value = String(this.year); this.message('1900~2100 사이의 연도를 선택해 주세요.'); } }
      if (target.id === 'schedule-month') { this.month = +target.value; this.render(); }
      if (target.id === 'schedule-import' && target.files?.[0]) void this.importBackup(target.files[0]);
      if (target.closest('#schedule-editor')) this.capture(target.form!);
    }, { signal });
    root.addEventListener('submit', event => { const form = event.target as HTMLFormElement; if (form.id === 'schedule-editor') { event.preventDefault(); void this.submit(form); } }, { signal });
    window.addEventListener('storage', event => { if (event.key === scheduleStorageKey) this.message('다른 탭에서 저장한 변경이 있습니다. 현재 편집을 백업한 뒤 최신 저장본을 불러와 주세요.'); }, { signal });
  }
  private async importBackup(file: File) {
    try {
      if (this.busy || file.size > 5 * 1024 * 1024) throw new Error('5 MB 이하의 학사일정 JSON 백업을 선택해 주세요.');
      const backup = validateSchedule(JSON.parse(await file.text()));
      if (!window.confirm('현재 브라우저의 모든 연도 일정과 메모를 백업 내용으로 교체할까요? 필요한 자료는 먼저 백업해 주세요.')) return;
      if (await this.persist({ ...backup, revision: this.data.revision })) this.render();
    } catch (error) { this.message(error instanceof Error ? error.message : '백업을 불러오지 못했습니다. 기존 자료는 유지했습니다.'); }
  }
}
