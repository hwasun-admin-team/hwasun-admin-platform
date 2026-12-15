import { PGlite } from "@electric-sql/pglite";
import { loadPurchaseExecutionDatabase } from "./staff-purchase-execution-db.fixture";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { emptyDutyMetadata, type DutyMetadata } from "../src/shared-duty-metadata";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

const migration = (file:string) => readFileSync("supabase/migrations/" + file + ".sql","utf8");
const steps = workflowProcedures.general.steps;
const stepKey = steps[0].key;
type Command = Record<string,unknown>;

beforeAll(async () => {
  await openStaffWorkflowDatabase();
  await loadPurchaseExecutionDatabase();
  await db.exec(migration("20261202074455_staff_workflow_expenditure"));
},30000);
afterAll(()=>db.close());

const exec = (actor:string,command:Command,key=randomUUID()) => asActor<{caseId:string;requestId:string;revision:number}>(actor,
  "select public.portal_staff_purchase_execution_command_v1($1,$2,$3,$4) result",[project,actor,key,JSON.stringify(command)]);
const get = (actor:string,caseId:string) => asActor<{execution:{state:string;reviewNote:string;preregistration:string;eligibleHandoffIds:string[];
  receiptFileId:string|null;statementFileId:string|null;purchaseDocument:{lines:unknown[]};canSubmit:boolean;lines:{received:number}[]}}>(actor,
  "select public.portal_staff_purchase_execution_v1($1,$2,$3) result",[project,actor,caseId]);
const handoff = (actor:string,command:Command) => asActor<{id:string}>(actor,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
  [project,actor,randomUUID(),JSON.stringify(command)]);
async function createCase() {
  const cmd = {op:"create",task:{op:"create",title:"소모품 구매",assigneeId:owner,dueOn:"2026-12-11",visibility:"private"},
    category:"general",year:2026,mode:"new",sourceCaseId:null,basisVersion:workflowProcedures.general.version,steps};
  return (await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),JSON.stringify(cmd)])).id;
}
async function purchase(sourceId=randomUUID(),itemId=randomUUID(),lineNo=1,lineCount=1) {
  const orderId=randomUUID(),data={name:"합성 비품",spec:"",unit:"개",active:true};
  const terms = {id:orderId,itemId,quantity:2,vendor:"합성 업체",memo:"",orderedOn:"2026-11-01",dueOn:"",itemName:data.name,spec:"",unit:"개",
    request:{id:sourceId,quantity:2,vendor:"합성 업체",unitPrice:1000,lineNo,lineCount,requestedOn:"2026-11-01",
      requester:"담당자",category:"비품",remarks:""}};
  const note="HEDU-PO!1 "+JSON.stringify(terms);
  await db.query("insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_at,updated_by) values($1,'item',$2,$3,1,now(),$4)",
    [project,itemId,JSON.stringify(data),owner]);
  await db.query("insert into public.portal_inventory_item_numbers values($1,$2)",[project,itemId]);
  await db.query("insert into public.portal_inventory_reorder_intents values($1,$2,'ordered',$3)",[project,itemId,note]);
  return {sourceId,orderId,itemId,note};
}
async function receive(po:Awaited<ReturnType<typeof purchase>>,quantity:number) {
  const key=po.orderId.slice(0,28)+(po.orderId.endsWith("00000001")?"00000002":"00000001");
  const data={lines:[{itemId:po.itemId,quantity}],notes:po.note};
  await db.query("insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_at,updated_by) values($1,'purchase',$2,$3,1,now(),$4)",
    [project,key,JSON.stringify(data),owner]);
}
async function file(caseId:string,image:boolean) {
  const id=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,step_key,kind,filename,mime,size_bytes,sha256,
  uploader,uploader_name,committed_at) values($1,$2,$3,$4,'material',$5,$6,4,$7,$8,'담당자',now())`,
    [project,caseId,id,stepKey,image?"검수.jpg":"발급.pdf",image?"image/jpeg":"application/pdf","a".repeat(64),owner]);
  return id;
}
it("separates payment and pre-registration from physical stock, validates photos, accepts corrected case-wide evidence and a single transaction statement",async()=>{
  const caseId=await createCase(),po=await purchase(), proof=await file(caseId,false), photo=await file(caseId,true);
  const cmd=(op:string,expectedRevision:number,rest:Command={})=>({op,caseId,expectedRevision,...rest});
  const key=randomUUID(), link={op:"link",caseId,requestId:po.sourceId,channel:"online"};
  expect(await exec(owner,link,key)).toEqual(await exec(owner,link,key));
  expect((await get(colleague,caseId)).execution.purchaseDocument.lines).toHaveLength(1);
  expect((await get(colleague,caseId)).execution.lines).toEqual([]);
  await expect(exec(owner,cmd("pay",1,{paidOn:"2026-11-01",note:"카드 확인"}))).rejects.toMatchObject({code:"42501"});
  await exec(colleague,cmd("pay",1,{paidOn:"2026-11-01",note:"카드 확인"}));
  await expect(exec(owner,cmd("preregister",2,{documentFileId:randomUUID()}))).rejects.toThrow("documents_required");
  await exec(owner,cmd("preregister",2,{documentFileId:proof}));
  expect((await get(owner,caseId)).execution).toMatchObject({preregistration:"before_delivery",lines:[{received:0}]});
  await expect(exec(owner,cmd("inspect",3,{photoFileId:photo}))).rejects.toThrow("stock_incomplete");
  await expect(db.query("update portal_private.staff_workflow_cases set status='closed',outcome='끝' where id=$1",[caseId])).rejects.toThrow("review_required");
  await receive(po,2);
  await expect(exec(owner,cmd("inspect",3,{photoFileId:proof}))).rejects.toThrow("photo_required");
  await exec(owner,cmd("inspect",3,{photoFileId:photo}));
  await exec(owner,cmd("place",4,{location:"자료실 A"}));
  const pack=(ids:string[],replacesId?:string)=>handoff(owner,{op:"send",caseId,stepKey,recipientId:colleague,
    fileScope:"case",fileIds:ids,note:"최종 파일철",...(replacesId?{replacesId}:{})});
  const original=await pack([proof,photo]);
  const submit=(rev:number,id:string,doc:string|null)=>cmd("submit",rev,{handoffId:id,receiptFileId:null,statementFileId:doc});
  await expect(exec(owner,submit(5,original.id,null))).rejects.toThrow("documents_required");
  await expect(exec(owner,submit(5,original.id,photo))).rejects.toThrow("documents_required");
  await exec(owner,submit(5,original.id,proof));
  await handoff(colleague,{op:"accept",handoffId:original.id,note:"일반 접수"});
  await expect(exec(owner,cmd("approve",6,{note:""}))).rejects.toMatchObject({code:"42501"});
  await expect(exec(manager,cmd("approve",6,{note:""}))).rejects.toMatchObject({code:"42501"});
  await handoff(colleague,{op:"return",handoffId:original.id,note:"자료를 보완해 주세요"});
  expect((await get(owner,caseId)).execution).toMatchObject({state:"returned",reviewNote:"자료를 보완해 주세요"});
  const incomplete=await pack([proof],original.id);
  await expect(exec(owner,submit(7,incomplete.id,proof))).rejects.toThrow("photo_required");
  await handoff(colleague,{op:"return",handoffId:incomplete.id,note:"검수 사진 추가"});
  const corrected=await pack([proof,photo],incomplete.id);
  expect((await get(owner,caseId)).execution.eligibleHandoffIds).toContain(corrected.id);
  await exec(owner,submit(7,corrected.id,proof));
  const approve=cmd("approve",8,{note:"지출 확인"});
  const retry=randomUUID();
  expect(await exec(colleague,approve,retry)).toEqual(await exec(colleague,approve,retry));
  expect((await get(owner,caseId)).execution).toMatchObject({state:"approved",receiptFileId:null,statementFileId:proof});
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='확인' where id=$1",[caseId]);
});
it("rejects partial request groups, allows retrospective catalog association, preserves unrelated archive closure",async()=>{
  const caseId=await createCase(),otherCase=await createCase(),requestId=randomUUID();
  const first=await purchase(requestId,randomUUID(),1,2),doc=await file(caseId,false);
  const link={op:"link",caseId,requestId,channel:"offline"};
  await expect(exec(owner,link)).rejects.toThrow("request_incomplete");
  const second=await purchase(requestId,randomUUID(),2,2);
  await receive(first,2); await receive(second,1);
  await exec(owner,link);
  await exec(manager,{op:"pay",caseId,expectedRevision:1,paidOn:"2026-11-01",note:"기존 결제 확인"});
  await exec(owner,{op:"preregister",caseId,expectedRevision:2,documentFileId:doc});
  expect((await get(owner,caseId)).execution.preregistration).toBe("retrospective");
  await expect(exec(owner,{op:"inspect",caseId,expectedRevision:3,photoFileId:await file(caseId,true)})).rejects.toThrow("stock_incomplete");
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='끝' where id=$1",[otherCase]);
  expect(await get(owner,otherCase)).toMatchObject({execution:null,canLink:false});
});

it("corrects or cancels only before payment and retains the original orders, history and replay receipts",async()=>{
  const a=await createCase(),b=await createCase(),c=await createCase(),first=await purchase(),replacement=await purchase();
  const byDocument=(id:string)=>asActor<{execution:null|{caseId:string}}>(owner,"select public.portal_staff_purchase_execution_v1($1,$2,null,$3) result",[project,owner,id]);
  const link={op:"link",caseId:a,requestId:first.sourceId,channel:"online"},linkKey=randomUUID();
  await exec(owner,link,linkKey);
  const replace={op:"replace",caseId:a,requestId:replacement.sourceId,channel:"offline",expectedRevision:1};
  const replaceKey=randomUUID();
  expect(await exec(owner,replace,replaceKey)).toEqual(await exec(owner,replace,replaceKey));
  expect(await exec(owner,link,linkKey)).toMatchObject({requestId:first.sourceId,revision:1});
  expect((await byDocument(first.sourceId)).execution).toBeNull();
  expect((await byDocument(replacement.sourceId)).execution?.caseId).toBe(a);
  expect((await get(owner,a)).execution).toMatchObject({state:"requested",channel:"offline",lines:[{itemId:replacement.itemId,received:0}],
    history:[{action:"link"},{action:"replace",note:expect.stringContaining(first.sourceId)}]});
  await expect(exec(owner,{...replace,expectedRevision:1})).rejects.toThrow("revision_conflict");
  await exec(owner,{op:"cancel",caseId:a,expectedRevision:2,note:"신청 대상 변경"});
  expect(await byDocument(replacement.sourceId)).toMatchObject({execution:null});
  expect(await get(owner,a)).toMatchObject({canLink:true,execution:{state:"cancelled",canPay:false,lines:[],purchaseDocument:null}});
  const again=await exec(owner,{...replace,requestId:first.sourceId,expectedRevision:3});
  expect(again).toMatchObject({revision:4,requestId:first.sourceId});
  await exec(owner,{op:"cancel",caseId:a,expectedRevision:4,note:"일반 업무로 종료"});
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='끝' where id=$1",[a]);
  expect(await get(owner,a)).toMatchObject({canLink:false});
  await exec(owner,{...link,caseId:b});
  await exec(owner,{...link,caseId:c,requestId:replacement.sourceId});
  await exec(manager,{op:"pay",caseId:b,expectedRevision:1,paidOn:"2026-11-01",note:"결제 확인"});
  await expect(exec(owner,{...replace,caseId:b,expectedRevision:2})).rejects.toThrow("payment_locked");
  await expect(exec(owner,{op:"cancel",caseId:b,expectedRevision:2,note:"취소"})).rejects.toThrow("payment_locked");
  expect((await get(owner,b)).execution).toMatchObject({state:"paid",lines:[{itemId:first.itemId,received:0}]});
});

it("distinguishes unclassified work, declared expenditure and an active purchase while preserving the actor's decision and evidence provenance", async () => {
  const id = await createCase(), source = await createCase();
  const getCase = (actor: string, target: string) =>
    asActor<{case: {expenditure: boolean | null; purchaseLinked?: boolean}; history: {action: string; note: string; completedDots?: string[]}[]}>(actor,
      "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, actor, target]);
  const change = (actor: string, command: Command, request = randomUUID()) => asActor<{revision:number}>(actor,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project, actor, request, JSON.stringify(command)]);
  const noExpense = {op:"setExpenditure", id, expenditure:false, expectedRevision:1}, request = randomUUID();
  expect((await getCase(owner,id)).case.expenditure).toBeNull();
  await expect(change(colleague,noExpense)).rejects.toMatchObject({code:"42501"});
  expect(await change(owner,noExpense,request)).toEqual(await change(owner,noExpense,request));
  expect((await getCase(owner,id)).case.expenditure).toBe(false);
  await expect(change(owner,{...noExpense,expenditure:true})).rejects.toThrow("revision_conflict");
  const po = await purchase();
  await exec(owner,{op:"link",caseId:id,requestId:po.sourceId,channel:"offline"});
  expect((await getCase(owner,id)).case).toMatchObject({expenditure:true,purchaseLinked:true});
  await expect(change(manager,{...noExpense,expectedRevision:2})).rejects.toThrow("purchase_expenditure");
  await exec(owner,{op:"cancel",caseId:id,expectedRevision:1,note:"취소"});
  expect((await getCase(owner,id)).case.expenditure).toBe(false);
  await change(manager,{...noExpense,expectedRevision:2,expenditure:true});
  expect((await getCase(owner,id)).history.at(-1)).toMatchObject({action:"setExpenditure",note:"지출 있음"});

  const dot = {key:"proof",title:"증빙 확인",important:false,done:false};
  const edit = {op:"editTimeline",action:"update",id:source,stepKey,title:steps[0].title,estimatedMinutes:null};
  await change(owner,{...edit,expectedRevision:1,subtasks:[dot]});
  await change(owner,{...edit,expectedRevision:2,subtasks:[{...dot,done:true}]});
  await change(owner,{...edit,expectedRevision:3,title:"새 단계 이름",subtasks:[{...dot,done:true}]});
  expect((await getCase(owner,source)).history.filter(event=>event.completedDots?.length)).toHaveLength(1);
  await handoff(owner,{op:"link",caseId:id,stepKey,dutyId:source,childIndex:null,occurrenceOn:null,fileIds:[]});
  const flow = await asActor<{links:{assigneeName:string; completedByName: string | null}[]}>(owner,
    "select public.portal_staff_workflow_flow_v1($1,$2,$3) result",[project,owner,id]);
  expect(flow.links[0].assigneeName).toBeTruthy();
  expect(flow.links[0].completedByName).toBeNull();

  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='증빙 완료' where id=$1", [id]);
  const repeat = await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),JSON.stringify({op:"create",task:{op:"create",title:"다음 회차",assigneeId:owner,dueOn:null,visibility:"private"},
      mode:"repeat",sourceCaseId:id,category:"general",year:2026,basisVersion:workflowProcedures.general.version,steps})]);
  expect((await getCase(owner,repeat.id)).case.expenditure).toBe(true);
  await change(owner,{op:"setExpenditure",id:repeat.id,expectedRevision:1,expenditure:null});
  expect((await getCase(owner,repeat.id)).case.expenditure).toBeNull();
});

it("keeps calendar budget edits outside the purchase register while linking and paying an actual purchase",async()=>{
  for (const name of ["20261202074312_staff_workflow_stage_help","20261202074735_staff_workflow_document_formats",
    "20261203031500_staff_workflow_material_library","20261203051000_staff_workflow_map","20261203060500_staff_duty_coassignees",
    "20261203071000_staff_workflow_whiteboard","20261203071001_staff_workflow_related_bands",
    "20261204002505_staff_map_layout_projection","20261204025721_staff_workflow_map_defaults",
    "20261204025747_staff_workflow_map_reference_files","20261204030731_staff_workflow_map_source_procedure",
    "20261207111000_staff_duty_metadata"]) await db.exec(migration(name));
  const caseId=await createCase(),po=await purchase();
  const plan=async()=>(await asActor<{tasks:{id:string;revision:number;metadata:DutyMetadata;purchaseLinked:boolean}[]}>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,$3) result",[project,owner,"mine"])).tasks.find(t=>t.id===caseId)!;
  const edit=(expectedRevision:number,metadata:DutyMetadata)=>asActor(owner,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"editDetails",id:caseId,childIndex:null,expectedRevision,metadata}]);
  const before=await plan();
  await exec(owner,{op:"link",caseId,requestId:po.sourceId,channel:"online"});
  const active=await plan();
  expect(active).toMatchObject({purchaseLinked:true,metadata:{expenditure:true}});
  await expect(edit(before.revision,emptyDutyMetadata)).rejects.toThrow("revision_conflict");
  await expect(edit(active.revision,emptyDutyMetadata)).rejects.toThrow("purchase_expenditure");
  await edit(active.revision,{...active.metadata,budgetSource:"교육청",paymentMethod:"카드",amount:0});
  expect((await get(owner,caseId)).execution).toMatchObject({state:"requested",lines:[{received:0}]});
  await exec(colleague,{op:"pay",caseId,expectedRevision:1,paidOn:"2026-11-01",note:"합성 결제"});
  expect((await plan()).metadata).toMatchObject({expenditure:true,budgetSource:"교육청",paymentMethod:"카드",amount:0});
  expect((await get(owner,caseId)).execution).toMatchObject({state:"paid",lines:[{received:0}]});
},30000);

it("restores a synthetic purchase in isolation with its original receipt, access boundaries and no extra payment", async () => {
  const caseId = await createCase(), order = await purchase();
  const link = { op: "link", caseId, requestId: order.sourceId, channel: "online" };
  const key = randomUUID(), receipt = await exec(owner, link, key);
  const queue = (actor: string, instance: PGlite) => asActor<{ cases: { caseId: string; requestId: string; canPay: boolean }[] }>(
    actor, "select public.portal_staff_purchase_queue_v1($1,$2) result", [project, actor], instance);
  const before = await queue(colleague, db);
  expect(before.cases.filter(row => row.caseId === caseId)).toEqual([
    expect.objectContaining({ requestId: order.sourceId, canPay: true }),
  ]);
  expect(await queue(owner, db)).toEqual({ cases: [] });

  // No disk, object store, external URL or live database. A second, disposable
  // SQL instance receives only the in-memory data of the synthetic fixture.
  const image = await db.dumpDataDir("none");
  const restored = new PGlite({ loadDataDir: image });
  try {
    await restored.waitReady;
    expect(await queue(colleague, restored)).toEqual(before);
    expect(await queue(owner, restored)).toEqual({ cases: [] });
    const replay = (actor: string, request: string, command: Command) =>
      asActor(actor, "select public.portal_staff_purchase_execution_command_v1($1,$2,$3,$4) result",
        [project, actor, request, JSON.stringify(command)], restored);
    expect(await replay(owner, key, link)).toEqual(receipt);
    const payment = { op: "pay", caseId, expectedRevision: 1, paidOn: "2026-11-01", note: "합성 사본 대조" };
    await expect(replay(owner, randomUUID(), payment)).rejects.toMatchObject({ code: "42501" });
    const confirmation = randomUUID();
    const paid = await replay(colleague, confirmation, payment);
    expect(paid).toMatchObject({ caseId, requestId: order.sourceId, revision: 2 });
    expect(await replay(colleague, confirmation, payment)).toEqual(paid);
    expect((await queue(colleague, restored)).cases).toEqual(before.cases.filter(row => row.caseId !== caseId));
    expect(await queue(colleague, db)).toEqual(before);
    expect((await get(owner, caseId)).execution).toMatchObject({ state: "requested", lines: [{ received: 0 }] });
  } finally {
    await restored.close();
  }
}, 30000);
