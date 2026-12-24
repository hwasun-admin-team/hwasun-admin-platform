import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, saveDotPlan, sourceStep } from "./staff-workflow-dot-plans-db.fixture";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { createDotAdjustmentNoticeApi, createWorkflowDotPlansApi, type WorkflowDotPlan, type DotAdjustmentNotice } from "../src/staff-workflow-dot-plans-api";

beforeAll(async () => {
  await setupCooperationDatabase();
  for (const name of [
    "20261222030139_staff_calendar_read_efficiency", "20261222064108_staff_dot_requester_detail",
    "20261223004448_staff_duty_occurrence", "20261223010815_staff_cooperation_guards",
    "20261223010830_staff_check_days", "20261223010843_staff_stage_daily",
    "20261223011613_staff_cooperation_own_completion", "20261223034121_staff_today_personal_history",
    "20261223041736_staff_dot_adjustments", "20261223045555_staff_dot_handoff_consent",
    "20261223060346_staff_dot_reoffer",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8"));
},120000);
afterAll(()=>db.close());
const denied={code:"42501"}, stale={code:"40001"}, invalid={code:"22023"};
const adjust=<T={id:string}>(actor:string,cmd:object,token=randomUUID())=>
  asActor<T>(actor,"select public.portal_staff_dot_adjustments_v1($1,$2,$3,$4) result",[project,actor,cmd,token]);
const detail=(actor:string,id:string)=>createWorkflowDotPlansApi({} as never,{userId:actor,projectId:project},()=>true,
  (_,{p_mode,p_case_id,p_plan_id,p_after})=>asActor<Record<string,unknown>>(actor,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,$3,$4,$5,$6) result",
    [project,actor,p_mode,p_case_id,p_plan_id,p_after])).get(id);
const notices=async(actor:string,id:string)=>(await adjust<{rows:DotAdjustmentNotice[]}>(actor,{op:"notices"})).rows.filter(n=>n.planId===id);
const alertRevision=(actor:string)=>asActor<number>(actor,
  "select coalesce(max(revision),0)::int result from public.portal_staff_result_revisions where project_id=$1 and actor_id=$2",
  [project,actor]);
const setup=async(sender=owner, helper=colleague)=>{
  const caseId=await createDotCase();
  const input=saveDotPlan(caseId,{assigneeId:helper,note:"원래 요청",startOn:"2026-12-16",dueOn:"2026-12-17"});
  const {id}=await changeDotPlan(sender,input);
  return {id,caseId,input};
};
const proposal=(id:string,kind="schedule",expectedRevision=1)=>({op:"propose",id,kind,reason:"교육 일정 중복",expectedRevision,
  candidateId:kind==="transfer"?dotHelperC:null,startOn:kind==="schedule"?"2026-12-18":null,dueOn:kind==="schedule"?"2026-12-19":null});
const decide=(row:WorkflowDotPlan,action="approve",message="")=>({op:"decide",id:row.id,adjustmentId:row.adjustment!.id,
  action,message,expectedRevision:row.revision});
const respond=(notice:DotAdjustmentNotice,action="accept",reason="")=>({
  op:"respond",id:notice.planId,adjustmentId:notice.id,action,reason,expectedRevision:notice.revision,
});
const invitation=async(id:string)=>{
  const offers=(await notices(dotHelperC,id)).filter(n=>n.status==="offered");
  expect(offers).toHaveLength(1);
  return offers[0];
};
const offerTransfer=async()=>{
  const task=await setup();
  await adjust(colleague,proposal(task.id,"transfer"));
  await adjust(owner,decide(await detail(owner,task.id)));
  return {...task,offer:await invitation(task.id)};
};

it.each([true,false])("동료 교체는 원래 제안을 닫고 수락 전까지 담당을 유지한다 · 요청자 직접 제안 %s",async direct=>{
  const {id,offer}=await offerTransfer();
  const actor=direct?owner:colleague;
  const replacement=manager;
  for(const user of [owner,colleague]){
    const choices=(await adjust<{rows:{id:string}[]}>(user,{op:"candidates",id})).rows.map(row=>row.id);
    expect(choices).toContain(replacement);
    for(const existing of [owner,colleague,dotHelperC])expect(choices).not.toContain(existing);
  }
  const cmd={op:"replaceOffer",id,adjustmentId:offer.id,expectedRevision:offer.revision,
    candidateId:replacement,reason:direct?"":"시간이 맞지 않습니다."};
  await expect(adjust(dotHelperC,cmd)).rejects.toMatchObject(denied);
  await expect(adjust(replacement,cmd)).rejects.toMatchObject(denied);
  await expect(adjust(actor,{...cmd,adjustmentId:randomUUID()})).rejects.toMatchObject(stale);
  await expect(adjust(actor,{...cmd,expectedRevision:1})).rejects.toMatchObject(stale);
  for(const candidateId of [owner,colleague,dotHelperC,randomUUID()]){
    await expect(adjust(actor,{...cmd,candidateId})).rejects.toMatchObject(invalid);
  }
  expect(await invitation(id)).toMatchObject({id:offer.id,status:"offered"});
  const token=randomUUID();
  await adjust(actor,cmd,token);
  await adjust(actor,cmd,token);
  const pending=await detail(owner,id);
  expect(pending).toMatchObject({assigneeId:colleague,revision:4,
    adjustment:{status:direct?"offered":"pending",candidateId:replacement}});
  await expect(adjust(dotHelperC,respond(offer))).rejects.toMatchObject(denied);
  expect(await notices(dotHelperC,id)).toMatchObject([{status:"withdrawn",canOpen:false,canRespond:false}]);
  if(!direct){
    expect(await notices(replacement,id)).toEqual([]);
    await adjust(owner,decide(pending));
  }
  const [next]=await notices(replacement,id);
  expect(next).toMatchObject({status:"offered",candidateId:replacement,reason:"",canOpen:false,canRespond:true});
  expect(next.id).not.toBe(offer.id);
  await adjust(replacement,respond(next));
  expect(await detail(owner,id)).toMatchObject({assigneeId:replacement,adjustment:{status:"approved"}});
  await expect(adjust(actor,cmd)).rejects.toMatchObject(direct?stale:denied);
});

it("제안 전후의 권한, 중복·지연 응답, 승인 후 일정과 알림을 구분한다",async()=>{
  const {id,input}=await setup();
  const cmd=proposal(id), token=randomUUID();
  for (const action of [{op:"cancel",id,expectedRevision:1},{op:"reschedule",id,startOn:null,dueOn:null,expectedRevision:1}])
    await expect(changeDotPlan(colleague,action)).rejects.toMatchObject(denied);
  for (const actor of [owner,dotHelperC,manager]) await expect(adjust(actor,cmd)).rejects.toMatchObject(denied);
  expect(await adjust(colleague,cmd,token)).toEqual({id});
  expect(await adjust(colleague,cmd,token)).toEqual({id});
  await expect(adjust(colleague,{...cmd,reason:"다른 값"},token)).rejects.toMatchObject(stale);
  const pending=await detail(owner,id);
  expect(pending).toMatchObject({revision:2,startOn:input.startOn,dueOn:input.dueOn,assigneeId:colleague,
    adjustment:{canReview:true,status:"pending",reason:cmd.reason}});
  expect((await detail(colleague,id)).adjustment?.canReview).toBe(false);
  expect((await detail(manager,id)).adjustment).toBeUndefined();
  expect(await notices(owner,id)).toMatchObject([{role:"reviewer",title:"점검",canOpen:true}]);
  expect(await notices(dotHelperC,id)).toEqual([]);
  await expect(adjust(colleague,decide(pending))).rejects.toMatchObject(denied);
  await expect(adjust(manager,decide(pending))).rejects.toMatchObject(denied);
  await expect(changeDotPlan(owner,{...input,expectedRevision:2})).rejects.toMatchObject({message:"staff_dot_adjust_pending"});
  await expect(changeDotPlan(owner,{op:"cancel",id,expectedRevision:2})).rejects.toMatchObject(invalid);
  const key=randomUUID();
  await adjust(owner,decide(pending),key);
  await adjust(owner,decide(pending),key);
  await expect(adjust(colleague,decide(pending,"withdraw"))).rejects.toMatchObject(stale);
  expect(await detail(colleague,id)).toMatchObject({revision:3,startOn:cmd.startOn,dueOn:cmd.dueOn,adjustment:{status:"approved"}});
  expect(await notices(owner,id)).toEqual([]);
  const [notice]=await notices(colleague,id);
  expect(notice).toMatchObject({role:"sender",status:"approved",canOpen:true});
  await adjust(colleague,{op:"dismiss",id:notice.id,status:"pending"});
  expect(await notices(colleague,id)).toHaveLength(1);
  await adjust(colleague,{op:"dismiss",id:notice.id,status:"approved"});
  expect(await notices(colleague,id)).toEqual([]);
});

it("위임받은 요청자가 승인해도 인계는 동료가 수락한 시점에 한 번만 이루어진다",async()=>{
  const {id,input}=await setup(manager);
  const choices=await adjust<{rows:{id:string}[]}>(colleague,{op:"candidates",id});
  expect(choices.rows.map(person=>person.id)).toEqual([dotHelperC]);
  await expect(adjust(dotHelperC,{op:"candidates",id})).rejects.toMatchObject(denied);
  for(const candidateId of [null,owner,colleague,manager,randomUUID()])
    await expect(adjust(colleague,{...proposal(id,"transfer"),candidateId})).rejects.toMatchObject(invalid);
  await adjust(colleague,proposal(id,"transfer"));
  expect(await notices(dotHelperC,id)).toEqual([]);
  await expect(detail(dotHelperC,id)).rejects.toMatchObject(denied);
  for (const reviewer of [manager,owner]) expect(await notices(reviewer,id)).toMatchObject([{role:"reviewer",canReview:true}]);
  const pending=await detail(manager,id);
  const mine=await asActor<{rows:WorkflowDotPlan[]}>(manager,"select public.portal_staff_workflow_dot_plans_v1($1,$2,'mine') result",[project,manager]);
  expect(mine.rows.find(r=>r.id===id)).toMatchObject({requestedBy:{id:manager},adjustment:{canReview:true,reason:""}});
  const before=await alertRevision(dotHelperC);
  const approval=decide(pending,"approve","사유 확인"), approvalKey=randomUUID();
  await adjust(manager,approval,approvalKey);
  const notified=await alertRevision(dotHelperC);
  expect(notified).toBeGreaterThan(before);
  await adjust(manager,approval,approvalKey);
  expect(await alertRevision(dotHelperC)).toBe(notified);
  const offer=await invitation(id);
  expect(offer).toMatchObject({id:pending.adjustment!.id,role:"helper",revision:3,title:"점검",senderId:colleague,canRespond:true,
    startOn:input.startOn,dueOn:input.dueOn,reason:"",message:"",canReview:false,canOpen:false});
  expect(JSON.stringify(offer)).not.toMatch(/원래 요청|교육 일정 중복|사유 확인/);
  await expect(detail(dotHelperC,id)).rejects.toMatchObject(denied);
  await expect(changeDotPlan(dotHelperC,{op:"setDone",done:true,id,expectedRevision:3})).rejects.toMatchObject(denied);
  expect(await detail(colleague,id)).toMatchObject({assigneeId:colleague,revision:3,canWork:true,adjustment:{status:"offered"}});
  expect(await notices(colleague,id)).toMatchObject([{role:"sender",status:"offered",canOpen:true}]);
  expect(await detail(manager,id)).toMatchObject({assigneeId:colleague,adjustment:{status:"offered",canReview:true}});
  await adjust(dotHelperC,{op:"dismiss",id:offer.id,status:"offered"});
  expect(await invitation(id)).toEqual(offer);
  const reply=respond(offer), token=randomUUID();
  for (const actor of [owner,manager,colleague]) await expect(adjust(actor,reply)).rejects.toMatchObject(denied);
  expect(await adjust(dotHelperC,reply,token)).toEqual({id});
  expect(await adjust(dotHelperC,reply,token)).toEqual({id});
  await expect(adjust(dotHelperC,respond(offer,"refuse","일정 변경"),token)).rejects.toMatchObject(stale);
  const assigned=await detail(dotHelperC,id);
  expect(assigned).toMatchObject({id,assigneeId:dotHelperC,note:"원래 요청",done:false,revision:4,requestedBy:{id:manager},
    adjustment:{senderId:colleague,reason:"",message:"",status:"approved"}});
  expect(assigned.adjustmentHistory).toHaveLength(1);
  for (const reviewer of [owner,manager]) expect(await notices(reviewer,id)).toMatchObject([{role:"reviewer",status:"approved"}]);
  expect(await notices(dotHelperC,id)).toMatchObject([{role:"helper",title:"점검",senderId:colleague,reason:"",message:"",canOpen:true}]);
  expect(await notices(colleague,id)).toMatchObject([{role:"sender",status:"approved",canOpen:false,message:"사유 확인",reason:""}]);
  expect((await detail(owner,id)).adjustment?.message).toBe("사유 확인");
  await expect(detail(colleague,id)).rejects.toMatchObject(denied);
  await expect(changeDotPlan(colleague,{op:"setDone",done:true,id,expectedRevision:4})).rejects.toMatchObject(denied);
  await changeDotPlan(dotHelperC,{op:"setDone",done:true,id,expectedRevision:4});
  expect((await detail(owner,id)).done).toBe(true);
  for(const actor of [owner,manager,colleague]) {
    const {rows}=await asActor<{rows:{id:string;kind:string}[]}>(actor,
      "select public.portal_staff_results_v1($1,$2,false) result",[project,actor]);
    expect(rows.filter(r=>r.id===id)).toMatchObject(actor===colleague?[]:[{kind:"completion"}]);
  }
});

it("요청자의 직접 재배정도 사전 수락이 필요하고 승인 주체와 기존 담당자를 구분한다",async()=>{
  const {id,input}=await setup();
  const command={op:"offer",id,expectedRevision:1,candidateId:dotHelperC},token=randomUUID();
  await expect(changeDotPlan(owner,{...input,assigneeId:dotHelperC,expectedRevision:1})).rejects.toMatchObject({message:"staff_dot_transfer_consent"});
  for(const actor of [dotHelperC,colleague]) await expect(adjust(actor,command)).rejects.toMatchObject(denied);
  await adjust(owner,command,token);
  await adjust(owner,command,token);
  const api=createDotAdjustmentNoticeApi({
    async rpc(name:string,args:Record<string,unknown>){
      expect(name).toBe("portal_staff_dot_adjustments_v1");
      const data=await asActor(dotHelperC,"select public.portal_staff_dot_adjustments_v1($1,$2,$3,$4) result",
        [args.p_project_id,args.p_expected_actor_id,args.p_command,args.p_request_id ?? null]);
      return {data,error:null};
    },
  } as never,{projectId:project,userId:dotHelperC},()=>true);
  const offer=(await api.adjustmentNotices()).find(n=>n.planId===id)!;
  expect(offer).toMatchObject({initiatedByReviewer:true,offeredByName:"담당자",senderId:colleague,revision:2,canOpen:false,canRespond:true});
  expect(await detail(colleague,id)).toMatchObject({assigneeId:colleague,canWork:true,adjustment:{status:"offered",initiatedByReviewer:true}});
  expect(await notices(colleague,id)).toMatchObject([{status:"offered",role:"sender"}]);
  await expect(detail(dotHelperC,id)).rejects.toMatchObject(denied);
  await api.respondToOffer(offer,"accept","");
  expect(await detail(dotHelperC,id)).toMatchObject({assigneeId:dotHelperC,revision:3,requestedBy:{id:owner},
    adjustment:{status:"approved",initiatedByReviewer:true}});
});

it("요청자가 전달을 확인한 원본도 수락 직전에 공개 범위를 회수했다면 인계를 차단한다",async()=>{
  const caseId=await createDotCase(), fileId=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,step_key,dot_key,kind,
    filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,$4,'inspect','material','전달 대상.txt','text/plain',4,$5,$6,'담당자',now())`,
    [project,caseId,fileId,sourceStep,"a".repeat(64),owner]);
  const setScope=(people:string[],revision:number)=>asActor(owner,
    "select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set','selected',$5,$6) result",
    [project,owner,caseId,fileId,people,revision]);
  await setScope([colleague,dotHelperC],0);
  const {id}=await changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:colleague,note:"자료 확인",sharedFileIds:[fileId]}));
  await adjust(colleague,proposal(id,"transfer"));
  await adjust(owner,decide(await detail(owner,id)));
  const offer=await invitation(id);
  expect(JSON.stringify(offer)).not.toContain("전달 대상.txt");
  await setScope([colleague],1);
  const token=randomUUID();
  await expect(adjust(dotHelperC,respond(offer),token)).rejects.toThrow(/^staff_(evidence_share_required|help_invalid_files)$/);
  expect(await detail(colleague,id)).toMatchObject({assigneeId:colleague,revision:3,sharedFiles:[{id:fileId}],adjustment:{status:"offered"}});
  await expect(detail(dotHelperC,id)).rejects.toMatchObject(denied);
  await setScope([colleague,dotHelperC],2);
  await adjust(dotHelperC,respond(offer),token);
  expect(await detail(dotHelperC,id)).toMatchObject({assigneeId:dotHelperC,sharedFiles:[{id:fileId}],adjustment:{status:"approved"}});
});

it("거절에는 사유가 필요하며, 기존 일정과 책임을 유지하고 양쪽에만 사유를 알린다",async()=>{
  const {id,input,offer}=await offerTransfer();
  const reason="기존 출장 일정과 겹칩니다.";
  for(const bad of ["","   ","\t\n","가".repeat(501)]) {
    await expect(adjust(dotHelperC,respond(offer,"refuse",bad))).rejects.toMatchObject(invalid);
  }
  const decline=respond(offer,"refuse",reason), token=randomUUID();
  const beforeSender=await alertRevision(colleague), beforeReviewer=await alertRevision(owner);
  await adjust(dotHelperC,decline,token);
  expect(await alertRevision(colleague)).toBeGreaterThan(beforeSender);
  expect(await alertRevision(owner)).toBeGreaterThan(beforeReviewer);
  await adjust(dotHelperC,decline,token);
  for(const actor of [owner,colleague]) {
    expect(await detail(actor,id)).toMatchObject({assigneeId:colleague,startOn:input.startOn,dueOn:input.dueOn,
      revision:4,done:false,adjustment:{status:"refused",declineReason:reason}});
    expect(await notices(actor,id)).toMatchObject([{role:actor===owner?"reviewer":"sender",status:"refused",declineReason:reason}]);
  }
  expect(await notices(manager,id)).toEqual([]);
  expect(JSON.stringify(await detail(manager,id))).not.toContain(reason);
  expect((await notices(dotHelperC,id)).some(n=>n.status==="offered")).toBe(false);
  await expect(detail(dotHelperC,id)).rejects.toMatchObject(denied);
  // A fresh invitation must not grant consent on behalf of a previous one.
  await adjust(colleague,proposal(id,"transfer",4));
  await adjust(owner,decide(await detail(owner,id)));
  const newer=await invitation(id);
  expect(newer.id).not.toBe(offer.id);
  await expect(adjust(dotHelperC,{...respond(offer),expectedRevision:newer.revision})).rejects.toMatchObject(stale);
  await adjust(dotHelperC,respond(newer));
  const current=await detail(dotHelperC,id);
  expect(current.assigneeId).toBe(dotHelperC);
  expect(JSON.stringify(current)).not.toContain(reason);
  expect((await detail(owner,id)).adjustmentHistory?.map(r=>r.status)).toEqual(["approved","refused"]);
});

it("동료 응답 전 중복 제안이나 직접 변경을 막고, 철회한 뒤에는 늦은 수락을 반영하지 않는다",async()=>{
  for(const actor of [owner,colleague]) {
    const {id,input,offer}=await offerTransfer();
    const current=await detail(actor,id);
    await expect(adjust(colleague,proposal(id,"help",current.revision))).rejects.toMatchObject({message:"staff_dot_adjust_pending"});
    for(const command of [
      {...input,assigneeId:dotHelperC},
      {op:"cancel",id},
      {op:"reschedule",id,startOn:"2026-12-18",dueOn:"2026-12-19"},
    ]) await expect(changeDotPlan(owner,{...command,expectedRevision:current.revision})).rejects.toMatchObject({message:"staff_dot_adjust_pending"});
    await expect(adjust(dotHelperC,decide(current,"withdraw"))).rejects.toMatchObject(denied);
    await expect(adjust(manager,decide(current,"withdraw"))).rejects.toMatchObject(denied);
    await adjust(actor,decide(current,"withdraw"));
    await expect(adjust(dotHelperC,respond(offer))).rejects.toMatchObject(denied);
    expect(await detail(owner,id)).toMatchObject({assigneeId:colleague,revision:4,adjustment:{status:"withdrawn"}});
    expect(await notices(dotHelperC,id)).toMatchObject([{status:"withdrawn",canOpen:false,canRespond:false,reason:"",message:""}]);
    expect(await notices(actor===owner?colleague:owner,id)).toMatchObject([{status:"withdrawn"}]);
  }
});

it("동료 응답을 기다리던 기존 담당자가 완료하면 인계가 종료되고 완료를 취소해도 되살아나지 않는다",async()=>{
  const {id,offer}=await offerTransfer();
  await changeDotPlan(colleague,{op:"setDone",done:true,id,expectedRevision:3});
  expect(await detail(owner,id)).toMatchObject({done:true,assigneeId:colleague,adjustment:{status:"closed"}});
  expect(await notices(dotHelperC,id)).toMatchObject([{status:"closed",canOpen:false,canRespond:false,reason:"",message:""}]);
  await changeDotPlan(colleague,{op:"setDone",done:false,id,expectedRevision:4});
  await expect(adjust(dotHelperC,respond(offer))).rejects.toMatchObject(denied);
  expect(await detail(owner,id)).toMatchObject({done:false,assigneeId:colleague,adjustment:{status:"closed"}});
});

it("동료 수락 전 기존 담당자가 수행 내용을 제출해도 그 내용을 지우거나 다른 사람에게 넘기지 않는다",async()=>{
  const {id,offer}=await offerTransfer();
  const beforeSubmission=await alertRevision(dotHelperC);
  await changeDotPlan(colleague,{op:"respond",id,expectedRevision:3,response:"진행 보고"});
  expect(await alertRevision(dotHelperC)).toBeGreaterThan(beforeSubmission);
  await expect(adjust(dotHelperC,respond(offer))).rejects.toMatchObject(stale);
  const updated=await detail(colleague,id);
  expect(updated).toMatchObject({assigneeId:colleague,response:"진행 보고"});
  const blocked=await invitation(id);
  expect(blocked).toMatchObject({transferBlocked:true,canRespond:true,revision:updated.revision});
  await expect(adjust(dotHelperC,respond(blocked))).rejects.toMatchObject({message:"staff_dot_plan_has_result"});
  await expect(detail(dotHelperC,id)).rejects.toMatchObject(denied);
  expect(JSON.stringify(blocked)).not.toContain("진행 보고");
  await adjust(dotHelperC,respond(blocked,"refuse","기존 담당자의 제출 완료"));
  expect(await detail(owner,id)).toMatchObject({assigneeId:colleague,response:"진행 보고",adjustment:{status:"refused"}});
});

it("승인한 위임 검토자에게 더 이상 권한이 없으면 수락을 보류하고 업무 책임자가 회수할 수 있다",async()=>{
  const {id}=await setup(manager);
  await adjust(colleague,proposal(id,"transfer"));
  await adjust(manager,decide(await detail(manager,id)));
  const offer=await invitation(id);
  const permission=(enabled:boolean)=>db.query("update public.portal_foundation_operators set can_approve=$3 where project_id=$1 and user_id=$2",
    [project,manager,enabled]);
  await permission(false);
  try {
    await expect(adjust(dotHelperC,respond(offer))).rejects.toMatchObject(stale);
    const current=await detail(owner,id);
    expect(current).toMatchObject({assigneeId:colleague,revision:3,adjustment:{status:"offered"}});
    await adjust(owner,decide(current,"withdraw"));
  } finally {
    await permission(true);
  }
});

it("수락 전 비활성화된 동료에게는 인계되지 않고 요청자가 철회할 수 있다",async()=>{
  const {id,offer}=await offerTransfer();
  await db.query("update public.portal_access_accounts set status='revoked' where project_id=$1 and user_id=$2",[project,dotHelperC]);
  try {
    await expect(adjust(dotHelperC,respond(offer))).rejects.toMatchObject(denied);
    const current=await detail(owner,id);
    expect(current).toMatchObject({assigneeId:colleague,revision:3,adjustment:{status:"offered"}});
    await adjust(owner,decide(current,"withdraw"));
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2",[project,dotHelperC]);
  }
  expect(await detail(owner,id)).toMatchObject({assigneeId:colleague,adjustment:{status:"withdrawn"}});
});

it("관리자도 받은 배정을 직접 돌려보내거나 동료에게 변경할 수 없다",async()=>{
  const {id,input}=await setup(owner,manager);
  expect(await detail(manager,id)).toMatchObject({canManage:false,canWork:true});
  for (const cmd of [{...input,assigneeId:dotHelperC,expectedRevision:1},{op:"cancel",id,expectedRevision:1},
    {op:"reschedule",id,startOn:null,dueOn:null,expectedRevision:1}])
    await expect(changeDotPlan(manager,cmd)).rejects.toMatchObject(denied);
  await adjust(manager,proposal(id,"help"));
  const pending=await detail(manager,id);
  await expect(adjust(manager,decide(pending,"approve","스스로 승인"))).rejects.toMatchObject(denied);
  await expect(adjust(owner,decide(pending))).rejects.toMatchObject(invalid);
  await adjust(owner,decide(pending,"approve","먼저 확인해 주세요"));
  expect(await detail(manager,id)).toMatchObject({assigneeId:manager,done:false,adjustment:{kind:"help",message:"먼저 확인해 주세요"}});
  expect(await notices(manager,id)).toMatchObject([{role:"sender",canOpen:true,message:"먼저 확인해 주세요"}]);
});

it("반려와 철회 모두 원래 업무를 지키고, 이후 완료하면 대기 중인 제안이 다시 살아나지 않는다",async()=>{
  const {id}=await setup();
  for(const changes of [{reason:" "},{reason:"가".repeat(501)},{startOn:"2026-12-20"},{dueOn:"2027-01-01"},
    {startOn:"2026-12-16",dueOn:"2026-12-17"},{kind:"anything"},{kind:"transfer",candidateId:dotHelperC}])
    await expect(adjust(colleague,{...proposal(id),...changes})).rejects.toMatchObject(invalid);
  await adjust(colleague,proposal(id));
  const pending=await detail(owner,id);
  await expect(adjust(owner,decide(pending,"decline"))).rejects.toMatchObject(invalid);
  await expect(adjust(owner,decide(pending,"withdraw"))).rejects.toMatchObject(denied);
  await adjust(owner,decide(pending,"decline","기한 유지"));
  expect(await notices(colleague,id)).toMatchObject([{status:"declined",message:"기한 유지"}]);
  await adjust(colleague,proposal(id,"transfer",3));
  await adjust(colleague,decide(await detail(colleague,id),"withdraw"));
  expect(await notices(owner,id)).toMatchObject([{status:"withdrawn"}]);
  expect(await notices(dotHelperC,id)).toEqual([]);
  await adjust(colleague,proposal(id,"schedule",5));
  const open=await detail(owner,id);
  await changeDotPlan(colleague,{op:"setDone",id,expectedRevision:6,done:true});
  await changeDotPlan(colleague,{op:"setDone",id,expectedRevision:7,done:false});
  expect((await detail(owner,id)).adjustmentHistory!.map(a=>a.status)).toEqual(["closed","withdrawn","declined"]);
  await expect(adjust(owner,decide(open))).rejects.toMatchObject(stale);
  expect(await detail(owner,id)).toMatchObject({startOn:"2026-12-16",dueOn:"2026-12-17",assigneeId:colleague});
});

it("검토 도중 제출한 자료가 있으면 이전 화면의 승인 및 최신 화면의 담당자 변경을 모두 막는다",async()=>{
  const {id}=await setup();
  await adjust(colleague,proposal(id,"transfer"));
  const old=await detail(owner,id);
  await changeDotPlan(colleague,{op:"respond",id,expectedRevision:2,response:"자료 전달 완료"});
  await expect(adjust(owner,decide(old))).rejects.toMatchObject(stale);
  const updated=await detail(owner,id);
  await expect(adjust(owner,decide(updated))).rejects.toMatchObject({message:"staff_dot_plan_has_result"});
  expect(await detail(owner,id)).toMatchObject({assigneeId:colleague,response:"자료 전달 완료",adjustment:{status:"pending"}});
  await adjust(owner,decide(updated,"decline","원래 배정으로 진행"));
  await expect(adjust(colleague,proposal(id,"transfer",4))).rejects.toMatchObject({message:"staff_dot_plan_has_result"});
  expect(await notices(dotHelperC,id)).toEqual([]);
});

it("날짜별 고정 업무의 조정은 하루만 넘기며 이웃 회차와 원본 담당은 보존한다",async()=>{
  const input=dotWorkflowCommand();
  const {id:caseId}=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...input,task:{...input.task,calendar:{importance:"high",startOn:"2026-12-27",recurring:false,color:null}}}]);
  const {id}=await changeDotPlan(owner,{op:"saveDaily",caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision:0,
    startOn:"2026-12-27",dueOn:"2026-12-28",assigneeId:colleague,note:"검토"});
  await expect(adjust(colleague,proposal(id))).rejects.toMatchObject({message:"staff_dot_adjust_dates"});
  await adjust(colleague,proposal(id,"transfer"));
  await adjust(owner,decide(await detail(owner,id)));
  expect(await detail(owner,id)).toMatchObject({assigneeId:colleague,daily:true,adjustment:{status:"offered"}});
  await adjust(dotHelperC,respond(await invitation(id)));
  const {rows}=await asActor<{rows:WorkflowDotPlan[]}>(owner,"select public.portal_staff_workflow_dot_plans_v1($1,$2,'case',$3) result",[project,owner,caseId]);
  expect(rows.find(r=>r.id===id)).toMatchObject({assigneeId:dotHelperC,daily:true,requesterId:owner});
  expect(rows.find(r=>r.id!==id)).toMatchObject({assigneeId:colleague,daily:true,revision:1});
});

it("승인 전에 추천 동료가 비활성화되면 원래 배정을 유지한다",async()=>{
  const {id}=await setup();
  await adjust(colleague,proposal(id,"transfer"));
  const pending=await detail(owner,id);
  await db.query("update public.portal_access_accounts set status='revoked' where project_id=$1 and user_id=$2",[project,dotHelperC]);
  try {
    await expect(adjust(owner,decide(pending))).rejects.toMatchObject({message:"staff_dot_adjust_recipient"});
    expect(await detail(owner,id)).toMatchObject({assigneeId:colleague,revision:2,adjustment:{status:"pending"}});
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2",[project,dotHelperC]);
  }
  expect(await notices(dotHelperC,id)).toEqual([]);
});
