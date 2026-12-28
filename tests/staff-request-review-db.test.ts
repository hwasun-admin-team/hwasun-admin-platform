import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { setupRequestReview } from "./staff-request-review-db.fixture";
import { createDotCase, dotHelperC, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(setupRequestReview,120_000);
afterAll(() => db.close());

const command = (actor: string, op: object, key = randomUUID()) =>
  asActor<{id: string}>(actor, "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [project, actor, key, op]);
const get = async (actor: string, id: string) =>
  (await asActor<StageHelpRequest[]>(actor, "select public.portal_staff_workflow_help_v1($1,$2,null,$3) result", [project, actor,id]))[0];
const alerts = async (actor: string, id: string) => (await asActor<{alerts:{id:string, occurredAt:string}[]}>(actor,
  "select public.portal_staff_workflow_help_alerts_v1($1,$2) result",[project,actor])).alerts.filter(row=>row.id===id);
const receipt = async (actor: string, id:string) => (await asActor<{rows:{id:string,turnAt:string,dueDate:string}[]}>(actor,
  "select public.portal_staff_work_receipts_v1($1,$2,$3) result",[project,actor,{op:"list"}])).rows.find(row=>row.id===id);
const request = (caseId:string) => ({
  op:"request",caseId,stepKey:sourceStep,recipientId:colleague,note:"수량 확인",material:"거래 명세",
  format:"서명한 PDF",dueOn:"2026-12-27",dotKey:"inspect",expectedDot:{title:"점검",position:1},
});
const closed = {code:"40001"}, denied = {code:"42501"};

it("보완과 재제출이 같은 요청에 귀속되고 이전 확인과 늦은 답변을 재사용하지 않는다", async () => {
  const caseId=await createDotCase();
  const source=await db.query("select * from portal_private.staff_duty_tasks where id=$1",[caseId]);
  const key=randomUUID(), original=request(caseId);
  const {id}=await command(owner,original,key);
  expect(await command(owner,original,key)).toEqual({id});
  await expect(command(owner,original)).rejects.toMatchObject({code:"40001",message:"staff_help_pending_match"});
  await expect(command(owner,{...original,dueOn:"2026-12-28"},key)).rejects.toMatchObject(closed);
  const first=await get(colleague,id);
  expect(first).toMatchObject({state:"requested",format:original.format,dueOn:original.dueOn,canAnswer:true,canOpenCase:false});
  const prior=await receipt(colleague,id);
  expect(prior).toMatchObject({dueDate:original.dueOn});
  await expect(get(dotHelperC,id)).rejects.toMatchObject(denied);
  const [alert]=await alerts(colleague,id);
  expect(await asActor(colleague,"select public.portal_staff_workflow_help_ack_v1($1,$2,$3,$4) result",
    [project,colleague,id,alert.occurredAt])).toBe(true);
  expect(await alerts(colleague,id)).toHaveLength(0);
  const answer={op:"answer",id,note:"최초 답변",expectedRevision:0};
  await command(colleague,answer);
  const revise={op:"revise",id,note:"두 번째 쪽을 추가하세요.",expectedRevision:1};
  expect(await get(owner,id)).toMatchObject({canRevise:true});
  for(const actor of [manager, dotHelperC, colleague]) await expect(command(actor,revise)).rejects.toMatchObject(denied);
  await expect(command(owner,{...revise,expectedRevision:0})).rejects.toMatchObject(closed);
  await expect(command(owner,{...revise,note:" "})).rejects.toMatchObject({code:"22023"});
  const revisionKey=randomUUID();
  await command(owner,revise,revisionKey);
  expect(await command(owner,revise,revisionKey)).toEqual({id});
  await expect(command(owner,revise)).rejects.toMatchObject(closed);
  await expect(command(colleague,answer)).rejects.toMatchObject(closed);
  await expect(command(colleague,{op:"answer",id,note:"예전 창"})).rejects.toMatchObject(closed);
  await expect(command(owner,{op:"resolve",id,expectedRevision:1})).rejects.toMatchObject(closed);
  expect(await alerts(colleague,id)).toHaveLength(1);
  expect((await receipt(colleague,id))!.turnAt).not.toBe(prior!.turnAt);
  const returned=await get(colleague,id);
  expect(returned).toMatchObject({state:"requested",reviewNote:revise.note,replyRevision:2,response:"",answeredAt:null});
  expect((await get(owner,id)).reviewedAt).toEqual(returned.reviewedAt);
  await expect(asActor(owner,"select superseded_response result from portal_private.staff_help_reviews",[])).rejects.toMatchObject(denied);
  expect((await db.query("select superseded_response from portal_private.staff_help_reviews where help_id=$1",[id])).rows)
    .toEqual([{superseded_response:answer.note}]);
  await command(colleague,{...answer,note:"서명 보완",expectedRevision:2});
  expect(await alerts(owner,id)).toHaveLength(1);
  await command(owner,{op:"resolve",id,expectedRevision:3});
  await expect(command(colleague,{...answer,expectedRevision:4})).rejects.toMatchObject(closed);
  const result=await get(owner,id);
  expect(result).toMatchObject({response:"서명 보완",state:"resolved",replyRevision:4});
  expect(await get(colleague,id)).toMatchObject({id,state:"resolved",response:result.response,answeredAt:result.answeredAt,resolvedAt:result.resolvedAt});
  expect((await db.query("select * from portal_private.staff_duty_tasks where id=$1",[caseId])).rows).toEqual(source.rows);
});
it("이전 요청 형식은 유지하고 잘못된 날짜와 형식을 거부한다", async()=>{
  const caseId=await createDotCase();
  const {id}=await command(owner,{op:"request",caseId,recipientId:colleague,stepKey:sourceStep,note:"예전 요청"});
  expect(await get(colleague,id)).toMatchObject({format:null,dueOn:null,canRevise:false});
  for(const invalid of [{dueOn:"2026-02-30"},{format:"x".repeat(81)},{format:"파일\n메모"}])
    await expect(command(owner,{...request(caseId),...invalid})).rejects.toMatchObject({code:"22023"});
});

it("수신자의 미제출 첨부 회수로 취소된 요청이나 접근 권한이 되살아나지 않는다", async()=>{
  const caseId=await createDotCase(), {id}=await command(owner,request(caseId));
  const file=randomUUID();
  const {path}=await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'합성.txt','text/plain',3,$7) result",
    [project,colleague,caseId,id,file,sourceStep,"b".repeat(64)]);
  await asActor(colleague,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,colleague,{size:3,mimetype:"text/plain"}]);
  await asActor(colleague,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,colleague,caseId,file]);
  expect((await get(owner,id)).files).toHaveLength(0);
  await command(owner,{op:"resolve",id,expectedRevision:0});
  await asActor(colleague,"select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{kind:"stage",targetId:id,fileId:null,expectedFiles:[file],expectedRevision:1}]);
  expect(await get(colleague,id)).toMatchObject({state:"resolved",canAnswer:false,files:[]});
  for(const actor of [owner,colleague,dotHelperC,manager]) expect(await asActor(actor,
    "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",[path])).toBe(false);
  expect(await alerts(colleague,id)).toHaveLength(0);
  await expect(command(colleague,{op:"answer",id,note:"취소 후",expectedRevision:2})).rejects.toMatchObject(closed);
});

it("권한 있는 유사 사례 세 건만 이력에 포함하고 회수하면 기존 추천에서 제외한다", async()=>{
  const history=(id:string)=>asActor<{request:StageHelpRequest,reasons:string[]}[]>(colleague,
    "select public.portal_staff_workflow_help_history_v1($1,$2,$3) result",[project,colleague,id]);
  const included:string[]=[];
  for (const recipientId of [colleague,colleague,colleague,dotHelperC]) {
    const {id}=await command(owner,{...request(await createDotCase()),recipientId});
    await command(recipientId,{op:"answer",id,note:recipientId===colleague?"서명 완료":"보이면 안 되는 답변",expectedRevision:0});
    if(recipientId===colleague) included.push(id);
  }
  const {id}=await command(owner,request(await createDotCase()));
  const rows=await history(id);
  expect(rows.filter(row=>included.includes(row.request.id))).toHaveLength(3);
  expect(rows.every(row=>row.reasons.length>0)).toBe(true);
  expect(JSON.stringify(rows)).not.toContain("보이면 안 되는 답변");
  await asActor(colleague,"select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{kind:"stage",targetId:included[1],fileId:null,expectedFiles:[],expectedRevision:1}]);
  expect((await history(id)).some(row=>row.request.id===included[1])).toBe(false);
});

it("명시적으로 확인한 제출 원본만 결과에 표시하며 다른 요청·중복·다른 회차는 거부한다",async()=>{
  const caseId=await createDotCase(), {id}=await command(owner,request(caseId));
  const attach=async()=>{
    const file=randomUUID();
    const {path}=await asActor<{path:string}>(colleague,
      "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'제출.txt','text/plain',3,$7) result",
      [project,colleague,caseId,id,file,sourceStep,file.replaceAll("-","").repeat(2)]);
    await asActor(colleague,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
      [path,colleague,{size:3,mimetype:"text/plain"}]);
    await asActor(colleague,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,colleague,caseId,file]);
    return file;
  };
  const first=await attach(), second=await attach();
  await command(colleague,{op:"answer",id,note:"자료 확인",expectedRevision:0});
  const before=(await get(owner,id)).files;
  const resolve={op:"resolve",id,expectedRevision:1,outcomeFileIds:[second]};
  await expect(command(manager,resolve)).rejects.toMatchObject(denied);
  await expect(command(owner,{...resolve,outcomeFileIds:[first,first]})).rejects.toMatchObject(denied);
  await expect(command(owner,{...resolve,outcomeFileIds:[randomUUID()]})).rejects.toMatchObject(denied);
  const key=randomUUID();
  await command(owner,resolve,key);
  expect(await command(owner,resolve,key)).toEqual({id});
  for(const actor of [owner,colleague]) {
    const after=(await get(actor,id)).files;
    expect(after.map(f=>f.sha256)).toEqual(before.map(f=>f.sha256));
    expect(after.filter(f=>f.acceptedForOutcome).map(f=>f.id)).toEqual([second]);
  }
  await expect(get(dotHelperC,id)).rejects.toMatchObject(denied);
});
it("대표 담당 변경 뒤 기존 요청의 늦은 응답·대화·업로드를 차단한다",async()=>{
  const caseId=await createDotCase(), {id}=await command(owner,request(caseId));
  await db.query("update portal_private.staff_duty_tasks set assignee_id=$1 where id=$2",[dotHelperC,caseId]);
  expect(await get(colleague,id)).toMatchObject({canAnswer:false,canPostMessage:false});
  await expect(command(colleague,{op:"answer",id,note:"늦은 응답",expectedRevision:0})).rejects.toMatchObject(denied);
  await expect(asActor(colleague,"select public.portal_staff_workflow_help_message_send_v1($1,$2,$3,$4,$5,null) result",
    [project,colleague,id,randomUUID(),"늦은 메시지"])).rejects.toMatchObject(closed);
  await expect(asActor(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'예전.txt','text/plain',3,$7) result",
    [project,colleague,caseId,id,randomUUID(),sourceStep,"c".repeat(64)])).rejects.toMatchObject(closed);
});

const storeFile = (actor:string,path:string) => asActor(actor,
  "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
  [path,actor,{size:3,mimetype:"text/plain"}]);
const commitFile = (actor:string,caseId:string,file:string) => asActor(actor,
  "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,actor,caseId,file]);

it.each(["대표 담당 변경","요청자 계정 정지","공유 원본 권한 회수"])("%s 후 기존 파일 예약도 업로드·확정할 수 없고 미응답 알림과 접수가 사라진다", async reason=>{
  const caseId=await createDotCase(), source=randomUUID();
  const {path:sourcePath}=await asActor<{path:string}>(owner,
    "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,'inspect','요청자료.txt','text/plain',3,$6) result",
    [project,owner,caseId,source,sourceStep,"d".repeat(64)]);
  await storeFile(owner,sourcePath);
  await commitFile(owner,caseId,source);
  const acl = (selected:boolean,revision:number)=>asActor(owner,
    "select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set',$5,$6,$7) result",
    [project,owner,caseId,source,selected?"selected":"private",selected?[colleague]:[],revision]);
  await acl(true,0);
  const {id}=await command(owner,{...request(caseId),sharedFileIds:[source]});
  const reserve=async()=>{
    const file=randomUUID();
    const {path}=await asActor<{path:string}>(colleague,
      "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'미확정.txt','text/plain',3,$7) result",
      [project,colleague,caseId,id,file,sourceStep,file.replaceAll("-","").repeat(2)]);
    return {file,path};
  };
  const beforeUpload=await reserve(), beforeCommit=await reserve();
  await storeFile(colleague,beforeCommit.path);
  expect(await alerts(colleague,id)).toHaveLength(1);
  expect(await receipt(colleague,id)).toBeDefined();
  expect(await get(colleague,id)).toMatchObject({canAnswer:true,sharedFiles:[{id:source}]});
  try {
    if(reason==="대표 담당 변경") await db.query("update portal_private.staff_duty_tasks set assignee_id=$1 where id=$2",[dotHelperC,caseId]);
    if(reason==="요청자 계정 정지") await db.query("update public.portal_access_accounts set status='revoked' where user_id=$1",[owner]);
    if(reason==="공유 원본 권한 회수") {
      await acl(false,1);
      expect((await get(colleague,id)).sharedFiles).toEqual([]);
      expect(await asActor(colleague,"select exists(select from storage.objects where name=$1) result",[sourcePath])).toBe(false);
    }
    expect(await get(colleague,id)).toMatchObject({canAnswer:false,canPostMessage:false});
    expect(await alerts(colleague,id)).toHaveLength(0);
    expect(await receipt(colleague,id)).toBeUndefined();
    await expect(reserve()).rejects.toMatchObject(closed);
    await expect(storeFile(colleague,beforeUpload.path)).rejects.toMatchObject(denied);
    await expect(commitFile(colleague,caseId,beforeCommit.file)).rejects.toMatchObject(denied);
    await expect(command(colleague,{op:"answer",id,note:"늦은 답변",expectedRevision:0})).rejects.toMatchObject(denied);
    expect((await db.query("select committed_at from portal_private.staff_workflow_files where help_request_id=$1",[id])).rows)
      .toEqual([{committed_at:null},{committed_at:null}]);
  } finally {
    if(reason==="요청자 계정 정지") await db.query("update public.portal_access_accounts set status='active' where user_id=$1",[owner]);
  }
  if(reason==="공유 원본 권한 회수") {
    await acl(true,2);
    expect(await alerts(colleague,id)).toHaveLength(1);
    expect(await receipt(colleague,id)).toBeDefined();
    await commitFile(colleague,caseId,beforeCommit.file);
    await command(colleague,{op:"answer",id,note:"다시 확인",expectedRevision:0});
    expect((await get(owner,id)).files.map(file=>file.id)).toEqual([beforeCommit.file]);
  }
});
