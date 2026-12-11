import {useCallback,useEffect,useState} from "react";
import type {SupabaseClient} from "@supabase/supabase-js";
import {opsDate} from "./operations-model";
import {academicScheduleSeed} from "./academic-schedule-seed";
import {scheduleCategories,scheduleStorageKey,validateSchedule,type ScheduleCategory} from "./academic-schedule";
import {CalendarDrawerShell} from "./shared-duty-calendar-drawer-shell";
import "./institution-calendar.css";

export const institutionKinds={classStart:"수업 시작",classEnd:"수업 종료",mealStart:"급간식 시작",mealEnd:"급간식 종료",event:"행사",monitoring:"모니터링",satisfaction:"만족도 조사",holiday:"공휴일",vacation:"방학",committee:"운영위원회",meeting:"간담회",other:"기타 일정",leave:"복무",trip:"출장"};
export type InstitutionEvent={id:string;title:string;kind:keyof typeof institutionKinds;start:string;end:string;revision:number;academicCategory?:ScheduleCategory;source:"academic"|"service"|"draft"};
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

export function parseInstitutionEvents(data:unknown,projectId:string,userId:string):{canManage:boolean;events:InstitutionEvent[]} {
 const d=data as {projectId?:string;actorId?:string;canManage?:boolean;events?:InstitutionEvent[]};
 if(!d || d.projectId!==projectId || d.actorId!==userId || typeof d.canManage!=="boolean" || !Array.isArray(d.events) || d.events.length>10000)throw Error("전체 일정 응답의 기관·계정을 확인하지 못했습니다.");
 const events=d.events.map(e=>{
  if(!e || typeof e.id!=="string" || typeof e.title!=="string" || e.title.length>1000 || !Object.hasOwn(institutionKinds,e.kind) || !opsDate(e.start) || !opsDate(e.end) || e.start>e.end || !Number.isInteger(e.revision) || !["academic","service"].includes(e.source))throw Error("전체 일정 형식을 확인하지 못했습니다.");
  return {id:e.id,title:e.title,kind:e.kind,start:e.start,end:e.end,revision:e.revision,source:e.source};
 });
 return {canManage:d.canManage,events};
}
export function academicPreview(storage:Pick<Storage,"getItem">):InstitutionEvent[]{
 const raw=storage.getItem(scheduleStorageKey),data=raw===null?academicScheduleSeed:validateSchedule(JSON.parse(raw));
 return data.events.map(e=>({id:"draft:"+e.id,title:e.text,kind:e.category==="holiday"||e.category==="event"?e.category:"other",start:e.start,end:e.end,revision:0,academicCategory:e.category,source:"draft"}));
}
type Scope={projectId:string;userId:string};
export function useInstitutionCalendar(client:SupabaseClient,scope:Scope,active:()=>boolean,enabled:boolean,today:string){
 const key=scope.projectId+":"+scope.userId;
 const [period,setPeriod]=useState({start:today.slice(0,7)+"-01",end:today});
 const [version,setVersion]=useState(0),[preview,setPreview]=useState(true),[kinds,setKinds]=useState({academic:true,service:true});
 const [state,setState]=useState<{key:string;loading:boolean;error:string;events:InstitutionEvent[];canManage:boolean}>({key,loading:false,error:"",events:[],canManage:false});
 const [drafts,setDrafts]=useState<InstitutionEvent[]>([]),[draftError,setDraftError]=useState("");
 const onPeriodChange=useCallback((start:string,end:string)=>setPeriod(p=>p.start===start&&p.end===end?p:{start,end}),[]);
 useEffect(()=>{if(!enabled)return;const read=()=>{try{setDrafts(academicPreview(window.localStorage));setDraftError("");}catch{setDrafts([]);setDraftError("현재 학사 초안을 읽지 못했습니다. 학사일정 화면의 저장 상태를 확인하세요.");}};read();window.addEventListener("storage",read);return()=>window.removeEventListener("storage",read);},[enabled,version,key]);
 useEffect(()=>{if(!enabled)return;let live=true;setState({key,loading:true,error:"",events:[],canManage:false});
 void (async()=>{try{
  const before=await client.auth.getUser();if(before.data.user?.id!==scope.userId || before.error || !active())throw Error("로그인 상태를 확인하세요.");
  const r=await client.rpc("portal_institution_calendar_read_v1",{p_project_id:scope.projectId,p_expected_actor_id:scope.userId,p_from:period.start,p_to:period.end});
  if(r.error)throw Error(["PGRST202","42883"].includes(r.error.code)?"확정 일정·복무 일정 서버 적용 대기입니다. 학사 초안만 별도로 볼 수 있습니다.":"확정 일정·복무 일정을 불러오지 못했습니다. 권한과 연결을 확인하세요.");
  const after=await client.auth.getUser();if(after.error || after.data.user?.id!==scope.userId || !active())return;
  const parsed=parseInstitutionEvents(r.data,scope.projectId,scope.userId);if(live)setState({key,loading:false,error:"",...parsed});
 }catch(e){if(live&&active())setState({key,loading:false,error:e instanceof Error?e.message:"일정 조회 실패",events:[],canManage:false});}})();return()=>{live=false;};},[client,key,enabled,period.start,period.end,version,active,scope.projectId,scope.userId]);
 const current=state.key===key?state:null;
 const events=enabled?[...(current?.events??[]).filter(e=>e.source==="service"?kinds.service:kinds.academic),...(preview&&kinds.academic?drafts:[])]:[];
 return {events,onPeriodChange,canManage:!!current?.canManage,loading:!!current?.loading,error:current?.error??"",draftError,preview,setPreview,kinds,setKinds,refresh:()=>setVersion(v=>v+1)};
}
export function InstitutionCalendarControls({calendar,onCreate}:{calendar:ReturnType<typeof useInstitutionCalendar>;onCreate:()=>void}){
 return <section className="institution-calendar-controls" aria-label="전체 일정 표시"><div>
  <label><input type="checkbox" checked={calendar.kinds.academic} onChange={e=>calendar.setKinds(k=>({...k,academic:e.target.checked}))}/>학사·기관 일정</label>
  <label><input type="checkbox" checked={calendar.kinds.service} onChange={e=>calendar.setKinds(k=>({...k,service:e.target.checked}))}/>복무·출장</label>
  <label><input type="checkbox" checked={calendar.preview} onChange={e=>calendar.setPreview(e.target.checked)}/>현재 학사 초안 함께 보기</label>
  <button type="button" onClick={calendar.refresh}>일정 새로고침</button>
  {calendar.canManage&&<button type="button" onClick={onCreate}>기관 확정 일정 등록</button>}
 </div><p>기존 열람 범위의 공유 업무와 기관 일정을 함께 표시합니다. 복무는 성명·종류·기간만 표시합니다. 학사 초안은 현재 브라우저 자료이며 기관 확정 일정과 별개입니다.</p>
 {calendar.loading&&<p role="status">기관 일정을 불러오는 중입니다.</p>}{(calendar.error||calendar.draftError)&&<p role="status">{calendar.error||calendar.draftError}</p>}</section>;
}
export function InstitutionEventDialog({event,client,scope,active,canManage,onClose,onSaved,onPendingChange}:{event:InstitutionEvent;client:SupabaseClient;scope:Scope;active:()=>boolean;canManage:boolean;onClose:()=>void;onSaved:()=>void;onPendingChange?:(pending:boolean)=>void}){
 const [draft,setDraft]=useState(event),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const editable=canManage && event.source==="academic";
 const dirty=editable&&JSON.stringify(draft)!==JSON.stringify(event);
 useEffect(()=>{onPendingChange?.(dirty||busy);return()=>onPendingChange?.(false);},[dirty,busy,onPendingChange]);
 const save=async()=>{if(busy||!active())return;setBusy(true);setError("");try{
  const before=await client.auth.getUser();if(before.error||before.data.user?.id!==scope.userId)throw Error("계정이 변경되었습니다.");
  const r=await client.rpc("portal_institution_calendar_save_v1",{p_project_id:scope.projectId,p_expected_actor_id:scope.userId,p_id:event.id,p_expected_revision:event.revision,p_event:{title:draft.title,kind:draft.kind,start:draft.start,end:draft.end}});
  if(!active())return;if(r.error)throw Error(r.error.code==="40001"?"다른 담당자가 먼저 수정했습니다. 최신 일정을 다시 열어 주세요.":"저장 결과를 확인하지 못했습니다. 목록을 새로고침해 대조하세요.");
  const after=await client.auth.getUser();if(after.error||after.data.user?.id!==scope.userId||!active())return;
  if(r.data?.id!==event.id||r.data?.revision!==event.revision+1)throw Error("저장 응답을 확인하지 못했습니다. 목록에서 확인하세요.");onSaved();onClose();
 }catch(e){if(active())setError(e instanceof Error?e.message:"저장 실패");}finally{setBusy(false);}};
 return <CalendarDrawerShell blocked={busy} draft={{dirty,busy,label:"기관 일정",discard:()=>setDraft(event)}} title={event.revision===0&&event.source==="academic"?"기관 확정 일정 등록":event.title} onClose={()=>{if(!busy)onClose();}}><form onSubmit={e=>{e.preventDefault();void save();}}>
 <p>{event.source==="draft"?"학사 초안 · 현재 브라우저 자료":event.source==="service"?"복무 원장 최소 표시 · 상세는 기존 권한 화면에서 확인":"기관 공통 확정 일정"}</p>
 <fieldset disabled={busy||!editable}><label>일정명<input required maxLength={160} value={draft.title} onChange={e=>setDraft(d=>({...d,title:e.target.value}))}/></label>
 <label>구분<select value={draft.kind} onChange={e=>setDraft(d=>({...d,kind:e.target.value as InstitutionEvent["kind"]}))}>{Object.entries(institutionKinds).filter(([k])=>k!=="leave"&&k!=="trip"||!editable).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label>시작일<input required type="date" value={draft.start} onChange={e=>setDraft(d=>({...d,start:e.target.value}))}/></label><label>종료일<input required type="date" min={draft.start} value={draft.end} onChange={e=>setDraft(d=>({...d,end:e.target.value}))}/></label></fieldset>
 {error&&<p role="alert">{error}</p>}{editable&&<button type="submit" disabled={busy}>{busy?"저장 중":"확정 일정 저장"}</button>}<button type="button" disabled={busy} onClick={onClose}>닫기</button></form></CalendarDrawerShell>;
}
