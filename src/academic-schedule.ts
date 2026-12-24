import { updateAcademicSeed } from './academic-schedule-seed';

export type ScheduleCategory = 'holiday' | 'counsel' | 'event' | 'recruitment' | 'plan';
export type ScheduleEvent = {
  id: string; start: string; end: string; text: string; color: string;
  category: ScheduleCategory; academic: boolean;
};
export type ScheduleData = {
  schema: 1; revision: number; seedVersion?: string; events: ScheduleEvent[];
  notes: Record<string, string>; teachingDays: Record<string, string>;
};
export const scheduleCategories: Record<ScheduleCategory, { label: string; fill: string }> = {
  holiday: { label: '공휴일·휴무', fill: '#ffe1e1' },
  counsel: { label: '상담·동아리', fill: '#d5efe0' },
  event: { label: '주요행사', fill: '#fff3a5' },
  recruitment: { label: '강사모집', fill: '#d5f1ff' },
  plan: { label: '일반 계획', fill: '#edf0f3' },
};
export const scheduleColors = ['#213b36', '#b91c1c', '#1d4ed8', '#087f5b', '#7e22ce', '#9a3412', '#be185d'];
export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && +value.slice(0, 4) >= 1900 && +value.slice(0, 4) <= 2100;
}
export function dateKey(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
export function calendarDays(year: number, month: number): (string | null)[] {
  if (!Number.isInteger(year) || year < 1900 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('연도와 월을 확인해 주세요.');
  const offset = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, i) => i >= offset && i < offset + count ? dateKey(year, month, i - offset + 1) : null);
}
export function eventsOn(events: ScheduleEvent[], date: string, academicOnly = false) {
  return events.filter(e => (!academicOnly || e.academic) && e.start <= date && date <= e.end).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
export function eventsInMonth(events: ScheduleEvent[], year: number, month: number, academicOnly = false) {
  const start = dateKey(year, month, 1), end = dateKey(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return events.filter(e => (!academicOnly || e.academic) && e.start <= end && e.end >= start).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
export function validateSchedule(input: unknown): ScheduleData {
  const d = input as ScheduleData;
  if (!d || d.schema !== 1 || !Number.isSafeInteger(d.revision) || d.revision < 0 || !Array.isArray(d.events) || d.events.length > 10000) throw new Error('학사일정 백업 형식이 올바르지 않습니다.');
  const ids = new Set<string>();
  const events = d.events.map(e => {
    if (!e || typeof e.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(e.id) || ids.has(e.id) || !validDate(e.start) || !validDate(e.end) || e.end < e.start || typeof e.text !== 'string' || !e.text.trim() || e.text.length > 2000 || !/^#[0-9a-f]{6}$/i.test(e.color) || !Object.hasOwn(scheduleCategories, e.category) || typeof e.academic !== 'boolean') throw new Error('일정의 날짜·내용·색상을 확인해 주세요.');
    ids.add(e.id);
    return { id: e.id, start: e.start, end: e.end, text: e.text, color: e.color, category: e.category, academic: e.academic };
  });
  function record(value: unknown, max: number): Record<string, string> {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 2412) throw new Error('월별 기록이 올바르지 않습니다.');
    return Object.fromEntries(Object.entries(value).map(([key, text]) => {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key) || +key.slice(0, 4) < 1900 || +key.slice(0, 4) > 2100 || typeof text !== 'string' || text.length > max) throw new Error('월별 기록의 연월·길이를 확인해 주세요.');
      return [key, text];
    }));
  }
  const data: ScheduleData = { schema: 1, revision: d.revision, events, notes: record(d.notes, 4000), teachingDays: record(d.teachingDays, 100) };
  if (validDate(d.seedVersion)) data.seedVersion = d.seedVersion;
  return data;
}
export function readSchedule(raw: string | null, seed: ScheduleData) {
  return raw === null ? structuredClone(seed) : updateAcademicSeed(validateSchedule(JSON.parse(raw)));
}
export const scheduleStorageKey = 'hwasun-academic-schedule-v1';
/** Local-only repository. Web Locks serializes compare-and-save across browser tabs. */
export class LocalScheduleRepository {
  private raw: string | null = null;
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'>) {}
  load(seed: ScheduleData) {
    const raw = this.storage.getItem(scheduleStorageKey);
    const result = readSchedule(raw, seed);
    this.raw = raw;
    return result;
  }
  async save(data: ScheduleData, locks: Pick<LockManager, 'request'> | undefined): Promise<ScheduleData> {
    if (!locks) throw new Error('이 브라우저는 동시 저장 보호를 지원하지 않습니다. 백업을 내려받고 최신 브라우저를 사용해 주세요.');
    return locks.request(scheduleStorageKey, async () => {
      if (this.storage.getItem(scheduleStorageKey) !== this.raw) throw new Error('다른 탭에서 먼저 저장했습니다. 현재 작업을 백업한 뒤 최신 저장본을 불러와 주세요.');
      const next = updateAcademicSeed(validateSchedule({ ...data, revision: data.revision + 1 }));
      const raw = JSON.stringify(next);
      this.storage.setItem(scheduleStorageKey, raw);
      this.raw = raw;
      return next;
    });
  }
}
