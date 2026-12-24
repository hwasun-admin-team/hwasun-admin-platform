import {useCallback,useEffect,useMemo,useState} from "react";
import { calendarItem } from "./calendar-projection";
import { calendarEntryHint, institutionHolidays, type HolidayData } from "./shared-duty-business-days";
import type {SupabaseClient} from "@supabase/supabase-js";
import { scheduleCategories } from "./academic-schedule";
import { academicPreview, institutionKinds, mergeInstitutionEvents, readCalendar, saveCalendarEvent, watchCalendarRefresh,
  type CalendarScope, type InstitutionEvent } from "./institution-calendar-data";
export { academicPreview, institutionKinds, parseInstitutionEvents, type InstitutionEvent } from "./institution-calendar-data";
import {CalendarDrawerShell} from "./shared-duty-calendar-drawer-shell";
import "./institution-calendar.css";
import "./calendar-sources.css";

export const academicCalendarBadges = {
  event: { label: "행사", fill: "#d9c4f8" },
  class: { label: "수업", fill: "#b4e2ce" },
  meal: { label: "식사", fill: "#ffc599" },
};
export const serviceCalendarBadges = {
  leave: { label: institutionKinds.leave, fill: "#f2eafa" },
  trip: { label: institutionKinds.trip, fill: "#e4f2f8" },
};

export function institutionCalendarBadge(event: Pick<InstitutionEvent, "source" | "kind" | "title" | "academicCategory">) {
  const { source, kind, title, academicCategory } = event;
  if (source === "service" && (kind === "leave" || kind === "trip")) return serviceCalendarBadges[kind];
  if (source === "draft" && kind === "holiday") return { label: "초안", fill: "#fff6df" };
  const useTitle = source === "draft" || kind === "other";
  if (source !== "service" && kind !== "holiday") {
    if (kind === "mealStart" || kind === "mealEnd" || (useTitle && /급\s*식|급\s*간\s*식|간\s*식|식\s*사/.test(title))) {
      return academicCalendarBadges.meal;
    }
    if (kind === "classStart" || kind === "classEnd" || kind === "vacation" || (useTitle && /수\s*업|강\s*의|방\s*학|개\s*강|종\s*강|개\s*학(?!\s*식)/.test(title))) {
      return academicCalendarBadges.class;
    }
    if (kind === "event" || kind === "committee" || kind === "meeting" || (useTitle && /행\s*사|장애인\s*의\s*날|스승\s*의\s*날|소방\s*안전\s*교육|체력\s*측정|간\s*담\s*회|위\s*원\s*회/.test(title))) {
      return academicCalendarBadges.event;
    }
  }
  return academicCategory ? scheduleCategories[academicCategory] : { label: institutionKinds[kind], fill: undefined };
}

type Scope = CalendarScope;
export function useInstitutionCalendar(client: SupabaseClient, scope: Scope, active: () => boolean, enabled: boolean, _today: string) {
  const key = scope.projectId + ":" + scope.userId;
  const [period, setPeriod] = useState({start: "", end: ""});
  const [version, setVersion] = useState(0);
  const [preview, setPreview] = useState(true);
  const [kinds, setKinds] = useState({academic:true, service:true});
  const [state, setState] = useState<{key:string;loading:boolean;error:string;events:InstitutionEvent[];canManage:boolean;holidayData?:HolidayData}>();
  const [drafts, setDrafts] = useState<InstitutionEvent[]>([]);
  const [draftError, setDraftError] = useState("");
  const onPeriodChange = useCallback((start:string,end:string) => setPeriod(p => p.start===start && p.end===end ? p : {start,end}),[]);
  const refresh = useCallback(() => setVersion(v => v + 1), []);
  useEffect(() => { if (enabled) return watchCalendarRefresh(refresh); }, [enabled,refresh]);
  useEffect(() => {
    if (!enabled) return;
    try { setDrafts(academicPreview(window.localStorage)); setDraftError(""); }
    catch { setDrafts([]); setDraftError("현재 학사 초안을 읽지 못했습니다. 학사일정 화면에서 확인하세요."); }
  }, [enabled,version,key]);
  const requestKey = key + ":" + period.start + ":" + period.end;
  useEffect(() => {
    if (!enabled || !period.start || !period.end) { setState(undefined); return; }
    let live = true;
    const initial = {key:requestKey,loading:true,error:"",events:[],canManage:false};
    setState(previous => previous?.key === requestKey ? {...previous, loading:true, error:""} : initial);
    const current = () => live && active();
    void readCalendar(client, {userId:scope.userId, projectId:scope.projectId}, current, period.start, period.end)
      .then(result => { if (current()) setState({...initial,loading:false,...result}); })
      .catch(error => { if (current()) setState({...initial,loading:false,error:error instanceof Error ? error.message : "기관 일정 조회 실패"}); });
    return () => { live = false; };
  }, [client,requestKey,enabled,period.start,period.end,version,active,scope.projectId,scope.userId]);
  const current = enabled && state?.key === requestKey ? state : null;
  // Use the existing staff-scoped read even when the academic overlay is off.
  const holidayData = current?.holidayData;
  const holidays = useMemo(() => current && !current.error
    ? institutionHolidays(current.events, period.start, period.end, holidayData) : undefined,
    [current?.events, current?.error, period.start, period.end, holidayData]);
  const leaves = useMemo(() => current?.events.filter(event => event.source === "service" && event.kind === "leave").map(calendarItem) ?? [], [current?.events]);
  const events = useMemo(() => !enabled ? [] : mergeInstitutionEvents(
    current?.events.filter(e => e.source === "service" ? kinds.service : kinds.academic) ?? [],
    preview && kinds.academic ? drafts : [], period, holidayData,
  ), [enabled, current?.events, kinds, preview, drafts, period, holidayData]);
  return {events, leaves, holidays, holidayData, onPeriodChange, canManage:!!current?.canManage, loading:!!current?.loading, error:current?.error ?? "",
    draftError, preview, setPreview, kinds, setKinds, refresh};
}
export function InstitutionCalendarControls({calendar,onCreate,allDuties}:{allDuties?:boolean;calendar:ReturnType<typeof useInstitutionCalendar>;onCreate:()=>void}){
 return <section className="institution-calendar-controls" aria-label="전체 일정 표시"><div>
  <label><input type="checkbox" checked={calendar.kinds.academic} onChange={e=>calendar.setKinds(k=>({...k,academic:e.target.checked}))}/>학사·기관 일정</label>
  <label><input type="checkbox" checked={calendar.kinds.service} onChange={e=>calendar.setKinds(k=>({...k,service:e.target.checked}))}/>복무·출장</label>
  <label><input type="checkbox" checked={calendar.preview} onChange={e=>calendar.setPreview(e.target.checked)}/>현재 학사 초안 함께 보기</label>
  <button type="button" onClick={calendar.refresh}>일정 새로고침</button>
  {calendar.canManage&&<button type="button" onClick={onCreate}>기관 확정 일정 등록</button>}
 </div><p>{allDuties ? "전체 업무" : "공유받은 업무"}에 학사일정과 직원 복무 일정을 함께 표시합니다. 공휴일은 모든 보기에서 표시됩니다.</p>
 {calendar.canManage && <p>전국 공휴일은 ‘학사일정 → 공휴일 관리’에서 정정하고, 교육원 휴무는 ‘기관 확정 일정 등록’에서 공휴일로 지정하세요.</p>}
 {calendar.loading&&<p role="status">기관 일정을 불러오는 중입니다.</p>}{(calendar.error||calendar.draftError)&&<p role="status">{calendar.error||calendar.draftError}</p>}</section>;
}
export function InstitutionEventDialog({event,client,scope,active,canManage,holidayData,onClose,onSaved,onPendingChange}:{event:InstitutionEvent;client:SupabaseClient;scope:Scope;active:()=>boolean;canManage:boolean;holidayData?:HolidayData;onClose:()=>void;onSaved:()=>void;onPendingChange?:(pending:boolean)=>void}){
 const [draft,setDraft]=useState(event),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const editable=canManage && event.source==="academic";
 const dirty=editable&&JSON.stringify(draft)!==JSON.stringify(event);
 const hint=editable && calendarEntryHint(draft.start, draft.end, draft.title, draft.kind==="holiday", true, holidayData);
 useEffect(()=>{onPendingChange?.(dirty||busy);return()=>onPendingChange?.(false);},[dirty,busy,onPendingChange]);
 const save=async()=>{if(busy||!active())return;setBusy(true);setError("");try{
  if (!editable) return;
  await saveCalendarEvent(client,scope,active,draft);
  if (active()) { onSaved(); onClose(); }
 }catch(e){if(active())setError(e instanceof Error?e.message:"저장 실패");}finally{setBusy(false);}};
 return <CalendarDrawerShell blocked={busy} draft={{dirty,busy,label:"기관 일정",discard:()=>setDraft(event)}} title={event.revision===0&&event.source==="academic"?"기관 확정 일정 등록":event.title} onClose={()=>{if(!busy)onClose();}}><form onSubmit={e=>{e.preventDefault();void save();}}>
 <p>{event.source==="draft"?"학사 초안 · 현재 브라우저 자료":event.source==="service"?"복무 원장 최소 표시 · 상세는 기존 권한 화면에서 확인":"기관 공통 확정 일정"}</p>
 <fieldset disabled={busy||!editable}><label>일정명<input required maxLength={160} value={draft.title} onChange={e=>setDraft(d=>({...d,title:e.target.value}))}/></label>
 <label>구분<select value={draft.kind} onChange={e=>setDraft(d=>({...d,kind:e.target.value as InstitutionEvent["kind"]}))}>{Object.entries(institutionKinds).filter(([k])=>k!=="leave"&&k!=="trip"||!editable).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 {hint && <p aria-live="polite">{hint}</p>}
 <label>시작일<input required type="date" value={draft.start} onChange={e=>{
   const start = e.target.value;
   setDraft(d=>({...d, start, end: d.kind==="holiday" && (d.start===d.end || d.end<start) ? start : d.end}));
 }}/></label><label>종료일<input required type="date" min={draft.start} value={draft.end} onChange={e=>setDraft(d=>({...d,end:e.target.value}))}/></label></fieldset>
 {error&&<p role="alert">{error}</p>}{editable&&<button type="submit" disabled={busy}>{busy?"저장 중":"확정 일정 저장"}</button>}<button type="button" disabled={busy} onClick={onClose}>닫기</button></form></CalendarDrawerShell>;
}
