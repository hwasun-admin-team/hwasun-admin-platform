import type { SupabaseClient } from "@supabase/supabase-js";
import type { SharedDutyScope } from "./shared-staff-duty-api";
import { opsDate, opsUUID } from "./operations-model";
import { seoulToday } from "./directory-presentation";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";
import { notifyCalendarSaved } from "./shared-duty-calendar-changes";

export type MaterialGap = {
  caseId:string; caseTitle:string; stepKey:string; stepTitle:string; dotKey:string; dotTitle:string;
  hint:string; dueOn:string|null; done:boolean;
  planId:string|null; occurrenceOn:string|null; perDay:boolean; canUpload:boolean;
  role:"owner"|"delegate"|"monitor"; assigneeName:string; ownerName:string;
};
export const gapKey=(r:MaterialGap)=>JSON.stringify([r.caseId,r.stepKey,r.dotKey,r.planId,r.occurrenceOn,r.role]);
export function gapTiming(row:MaterialGap, today:string) {
  const days=row.dueOn ? (Date.parse(row.dueOn)-Date.parse(today))/86400000 : Infinity;
  if (row.done) return {priority:0,label:"완료 후 미등록"};
  if (days<0) return {priority:1,label:"마감 지남"};
  if (days===0) return {priority:2,label:"오늘 마감"};
  if (days===1) return {priority:3,label:"내일 마감"};
  return {priority:4,label:row.dueOn?"등록 예정":"마감 미정"};
}
export function materialNeedsAlert(row:MaterialGap,today:string) {
  // Only escalate to the requester after completion or a missed deadline.
  const priority=gapTiming(row,today).priority;
  if (!row.canUpload) return priority<=1;
  // A daily checklist should not ask for tomorrow's document every morning.
  return priority<=2 || (priority===3 && (!row.perDay || !!row.occurrenceOn && row.occurrenceOn<=today));
}

export function pendingRows(data:unknown,today:string) {
  const items=(data as {items?:unknown})?.items;
  if (!Array.isArray(items)) throw new Error("자료 목록을 확인해 주세요.");
  const result=new Map<string,MaterialGap>();
  for(const row of items) {
    if (!row || !opsUUID(row.caseId) || typeof row.done!=="boolean" ||
        ![row.caseTitle,row.stepKey,row.stepTitle,row.dotKey,row.dotTitle].every(v=>typeof v==="string"&&v.trim()) ||
        typeof row.hint!=="string" || (row.dueOn!==null&&!opsDate(row.dueOn))) throw new Error("자료 항목을 확인해 주세요.");
    // v1 originally had owner-only items. Never infer edit rights for a partial
    // plan projection or an unknown role.
    const item:MaterialGap=row.role===undefined && row.planId===undefined && row.canUpload===undefined &&
      row.occurrenceOn===undefined && row.perDay===undefined
      ? {...row,role:"owner",canUpload:true,planId:null,occurrenceOn:null,perDay:false,assigneeName:"",ownerName:""} : row;
    if (!["owner","delegate","monitor"].includes(item.role) || item.canUpload!==(item.role!=="monitor") ||
        typeof item.perDay!=="boolean" || typeof item.assigneeName!=="string" || typeof item.ownerName!=="string" ||
        (item.planId!==null&&!opsUUID(item.planId)) || (item.role!=="owner"&&!item.planId) ||
        (item.perDay ? !item.planId||!item.occurrenceOn||!opsDate(item.occurrenceOn) : item.occurrenceOn!==null))
      throw new Error("자료 담당자와 날짜를 확인해 주세요.");
    result.set(gapKey(item),item);
  }
  return [...result.values()].sort((a,b)=> gapTiming(a,today).priority-gapTiming(b,today).priority ||
    (a.dueOn??"z").localeCompare(b.dueOn??"z") || a.caseTitle.localeCompare(b.caseTitle,"ko"));
}

type Snapshot={scope:string; rows:MaterialGap[]; today:string; failed:boolean};
const empty:Snapshot={scope:"",rows:[],today:"",failed:false};
let state=empty;
const subscribers=new Set<()=>void>();
export const materialSnapshot=()=>state;
export const watchMaterials=(fn:()=>void)=>{subscribers.add(fn);return ()=>{subscribers.delete(fn);};};
export function materialAlertCount(){
  return state.rows.filter(row=>materialNeedsAlert(row,state.today)).length;
}
export const materialChange="hwasun:material-status-changed";
export const materialUploaded="hwasun:pending-material-uploaded";
let bound:{refresh:()=>Promise<void>;upload:(row:MaterialGap,file:File,id:string)=>Promise<void>}|undefined;
export const retryMaterials=()=>bound?.refresh();
export async function registerMaterial(scope:string,row:MaterialGap,file:File,id:string) {
  if (!bound || scope!==state.scope) throw new Error("계정을 다시 확인해 주세요.");
  return bound.upload(row,file,id);
}

// Calendar, Today and the notification bell share one scoped read. Never
// cache titles, file contents or lists in browser storage.
export function bindPendingMaterials(client:SupabaseClient,scope:SharedDutyScope,active:()=>boolean,onChange:()=>void) {
  const identity=scope.projectId+":"+scope.userId;
  let stopped=false, last=0, version=0, timer:number|undefined;
  const valid=()=>!stopped&&active();
  function publish(next:Snapshot) {
    state=next;
    subscribers.forEach(fn=>fn());
    if (valid()) onChange();
  }
  const read=async()=>{
    if (!valid()) throw new Error("접근 권한을 다시 확인해 주세요.");
    const {data,error}=await client.rpc("portal_staff_pending_materials_v1",{
      p_project_id:scope.projectId,p_expected_actor_id:scope.userId,
    });
    if (error || !valid()) throw new Error("자료 목록을 불러오지 못했습니다.");
    const today=seoulToday();
    return {scope:identity,rows:pendingRows(data,today),today,failed:false};
  };
  async function refresh() {
    if (!valid()) return;
    const ticket=++version;
    last=Date.now();
    try {
      const next=await read();
      if (ticket===version&&valid()) publish(next);
    } catch {
      if (ticket===version&&valid()) publish({scope:identity,rows:[],today:seoulToday(),failed:true});
    }
  }
  function schedule() {
    window.clearTimeout(timer);
    timer=window.setTimeout(()=>void refresh(),250);
  }
  function storage(e:StorageEvent) {
    if (e.key==="hwasun:calendar-changed:"+identity) schedule();
  }
  async function upload(row:MaterialGap,file:File,id:string) {
    // A second tab may have registered the evidence or removed the marker
    // while the native file picker was open. Revalidate before writing.
    const check=await read();
    if (!row.canUpload || !check.rows.some(item=>item.canUpload && gapKey(item)===gapKey(row))) {
      void refresh();
      throw new Error("등록 대상이 바뀌었습니다. 목록을 다시 확인해 주세요.");
    }
    const {createStaffWorkflowFilesApi}=await import("./staff-workflow-files-api");
    await createStaffWorkflowFilesApi(client,scope,valid).upload(row.caseId,"material",file,id,row.stepKey,row.dotKey,null,row.planId);
    if (!valid()) return;
    ++version;
    publish({...state,rows:state.rows.filter(item=>gapKey(item)!==gapKey(row))});
    notifyCalendarSaved(scope);
    window.dispatchEvent(new Event(materialUploaded));
    if (row.planId) window.dispatchEvent(new Event(dotAssignmentChanged));
    schedule();
  }
  bound={refresh,upload};
  window.addEventListener(materialChange,schedule);
  window.addEventListener(dotAssignmentChanged,schedule);
  window.addEventListener("storage",storage);
  return {
    poll(){
      if (!last || Date.now()-last>=59000 || (state.today&&state.today!==seoulToday())) void refresh();
    },
    dispose(){
      stopped=true;
      window.clearTimeout(timer);
      window.removeEventListener(materialChange,schedule);
      window.removeEventListener(dotAssignmentChanged,schedule);
      window.removeEventListener("storage",storage);
      if (bound?.refresh===refresh) {bound=undefined;publish(empty);}
    },
  };
}
