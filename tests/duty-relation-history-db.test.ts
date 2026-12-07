import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { createDutyRelationHistoryApi, type DutyRelationFilter, type DutyRelationView } from "../src/duty-relation-history-api";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

const template = workflowProcedures.general;
const [first, second] = template.steps;
const day = "2026-12-31";
function read(actor: string, duty: string, view: DutyRelationView = "history", cursor: string | null = null, filter: DutyRelationFilter = {}) {
  return createDutyRelationHistoryApi((rpc, args) => asActor(actor, "select public."+rpc+"($1,$2,$3,$4,$5,$6) result",
    [project,actor,args.p_duty_id,args.p_view,args.p_cursor,args.p_filter])).list(duty,view,cursor,filter);
}
async function make(title: string, actor = owner) {
  return (await asActor<{id:string}>(actor, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project,actor,randomUUID(),{
    op:"create",task:{op:"create",title,assigneeId:actor,visibility:"team",dueOn:day},
    category:"general",mode:"new",sourceCaseId:null,basisVersion:template.version,year:2026,
    steps:template.steps.map((s,i)=>i===0?{...s,subtasks:[{key:"sign",title:"자료 확인",important:false,done:false}]}:s),
  }])).id;
}
const flow = (command: Record<string,unknown>, req = randomUUID()) =>
  asActor<{id:string}>(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",[project,owner,req,command]);
const link = (child: string, parent: string, request = randomUUID()) => flow({
  op:"link",caseId:parent,stepKey:first.key,dutyId:child,childIndex:null,occurrenceOn:day,
}, request);
const migrate = (name: string) => db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8"));
let existing: string, existingParent: string;
beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const name of ["20261203060500_staff_duty_coassignees","20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands","20261204002505_staff_map_layout_projection",
    "20261204002542_staff_map_personal_presets","20261204004444_staff_workflow_move_dot","20261204073833_staff_cross_case_dot_references"]) await migrate(name);
  existing = await make("기존 업무");
  existingParent = await make("기존 상위 업무");
  await link(existing,existingParent);
  await migrate("20261207092000_staff_duty_relation_history");
},45000);
afterAll(() => db.close());

it("projects pre-install relationships live without claiming a past mutation or actor", async () => {
  expect(await read(owner,existing)).toEqual({items:[],nextCursor:null});
  const current = await read(owner,existing,"current");
  expect(current.items).toHaveLength(1);
  expect(current.items[0]).toMatchObject({ action:"current",kind:"stage",occurredAt:null,actorName:null,
    following:{sourceTitle:"기존 업무",targetId:existingParent,targetStepKey:first.key,occurrenceOn:day} });
  expect((await read(owner,existing,"current",null,{occurrenceOn:null})).items).toEqual([]);
});

it("journals committed changes once, preserves old labels and dates for five years, and checks both ends and the old parent after a move", async () => {
  const child=await make("출발"), parent=await make("이전 상위"), next=await make("다음 상위");
  const request=randomUUID();
  const edge=await link(child,parent,request);
  expect(await link(child,parent,request)).toEqual(edge);
  const move=(revision:number, req:string)=>asActor(manager,"select public.portal_staff_workflow_map_move_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result",
    [project,manager,req,edge.id,parent,first.key,next,second.key,revision,1]);
  await expect(move(5,randomUUID())).rejects.toMatchObject({code:"40001"});
  const moveRequest=randomUUID();
  await move(1,moveRequest);
  await move(1,moveRequest);
  const unlinkRequest=randomUUID(), remove={op:"unlink",caseId:next,linkId:edge.id,expectedLinkRevision:2};
  await flow(remove,unlinkRequest);
  await flow(remove,unlinkRequest);
  await db.query("update portal_private.staff_duty_tasks set title=$1 where id=$2",["변경한 제목",parent]);
  // Simulate elapsed time with the database-owner fixture; application roles cannot update entries.
  await db.query("update portal_private.staff_duty_relation_history set occurred_at=occurred_at - interval '5 years 1 day' where relation_id=$1",[edge.id]);
  const visible=await read(colleague,child);
  expect(visible.items.map(v=>v.action)).toEqual(["unlinked","moved","linked"]);
  expect(visible.items[1]).toMatchObject({actorName:"관리자",previous:{targetTitle:"이전 상위",targetStepKey:first.key},
    following:{targetTitle:"다음 상위",targetStepKey:second.key,occurrenceOn:day}});
  expect(Date.parse(visible.items[1].occurredAt!)).toBeLessThan(Date.now()-365*5*86400000);
  expect((await read(owner,child,"history",null,{occurrenceOn:"2026-01-01"})).items).toEqual([]);
  expect((await read(owner,child,"current")).items).toEqual([]);
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[parent]);
  expect((await read(colleague,child)).items.map(v=>v.action)).toEqual(["unlinked"]);
  expect((await read(colleague,next)).items.map(v=>v.action)).toEqual(["unlinked"]);
  await expect(read(colleague,parent)).rejects.toMatchObject({code:"42501"});
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[child]);
  expect((await read(colleague,next)).items).toEqual([]);
  await expect(read(colleague,child)).rejects.toMatchObject({code:"42501"});
});

it("keeps independent related bands and cross-workflow DOT links after their live edges have gone", async () => {
  const src=await make("자료 원본"),dst=await make("자료 사용처");
  const band=(id:string|null,revision:number,files:string[],remove:boolean)=>asActor<{id:string}>(owner,
    "select public.portal_staff_workflow_map_related_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result",
    [project,owner,randomUUID(),src,dst,1,1,files,revision,remove,id]);
  const b=await band(null,0,[],false);
  const file=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,'material','원본 자료.txt','text/plain',2,$4,$5,'작성자',now())`,[project,src,file,"a".repeat(64),owner]);
  await band(b.id,1,[file],false);
  await band(b.id,2,[file],false); // Unchanged evidence selection is a no-op.
  await band(b.id,2,[],true);
  const dot=(id:string|null,rev:number,remove:boolean)=>asActor<{id:string}>(owner,
    "select public.portal_staff_workflow_dot_reference_save_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) result",
    [project,owner,randomUUID(),src,first.key,"sign",1,dst,second.key,rev,remove,id]);
  const d=await dot(null,1,false);
  const current=await read(owner,dst,"current");
  expect(current.items.map(v=>v.kind)).toEqual(["dot"]);
  await dot(d.id,2,true);
  const entries=(await read(owner,dst)).items;
  expect(entries.map(v=>[v.kind,v.action])).toEqual([["dot","unlinked"],["dot","linked"],["band","unlinked"],["band","materials"],["band","linked"]]);
  expect(JSON.stringify(entries)).not.toContain("원본 자료.txt");
  expect(entries[0].previous).toMatchObject({sourceId:src,sourceStepKey:first.key,dotTitle:"자료 확인",targetId:dst});
});

it("pages by stable cursors even when another connection is added, and denies direct writes and actor spoofing",async () => {
  const base=await make("페이지 기준");
  for(let i=0;i<21;i++) await link(await make("테스트 업무 "+i),base);
  for (const view of ["current","history"] as const) {
    const firstPage=await read(owner,base,view);
    expect(firstPage.items).toHaveLength(20);
    expect(firstPage.nextCursor).toEqual(firstPage.items.at(-1)?.cursor);
    if (view==="history") await link(await make("페이지 이후 추가"),base);
    const secondPage=await read(owner,base,view,firstPage.nextCursor);
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();
    expect(new Set([...firstPage.items,...secondPage.items].map(row=>row.cursor)).size).toBe(21);
  }
  await expect(asActor(owner,"select public.portal_staff_duty_relation_history_v1($1,$2,$3) result",[project,colleague,base])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"select public.portal_staff_duty_relation_history_v1($1,$2,$3) result",[randomUUID(),owner,base])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"delete from portal_private.staff_duty_relation_history returning 1 result",[])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"select * from portal_private.staff_duty_relation_history",[])).rejects.toMatchObject({code:"42501"});
  const grants=await db.query<{allowed:boolean}>(`select has_table_privilege('portal_foundation_executor','portal_private.staff_duty_relation_history','UPDATE') or
    has_table_privilege('portal_foundation_executor','portal_private.staff_duty_relation_history','DELETE') or
    has_function_privilege('anon','public.portal_staff_duty_relation_history_v1(uuid,uuid,uuid,text,text,jsonb)','EXECUTE') as allowed`);
  expect(grants.rows).toEqual([{allowed:false}]);
  await expect(read(owner,base,"history","nonsense")).rejects.toMatchObject({code:"22023"});
});

it("retains the canonical DOT label through a stage move and automatic prune, and stops serving a revoked actor",async()=>{
  const src=await make("이동할 점업무"),dst=await make("참조 업무");
  await asActor(owner,"select public.portal_staff_workflow_dot_reference_save_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) result",
    [project,owner,randomUUID(),src,first.key,"sign",1,dst,second.key,1,false,null]);
  const edit=(fields:Record<string,unknown>)=>asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"editTimeline",id:src,...fields}]);
  await edit({action:"moveDot",expectedRevision:1,stepKey:first.key,dotKey:"sign",toStepKey:second.key,position:1});
  await edit({action:"update",expectedRevision:2,stepKey:second.key,title:"정리 단계",estimatedMinutes:null,subtasks:[]});
  const events=(await read(colleague,dst)).items;
  expect(events.map(item=>item.action)).toEqual(["unlinked","moved","linked"]);
  expect(events[0].previous).toMatchObject({dotTitle:"자료 확인",sourceStepKey:second.key});
  expect(events[1].following).toMatchObject({dotTitle:"자료 확인",sourceStepKey:second.key});
  expect(events[1].previous).toMatchObject({dotTitle:"자료 확인",sourceStepKey:first.key});
  await db.query("update public.portal_access_accounts set status='revoked' where project_id=$1 and user_id=$2",[project,colleague]);
  try {
    await expect(read(colleague,dst)).rejects.toMatchObject({code:"42501"});
    await expect(read(colleague,dst,"current")).rejects.toMatchObject({code:"42501"});
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2",[project,colleague]);
  }
});
