import { expect, it } from 'vitest';
import { academicScheduleSeed } from '../src/academic-schedule-seed';
import { academicPreview } from '../src/institution-calendar-data';
import { calendarDays, eventsOn, eventsInMonth, LocalScheduleRepository, validateSchedule, validDate, scheduleStorageKey } from '../src/academic-schedule';
import { pageFromUrl, pageUrl } from '../src/workspace-route';
import { workspaceNavigation, workspacePages } from '../src/workspace-navigation';
import { areaTabs, isWorkflowPage } from '../src/practical-workspace';

it('opens both former monthly addresses in the single academic workspace', () => {
  const page = '학사일정';
  expect(workspacePages).toContain(page);
  expect(workspacePages).not.toContain('월중행사표');
  for (const view of ['monthly-plan','monthly-planner','academic-schedule']) {
    const href = 'http://localhost/?view=' + view + '&date=2026-12-25';
    expect(pageFromUrl(href)).toBe(page);
    expect(new URL(pageUrl(href,'월중행사표')).search).toBe('?view=academic-schedule&date=2026-12-25');
    expect(new URL(pageUrl(href,'안내')).searchParams.has('date')).toBe(false);
  }
  expect(workspaceNavigation(page)).toContain('value="학사일정" selected');
  expect(workspaceNavigation(page)).not.toContain('value="월중행사표"');
  expect(areaTabs(page)).toBe('');
  expect(isWorkflowPage(page)).toBe(false);
});
it('uses real weekdays, leap years, and six-week months', () => {
  expect(calendarDays(2026, 8)[6]).toBe('2026-08-01');
  expect(calendarDays(2026, 8)[36]).toBe('2026-08-31');
  expect(calendarDays(2028, 2).filter(Boolean)).toHaveLength(29);
  expect(validDate('2026-02-29')).toBe(false);
  expect(validDate('2028-02-29')).toBe(true);
  expect(() => calendarDays(2026, 13)).toThrow();
});
it('keeps the original source records and explicit teaching-day figures without inventing holidays', () => {
  const events = validateSchedule(academicScheduleSeed).events.filter(event => event.id.startsWith('source-2026-'));
  expect(events).toHaveLength(61);
  expect(events.every(e => e.start.startsWith('2026-') && e.end.startsWith('2026-'))).toBe(true);
  expect(eventsOn(events, '2026-10-16')).toHaveLength(0);
  expect(eventsOn(events, '2026-10-30')[0].text).toBe('교육원어플평가회');
  expect(eventsInMonth(events, 2026, 11).map(e => e.text)).toEqual([
    '2학기 모니터링', '현장체험학습', '2학기 만족도 조사', '학습경험나눔(필락동행전)', '운영위원회'
  ]);
  expect(eventsOn(events, '2026-12-18')[0].text).toBe('종강식(급간식 종료)');
  expect(eventsOn(events, '2026-12-24')[0]).toMatchObject({text:'보강 기간', start:'2026-12-21', end:'2026-12-24'});
  expect(academicScheduleSeed.teachingDays['2026-12']).toBe('18일(190일)');
  expect(eventsOn(academicScheduleSeed.events, '2026-08-17').some(e => e.text === '대체휴일')).toBe(true);
  expect(eventsOn(academicScheduleSeed.events, '2026-08-18').some(e => e.text === '대체휴일')).toBe(false);
});
it('includes cross-month periods and separates monthly-only plans from annual records', () => {
  const e = { ...academicScheduleSeed.events[0], id: 'synthetic', start: '2026-07-30', end: '2026-08-03', academic: false };
  expect(eventsInMonth([e], 2026, 8)).toEqual([e]);
  expect(eventsOn([e], '2026-08-03')).toEqual([e]);
  expect(eventsOn([e], '2026-08-04')).toEqual([]);
  expect(eventsInMonth([e], 2026, 8, true)).toEqual([]);
});
it('rejects malformed backup dates, CSS values, duplicates and reversed ranges', () => {
  for (const patch of [{ start: '2026-02-30' }, { end: '2025-01-01' }, { color: 'red;position:fixed' }, { category: '__proto__' }, { text: ' ' }]) {
    const d = structuredClone(academicScheduleSeed); Object.assign(d.events[0], patch);
    expect(() => validateSchedule(d)).toThrow();
  }
  const duplicate = structuredClone(academicScheduleSeed); duplicate.events.push(duplicate.events[0]);
  expect(() => validateSchedule(duplicate)).toThrow();
  expect(() => validateSchedule({ ...academicScheduleSeed, notes: JSON.parse('{"__proto__":"bad"}') })).toThrow();
});
it('roundtrips text and selected color without interpreting HTML', () => {
  const d = structuredClone(academicScheduleSeed); d.events[0].text = '<img src=x onerror=alert(1)>\n새 계획'; d.events[0].color = '#7e22ce';
  expect(validateSchedule(JSON.parse(JSON.stringify(d)))).toEqual(d);
});
const locks = { request: async (_: string, callback: () => unknown) => callback() } as Pick<LockManager, 'request'>;
function julySchedule() {
  const old = structuredClone(academicScheduleSeed);
  delete old.seedVersion;
  old.events = old.events.filter(e => Number(e.id.split('-').pop()) <= 55);
  const trip = old.events.find(e => e.id === 'source-2026-51')!;
  trip.start = trip.end = '2026-10-16';
  return old;
}
it('upgrades earlier calendars on read without writing, restoring deletions, or adding duplicate drafts', async () => {
  const old = julySchedule();
  old.events.shift();
  old.notes['2026-12'] = '수정한 메모';
  const draft = { ...academicScheduleSeed.events.find(e => e.text === '보강 기간')!, id: 'manual', color: '#abc123' };
  old.events.push(draft);
  let raw = JSON.stringify(old);
  const storage = { getItem: () => raw, setItem: (_: string, value: string) => { raw = value; } };
  const repo = new LocalScheduleRepository(storage);
  const data = repo.load(academicScheduleSeed);
  expect(raw).toBe(JSON.stringify(old));
  expect(data.notes).toEqual(old.notes);
  expect(eventsOn(data.events, '2026-01-01')).toEqual([]);
  expect(eventsOn(data.events, '2026-11-06')[0].text).toBe('현장체험학습');
  expect(eventsOn(data.events, '2026-12-22')).toEqual([draft]);
  expect(academicPreview(storage).map(e => e.title)).toEqual(data.events.map(e => e.text));
  data.events = data.events.filter(e => e.start !== '2026-12-18');
  await repo.save(data, locks);
  expect(repo.load(academicScheduleSeed).events).toEqual(data.events);
  expect(academicPreview(storage).some(e => e.start === '2026-12-18')).toBe(false);
});
it('keeps edited, manually rescheduled and deleted field trips intact', () => {
  const old = julySchedule();
  const trip = old.events.find(e => e.id === 'source-2026-51')!;
  const preview = () => academicPreview({ getItem: () => JSON.stringify(old) }).filter(e => e.title === trip.text);
  trip.color = '#be185d';
  expect(preview()).toMatchObject([{ start:'2026-10-16' }]);
  trip.color = '#213b36';
  old.events.push({ ...trip, id:'custom', start:'2026-11-06', end:'2026-11-06' });
  expect(preview()).toMatchObject([{ id:'draft:custom', start:'2026-11-06' }]);
  old.events = old.events.filter(e => e.text !== trip.text);
  expect(preview()).toEqual([]);
});
it('persists reloads and rejects a stale tab without overwriting the newer revision', async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
  const a = new LocalScheduleRepository(storage), b = new LocalScheduleRepository(storage);
  const da = a.load(academicScheduleSeed), db = b.load(academicScheduleSeed);
  da.events[0].text = '먼저 저장'; await a.save(da, locks);
  db.events[0].text = '뒤늦은 저장'; await expect(b.save(db, locks)).rejects.toThrow('다른 탭');
  expect(JSON.parse(values.get(scheduleStorageKey)!).events[0].text).toBe('먼저 저장');
  expect(b.load(academicScheduleSeed).revision).toBe(1);
});
it('does not claim persistence on quota failure, corrupt stored JSON, or missing locks', async () => {
  const repo = new LocalScheduleRepository({ getItem: () => null, setItem: () => { throw new Error('quota'); } });
  repo.load(academicScheduleSeed);
  await expect(repo.save(academicScheduleSeed, locks)).rejects.toThrow('quota');
  await expect(repo.save(academicScheduleSeed, undefined)).rejects.toThrow('동시 저장 보호');
  expect(() => new LocalScheduleRepository({ getItem: () => '{bad', setItem: () => {} }).load(academicScheduleSeed)).toThrow();
});
