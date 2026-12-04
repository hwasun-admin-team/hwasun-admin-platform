import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { WorkflowMapSnapshot } from "../src/staff-workflow-map";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const name of ["20261203060500_staff_duty_coassignees","20261203071000_staff_workflow_whiteboard","20261204073800_staff_map_own_calendar_leaves"]) {
    await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8"));
  }
},45000);
afterAll(() => db.close());

async function create(title:string,withChild:boolean) {
  const cmd={op:"create",mode:"new",category:"general",sourceCaseId:null,year:2026,basisVersion:workflowProcedures.general.version,
    steps:workflowProcedures.general.steps, task:{op:"create",title,assigneeId:owner,visibility:"team",dueOn:"2026-12-04",
      structure:{section:"예산·회계",workType:"primary",checklist: withChild ? [{title:"대장 확인",workType:"primary"}] : []},
      calendar:{startOn:"2026-12-04",importance:"normal",recurring:true,repeat:"weekly",color:null}}};
  return (await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),cmd])).id;
}
const link=(actor:string,target:string,source:string,changes:Record<string,unknown>={}) => asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
  [project,actor,randomUUID(),{op:"link",caseId:target,stepKey:"prepare",dutyId:source,childIndex:null,occurrenceOn:null,wholeCase:false,sourceRevision:1,...changes}]);
const map=() => asActor<WorkflowMapSnapshot>(owner,"select public.portal_staff_workflow_map_v1($1,$2) result",[project,owner]);

it("links a concrete checklist leaf to a stage of its own case and preserves the exact original when moving it",async()=>{
  const id=await create("수령 대장",true);
  const file=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,step_key,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,'material','prepare','원본.txt','text/plain',3,$4,$5,'담당자',now())`,[project,id,file,"a".repeat(64),owner]);
  await expect(link(colleague,id,id,{childIndex:0})).rejects.toMatchObject({code:"42501"});
  await expect(link(owner,id,id,{childIndex:0,sourceRevision:9})).rejects.toMatchObject({code:"40001"});
  const relation=await link(owner,id,id,{childIndex:0,fileIds:[file]});
  const snapshot=await map();
  const edge=snapshot.links.find(row => row.id===relation.id)!;
  expect(edge).toMatchObject({caseId:id,dutyId:id,childIndex:0,occurrenceOn:null,wholeCase:false,materialCount:1,revision:1});
  expect(snapshot.cases.find(entry => entry.id===id)).toMatchObject({rollupMaterialCount:1});
  await asActor(owner,"select public.portal_staff_workflow_map_move_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result",
    [project,owner,randomUUID(),edge.id,id,"prepare",id,"run",edge.revision,edge.sourceRevision]);
  expect((await map()).links.find(row=>row.id===edge.id)).toMatchObject({stepKey:"run",childIndex:0,materialCount:1,revision:2});
  expect((await db.query<{files:string[]}>("select file_ids files from portal_private.staff_workflow_dot_links where id=$1",[relation.id])).rows[0].files).toEqual([file]);
});

it("accepts a real schedule occurrence, denies fabricated and whole self-links, and keeps cross-case cycle protection",async()=>{
  const id=await create("주간 정산",false);
  for(const change of [{},{wholeCase:true},{childIndex:7},{occurrenceOn:"2026-12-05"}]){
    await expect(link(owner,id,id,change)).rejects.toMatchObject({code:"22023"});
  }
  const date="2026-12-11";
  const result=await link(owner,id,id,{occurrenceOn:date});
  expect((await map()).links.find(row => row.id===result.id)).toMatchObject({caseId:id,dutyId:id,occurrenceOn:date,wholeCase:false});
  const other=await create("상위 정산",false);
  await link(owner,other,id,{wholeCase:true});
  await expect(link(owner,id,other,{wholeCase:true})).rejects.toThrow("staff_workflow_link_cycle");
});
