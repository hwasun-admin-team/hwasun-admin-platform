import { validDate } from './academic-schedule';

const dayMs = 86400000;
export function shiftedPeriod(start: string, end: string, offset: number) {
  if (!validDate(start) || !validDate(end) || start > end || !Number.isInteger(offset)) return null;
  const move = (day: string) => new Date(Date.parse(day) + offset * dayMs).toISOString().slice(0, 10);
  const from = move(start), to = move(end);
  return validDate(from) && validDate(to) ? { start: from, end: to } : null;
}

export function dateCaption(start: string, end: string) {
  if (!validDate(start) || !validDate(end) || start > end) return '날짜를 확인하세요';
  const weekday = (day: string) => '일월화수목금토'[new Date(day).getUTCDay()];
  const format = (day: string, year: boolean) =>
    (year ? day.slice(0,4) + '. ' : '') + Number(day.slice(5,7)) + '. ' + Number(day.slice(8)) + '. (' + weekday(day) + ')';
  return start === end ? format(start,true) : format(start,true) + ' – ' + format(end, start.slice(0,4)!==end.slice(0,4));
}

const icons = {
  calendar: 'M4 5h16v15H4ZM8 3v4m8-4v4M4 10h16',
  edit: 'm14.5 5.5 4 4 M4 20l4.5-1 12-12a2 2 0 0 0-4-4l-12 12L4 20Z',
  next: 'm8 5 7 7-7 7',
  copy: 'M8 8h12v13H8zM4 16H3V3h12v1',
  settings: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h9m4 0h3M13 3v6m-6 0v6m6 0v6',
  close: 'm6 6 12 12M18 6 6 18',
  back: 'M20 12H4m7-7-7 7 7 7',
};
export const scheduleIcon = (name: keyof typeof icons) => `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;

const shifts = [[-7,'한 주 전'],[-1,'하루 전'],[1,'하루 뒤'],[7,'한 주 뒤']] as const;
export function scheduleDates(start: string, end: string) {
  return `<section class="schedule-dates" aria-label="일정 설정">
    <button type="button" class="schedule-setting" data-action="pick" data-editor-row="schedule" aria-haspopup="dialog" aria-label="날짜 선택" aria-describedby="schedule-current-period">
      ${scheduleIcon('calendar')}<span>날짜 선택</span><small data-duration></small>${scheduleIcon('next')}
      <strong id="schedule-current-period" aria-live="polite"></strong>
    </button>
    <div class="schedule-form-row">
      <label>시작일<input name="start" type="date" min="1900-01-01" max="2100-12-31" required value="${start}"></label>
      <label>종료일<input name="end" type="date" min="1900-01-01" max="2100-12-31" required value="${end}"></label>
    </div>
    <div class="schedule-shifts" role="group" aria-label="기간을 유지하며 이동">
      ${shifts.map(([offset, label]) => `<button type="button" data-shift="${offset}">${label}</button>`).join('')}
    </div>
  </section>`;
}

export function updatePeriodControls(form: HTMLFormElement, start: string, end: string) {
  const caption = form.querySelector('#schedule-current-period');
  if (!caption) return;
  caption.textContent = dateCaption(start,end);
  const days = (Date.parse(end)-Date.parse(start))/dayMs + 1;
  const duration = form.querySelector<HTMLElement>('[data-duration]')!;
  duration.textContent = days === 1 ? '하루' : days > 1 ? days + '일간' : '';
  duration.dataset.shape = days > 1 ? 'bar' : 'dot';
  form.querySelectorAll<HTMLButtonElement>('[data-shift]').forEach(b => {
    b.disabled = !shiftedPeriod(start,end,Number(b.dataset.shift));
  });
}
