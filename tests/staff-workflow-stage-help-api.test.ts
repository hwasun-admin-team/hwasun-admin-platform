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

it("accepts only the supplier's actual earlier exchanges and rejects identity and time mismatches", async () => {
  const yesterday = new Date(Date.parse(now) - 86400000).toISOString();
  const past = { ...request, id: crypto.randomUUID(), material: "서명부", answeredAt: yesterday,
    requestedAt: yesterday, state: "answered", response: "서명부 저장", canAnswer: false };
  const rpc = vi.fn(async () => ({ data: [{ request: past, reasons: ["material"] }] }));
  const api = createStaffStageHelpApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  expect((await api.history(request))[0].request.material).toBe("서명부");
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_help_history_v1", { p_project_id: project, p_expected_actor_id: actor, p_help_id: id });
  await expect(api.history({ ...request, recipientId: crypto.randomUUID() })).rejects.toMatchObject({code:"access"});
  rpc.mockResolvedValueOnce({data:[{request:{...past, recipientId:crypto.randomUUID()}, reasons:[]}]});
  await expect(api.history(request)).rejects.toMatchObject({code:"unavailable"});
  rpc.mockResolvedValueOnce({data:[{request:{...past, answeredAt:new Date(Date.parse(now)+360000).toISOString()},reasons:[]}]});
  await expect(api.history(request)).rejects.toMatchObject({code:"unavailable"});
});

it("resubmits a verified historical original once and prevents redistribution of another supplier's upload", async () => {
  const sourceId = crypto.randomUUID();
  const data = new File(["abc"],"거래 증빙.txt",{type:"text/plain"});
  const sha256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  const sourceFile: StaffWorkflowFile = {id:crypto.randomUUID(),caseId,kind:"material",stepKey:request.stepKey,
    name:data.name,size:data.size,mime:data.type,sha256,uploadedAt:now,uploaderName:"담당자"};
  const source = {...request,id:sourceId,answeredAt:now,state:"answered",files:[sourceFile],canAnswer:false};
  let committed: StaffWorkflowFile | undefined;
  const uploaded: string[] = [];
  const rpc = vi.fn(async(name:string,args:Record<string,unknown>) => {
    if(name==="portal_staff_workflow_help_v1") return {data:args.p_help_id===sourceId?[source]:[{...request,files:committed?[committed]:[]}]};
    if(name==="portal_staff_workflow_help_file_prepare_v1") {
      expect(args).toMatchObject({p_help_id:id,p_case_id:caseId,p_sha256:sha256,p_name:data.name});
      return {data:{path:[project,caseId,args.p_file_id].join("/"),file:null}};
    }
    if(name==="portal_staff_workflow_file_commit_v1") {
      committed={...sourceFile,id:String(args.p_file_id)}; return {data:committed};
    }
    throw Error("unexpected RPC");
  });
  const client = {rpc,storage:{from:()=>({
    download:vi.fn(async()=>({data})), upload:vi.fn(async(path:string)=>{uploaded.push(path);return {error:null};}),
  })}} as unknown as SupabaseClient;
  const api=createStaffStageHelpApi(client,scope,()=>true);
  const first=await api.reuseFile(id,sourceId,sourceFile.id);
  expect(await api.reuseFile(id,sourceId,sourceFile.id)).toEqual(first);
  expect(first.id).not.toBe(sourceFile.id);
  expect(uploaded).toHaveLength(1);
  source.recipientId=crypto.randomUUID();
  await expect(api.reuseFile(id,sourceId,sourceFile.id)).rejects.toMatchObject({code:"access"});
});

it("uses the selected stage originals only in the request detail and rechecks the grant on download", async () => {
  const bytes = new File(["abc"], "공유 확인표.txt", { type: "text/plain" });
  const file: StaffWorkflowFile = { id: crypto.randomUUID(), caseId, kind: "material", stepKey: request.stepKey, dotKey: "collect",
    name: bytes.name, size: bytes.size, mime: bytes.type, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    uploadedAt: now, uploaderName: "요청자" };
  const original = { ...file, dotTitle: "확인표 수합" };
  let sharedFiles = [original];
  const rpc = vi.fn(async () => ({ data: [{ ...request, files: [], sharedFiles }] }));
  const download = vi.fn(async () => ({ data: bytes }));
  const api = createStaffStageHelpApi({ rpc, storage: { from: () => ({ download }) } } as unknown as SupabaseClient, scope, () => true);
  const current = await api.get(id);
  expect(current.files).toEqual([]);
  expect(current.sharedFiles).toEqual([original]);
  expect(await api.download(current, file)).toBe(bytes);
  sharedFiles = [];
  await expect(api.download(current, file)).rejects.toMatchObject({ code: "access" });
  expect(download).toHaveBeenCalledTimes(1);
  sharedFiles = [{ ...original, stepKey: "another-stage" }];
  await expect(api.get(id)).rejects.toMatchObject({code:"unavailable"});
});

it("uses a stable draft key for an ambiguous send and keeps file notes within the current request projection",async () => {
  const key=crypto.randomUUID(), messageId=crypto.randomUUID(), fileId=crypto.randomUUID();
  const m={id:messageId,helpId:id,senderId:actor,senderName:request.recipientName,body:"파일 메모",fileId,createdAt:now};
  const rpc=vi.fn()
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({data:{id:messageId}})
    .mockResolvedValueOnce({data:[m]}).mockResolvedValueOnce({data:[{...m,helpId:crypto.randomUUID()}]});
  const api=createStaffStageHelpApi({rpc} as unknown as SupabaseClient,scope,()=>true);
  await expect(api.postMessage(request,m.body,fileId,key)).rejects.toMatchObject({code:"unavailable"});
  expect(await api.postMessage(request,m.body,fileId,key)).toEqual({id:messageId});
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[0]).toEqual(["portal_staff_workflow_help_message_send_v1",
    {p_project_id:project,p_expected_actor_id:actor,p_help_id:id,p_request_id:key,p_file_id:fileId,p_body:m.body}]);
  expect(await api.messages(request)).toEqual([]);
  await expect(api.messages(request)).rejects.toMatchObject({code:"unavailable"});
  await expect(api.postMessage({...request,recipientId:crypto.randomUUID()},"다른 사용자")).rejects.toMatchObject({code:"access"});
});

it("reads scoped alert summaries and lets deployments without the optional RPC fall back to the count", async () => {
  const alert = { id, kind: "request", title: "자료 취합", stepTitle: "검수", occurredAt: now };
  const rpc = vi.fn();
  rpc.mockResolvedValueOnce({ data: { count: 20, alerts: [alert] } })
    .mockResolvedValueOnce({ status: 404, error: { code: "PGRST202" } })
    .mockResolvedValueOnce({ data: 20 })
    .mockResolvedValueOnce({ status: 403, error: { code: "42501" } });
  const api = createStaffStageHelpApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  expect(await api.alerts()).toEqual({ count: 20, alerts: [alert] });
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_help_alerts_v1", { p_project_id: project, p_expected_actor_id: actor });
  expect(await api.alerts()).toBeNull();
  expect(await api.count()).toBe(20);
  await expect(api.alerts()).rejects.toMatchObject({ code: "access" });
});
