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
  status?:"review"|"correction"|"approved"; reason?:string; canReview?:boolean;
  fileId?:string; filePlanId?:string; fileName?:string; reviewerName?:string;
  submittedAt?:string; reviewedAt?:string|null;
  deadlineOn?:string; followUp?:"initial"|"due"|"soon"|"overdue"|"late"; escalated?:boolean;
  remindAt?:string|null; returnDates?:readonly string[];
  role:"owner"|"delegate"|"monitor"; assigneeName:string; ownerName:string;
};
export const gapKey=(r:MaterialGap)=>JSON.stringify([r.caseId,r.stepKey,r.dotKey,r.planId,r.occurrenceOn,r.role,r.status,r.fileId]);
export function gapTiming(row:MaterialGap, today:string) {
  const days=row.dueOn ? (Date.parse(row.dueOn)-Date.parse(today))/86400000 : Infinity;
  if (row.done) return {priority:0,label:"완료 후 미등록"};
  if (days<0) return {priority:1,label:"마감 지남"};
  if (days===0) return {priority:2,label:"오늘 마감"};
  if (days===1) return {priority:3,label:"내일 마감"};
  return {priority:4,label:row.dueOn?"등록 예정":"마감 미정"};
}
export function materialNeedsAlert(row:MaterialGap,today:string) {
  if(row.status) return row.status==="review" ? !!row.canReview : row.status==="correction" && (row.canUpload || !!row.escalated);
  // Only escalate to the requester after completion or a missed deadline.
  const priority=gapTiming(row,today).priority;
  if (!row.canUpload) return priority<=1;
  // A daily checklist should not ask for tomorrow's document every morning.
  return priority<=2 || (priority===3 && (!row.perDay || !!row.occurrenceOn && row.occurrenceOn<=today));
}

export function pendingRows(data:unknown,today:string) {
  const items=(data as {items?:unknown})?.items;
  if (!Array.isArray(items)) throw new Error("자료 목록을 확인해 주세요.");
  const reviews=(data as {reviews?:unknown}).reviews ?? [];
  if(!Array.isArray(reviews)) throw new Error("자료 검토 목록을 확인해 주세요.");
  const dates=(data as {returnDates?:unknown}).returnDates;
  if (dates!==undefined && (!Array.isArray(dates) || dates.some((d,i)=>!opsDate(d) || (i>0 && d<=dates[i-1]))))
    throw new Error("재등록 기한을 확인해 주세요.");
  const result=new Map<string,MaterialGap>();
  for(const [index,row] of [...items,...reviews].entries()) {
    if (!row || !opsUUID(row.caseId) || typeof row.done!=="boolean" ||
        ![row.caseTitle,row.stepKey,row.stepTitle,row.dotKey,row.dotTitle].every(v=>typeof v==="string"&&v.trim()) ||
        typeof row.hint!=="string" || (row.dueOn!==null&&!opsDate(row.dueOn))) throw new Error("자료 항목을 확인해 주세요.");
    // v1 originally had owner-only items. Never infer edit rights for a partial
    // plan projection or an unknown role.
    let item:MaterialGap=row.role===undefined && row.planId===undefined && row.canUpload===undefined &&
      row.occurrenceOn===undefined && row.perDay===undefined
      ? {...row,role:"owner",canUpload:true,planId:null,occurrenceOn:null,perDay:false,assigneeName:"",ownerName:""} : row;
    if (index>=items.length) {
      if(!item.status || !["review","correction","approved"].includes(item.status) ||
        !["delegate","monitor"].includes(item.role) || !opsUUID(item.fileId) ||
        (item.filePlanId!==undefined&&!opsUUID(item.filePlanId)) || !item.fileName || typeof item.fileName!=="string" ||
        !item.submittedAt || !Number.isFinite(Date.parse(item.submittedAt)) ||
        (item.status==="review" ? item.reviewedAt!==null : !item.reviewedAt || !Number.isFinite(Date.parse(item.reviewedAt))) ||
        typeof item.reason!=="string" || typeof item.reviewerName!=="string" ||
        (item.status==="correction" && !item.reason.trim()) ||
        item.canReview!==(item.role==="monitor"&&item.status==="review") ||
        item.canUpload!==(item.role==="delegate"&&item.status==="correction"))
        throw new Error("자료 검토 상태를 확인해 주세요.");
      if (item.deadlineOn!==undefined && (!opsDate(item.deadlineOn) || item.status==="approved" ||
          !["initial","due","soon","overdue","late"].includes(item.followUp??"") ||
          (item.remindAt!=null && !Number.isFinite(Date.parse(item.remindAt))))) throw new Error("자료 기한을 확인해 주세요.");
      // A delayed resubmission is informational for the requester. It never
      // transfers ownership or grants an upload / decision capability.
      const escalated=item.role==="monitor" && item.status==="correction" && item.followUp==="late" && item.escalated===true;
      item={...item,escalated,returnDates:item.canReview && Array.isArray(dates) ? dates : undefined};
    } else if (item.status!==undefined || item.canUpload!==(item.role!=="monitor")) throw new Error("등록 상태를 확인해 주세요.");
    if (!["owner","delegate","monitor"].includes(item.role) ||
        typeof item.perDay!=="boolean" || typeof item.assigneeName!=="string" || typeof item.ownerName!=="string" ||
        (item.planId!==null&&!opsUUID(item.planId)) || (item.role!=="owner"&&!item.planId) ||
        (item.perDay ? !item.planId||!item.occurrenceOn||!opsDate(item.occurrenceOn) : item.occurrenceOn!==null))
      throw new Error("자료 담당자와 날짜를 확인해 주세요.");
    result.set(gapKey(item),item);
  }
  return [...result.values()].sort((a,b)=> {
    if(a.status && b.status) return Number(materialNeedsAlert(b,today))-Number(materialNeedsAlert(a,today)) ||
      Number(!!a.escalated)-Number(!!b.escalated) ||
      (materialNeedsAlert(a,today) ? (a.deadlineOn??"z").localeCompare(b.deadlineOn??"z") : 0) ||
      Date.parse(b.reviewedAt||b.submittedAt!)-Date.parse(a.reviewedAt||a.submittedAt!);
    if(a.status || b.status) return a.status ? 1 : -1;
    return gapTiming(a,today).priority-gapTiming(b,today).priority ||
    (a.dueOn??"z").localeCompare(b.dueOn??"z") || a.caseTitle.localeCompare(b.caseTitle,"ko");
  });
}

type Snapshot={checkedAt?:number;scope:string; rows:MaterialGap[]; today:string; failed:boolean};
const empty:Snapshot={scope:"",rows:[],today:"",failed:false};
let state=empty;
const subscribers=new Set<()=>void>();
export const materialSnapshot=()=>state;
export const watchMaterials=(fn:()=>void)=>{subscribers.add(fn);return ()=>{subscribers.delete(fn);};};
export function materialAlertCount(){
  return state.rows.filter(row=>materialNeedsAlert(row,state.today)).length;
}
export function materialAlertSummary() {
  const alerts=state.rows.filter(row=>materialNeedsAlert(row,state.today));
  const parts = [
    ["자료 보완 필요",alerts.filter(row=>row.status==="correction" && row.canUpload).length],
    ["재등록 지연 안내",alerts.filter(row=>row.escalated).length],
    ["자료 검토 필요",alerts.filter(row=>row.status==="review").length],
    ["자료 등록 필요",alerts.filter(row=>!row.status).length],
  ] as const;
  return parts.filter(([,count])=>count).map(([label,count])=>label+" "+count+"건").join(" · ");
}
export const materialChange="hwasun:material-status-changed";
export const materialUploaded="hwasun:pending-material-uploaded";
let bound:{download:(row:MaterialGap)=>Promise<void>;review:(row:MaterialGap,decision:'approve'|'return',reason:string,deadline?:string)=>Promise<void>;refresh:()=>Promise<void>;upload:(row:MaterialGap,file:File,id:string)=>Promise<void>}|undefined;
export const retryMaterials=()=>bound?.refresh();
export async function downloadMaterial(scope:string,row:MaterialGap) {
  if (!bound || scope!==state.scope) throw new Error("계정을 다시 확인해 주세요.");
  return bound.download(row);
}
export async function reviewMaterial(scope:string,row:MaterialGap,decision:"approve"|"return",reason:string,deadline?:string) {
  if (!bound || scope!==state.scope) throw new Error("계정을 다시 확인해 주세요.");
  return bound.review(row,decision,reason,deadline);
}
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
    return {scope:identity,rows:pendingRows(data,today),today,failed:false,checkedAt:Date.now()};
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
  async function download(row:MaterialGap) {
    if(!valid() || !row.planId || !row.fileId) throw new Error("검토할 자료를 다시 확인해 주세요.");
    const {createStaffWorkflowApi}=await import("./staff-workflow-api");
    const {saveWorkflowFile}=await import("./staff-workflow-save-file");
    const api=createStaffWorkflowApi(client,scope,valid).dotPlans;
    const plan=await api.get(row.filePlanId ?? row.planId);
    const file=plan.files.find(item=>item.id===row.fileId && item.caseId===row.caseId);
    if (!file) throw new Error("제출 자료가 바뀌었습니다. 다시 확인해 주세요.");
    const blob=await api.download(plan,file);
    if(valid()) saveWorkflowFile(blob,file.name);
  }
  async function review(row:MaterialGap,decision:"approve"|"return",reason:string,deadline?:string) {
    const why=reason.trim();
    if (!valid() || !row.canReview || !row.fileId || !row.planId || row.status!=="review")
      throw new Error("검토 권한을 다시 확인해 주세요.");
    if (decision==="return" && (!why || why.length>500)) throw new Error("보완 사유를 1~500자로 입력해 주세요.");
    const dated=decision==="return" && row.returnDates!==undefined;
    if (dated && (!deadline || !row.returnDates?.includes(deadline)))
      throw new Error("재등록 기한을 선택해 주세요.");
    let result;
    try {
      result=await client.rpc(dated ? "portal_staff_material_review_v2" : "portal_staff_material_review_v1",{
        ...(dated ? {p_due_on:deadline} : {}),
        p_project_id:scope.projectId,p_expected_actor_id:scope.userId,p_plan_id:row.planId,p_file_id:row.fileId,
        p_decision:decision,p_reason:decision==="return"?why:"",
      });
    } catch { throw new Error("검토 결과를 저장하지 못했습니다. 다시 시도해 주세요."); }
    if(!valid()) throw new Error("계정을 다시 확인해 주세요.");
    if(result.error || result.data?.ok!==true) {
      if (result.error?.message==="staff_material_deadline_invalid") {
        await refresh();
        throw new Error("재등록 기한이 달라졌습니다. 가능한 근무일을 다시 선택해 주세요.");
      }
      if(["40001","23505","42501"].includes(result.error?.code??"")){
        await refresh();
        throw new Error("제출 자료나 검토 권한이 바뀌었습니다. 다시 확인해 주세요.");
      }
      throw new Error("검토 결과를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
    notifyCalendarSaved(scope);
    window.dispatchEvent(new Event(materialChange));
    await refresh();
  }
  bound={refresh,upload,download,review};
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
