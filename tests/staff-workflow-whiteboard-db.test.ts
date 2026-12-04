import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

type Json = Record<string,unknown>;
type Board = {rootDutyId:string;title:string|null;revision:number;canEdit:boolean;positions:{nodeId:string;x:number;y:number}[]};
type Run = {created:{nodeId:string;dutyId:string}[];covered:{nodeId:string;byNodeId:string}[];startOn:string;dueOn:string};
let root:string, privateId:string;
const stage="prepare", dotKey="check-material";
const rootKey=()=>"duty:"+root, stageKey=()=>rootKey()+"/stage:"+stage, dot=()=>stageKey()+"/dot:"+dotKey;
const key=(id:string)=>"duty:"+id;
const command=(actor:string,body:Json)=>asActor<{id:string}>(actor,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),body]);
const duty=(actor:string,body:Json)=>asActor<{id:string}>(actor,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),body]);
const read=(actor:string,id:string)=>asActor<Board>(actor,"select public.portal_staff_workflow_whiteboard_v1($1,$2,$3) result",[project,actor,id]);
const overview=(actor:string)=>asActor<{whiteboards:Board[]}>(actor,"select public.portal_staff_workflow_map_v1($1,$2) result",[project,actor]);
const save=(actor:string,revision:number,patch:Json,request:string=randomUUID())=>asActor<Board>(actor,
  "select public.portal_staff_workflow_whiteboard_save_v1($1,$2,$3,$4,$5,$6) result",[project,actor,root,request,revision,patch]);
const register=(actor:string,nodes:string[],period="today",day="2026-12-03",request:string=randomUUID(),versions:Json={})=>
  asActor<Run>(actor,"select public.portal_staff_workflow_map_register_v1($1,$2,$3,$4,$5,$6,$7) result",[project,actor,request,nodes,period,day,versions]);
const detail=(actor:string,id:string)=>asActor<{case:{steps:{key:string;subtasks?:{key:string;done:boolean;evidenceHint?:string}[];status:string}[];status:string;registrationSource?:Json}}>(actor,
  "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,actor,id]);
const tasks=(actor:string)=>asActor<{tasks:({id:string;title:string;registrationSource?:Json}&Json)[]}>(actor,
  "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,actor]);

beforeAll(async()=>{
  await openWorkflowMapDatabase();
  for(const name of ["20261203060500_staff_duty_coassignees","20261203071000_staff_workflow_whiteboard","20261203071001_staff_workflow_related_bands","20261204002505_staff_map_layout_projection","20261204073832_staff_duty_child_kind"])
    await db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8"));
  root=(await command(owner,{op:"create",task:{op:"create",title:"정산 절차",assigneeId:owner,visibility:"team",dueOn:"2026-11-30",
    structure:{section:"예산·회계",workType:"primary",checklist:[{title:"목록 자료",workType:null}]}},
    category:"general",year:2026,mode:"new",sourceCaseId:null,basisVersion:workflowProcedures.general.version,
    steps:workflowProcedures.general.steps.map(s=>s.key===stage?{...s,estimatedMinutes:20,subtasks:[
      {key:dotKey,title:"서류 확인",important:true,done:false,evidenceHint:"거래 명세서"}
    ]}:s)})).id;
  privateId=(await duty(owner,{op:"create",title:"비공개",assigneeId:owner,visibility:"private",dueOn:null})).id;
},45000);
afterAll(()=>db.close());

it("shares saved names and positions, checks revisions, and filters private cards in batched reads",async()=>{
  expect(await read(owner,root)).toEqual({rootDutyId:root,title:null,revision:0,canEdit:true,positions:[]});
  const change={title:"월말 정산",positions:[{nodeId:stageKey(),x:40.25,y:-22},{nodeId:key(privateId),x:194,y:87}]};
  const req=randomUUID(), first=await save(owner,0,change,req);
  expect(first).toMatchObject({title:change.title,revision:1,positions:expect.arrayContaining(change.positions)});
  expect(await save(owner,0,change,req)).toEqual(first);
  await expect(save(owner,0,{title:"오래된 제목"})).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(save(owner,1,{title:"키 충돌"},req)).rejects.toThrow("staff_workflow_request_conflict");
  const team=await read(colleague,root);
  expect(team).toEqual({...first,canEdit:false,positions:[change.positions[0]]});
  expect((await overview(colleague)).whiteboards).toContainEqual(team);
  await expect(read(colleague,privateId)).rejects.toMatchObject({code:"42501"});
  await expect(save(colleague,1,{title:"수정"})).rejects.toMatchObject({code:"42501"});
  await expect(save(owner,1,{title:"실패",positions:[{nodeId:stageKey(),x:9999999,y:42}]})).rejects.toMatchObject({code:"22023"});
  expect((await read(owner,root)).title).toBe(change.title);
  await expect(asActor(colleague,"select count(*) result from portal_private.staff_map_positions",[])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"select public.portal_staff_workflow_whiteboard_v1($1,$2,$3) result",[randomUUID(),owner,root])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"select public.portal_staff_workflow_whiteboard_v1($1,$2,$3) result",[project,manager,root])).rejects.toMatchObject({code:"42501"});
  await expect(save(owner,1,{positions:[{nodeId:rootKey()+"/child:0",x:1,y:2,dutyRevision:3}]})).rejects.toThrow("staff_workflow_revision_conflict");
  const updated=await save(manager,1,{positions:[{nodeId:rootKey(),x:1,y:1}]});
  expect(updated.positions.length).toBe(3);
  expect(await save(manager,2,{reset:true})).toMatchObject({revision:3,title:change.title,positions:[]});
});

it("starts exactly the selected scopes as private fresh executions with original provenance and idempotent completion-safe retries",async()=>{
  await db.query(`update portal_private.staff_workflow_steps set timeline=jsonb_set(timeline,'{subtasks,0,done}','true'),status='done',note='개인 검토 내용'
    where project_id=$1 and case_id=$2 and step_key=$3`,[project,root,stage]);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='검토 완료',expenditure=true where project_id=$1 and id=$2",[project,root]);
  const req=randomUUID(), created=await register(colleague,[dot(),rootKey(),stageKey()],"week","2026-12-03",req);
  expect(created).toMatchObject({startOn:"2026-11-30",dueOn:"2026-12-06",created:[{nodeId:rootKey()}],
    covered:expect.arrayContaining([{nodeId:dot(),byNodeId:rootKey()},{nodeId:stageKey(),byNodeId:rootKey()}])});
  expect(await register(colleague,[stageKey(),dot(),rootKey()],"week","2026-12-03",req)).toEqual(created);
  await expect(register(colleague,[dot()],"week","2026-12-03",req)).rejects.toThrow("staff_workflow_request_conflict");
  const target=created.created[0].dutyId, state=(await detail(colleague,target)).case;
  expect(target).not.toBe(root);
  expect(state).toMatchObject({status:"open",expenditure:true,registrationSource:{nodeId:rootKey(),sourceDutyId:root,period:"week",anchorOn:"2026-12-03"}});
  expect(state.steps).toHaveLength(workflowProcedures.general.steps.length);
  expect(state.steps[0]).toMatchObject({key:stage,status:"pending",note:"",estimatedMinutes:20,subtasks:[
    {key:dotKey,done:false,evidenceHint:"거래 명세서"}
  ]});
  expect((await detail(owner,root)).case.steps[0]).toMatchObject({status:"done",note:"개인 검토 내용",subtasks:[{done:true}]});
  expect((await tasks(owner)).tasks.map(t=>t.id)).not.toContain(target);
  expect((await tasks(colleague)).tasks.find(t=>t.id===target)).toMatchObject({visibility:"private",assigneeId:colleague,
    registrationSource:{nodeId:rootKey()},calendar:{startOn:"2026-11-30",recurring:false},dueOn:"2026-12-06"});

  const subset=await register(colleague,[stageKey(),dot()],"month","2028-02-11");
  expect(subset).toMatchObject({startOn:"2028-02-01",dueOn:"2028-02-29",created:[{nodeId:stageKey()}],covered:[{nodeId:dot(),byNodeId:stageKey()}]});
  expect((await detail(colleague,subset.created[0].dutyId)).case.steps.map(s=>s.key)).toEqual([stage]);
  const single=await register(colleague,[dot()],"year");
  expect(single).toMatchObject({startOn:"2026-01-01",dueOn:"2026-12-31",created:[{nodeId:dot()}],covered:[]});
  expect((await tasks(colleague)).tasks.find(t=>t.id===single.created[0].dutyId)).toMatchObject({title:"서류 확인",calendar:{importance:"low"}});
  await expect(detail(colleague,single.created[0].dutyId)).rejects.toThrow("staff_workflow_unavailable");
});
it("rejects foreign, stale positional or fabricated cards and does not partially register a batch",async()=>{
  const child=rootKey()+"/child:0", before=(await tasks(colleague)).tasks.length;
  await expect(register(colleague,[rootKey(),key(privateId)])).rejects.toMatchObject({code:"42501"});
  await expect(register(colleague,[stageKey()+"/dot:unknown"])).rejects.toMatchObject({code:"42501"});
  await expect(register(colleague,[key(root)+"/date:2044-11-02"])).rejects.toMatchObject({code:"42501"});
  await expect(register(colleague,[child],"today","2026-12-03",randomUUID(),{[root]:41})).rejects.toThrow("staff_workflow_revision_conflict");
  expect((await tasks(colleague)).tasks).toHaveLength(before);
  await expect(register(colleague,[rootKey()],"week","2200-12-31")).rejects.toThrow("staff_workflow_invalid_command");
  const childRun=await register(colleague,[child],"today","2026-12-03",randomUUID(),{[root]:1});
  expect((await tasks(colleague)).tasks.find(t=>t.id===childRun.created[0].dutyId)).toMatchObject({title:"목록 자료",registrationSource:{nodeId:child}});
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where (project_id,id)=($1,$2)",[project,root]);
  expect((await tasks(colleague)).tasks.find(t=>t.id===childRun.created[0].dutyId)).not.toHaveProperty("registrationSource");
  expect((await overview(colleague)).whiteboards).toEqual([]);
});

it("validates actual daily placements and the last day of shorter months for recurring tasks",async()=>{
  const id=(await duty(owner,{op:"create",title:"매월 말일 점검",assigneeId:owner,visibility:"private",dueOn:"2028-01-31",
    calendar:{startOn:"2028-01-31",recurring:true,repeat:"monthly",importance:"low",color:null}})).id;
  const leapDay=key(id)+"/date:2028-02-29";
  expect((await register(owner,[leapDay])).created).toEqual([{nodeId:leapDay,dutyId:expect.any(String)}]);
  await expect(register(owner,[key(id)+"/date:2028-02-28"])).rejects.toMatchObject({code:"42501"});
  await duty(owner,{op:"setDatePresence",id,childIndex:null,date:"2028-02-29",visible:false,expectedRevision:1});
  await expect(register(owner,[leapDay])).rejects.toMatchObject({code:"42501"});
  await duty(owner,{op:"setDatePresence",id,childIndex:null,date:"2028-02-10",visible:true,expectedRevision:2});
  expect((await register(owner,[key(id)+"/date:2028-02-10"])).created).toHaveLength(1);
});

it("commits multiple distinct executions together and rolls back an injected failure on the second execution",async()=>{
  const nodes=[dot(),key(privateId)].sort();
  const oldTasks=(await tasks(owner)).tasks.length;
  await db.exec(`create function public.reject_second_map_registration() returns trigger language plpgsql as
    $$begin if new.source_node_id='${nodes[1]}' then raise exception 'fixture_batch_failure'; end if; return new; end;$$;
    create trigger reject_second_map_registration before insert on portal_private.staff_map_registrations
    for each row execute function public.reject_second_map_registration();`);
  const req=randomUUID();
  try {
    await expect(register(owner,nodes,"today","2026-12-04",req)).rejects.toThrow("fixture_batch_failure");
    expect((await tasks(owner)).tasks).toHaveLength(oldTasks);
  } finally {
    await db.exec("drop trigger reject_second_map_registration on portal_private.staff_map_registrations; drop function public.reject_second_map_registration();");
  }
  const batch=await register(owner,nodes,"today","2026-12-04",req);
  expect(batch.created.map(execution=>execution.nodeId)).toEqual(nodes);
  expect(new Set(batch.created.map(execution=>execution.dutyId)).size).toBe(nodes.length);
  expect((await tasks(owner)).tasks.filter(task=>batch.created.some(execution=>execution.dutyId===task.id))).toHaveLength(nodes.length);
});

it("reconnects only explicitly selected whole cases under their selected parent stages with no historical evidence",async()=>{
  async function band(title:string) {
    return (await command(owner,{op:"create",task:{op:"create",title,assigneeId:owner,visibility:"team",dueOn:"2026-12-15"},
      category:"general",year:2026,mode:"new",sourceCaseId:null,basisVersion:workflowProcedures.general.version,steps:workflowProcedures.general.steps})).id;
  }
  const parent=await band("지출 준비"), child=await band("신청 현황 확인"), other=await band("별도 보완"),
    late=await band("날짜에만 연결된 기록");
  const oldFile=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,step_key,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,'material',$4,'이전 증빙.txt','text/plain',3,$5,$6,'교육 담당',now())`,[project,child,oldFile,stage,"a".repeat(64),owner]);
  for(const [source,at,whole] of [[child,stage,true],[other,"run",true],[late,stage,false]] as const) {
    await asActor(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),
      {op:"link",caseId:parent,stepKey:at,dutyId:source,childIndex:null,occurrenceOn:whole?null:"2026-12-15",
        wholeCase:whole,fileIds:source===child?[oldFile]:[]}]);
  }
  const links=(id:string)=>asActor<{links:{dutyId:string;stepKey:string;files:unknown[];wholeCase:boolean}[]}>(colleague,
    "select public.portal_staff_workflow_flow_v1($1,$2,$3,null) result",[project,colleague,id]);
  const selected=[key(parent),key(child),key(late)], request=randomUUID();
  const round=await register(colleague,selected,"week","2026-12-12",request);
  const destination=round.created.find(c=>c.nodeId===key(parent))!.dutyId;
  const newChild=round.created.find(c=>c.nodeId===key(child))!.dutyId;
  expect((await links(destination)).links).toMatchObject([{dutyId:newChild,stepKey:stage,wholeCase:true,files:[]}]);
  expect(await register(colleague,[...selected].reverse(),"week","2026-12-12",request)).toEqual(round);
  expect((await links(destination)).links).toHaveLength(1);
  const parentOnly=(await register(colleague,[key(parent)])).created[0].dutyId;
  expect((await links(parentOnly)).links).toEqual([]);
  for(const [stageName,count] of [[stage,1],["run",0]] as const){
    const stageNode=key(parent)+"/stage:"+stageName;
    const fromStage=await register(colleague,[stageNode,key(child)]);
    const newStage=fromStage.created.find(c=>c.nodeId===stageNode)!.dutyId;
    expect((await links(newStage)).links).toHaveLength(count);
  }
  expect((await db.query("select file_ids from portal_private.staff_workflow_dot_links where project_id=$1 and case_id=$2 and duty_id=$3 and whole_case",
    [project,parent,child])).rows).toEqual([{file_ids:[oldFile]}]);
});

it("loads just the requested visible layouts, keeps the old projection and acknowledges a move without coordinates", async () => {
  const make = async (title: string, visibility: string) => (await duty(owner, {
    op:"create", title, assigneeId:owner, visibility, dueOn:null,
  })).id;
  const a = await make("공유 배치", "team"), b = await make("비공개 배치", "private");
  const pa = {nodeId:key(a),x:10,y:20}, pb = {nodeId:key(b),x:50,y:70};
  const fullSave = (id: string, revision: number, patch: Json) => asActor<Board>(owner,
    "select public.portal_staff_workflow_whiteboard_save_v1($1,$2,$3,$4,$5,$6) result",[project,owner,id,randomUUID(),revision,patch]);
  const delta = (id: string, revision: number, patch: Json, request: string) => asActor<Omit<Board,"positions"> & {replayed:boolean}>(owner,
    "select public.portal_staff_workflow_whiteboard_save_v2($1,$2,$3,$4,$5,$6) result",[project,owner,id,request,revision,patch]);
  const positions = (actor: string, roots: string[]) => asActor<{boards:Pick<Board,"rootDutyId"|"positions"|"revision">[]}>(actor,
    "select public.portal_staff_workflow_map_positions_v1($1,$2,$3) result",[project,actor,roots]);
  await fullSave(a,0,{title:"공유",positions:[pa,pb]});
  await fullSave(b,0,{title:"개인",positions:[pb]});
  const headers = await asActor<{whiteboards:Omit<Board,"positions">[]}>(owner,"select public.portal_staff_workflow_map_v2($1,$2) result",[project,owner]);
  expect(headers.whiteboards.find(row=>row.rootDutyId===a)).toEqual({rootDutyId:a,title:"공유",revision:1,canEdit:true});
  expect((await overview(owner)).whiteboards.find(row=>row.rootDutyId===a)?.positions).toHaveLength(2);
  expect((await positions(owner,[])).boards).toEqual([]);
  expect((await positions(owner,[a])).boards).toEqual([{rootDutyId:a,revision:1,positions:expect.arrayContaining([pa,pb])}]);
  expect((await positions(colleague,[a,b])).boards).toEqual([{rootDutyId:a,revision:1,positions:[pa]}]);
  const request = randomUUID(), patch = {positions:[{...pa,x:40}]};
  const ack = await delta(a,1,patch,request);
  expect(ack).toEqual({rootDutyId:a,title:"공유",revision:2,canEdit:true,replayed:false});
  expect(await delta(a,1,patch,request)).toEqual({...ack,replayed:true});
  expect((await fullSave(a,2,{title:"다른 저장"})).positions).toHaveLength(2);
  expect(await delta(a,1,patch,request)).toEqual({...ack,revision:3,title:"다른 저장",replayed:true});
  await expect(delta(a,1,patch,randomUUID())).rejects.toThrow("staff_workflow_revision_conflict");
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where (project_id,id)=($1,$2)",[project,a]);
  expect((await positions(colleague,[a])).boards).toEqual([]);
  await expect(positions(owner,Array(129).fill(a))).rejects.toMatchObject({code:"22023"});
});


it("persists and registers an explicit direct-child shape without changing its parent or siblings", async () => {
  const parent = await duty(owner,{op:"create",title:"직접 하위업무 확인",assigneeId:owner,dueOn:null,visibility:"private"});
  const append = (childKind: string, revision: number) => ({op:"addSubtask", id:parent.id, title:childKind, workType:null, childKind, expectedRevision:revision});
  await duty(owner, append("dot",1));
  await duty(owner, append("band",2));
  await expect(duty(owner, append("other",3))).rejects.toThrow("staff_duty_invalid_structure");
  await expect(duty(owner, append("band",2))).rejects.toThrow("staff_duty_revision_conflict");
  const stored = (await tasks(owner)).tasks.find(task => task.id === parent.id);
  expect(stored).toMatchObject({revision:3, structure:{checklist:[
    {title:"dot",childKind:"dot",workType:null},{title:"band",childKind:"band",workType:null},
  ]}});
  const ids = [key(parent.id) + "/child:0", key(parent.id) + "/child:1"];
  const copies = await register(owner, ids, "today","2026-12-04",randomUUID(),{[parent.id]:3});
  const all = (await tasks(owner)).tasks;
  for (const item of copies.created)
    expect(all.find(task => task.id === item.dutyId)).toMatchObject({calendar:{importance:item.nodeId === ids[1] ? "high" : "low"}});
});
