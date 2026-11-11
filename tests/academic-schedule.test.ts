import { expect, it } from 'vitest';
import { academicScheduleSeed } from '../src/academic-schedule-seed';
import { calendarDays, eventsOn, eventsInMonth, LocalScheduleRepository, validateSchedule, validDate, scheduleStorageKey } from '../src/academic-schedule';
import { pageFromUrl, pageUrl } from '../src/workspace-route';
import { workspaceNavigation, workspacePages } from '../src/workspace-navigation';
import { areaTabs, isWorkflowPage } from '../src/practical-workspace';

it('shows both calendar routes in desktop, mobile and subnavigation without treating them as design guides', () => {
  for (const page of ['학사일정', '월간 계획표']) {
    expect(workspacePages).toContain(page);
    expect(pageFromUrl(pageUrl('http://localhost/', page))).toBe(page);
    expect(workspaceNavigation(page)).toContain(`value="${page}" selected`);
    expect(areaTabs(page)).toContain(`data-go="${page}" aria-current="page"`);
    expect(isWorkflowPage(page)).toBe(false);
  }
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
  expect(validateSchedule(academicScheduleSeed).events).toHaveLength(55);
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
