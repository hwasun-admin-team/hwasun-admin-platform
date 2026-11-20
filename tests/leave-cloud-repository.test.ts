import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LeaveCloudError, parseLeaveSnapshot, SupabaseLeaveRepository } from "../src/leave-cloud-repository";
import type { LeaveCommand, LeaveScope, LeaveSnapshot } from "../src/leave-types";
import type { StaffRecord } from "../src/staff-directory-types";
const actor = "74000000-0000-4000-8000-000000000001", project = "75000000-0000-4000-8000-000000000001", other = "74000000-0000-4000-8000-000000000002", op = "76000000-0000-4000-8000-000000000001";
const scope: LeaveScope = { userId: actor, projectId: project };
const snapshot = (): LeaveSnapshot => ({ contractVersion:"leave-2",canReview:false,approvers:[],projectId:project,actorId:actor,initialized:false,canInitialize:true,canManage:false,managerIds:[],profiles:[],grants:[],requests:[],events:[] });
function fake() {
 let onAuth: (event: string,session: any) => void = () => {};
 const getUser=vi.fn(async()=>({data:{user:{id:actor}},error:null}));
 const rpc=vi.fn(async(_name:string,_args:unknown)=>({data:snapshot() as unknown,error:null as unknown}));
 const unsubscribe=vi.fn();
 const client={ auth:{getUser,onAuthStateChange:vi.fn((fn:typeof onAuth)=>{onAuth=fn;return{data:{subscription:{unsubscribe}}};})},rpc } as unknown as SupabaseClient;
 return{client,getUser,rpc,unsubscribe,auth:(id:string|null)=>onAuth(id?"SIGNED_IN":"SIGNED_OUT",id?{user:{id}}:null)};
}
describe("leave repository trust and retry boundaries",()=>{
 it("never downgrades mixed-category saves to a server that would lose their accounting",async()=>{
  const f=fake(),r=new SupabaseLeaveRepository(f.client);
  const command:LeaveCommand={type:"saveRequest",id:other,expectedRevision:0,
   form:{kind:"annual",reason:"합성 사유",contact:"",startTime:"09:00",endTime:"17:00",appliedOn:"2026-11-20",grantId:null,
    sheetRange:{category:"annual",categories:["annual","sick"],start:"2026-12-07",end:"2026-12-08"}},
   allocations:[{date:"2026-12-07",units:4,startTime:"09:00",endTime:"17:00",category:"sick"},
    {date:"2026-12-08",units:4,startTime:"09:00",endTime:"17:00",category:"annual"}]};
  f.rpc.mockResolvedValueOnce({data:null,error:{code:"PGRST202"}});
  await expect(r.command(scope,command,op)).rejects.toMatchObject({code:"unavailable",mayHaveCommitted:false});
  expect(f.rpc.mock.calls.map(call=>call[0])).toEqual(["portal_leave_command_v4"]);
  expect((f.rpc.mock.calls[0][1] as any).p_command).toEqual(command);
  r.dispose();
 });
 it("verifies actual Auth user and sends fixed project/actor to RPC",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);await r.load(scope);expect(f.rpc).toHaveBeenCalledWith("portal_leave_read_v4",{p_project_id:project,p_expected_actor_id:actor});r.dispose();expect(f.unsubscribe).toHaveBeenCalledOnce();});
 it("falls back only for an absent contact projection without replaying an unavailable request",async()=>{
  const f=fake(),r=new SupabaseLeaveRepository(f.client);
  f.rpc.mockResolvedValueOnce({data:null,error:{code:"PGRST202"}});
  await r.load(scope);
  expect(f.rpc.mock.calls.map(call=>call[0])).toEqual(["portal_leave_read_v4","portal_leave_read_v3"]);
  f.rpc.mockClear();f.rpc.mockResolvedValueOnce({data:null,error:{code:"42501"}});
  await expect(r.load(scope)).rejects.toMatchObject({code:"access"});expect(f.rpc).toHaveBeenCalledOnce();
  r.dispose();
 });
 it("validates a self-scoped directory phone without accepting arbitrary contact objects",()=>{
  const directoryApplicant={displayName:"합성 직원",affiliation:"합성 기관",jobTitle:"합성 담당",hiredOn:"2024-01-01"};
  expect(parseLeaveSnapshot({...snapshot(),directoryApplicant,directoryContact:"010-0000-0000"},scope).directoryContact).toBe("010-0000-0000");
  for(const directoryContact of [123,{},"x".repeat(101)])expect(()=>parseLeaveSnapshot({...snapshot(),directoryApplicant,directoryContact},scope)).toThrow();
  expect(()=>parseLeaveSnapshot({...snapshot(),directoryApplicant:null,directoryContact:"010-0000-0000"},scope)).toThrow();
 });
 it("retains drafts on retryable authentication errors, rejects verified mismatched actors",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);f.getUser.mockResolvedValueOnce({data:{user:null},error:{name:"AuthRetryableFetchError",status:503}} as any);await expect(r.load(scope)).rejects.toMatchObject({code:"unavailable"});expect(f.rpc).not.toHaveBeenCalled();f.getUser.mockResolvedValueOnce({data:{user:{id:other}},error:null});await expect(r.load(scope)).rejects.toMatchObject({code:"access"});});
 it("discards a late server response after signout and identifies possible committed write",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);let finish:(v:any)=>void=()=>{};f.rpc.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));const pending=r.command(scope,{type:"initialize"},op);await vi.waitFor(()=>expect(f.rpc).toHaveBeenCalledOnce());f.auth(null);finish({data:snapshot(),error:null});await expect(pending).rejects.toMatchObject({code:"access",mayHaveCommitted:true});});
 it("keeps operation identity across an uncertain transport response and explicit retry",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);f.rpc.mockRejectedValueOnce(new Error("offline"));await expect(r.command(scope,{type:"initialize"},op)).rejects.toMatchObject({code:"indeterminate",mayHaveCommitted:true});await r.command(scope,{type:"initialize"},op);expect(f.rpc.mock.calls[0][1]).toEqual(f.rpc.mock.calls[1][1]);await expect(r.command(scope,{type:"setManager",userId:other,enabled:true},op)).rejects.toMatchObject({code:"conflict"});});
 it("rejects other users' personal records in a self-scoped server response",()=>{const v=snapshot();v.profiles=[{userId:other,displayName:"합성 이름",affiliation:"합성",jobTitle:"합성",hiredOn:"2020-01-01",defaultContact:"",verified:false,revision:1}];expect(()=>parseLeaveSnapshot(v,scope)).toThrow(LeaveCloudError);});
 it("does not treat malformed write confirmation as a safe failed write",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);f.rpc.mockResolvedValueOnce({data:{...snapshot(),projectId:other},error:null});await expect(r.command(scope,{type:"initialize"},op)).rejects.toMatchObject({code:"contract",mayHaveCommitted:true});});
 it("classifies explicit validation and revision failures as uncommitted",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);f.rpc.mockResolvedValueOnce({data:null,error:{code:"22023"}});await expect(r.command(scope,{type:"initialize"},op)).rejects.toMatchObject({code:"validation",mayHaveCommitted:false});f.rpc.mockResolvedValueOnce({data:null,error:{code:"40001"}});await expect(r.command(scope,{type:"initialize"},op)).rejects.toMatchObject({code:"conflict",mayHaveCommitted:false});});
 it("snapshots an input command before asynchronous auth so later edits cannot change the operation",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);let complete:(v:any)=>void=()=>{};f.getUser.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}));const c:LeaveCommand={type:"setManager",userId:other,enabled:true};const pending=r.command(scope,c,op);c.enabled=false;complete({data:{user:{id:actor}},error:null});await pending;expect((f.rpc.mock.calls[0][1] as any).p_command.enabled).toBe(true);});
});

describe("existing HR directory contact without a server migration", () => {
 const applicant = {displayName:"합성 직원",affiliation:"합성 부서",jobTitle:"합성 담당",hiredOn:"2024-01-01"};
 const manager = (): LeaveSnapshot => ({...snapshot(),directoryApplicant:applicant,initialized:true,canInitialize:false,canManage:true,managerIds:[actor]});
 const staffRow = (): StaffRecord => ({id:op,revision:1,accountUserId:actor,archivedAt:null,source:null,updatedAt:"2026-11-19T00:00:00Z",updatedBy:actor,
  data:{employeeNumber:"SYNTHETIC-1",name:applicant.displayName,department:applicant.affiliation,position:applicant.jobTitle,hireDate:applicant.hiredOn,email:"different-email@example.invalid",phone:"010-2222-2222",notes:"synthetic private roster note",status:"active"}});
 function directoryFixture(rows = [staffRow()], leave = manager()) {
  const f = fake();
  f.rpc.mockImplementation(async name => {
   if (name === "portal_leave_read_v4") return {data:null,error:{code:"PGRST202"}};
   if (name === "portal_leave_read_v3") return {data:structuredClone(leave),error:null};
   if (name === "portal_staff_directory_read") return {data:{contractVersion:"staff-directory-1",projectId:project,actorId:actor,staff:rows},error:null};
   throw new Error("Unexpected synthetic RPC");
  });
  return {...f, repository:new SupabaseLeaveRepository(f.client)};
 }
 it("fills only the explicitly linked employee phone from the existing scoped HR API",async()=>{
  const unrelated={...staffRow(),id:other,accountUserId:other,data:{...staffRow().data,name:"합성 다른 직원",email:"same-as-login@example.invalid",phone:"010-9999-9999"}};
  const f=directoryFixture([unrelated,staffRow()]);
  const value=await f.repository.load(scope);
  expect(value.directoryContact).toBe("010-2222-2222");
  expect(f.rpc.mock.calls.map(call=>call[0])).toEqual(["portal_leave_read_v4","portal_leave_read_v3","portal_staff_directory_read"]);
  expect(f.rpc).toHaveBeenLastCalledWith("portal_staff_directory_read",{p_project_id:project,p_expected_actor_id:actor});
  expect(JSON.stringify(value)).not.toContain("synthetic private roster note");expect(JSON.stringify(value)).not.toContain("010-9999-9999");
  f.repository.dispose();
 });
 it("never requests the HR roster for an ordinary employee",async()=>{
  const f=directoryFixture([staffRow()],{...manager(),canManage:false,managerIds:[]});
  expect(await f.repository.load(scope)).not.toHaveProperty("directoryContact");
  expect(f.rpc.mock.calls.map(call=>call[0])).toEqual(["portal_leave_read_v4","portal_leave_read_v3"]);f.repository.dispose();
 });
 it.each(["archived","inactive","ambiguous","identity mismatch","invalid phone"])("does not reuse a %s contact",async problem=>{
  const row=staffRow();
  if(problem==="archived")row.archivedAt="2026-11-19T00:00:00Z";
  if(problem==="inactive")row.data.status="inactive";
  if(problem==="identity mismatch")row.data.name="합성 변경된 직원";
  if(problem==="invalid phone")row.data.phone="x".repeat(101);
  const rows=problem==="ambiguous"?[row,{...row,id:other}]:[row],f=directoryFixture(rows);
  expect((await f.repository.load(scope)).directoryContact).toBe("");f.repository.dispose();
 });
 it("does not infer an account link from roster identity or email",async()=>{
  const row=staffRow();row.accountUserId=null;const f=directoryFixture([row]);
  expect(await f.repository.load(scope)).not.toHaveProperty("directoryContact");f.repository.dispose();
 });
 it("discards a late roster response after signout",async()=>{
  const f=directoryFixture();let finish!:(result:{data:unknown;error:unknown})=>void;
  const original=f.rpc.getMockImplementation()!;
  f.rpc.mockImplementation((name,args)=>name==="portal_staff_directory_read"?new Promise(resolve=>{finish=resolve;}):original(name,args));
  const pending=f.repository.load(scope);const assertion=expect(pending).rejects.toMatchObject({code:"access"});
  await vi.waitFor(()=>expect(finish).toBeTypeOf("function"));f.auth(null);
  finish({data:{contractVersion:"staff-directory-1",projectId:project,actorId:actor,staff:[staffRow()]},error:null});
  await assertion;f.repository.dispose();
 });
 it("keeps the existing form usable when the optional legacy directory is unavailable",async()=>{
  const f=directoryFixture();const original=f.rpc.getMockImplementation()!;
  f.rpc.mockImplementation((name,args)=>name==="portal_staff_directory_read"?Promise.resolve({data:null,error:{code:"PGRST202"}}):original(name,args));
  expect(await f.repository.load(scope)).toEqual(manager());f.repository.dispose();
 });
});

const vice = "74000000-0000-4000-8000-000000000003", director = "74000000-0000-4000-8000-000000000004";
const at = "2026-11-11T01:00:00.000Z";
function v2Request(status: "draft" | "submitted" | "approved" = "submitted") {
 const author = { userId: actor, displayName: "합성 작성자", at, note: "합성 제출" };
 return {
  id: "77000000-0000-4000-8000-000000000001", userId: actor,
  applicant: { displayName: "합성 작성자", affiliation: "합성 기관", jobTitle: "합성 직원", hiredOn: "2020-01-01" },
  form: { kind: "other" as const, reason: "합성 사유", contact: "", startTime: "09:00", endTime: "10:00", appliedOn: "2026-11-11", grantId: null },
  allocations: [{ date: "2026-12-01", units: 0.5, startTime: "09:00", endTime: "10:00" }], units: 0.5, status, cancellationFrom: null,
  approval: status === "draft" ? { stage: "author" as const, viceApproverId: null, directorApproverId: null, author: null, vice: null, director: null } : { stage: status === "approved" ? "complete" as const : "vice" as const, viceApproverId: vice, directorApproverId: director, author, vice: status === "approved" ? { userId: vice, displayName: "합성 부원장", at, note: "합성 검토" } : null, director: status === "approved" ? { userId: director, displayName: "합성 교육원장", at, note: "합성 승인" } : null },
  revision: 1, submittedAt: status === "draft" ? null : at, decidedBy: status === "approved" ? director : null, decidedAt: status === "approved" ? at : null, decisionNote: "", createdAt: at, updatedAt: at,
 };
}
describe("hourly staged approval response contracts", () => {
 it("accepts one-hour half-unit rows and separate nonoverlapping intervals on the same day", () => {
  const s = snapshot(); const r = v2Request(); r.allocations.push({ date: "2026-12-01", units: 1, startTime: "11:00", endTime: "13:00" }); r.units = 1.5; s.requests = [r];
  expect(parseLeaveSnapshot(s, scope).requests[0].units).toBe(1.5);
 });
 it("rejects inconsistent quantities, half-hour bounds and overlapping repeated-day intervals", () => {
  for (const change of [
   (r:ReturnType<typeof v2Request>) => {r.allocations[0].units=1;r.units=1;},
   (r:ReturnType<typeof v2Request>) => {r.allocations[0].startTime="09:30";},
   (r:ReturnType<typeof v2Request>) => {r.allocations.push({date:"2026-12-01",units:0.5,startTime:"09:00",endTime:"10:00"});r.units=1;},
   (r:ReturnType<typeof v2Request>) => {r.allocations[0].units=0.25;r.units=0.25;},
  ]) { const s=snapshot(),r=v2Request();change(r);s.requests=[r];expect(()=>parseLeaveSnapshot(s,scope)).toThrow(LeaveCloudError); }
 });
 it("rejects director completion without vice approval and duplicate people in separate stages", () => {
  const s=snapshot(),r=v2Request("approved");r.approval.vice=null;s.requests=[r];expect(()=>parseLeaveSnapshot(s,scope)).toThrow(LeaveCloudError);
  const duplicate=v2Request();duplicate.approval.viceApproverId=actor;s.requests=[duplicate];expect(()=>parseLeaveSnapshot(s,scope)).toThrow(LeaveCloudError);
 });
 it("retains legacy quarter-day amounts without inventing time ranges or approvers", () => {
  const s=snapshot(),r=v2Request("approved");
  const legacy={...r,units:3,allocations:[{date:"2026-12-01",units:3}],approval:{stage:"legacy" as const,viceApproverId:null,directorApproverId:null,author:null,vice:null,director:null}};
  s.requests=[legacy];const p=parseLeaveSnapshot(s,scope);expect(p.requests[0].units).toBe(3);expect(p.requests[0].allocations[0].startTime).toBeUndefined();
  s.requests=[{...legacy,approval:{...legacy.approval,author:{userId:actor,displayName:"합성",at,note:""}}}];expect(()=>parseLeaveSnapshot(s,scope)).toThrow(LeaveCloudError);
 });
 it("gives a reviewer only nominated records while preserving administrator separation", () => {
  const reviewerScope={...scope,userId:vice};const s={...snapshot(),actorId:vice,canReview:true,approvers:[{userId:vice,displayName:"합성 부원장",stage:"vice" as const}],requests:[v2Request()]};
  expect(parseLeaveSnapshot(s,reviewerScope).canManage).toBe(false);
  s.events=[{id:op,requestId:null,userId:actor,action:"grant",note:"unscoped HR event",createdAt:at}];expect(()=>parseLeaveSnapshot(s,reviewerScope)).toThrow(LeaveCloudError);s.events=[];
  s.requests[0].approval.viceApproverId=other;expect(()=>parseLeaveSnapshot(s,reviewerScope)).toThrow(LeaveCloudError);
 });
 it("rejects an old server contract from the live v2 RPC instead of silently accepting stale approvals",async()=>{
  const f=fake(),r=new SupabaseLeaveRepository(f.client);const old={...snapshot(),contractVersion:"leave-1"};delete(old as any).canReview;delete(old as any).approvers;f.rpc.mockResolvedValueOnce({data:old,error:null});await expect(r.load(scope)).rejects.toMatchObject({code:"contract"});
 });
});
