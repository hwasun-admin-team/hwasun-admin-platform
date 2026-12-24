import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { emptyDutyMetadata } from "./shared-duty-metadata";
import type { SharedDutyScope } from "./shared-staff-duty-api";
import { workflowProcedures, type WorkflowCreate } from "./staff-workflow-model";
import { januarySection } from "./january-roadmap-model";
import type { SheetDoc, SheetItem } from "./roadmap-sheet-model";
import type { RoadmapWeeklyInput } from "./roadmap-weekly-model";

export type RoadmapProgress = {
  itemId:string; assigneeId:string; done:number; total:number;
  startOn:string|null; dueOn:string|null; dutyId:string|null;
};
export type ProgressData = { rows:RoadmapProgress[]; canRegister:boolean };
export type StaffSheet = SheetDoc & { revision:number };

export function calendarPlan(item:SheetItem, actor:string, plan:RoadmapWeeklyInput):WorkflowCreate {
  const {weeks}=plan;
  const first=weeks[0].startOn;
  const last=weeks[weeks.length-1].dueOn;
  const section=first.startsWith("2027-01-") && last.startsWith("2027-01-") ? januarySection : "기관 과제 로드맵";
  // General workflows require prepare, run and evidence. Short plans use
  // the spare steps for review, never extra DOTs in the progress count.
  const keys=["prepare","run",...weeks.slice(2,-1).map((_,i)=>"week"+(i+3)),"evidence"];
  const offset=weeks.length===1 ? 1 : 0;
  return {
    op:"create", category:"general", mode:"new", year:Number(first.slice(0,4)),
    sourceCaseId:null, basisVersion:workflowProcedures.general.version,
    task:{
      op:"create", title:item.title, assigneeId:actor, visibility:"private", dueOn:last,
      structure:{section,workType:null,checklist:[]},
      calendar:{startOn:first,importance:"high",color:null,recurring:false,
        priority:item.priority==="우선"?"high":item.priority==="나중"?"low":"normal"},
      metadata:{...emptyDutyMetadata,memo:section+"\n완료 기준 · "+plan.goal},
    },
    steps:keys.map((key,i)=>{
      const index=i-offset;
      const week=weeks[index];
      return {key, title:week ? (index+1)+"주차" : i===0?"계획 확인":"결과 확인",
        requirement:"required",subtasks:week ? [{key:"weekly",title:week.title,important:false,done:false}] : []};
    }),
    dotPlans:weeks.map(({startOn,dueOn},i)=>({
      stepKey:keys[i+offset],dotKey:"weekly",startOn,dueOn,occurrenceOn:null,assigneeId:null,note:"",
    })),
  };
}

const args=(s:SharedDutyScope)=>({p_project_id:s.projectId,p_expected_actor_id:s.userId});

export async function readProgress(client:SupabaseClient, scope:SharedDutyScope):Promise<ProgressData> {
  const {data,error}=await client.rpc("portal_roadmap_progress_v1",args(scope));
  if(error)throw error;
  if(!Array.isArray(data?.rows)||!data.rows.every((r:RoadmapProgress)=>r && typeof r.itemId==="string"
    && opsUUID(r.assigneeId) && (!r.dutyId || opsUUID(r.dutyId) && r.assigneeId===scope.userId)
    && Number.isSafeInteger(r.total) && Number.isSafeInteger(r.done) && r.done>=0 && r.done<=r.total))
    throw new Error("invalid progress");
  return {rows:data.rows,canRegister:data.canRegister===true};
}

export async function staffSheet(client:SupabaseClient,scope:SharedDutyScope,
  claim?:{id:string; revision:number; release:boolean}):Promise<StaffSheet> {
  const {data,error}=await client.rpc("portal_roadmap_staff_v1",{...args(scope),...(claim&&{
    p_claim_item_id:claim.id,p_sheet_revision:claim.revision,p_release:claim.release,
  })});
  if(error)throw error;
  if(!Number.isSafeInteger(data?.revision)||!Array.isArray(data.items)||!Array.isArray(data.categories)||
    !data.items.every((i:{mine:boolean})=>typeof i?.mine==="boolean"))throw new Error("invalid staff sheet");
  return {...data,items:data.items.map(({mine,...item}:Omit<SheetItem,"assigneeId">&{mine:boolean})=>
    ({...item,assigneeId:mine?scope.userId:""}))};
}

export async function registerPlan(client:SupabaseClient,scope:SharedDutyScope,item:SheetItem,revision:number,
  plan:RoadmapWeeklyInput, active:()=>boolean):Promise<RoadmapProgress> {
  const command=calendarPlan(item,scope.userId,plan);
  const request=await reserveScopedDutyRequest(scope,"hwasun.roadmap-plan.v1.",[item.id,revision,command]);
  if(!active())throw new Error("scope changed");
  const {data,error}=await client.rpc("portal_roadmap_plan_create_v1",{
    ...args(scope),p_item_id:item.id,p_sheet_revision:revision,p_request_id:request.id,p_command:command,
  });
  if(error)throw error;
  if(!opsUUID(data?.id))throw new Error("invalid receipt");
  request.release();
  return {itemId:item.id,assigneeId:scope.userId,dutyId:data.id,startOn:plan.weeks[0].startOn,
    dueOn:command.task.dueOn,done:0,total:plan.weeks.length};
}
