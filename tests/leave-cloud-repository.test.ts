import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LeaveCloudError, parseLeaveSnapshot, SupabaseLeaveRepository } from "../src/leave-cloud-repository";
import type { LeaveCommand, LeaveScope, LeaveSnapshot } from "../src/leave-types";
const actor = "74000000-0000-4000-8000-000000000001", project = "75000000-0000-4000-8000-000000000001", other = "74000000-0000-4000-8000-000000000002", op = "76000000-0000-4000-8000-000000000001";
const scope: LeaveScope = { userId: actor, projectId: project };
const snapshot = (): LeaveSnapshot => ({ contractVersion:"leave-1",projectId:project,actorId:actor,initialized:false,canInitialize:true,canManage:false,managerIds:[],profiles:[],grants:[],requests:[],events:[] });
function fake() {
 let onAuth: (event: string,session: any) => void = () => {};
 const getUser=vi.fn(async()=>({data:{user:{id:actor}},error:null}));
 const rpc=vi.fn(async(_name:string,_args:unknown)=>({data:snapshot() as unknown,error:null as unknown}));
 const unsubscribe=vi.fn();
 const client={ auth:{getUser,onAuthStateChange:vi.fn((fn:typeof onAuth)=>{onAuth=fn;return{data:{subscription:{unsubscribe}}};})},rpc } as unknown as SupabaseClient;
 return{client,getUser,rpc,unsubscribe,auth:(id:string|null)=>onAuth(id?"SIGNED_IN":"SIGNED_OUT",id?{user:{id}}:null)};
}
describe("leave repository trust and retry boundaries",()=>{
 it("verifies actual Auth user and sends fixed project/actor to RPC",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);await r.load(scope);expect(f.rpc).toHaveBeenCalledWith("portal_leave_read",{p_project_id:project,p_expected_actor_id:actor});r.dispose();expect(f.unsubscribe).toHaveBeenCalledOnce();});
 it("retains drafts on retryable authentication errors, rejects verified mismatched actors",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);f.getUser.mockResolvedValueOnce({data:{user:null},error:{name:"AuthRetryableFetchError",status:503}} as any);await expect(r.load(scope)).rejects.toMatchObject({code:"unavailable"});expect(f.rpc).not.toHaveBeenCalled();f.getUser.mockResolvedValueOnce({data:{user:{id:other}},error:null});await expect(r.load(scope)).rejects.toMatchObject({code:"access"});});
 it("discards a late server response after signout and identifies possible committed write",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);let finish:(v:any)=>void=()=>{};f.rpc.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));const pending=r.command(scope,{type:"initialize"},op);await vi.waitFor(()=>expect(f.rpc).toHaveBeenCalledOnce());f.auth(null);finish({data:snapshot(),error:null});await expect(pending).rejects.toMatchObject({code:"access",mayHaveCommitted:true});});
 it("keeps operation identity across an uncertain transport response and explicit retry",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);f.rpc.mockRejectedValueOnce(new Error("offline"));await expect(r.command(scope,{type:"initialize"},op)).rejects.toMatchObject({code:"indeterminate",mayHaveCommitted:true});await r.command(scope,{type:"initialize"},op);expect(f.rpc.mock.calls[0][1]).toEqual(f.rpc.mock.calls[1][1]);await expect(r.command(scope,{type:"setManager",userId:other,enabled:true},op)).rejects.toMatchObject({code:"conflict"});});
 it("rejects other users' personal records in a self-scoped server response",()=>{const v=snapshot();v.profiles=[{userId:other,displayName:"합성 이름",affiliation:"합성",jobTitle:"합성",hiredOn:"2020-01-01",verified:false,revision:1}];expect(()=>parseLeaveSnapshot(v,scope)).toThrow(LeaveCloudError);});
 it("does not treat malformed write confirmation as a safe failed write",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);f.rpc.mockResolvedValueOnce({data:{...snapshot(),projectId:other},error:null});await expect(r.command(scope,{type:"initialize"},op)).rejects.toMatchObject({code:"contract",mayHaveCommitted:true});});
 it("classifies explicit validation and revision failures as uncommitted",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);f.rpc.mockResolvedValueOnce({data:null,error:{code:"22023"}});await expect(r.command(scope,{type:"initialize"},op)).rejects.toMatchObject({code:"validation",mayHaveCommitted:false});f.rpc.mockResolvedValueOnce({data:null,error:{code:"40001"}});await expect(r.command(scope,{type:"initialize"},op)).rejects.toMatchObject({code:"conflict",mayHaveCommitted:false});});
 it("snapshots an input command before asynchronous auth so later edits cannot change the operation",async()=>{const f=fake(),r=new SupabaseLeaveRepository(f.client);let complete:(v:any)=>void=()=>{};f.getUser.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}));const c:LeaveCommand={type:"setManager",userId:other,enabled:true};const pending=r.command(scope,c,op);c.enabled=false;complete({data:{user:{id:actor}},error:null});await pending;expect((f.rpc.mock.calls[0][1] as any).p_command.enabled).toBe(true);});
});
