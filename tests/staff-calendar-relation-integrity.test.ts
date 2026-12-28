import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import { projectWorkflowMap, stageKey, type WorkflowMapSnapshot } from "../src/staff-workflow-map";
import { workflowOriginals } from "../src/workflow-originals";
import { setupAttachUndoDatabase } from "./staff-cooperation-db.fixture";
import { asActor, colleague, db, owner, project } from "./staff-workflow-db-fixture";
import { dotWorkflowCommand, nextStep, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const otherProject = randomUUID();

beforeAll(async () => {
  // Install the published schema first, then the additive changes.
  await setupAttachUndoDatabase();
  for (const migration of [
    "20261228010309_staff_duty_day_orders", "20261228020100_staff_material_versions",
    "20261228020300_staff_copy_selection", "20261228020500_staff_request_review",
  ]) await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8").replaceAll("\r\n", "\n"));
  const security = async () => (await db.query(`
    select p.oid::text,p.proowner::text,p.proacl::text,p.prosecdef,p.proconfig::text,p.provolatile,
      has_schema_privilege('portal_foundation_executor','portal_private','create') can_create,
      (select jsonb_agg(to_jsonb(m) order by m.oid) from pg_auth_members m
       where roleid='portal_foundation_executor'::regrole and member=current_user::regrole) membership
    from pg_proc p where p.oid in ('portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid)'::regprocedure,
      'public.portal_staff_workflow_flow_v1(uuid,uuid,uuid,uuid)'::regprocedure) order by p.oid`)).rows;
  const before = await security();
  expect(before).toHaveLength(2);
  await db.exec(readFileSync("supabase/migrations/20261228100000_staff_flow_occurrence_status.sql", "utf8"));
  expect(await security()).toEqual(before);
  // This actor really can open the other institution. An empty response there
  // must reflect project scoping, not a rejected session.
  await db.query("insert into public.portal_projects values ($1)", [otherProject]);
  await db.query("insert into public.portal_access_accounts values ($1,$2,'합성 겸임','staff','active',false)",
    [otherProject, owner]);
}, 90_000);
afterAll(() => db.close());

const map = (actor = owner, institution = project) => asActor<WorkflowMapSnapshot>(actor,
  "select public.portal_staff_workflow_map_v2($1,$2) result", [institution,actor]);
const workflow = (command: object) => asActor<{id:string;revision:number}>(owner,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project,owner,randomUUID(),command]);
const duty = (command:object, actor = owner, institution = project) => asActor<{id:string}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [institution,actor,randomUUID(),command]);
const flow = (command:object, actor = owner, institution = project) => asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result", [institution,actor,randomUUID(),command]);
async function createCase(title:string) {
  const command = dotWorkflowCommand();
  command.task.title = title;
  return (await workflow(command)).id;
}
const revision = async (id:string) => (await map()).cases.find(row=>row.id===id)!.revision;
const files = (id:string, actor = owner, institution = project) => asActor<{id:string;sha256:string}[]>(actor,
  "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result", [institution,actor,id]);

async function submitOriginal(source:string) {
  const file = randomUUID(), bytes = Buffer.from("합성 수령표");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const {path} = await asActor<{path:string}>(owner,
    "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,'inspect','수령표.txt','text/plain',$6,$7) result",
    [project,owner,source,file,sourceStep,bytes.length,digest]);
  await asActor(owner,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,owner,{size:bytes.length,mimetype:"text/plain"}]);
  await asActor(owner,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,owner,source,file]);
  return {file,digest,path};
}

it("다른 단계의 원본 제목과 완료를 같은 참조에서 갱신하고 해제 후에도 원본 파일과 기록을 보존한다", async () => {
  const source = await createCase("합성 원본"), target = await createCase("합성 취합");
  const {file,digest,path} = await submitOriginal(source);
  const original = await files(source);
  expect(original).toMatchObject([{id:file,sha256:digest}]);
  const snapshot = async () => (await db.query(`
    select to_jsonb(f) as file, to_jsonb(o) as object from portal_private.staff_workflow_files f
    join storage.objects o on o.name=$3 where f.project_id=$1 and f.id=$2`,[project,file,path])).rows;
  const before = await snapshot();
  expect(before).toHaveLength(1);
  const reference = async (id:string|null, actor = owner, institution = project) => {
    const srcRevision = await revision(source), targetRevision = await revision(target);
    return asActor<{id:string}>(actor,
      "select public.portal_staff_workflow_dot_reference_save_v1($1,$2,$3,$4,$5,'inspect',$6,$7,$8,$9,$10,$11) result",
      [institution,actor,randomUUID(),source,sourceStep,srcRevision,target,nextStep,targetRevision,!!id,id]);
  };
  const srcLink = (graph:WorkflowMapSnapshot) => graph.dotReferences?.filter(row=>row.targetCaseId===target);
  const {id} = await reference(null);
  expect(srcLink(await map())).toMatchObject([{id,sourceCaseId:source,sourceStepKey:sourceStep,
    sourceDotKey:"inspect",sourceDotTitle:"점검",targetStepKey:nextStep,done:false}]);
  for (const [actor,institution] of [[colleague,project],[owner,otherProject]] as const) {
    const hidden = await map(actor,institution);
    expect(hidden.cases.some(row => row.id === source || row.id === target)).toBe(false);
    expect(srcLink(hidden)).toEqual([]);
    await expect(files(source,actor,institution)).rejects.toMatchObject({code:"42501"});
    await expect(reference(id,actor,institution)).rejects.toMatchObject({code:"42501"});
  }
  expect(await asActor<number>(colleague,"select count(*)::int result from storage.objects where name=$1",[path])).toBe(0);
  await workflow({op:"editTimeline",action:"update",id:source,expectedRevision:await revision(source),
    stepKey:sourceStep,title:"원본 준비",estimatedMinutes:null,
    subtasks:[{key:"inspect",title:"수령 확인",important:false,done:false,recurrence:"repeat"}]});
  expect(srcLink(await map())).toMatchObject([{id,sourceStepTitle:"원본 준비",sourceDotTitle:"수령 확인",done:false}]);
  await workflow({op:"setDotDone",id:source,expectedRevision:await revision(source),stepKey:sourceStep,dotKey:"inspect",done:true});
  expect(srcLink(await map())).toMatchObject([{id,sourceDotTitle:"수령 확인",done:true}]);
  const sourceCase = (await map()).cases.find(row=>row.id===source);
  await reference(id);
  const detached = await map();
  expect(srcLink(detached)).toEqual([]);
  expect(detached.cases.find(row=>row.id===source)).toEqual(sourceCase);
  expect(detached.cases.find(row=>row.id===target)?.stages.find(step=>step.key===nextStep)?.dots)
    .toMatchObject([{key:"inspect",title:"점검",done:false}]);
  expect(await files(source)).toEqual(original);
  expect(await files(target)).toEqual([]);
  expect(await snapshot()).toEqual(before);
}, 30_000);

it("날짜가 다른 두 실행을 연결하고 각각의 완료·재개를 지도와 원본 선택 화면에서 동일하게 읽는다", async () => {
  const first="2026-12-16", second="2026-12-17";
  const target=await createCase("합성 일별 취합");
  const {id}=await duty({op:"create",title:"합성 일일 확인",dueOn:first,assigneeId:owner,visibility:"private",
    calendar:{startOn:first,importance:"low",recurring:true,repeat:"daily",color:null}});
  async function read() {
    const {tasks} = await asActor<{tasks:SharedDuty[]}>(owner,
      "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner]);
    return tasks.find(task=>task.id===id)!;
  }
  const attach = (occurrenceOn:string) => flow({op:"link",caseId:target,stepKey:sourceStep,dutyId:id,
    childIndex:null,occurrenceOn,wholeCase:false});
  const a=await attach(first), b=await attach(second);
  expect(a.id).not.toBe(b.id);
  async function verify(expected:boolean[]) {
    const task=await read(), snapshot=await map();
    expect(task.completedAt).toBeNull();
    const rows=await links(target);
    expect(rows).toHaveLength(2);
    const graph=projectWorkflowMap(snapshot,[task],{start:first,end:second});
    const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
    const destination=nodes.get(stageKey(target,sourceStep))!;
    const cases=snapshot.cases.map(row=>({id:row.id,sourceCaseId:null}));
    expect(nodes.get("duty:"+id)?.done).toBe(false);
    for (const [index,day] of [first,second].entries()) {
      const key="duty:"+id+"/date:"+day;
      expect(nodes.get(key)?.done).toBe(expected[index]);
      expect(rows.find(link=>link.occurrenceOn===day)?.completedAt).toBe(task.completedOccurrences?.[day] ?? null);
      const options=workflowOriginals({snapshot,tasks:[task],destination,cases,nodes},day);
      expect(options.filter(row=>row.node.id===key)).toMatchObject([{linked:true,node:{done:expected[index]}}]);
    }
  }
  const complete=async(date:string, done:boolean)=>duty({op:"setOccurrenceDone",id,date,done,expectedRevision:(await read()).revision});
  await verify([false,false]);
  await complete(first,true);
  await verify([true,false]);
  const firstState=await read();
  const unlink={op:"unlink",caseId:target,linkId:a.id,expectedLinkRevision:1};
  for (const [actor,institution] of [[colleague,project],[owner,otherProject]] as const) {
    expect((await map(actor,institution)).links.some(row=>row.dutyId===id)).toBe(false);
    await expect(asActor(actor,"select public.portal_staff_workflow_flow_v1($1,$2,$3,null) result",
      [institution,actor,target])).rejects.toMatchObject({code:"42501"});
    const reverse=await asActor<{links:FlowLink[]}>(actor,"select public.portal_staff_workflow_flow_v1($1,$2,null,$3) result",
      [institution,actor,id]);
    expect(reverse.links).toEqual([]);
    await expect(flow(unlink,actor,institution)).rejects.toMatchObject({code:"42501"});
    await expect(duty({op:"setOccurrenceDone",id,date:second,done:true,expectedRevision:firstState.revision},actor,institution)).rejects.toMatchObject({code:"42501"});
  }
  expect(await read()).toEqual(firstState);
  await complete(second,true);
  await verify([true,true]);
  const recorded=(await read()).completedOccurrences![second];
  await complete(first,false);
  await verify([false,true]);
  const before=await read();
  expect(before.completedOccurrences).toEqual({[second]:recorded});
  await flow(unlink);
  expect((await map()).links.filter(row=>row.dutyId===id)).toMatchObject([{id:b.id,occurrenceOn:second}]);
  expect(await read()).toEqual(before);
}, 30_000);

type FlowLink={id:string;dutyId:string;childIndex:number|null;title:string;occurrenceOn:string|null;completedAt:string|null};
async function links(target:string) {
  const result=await asActor<{links:FlowLink[]}>(owner,
    "select public.portal_staff_workflow_flow_v1($1,$2,$3,null) result",[project,owner,target]);
  return result.links;
}

it("같은 제목의 하위 점 중 선택한 항목만 단계에 표시하고 원본 이름 변경과 완료를 즉시 반영한다", async () => {
  const target=await createCase("합성 하위 취합");
  const day="2026-12-16";
  const {id}=await duty({op:"create",title:"합성 점검표",dueOn:day,assigneeId:owner,visibility:"private",
    structure:{section:"합성 분류",workType:null,checklist:[0,1].map(()=>({title:"같은 이름",childKind:"dot",workType:null}))}});
  const command={op:"link",caseId:target,stepKey:sourceStep,dutyId:id,childIndex:1,occurrenceOn:day,wholeCase:false};
  const {id:linkId}=await flow(command);
  const read=async()=> (await asActor<{tasks:SharedDuty[]}>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner])).tasks.find(row=>row.id===id)!;
  expect(await links(target)).toMatchObject([{id:linkId,dutyId:id,childIndex:1,title:"같은 이름",completedAt:null}]);
  await duty({op:"renameSubtask",id,childIndex:1,title:"하위 점 확인",expectedRevision:(await read()).revision});
  await duty({op:"completeSubtask",id,childIndex:1,expectedRevision:(await read()).revision});
  const current=await read();
  expect(current.structure?.checklist.map(item=>item.title)).toEqual(["같은 이름","하위 점 확인"]);
  expect(current.completedSubtasks).toMatchObject([{index:1,completedAt:expect.any(String)}]);
  expect(await links(target)).toMatchObject([{id:linkId,dutyId:id,childIndex:1,title:"하위 점 확인",
    completedAt:current.completedSubtasks![0].completedAt}]);
  expect((await map()).links.filter(row=>row.dutyId===id)).toMatchObject([{id:linkId,childIndex:1,title:"하위 점 확인",
    completedAt:current.completedSubtasks![0].completedAt}]);
  await flow({op:"unlink",caseId:target,linkId,expectedLinkRevision:1});
  expect(await read()).toEqual(current);
}, 30_000);

it("반복 점의 원본 회차 시각을 우선하고 기록이 없는 날짜는 기존 시리즈 완료를 유지한다", async () => {
  const target=await createCase("시리즈 완료 확인");
  const first="2026-12-10", second="2026-12-11";
  const {id}=await duty({op:"create",title:"합성 일일 문서",dueOn:first,assigneeId:owner,visibility:"private",
    calendar:{startOn:first,importance:"low",recurring:true,repeat:"daily",color:null}});
  for (const occurrenceOn of [first,second]) {
    await flow({op:"link",caseId:target,stepKey:sourceStep,dutyId:id,childIndex:null,occurrenceOn,wholeCase:false});
  }
  const read=async()=> (await asActor<{tasks:SharedDuty[]}>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner])).tasks.find(row=>row.id===id)!;
  await duty({op:"setOccurrenceDone",id,date:first,done:true,expectedRevision:(await read()).revision});
  const timestamp=(await read()).completedOccurrences![first];
  await duty({op:"complete",id});
  const series=await read();
  expect(series.completedAt).toEqual(expect.any(String));
  const rows=await links(target);
  expect(rows.find(row=>row.occurrenceOn===first)).toMatchObject({completedAt:timestamp,completedByName:null});
  expect(rows.find(row=>row.occurrenceOn===second)).toMatchObject({completedAt:series.completedAt,completedByName:series.completedByName});
}, 30_000);

it("반복 체크리스트의 하위 항목은 선택한 날짜와 순번의 시각만 연결한다", async () => {
  const target=await createCase("합성 일일 체크리스트");
  const day="2026-12-12";
  const {id}=await duty({op:"create",title:"합성 점검",dueOn:day,assigneeId:owner,visibility:"private",
    calendar:{startOn:day,importance:"low",recurring:true,repeat:"daily",color:null},
    structure:{section:"일별 확인",workType:null,checklist:[0,1].map(()=>({title:"기록",childKind:"dot",workType:null}))}});
  const read=async()=> (await asActor<{tasks:SharedDuty[]}>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner])).tasks.find(row=>row.id===id)!;
  for (const childIndex of [0,1]) {
    await flow({op:"link",caseId:target,stepKey:sourceStep,dutyId:id,childIndex,occurrenceOn:day,wholeCase:false});
  }
  await duty({op:"setOccurrenceDone",id,date:day,done:true,checkIndex:1,expectedRevision:(await read()).revision});
  const timestamp=(await read()).occurrenceChecks![day][1];
  expect(timestamp).toEqual(expect.any(String));
  const rows=await links(target);
  expect(rows.find(row=>row.childIndex===0)?.completedAt).toBeNull();
  expect(rows.find(row=>row.childIndex===1)?.completedAt).toBe(timestamp);
  await duty({op:"setOccurrenceDone",id,date:day,done:false,checkIndex:1,expectedRevision:(await read()).revision});
  expect((await links(target)).map(row=>row.completedAt)).toEqual([null,null]);
}, 30_000);
