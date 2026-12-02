import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { createStaffStageHelpApi, type StageHelpRequest } from "../src/staff-workflow-stage-help-api";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";

const actor = crypto.randomUUID(), project = crypto.randomUUID(), caseId = crypto.randomUUID(), id = crypto.randomUUID();
const scope = {userId:actor,projectId:project}, now = new Date().toISOString();
const request: StageHelpRequest = { id,caseId,caseTitle:"지출 증빙",stepKey:"review",stepTitle:"구매 증빙 대조",dotKey:null,dotTitle:null,
  senderId:crypto.randomUUID(),senderName:"요청자",recipientId:actor,recipientName:"담당자",note:"원본 첨부",response:"",
  requestedAt:now,answeredAt:null,resolvedAt:null,resolverName:null,state:"requested",files:[],
  canAnswer:true,canResolve:false,canOpenCase:false };

it("rejects stale sessions and mismatched task/request/inbox identities",async () => {
  let active = true;
  const rpc = vi.fn(async () => ({data:[request]}));
  const api = createStaffStageHelpApi({rpc} as unknown as SupabaseClient,scope,()=>active);
  expect(await api.get(id)).toEqual(request);
  await expect(api.get(crypto.randomUUID())).rejects.toMatchObject({code:"unavailable"});
  await expect(api.byCase(crypto.randomUUID())).rejects.toMatchObject({code:"unavailable"});
  rpc.mockResolvedValueOnce({data:[{...request,recipientId:crypto.randomUUID()}]});
  await expect(api.inbox()).rejects.toMatchObject({code:"unavailable"});
  rpc.mockImplementationOnce(async () => { active=false; return {data:[request]}; });
  await expect(api.inbox()).rejects.toMatchObject({code:"access"});
});

it("uses the addressed stage reservation for upload, returns the confirmed original and rechecks its grant after downloading",async () => {
  const bytes = new File(["abc"],"보완 자료.txt",{type:"text/plain"});
  let saved: StaffWorkflowFile;
  let access = true;
  const rpc = vi.fn(async(name:string,args:Record<string,unknown>) => {
    expect(args).toMatchObject({p_project_id:project,p_expected_actor_id:actor});
    if(name==="portal_staff_workflow_help_file_prepare_v1") {
      expect(args).toMatchObject({p_case_id:caseId,p_step_key:"review",p_help_id:id,p_kind:"material",p_name:bytes.name,p_size:3});
      saved={id:String(args.p_file_id),caseId,kind:"material",stepKey:"review",name:bytes.name,mime:"text/plain",size:3,
        sha256:String(args.p_sha256),uploadedAt:now,uploaderName:"담당자"};
      return {data:{path:[project,caseId,saved.id].join("/"),file:null}};
    }
    if(name==="portal_staff_workflow_file_commit_v1") return {data:saved};
    if(name==="portal_staff_workflow_help_v1") return {data:[{...request,files:access?[saved]:[]}]};
    throw Error("unexpected RPC");
  });
  const upload=vi.fn(async () => ({error:null}));
  const download=vi.fn(async () => ({data:bytes}));
  const client={rpc,storage:{from:()=>({upload,download})}} as unknown as SupabaseClient;
  const api=createStaffStageHelpApi(client,scope,()=>true);
  const original=await api.upload(request,bytes);
  expect(upload).toHaveBeenCalledOnce();
  expect(original.name).toBe(bytes.name);
  expect((await api.get(id)).files).toEqual([original]);
  expect(await api.download(request,original)).toBe(bytes);
  download.mockImplementationOnce(async () => { access=false; return {data:bytes}; });
  await expect(api.download(request,original)).rejects.toMatchObject({code:"access"});
  await expect(api.upload({...request,canAnswer:false},bytes)).rejects.toMatchObject({code:"access"});
});
