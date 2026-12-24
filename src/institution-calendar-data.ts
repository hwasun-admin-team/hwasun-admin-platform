import type {SupabaseClient} from "@supabase/supabase-js";
import {opsDate} from "./operations-model";
import type { HolidayData } from "./shared-duty-business-days";
import type { HolidayChange } from "./calendar-holiday-admin";
import {academicScheduleSeed} from "./academic-schedule-seed";
import {scheduleStorageKey,readSchedule,type ScheduleCategory} from "./academic-schedule";
export const institutionKinds={classStart:"수업 시작",classEnd:"수업 종료",mealStart:"급간식 시작",mealEnd:"급간식 종료",event:"행사",monitoring:"모니터링",satisfaction:"만족도 조사",holiday:"공휴일",vacation:"방학",committee:"운영위원회",meeting:"간담회",other:"기타 일정",leave:"복무",trip:"출장"};
export type InstitutionEvent={id:string;title:string;kind:keyof typeof institutionKinds;start:string;end:string;revision:number;academicCategory?:ScheduleCategory;source:"academic"|"service"|"draft"};
const validStamp = (v: unknown): v is string | null => v === null || typeof v === "string" && Number.isFinite(Date.parse(v));
const validTitle = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= 160;

// Calendar scope has already been authenticated. Treat each cached year as
// atomic: a broken date must not silently turn the missing days into workdays.
// Older deployments can still send only { events, canManage }.
function parseHolidayData(value: unknown): HolidayData | undefined {
  const raw = value as Partial<HolidayData> | undefined;
  if (!Array.isArray(raw?.years) || !Array.isArray(raw.overrides)) return;
  const years: HolidayData["years"] = [];
  const overrides: HolidayData["overrides"] = [];
  for (const year of raw.years) {
    if (!year || !Number.isInteger(year.year) || year.year < 1900 || year.year > 2200 ||
        !validStamp(year.updatedAt) || !validStamp(year.checkedAt) || typeof year.provider !== "string" ||
        !["ok", "failed", "pending"].includes(year.status) || !year.days || typeof year.days !== "object" || Array.isArray(year.days)) continue;
    const dates = Object.entries(year.days);
    if (year.updatedAt && !dates.length || !dates.every(([date, names]) => opsDate(date) &&
        Number(date.slice(0, 4)) === year.year && Array.isArray(names) && names.length && names.every(validTitle))) continue;
    const { checkedAt, updatedAt, status, provider } = year;
    years.push({ year: year.year, days: year.days, checkedAt, updatedAt, status, provider });
  }
  for (const row of raw.overrides) {
    if (!row || !opsDate(row.date) || typeof row.active !== "boolean" ||
        !Number.isSafeInteger(row.revision) || row.revision < 1 || row.title !== null && !validTitle(row.title)) continue;
    const { date, title, revision, active } = row;
    overrides.push({ date, title, revision, active });
  }
  return { years, overrides };
}

export function parseInstitutionEvents(data:unknown,projectId:string,userId:string):{canManage:boolean;events:InstitutionEvent[];holidayData?:HolidayData} {
 const d=data as {projectId?:string;actorId?:string;canManage?:boolean;events?:InstitutionEvent[];holidayData?:unknown};
 if(!d || d.projectId!==projectId || d.actorId!==userId || typeof d.canManage!=="boolean" || !Array.isArray(d.events) || d.events.length>10000)throw Error("전체 일정 응답의 기관·계정을 확인하지 못했습니다.");
 const events=d.events.map(e=>{
  if(!e || typeof e.id!=="string" || typeof e.title!=="string" || e.title.length>1000 || !Object.hasOwn(institutionKinds,e.kind) || !opsDate(e.start) || !opsDate(e.end) || e.start>e.end || !Number.isInteger(e.revision) || !["academic","service"].includes(e.source) || (e.source === "service") !== (e.kind === "leave" || e.kind === "trip") || e.revision < 1)throw Error("전체 일정 형식을 확인하지 못했습니다.");
  return {id:e.id,title:e.title,kind:e.kind,start:e.start,end:e.end,revision:e.revision,source:e.source};
 });
 return {canManage:d.canManage,events,holidayData:parseHolidayData(d.holidayData)};
}
export function academicPreview(storage:Pick<Storage,"getItem">):InstitutionEvent[]{
 const data=readSchedule(storage.getItem(scheduleStorageKey),academicScheduleSeed);
 return data.events.map(e=>({id:"draft:"+e.id,title:e.text,kind:e.category==="holiday"||e.category==="event"?e.category:"other",start:e.start,end:e.end,revision:0,academicCategory:e.category,source:"draft"}));
}

export type CalendarScope = { projectId: string; userId: string };
type Active = () => boolean;

export { mergeInstitutionEvents } from "./calendar-projection";

async function verifyCalendarActor(client: SupabaseClient, scope: CalendarScope, active: Active) {
  if (active()) {
    const { data, error } = await client.auth.getUser();
    if (!error && data.user?.id === scope.userId && active()) return;
  }
  throw new Error("계정 또는 기관이 변경되었습니다. 다시 로그인해 주세요.");
}

// This is the same staff-scoped projection in every calendar. Never fetch full HR/leave records here.
export async function readCalendar(client: SupabaseClient, scope: CalendarScope, active: Active, start: string, end: string) {
  if (!opsDate(start) || !opsDate(end) || end < start || Date.parse(end) - Date.parse(start) > 370 * 86400000)
    throw new Error("일정을 조회할 기간을 확인해 주세요.");
  await verifyCalendarActor(client, scope, active);
  const result = await client.rpc("portal_institution_calendar_read_v1", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_from: start, p_to: end,
  });
  if (result.error) throw new Error("기관 일정과 복무 정보를 불러오지 못했습니다. 권한과 연결을 확인해 주세요.");
  await verifyCalendarActor(client, scope, active);
  const parsed = parseInstitutionEvents(result.data, scope.projectId, scope.userId);
  return { ...parsed, events: parsed.events.filter(e => e.start <= end && e.end >= start) };
}

export async function saveCalendarEvent(client: SupabaseClient, scope: CalendarScope, active: Active, event: InstitutionEvent) {
  if (event.source !== "academic" || event.kind === "leave" || event.kind === "trip" ||
    !Object.hasOwn(institutionKinds, event.kind) || !event.title.trim() || event.title.trim().length > 160 ||
    !opsDate(event.start) || !opsDate(event.end) || event.start > event.end || Date.parse(event.end) - Date.parse(event.start) > 366 * 86400000)
    throw new Error("학사일정의 이름과 구분, 기간을 확인해 주세요.");
  await verifyCalendarActor(client, scope, active);
  const r = await client.rpc("portal_institution_calendar_save_v1", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_id: event.id, p_expected_revision: event.revision,
    p_event: { title: event.title.trim(), kind: event.kind, start: event.start, end: event.end },
  });
  if (r.error) throw new Error(r.error.code === "40001" ? "다른 담당자가 먼저 수정했습니다. 최신 일정을 다시 열어 주세요." :
    r.error.code === "42501" ? "기관 일정을 저장할 권한이 없습니다." : "저장 결과를 확인하지 못했습니다. 목록을 새로고침해 확인하세요.");
  await verifyCalendarActor(client, scope, active);
  if (r.data?.id !== event.id || r.data?.revision !== event.revision + 1)
    throw new Error("저장 응답을 확인하지 못했습니다. 목록에서 확인하세요.");
  signalCalendarChange();
}

export async function saveHolidayCorrection(client: SupabaseClient, scope: CalendarScope, active: Active, change: HolidayChange) {
  await verifyCalendarActor(client, scope, active);
  const result = await client.rpc("portal_institution_calendar_holiday_save_v1", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_date: change.date,
    p_action: change.action, p_title: change.title, p_expected_revision: change.revision,
  });
  if (result.error) {
    const code = result.error.code;
    throw new Error(code === "40001" ? "다른 관리자가 먼저 정정했습니다. 입력 내용을 확인하고 ‘입력 취소’ 후 최신 일정을 다시 확인하세요."
      : code === "42501" ? "공휴일을 정정할 권한이 없습니다."
      : code === "22023" ? "날짜와 공휴일 이름을 확인하세요. 이름은 80자 이내로 입력하세요."
      : "정정 결과를 확인할 수 없습니다. 입력한 내용은 유지됩니다.");
  }
  await verifyCalendarActor(client, scope, active);
  const row = result.data;
  if (row?.revision !== change.revision + 1 || row.date !== change.date || row.title !== change.title || row.active !== (change.action !== "reset"))
    throw new Error("저장 응답이 일치하지 않습니다. 최신 일정을 확인하세요.");
  signalCalendarChange();
}

function signalCalendarChange() {
  // A cross-window signal, never a copy of calendar data. Readers recheck their own session and project.
  try {
    const channel = new BroadcastChannel("hwasun-institution-calendar");
    channel.postMessage("refresh");
    channel.close();
  } catch { /* Focus refresh is available where channels are disabled. */ }
}

export function watchCalendarRefresh(refresh: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === scheduleStorageKey) refresh();
  };
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel("hwasun-institution-calendar");
    channel.onmessage = e => { if (e.data === "refresh") refresh(); };
  } catch { /* optional */ }
  window.addEventListener("focus", refresh);
  window.addEventListener("storage", onStorage);
  return () => {
    channel?.close();
    window.removeEventListener("focus", refresh);
    window.removeEventListener("storage", onStorage);
  };
}
