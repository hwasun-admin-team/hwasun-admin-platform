import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { defaultSharedDutyCalendar, type SharedDuty } from "../src/shared-staff-duty-api";
import { emptyDutyMetadata, dutyBudgetBadge, dutyBudgetSummary, validDutyMetadata, type DutyMetadata } from "../src/shared-duty-metadata";
import { resolveDutyCalendarColor } from "../src/shared-duty-calendar-colors";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

type Json = Record<string,unknown>;
const field = (extras:Partial<DutyMetadata>={}):DutyMetadata=>({...emptyDutyMetadata,leadTeam:"교육팀",expenditure:true,
  budgetSource:"지자체",paymentMethod:"카드",amount:12500,memo:"장소 확인\n연락 완료",...extras});
const draft = (title:string,extras:Json={})=>({op:"create",title,assigneeId:owner,dueOn:"2026-12-08",visibility:"private",...extras});
const call = (cmd:Json, actor=owner, id=randomUUID())=>asActor<{id:string;revision:number}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,actor,id,cmd]);
const workflow = (cmd:Json,id=randomUUID())=>asActor<{id:string;revision:number}>(owner,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,owner,id,cmd]);
const newCase = (task:Json,id=randomUUID())=>workflow({op:"create",task,category:"general",mode:"new",sourceCaseId:null,
  basisVersion:workflowProcedures.general.version,year:2026,steps:workflowProcedures.general.steps},id);
const fetchTask = async(id:string,actor=owner)=> (await asActor<{tasks:SharedDuty[]}>(actor,
  "select public.portal_staff_duty_list_v1($1,$2,$3) result",[project,actor,actor===manager?"institution":"mine"])).tasks.find(t=>t.id===id);
const task = async(id:string)=>(await fetchTask(id))!;
const edit = <T extends Json>(row:SharedDuty,extras:T)=>({op:"editDetails",id:row.id,expectedRevision:row.revision,childIndex:null,...extras});
const detail = (id:string)=>asActor<{case:{revision:number;expenditure:boolean|null;purchaseLinked?:boolean}}>(owner,
  "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,id]);

let legacy:string;
beforeAll(async()=>{
  await openWorkflowMapDatabase();
  for(const migration of ["20261203060500_staff_duty_coassignees","20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands","20261204002505_staff_map_layout_projection","20261204025721_staff_workflow_map_defaults",
    "20261204025747_staff_workflow_map_reference_files","20261204030731_staff_workflow_map_source_procedure","20261204073800_staff_map_own_calendar_leaves",
    "20261204073832_staff_duty_child_kind","20261207092100_staff_duty_create_link","20261207092200_staff_duty_add_reference_files",
    "20261207110000_staff_duty_reopen"])
    await db.exec(readFileSync("supabase/migrations/"+migration+".sql","utf8"));
  legacy=(await call(draft("이전 개인 업무"))).id;
  await db.exec(readFileSync("supabase/migrations/20261207111000_staff_duty_metadata.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261210103300_staff_duty_band_scope.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261215065125_staff_duty_creator_flag.sql","utf8"));
},60000);
afterAll(()=>db.close());

it("saves a title-only registration with the user's default calendar and no deadline, procedure or budget",async()=>{
  const title="제목만 입력한 업무", calendar={...defaultSharedDutyCalendar,bandScope:"personal"};
  const {id}=await call(draft(title,{dueOn:null,calendar}));
  expect(await task(id)).toMatchObject({title,assigneeId:owner,visibility:"private",dueOn:null,calendar,metadata:emptyDutyMetadata});
});

for (const kind of ["band","dot"] as const) for (const withWorkflow of [false,true]) {
  it(`persists optional amounts on standalone and linked ${kind} registration and edit (workflow=${withWorkflow})`, async()=>{
    const {id:caseId}=await newCase(draft("연결할 상위 업무"));
    const linkToStage={caseId,stepKey:workflowProcedures.general.steps[0].key,expectedRevision:1,kind};
    for (const linked of [false,true]) for (const amount of [13500,0,null]) {
      const metadata={...emptyDutyMetadata,expenditure:true,amount};
      const calendar={...defaultSharedDutyCalendar,bandScope:"personal",importance:kind==="band"?"high":"low"};
      const structure={section:"미지정",workType:linked?"secondary":"primary",checklist:[]};
      const source=draft("지출 있음",{calendar,metadata,structure,...(linked?{linkToStage}:{})});
      const command=withWorkflow ? {op:"create",task:source,category:"general",mode:"new",sourceCaseId:null,
        basisVersion:workflowProcedures.general.version,year:2026,steps:workflowProcedures.general.steps} : source;
      const {id}=linked ? await asActor<{id:string}>(owner,
        "select public.portal_staff_duty_create_link_v1($1,$2,$3,$4,$5) result",[project,owner,randomUUID(),command,withWorkflow])
        : withWorkflow ? await workflow(command) : await call(command);
      const saved=await task(id);
      expect(saved).toMatchObject({calendar,metadata,structure});
      const next={...metadata,amount:amount===null ? 7500 : amount===0 ? null : 0};
      await call(edit(saved,{metadata:next}));
      expect((await task(id)).metadata).toEqual(next);
    }
    expect((await task(caseId)).metadata).toEqual(emptyDutyMetadata);
  });
}

it("returns actor-specific authorship on private copies of a team band without inheriting the original", async () => {
  const original = await call(draft("교육 일정", { visibility: "team", dueOn: "2026-12-11",
    metadata: field(), calendar: { ...defaultSharedDutyCalendar, importance: "high", bandScope: "education" } }));
  const copy = await call(draft("교육 일정", { assigneeId: colleague, dueOn: "2026-12-15",
    structure: { section: "교육운영", workType: null, checklist: [] },
    calendar: { ...defaultSharedDutyCalendar, importance: "high", bandScope: "personal" } }), colleague);
  expect(await fetchTask(original.id, colleague)).toMatchObject({ assignedByMe: false, dueOn: "2026-12-11" });
  expect(await fetchTask(copy.id, colleague)).toMatchObject({ assignedByMe: true, dueOn: "2026-12-15",
    calendar: { bandScope: "personal" }, visibility: "private" });
  expect(await task(copy.id)).toBeUndefined();
  expect(await task(original.id)).toMatchObject({ assignedByMe: true, dueOn: "2026-12-11", metadata: field() });
});

it("keeps old assignments unclassified; separate sources, methods, teams and colors survive scoped reading, editing and retry",async()=>{
  expect((await task(legacy)).metadata).toEqual(emptyDutyMetadata);
  const token=randomUUID(), data=draft("체험학습",{visibility:"team",metadata:field(),calendar:{...defaultSharedDutyCalendar,color:"#154b71"}});
  const saved=await call(data,owner,token);
  expect(await call(data,owner,token)).toEqual(saved);
  await expect(call({...data,metadata:field({amount:500})},owner,token)).rejects.toThrow("request_conflict");
  let row=await task(saved.id);
  const teammate=await fetchTask(row.id,colleague);
  expect(teammate?.metadata).toEqual(field());
  expect(resolveDutyCalendarColor(teammate?.calendar,row.id)).toBe(resolveDutyCalendarColor(row.calendar,row.id));
  for(const source of ["교육청","지자체"] as const) {
    for(const method of ["카드","계좌이체"] as const) {
      const metadata=field({budgetSource:source,paymentMethod:method,amount:null});
      await call(edit(row,{metadata}));
      row=await task(row.id);
      expect(row.metadata).toEqual(metadata);
      expect(dutyBudgetBadge(row.metadata)).toBe((source==="교육청"?"교":"지")+"·"+(method==="카드"?"카드":"이체"));
      expect(dutyBudgetSummary(row.metadata)).toContain(source+" · "+method);
    }
  }
  const privateChange=edit(row,{visibility:"private",metadata:{...emptyDutyMetadata,expenditure:false,leadTeam:"행정팀",memo:"사후 준비"}});
  await expect(call(privateChange,colleague)).rejects.toMatchObject({code:"42501"});
  await call(privateChange);
  expect(await fetchTask(row.id,colleague)).toBeUndefined();
  const ended=await task(row.id);
  expect(ended.metadata).toEqual(privateChange.metadata);
  expect(ended.calendar).toEqual(row.calendar);
  expect(dutyBudgetBadge(ended.metadata)).toBe("무지출");
  const history=await asActor<{entries:Json[]}>(owner,"select public.portal_staff_duty_details_history_v1($1,$2,$3) result",[project,owner,row.id]);
  expect(history.entries[0]).toMatchObject({before:{metadata:row.metadata},after:{metadata:ended.metadata}});
  const invalid=field({expenditure:false});
  expect(validDutyMetadata(invalid)).toBe(false);
  await expect(call(edit(ended,{title:"저장되면 안 됨",metadata:invalid}))).rejects.toThrow("invalid_metadata");
  expect(await task(row.id)).toEqual(ended);
  await expect(asActor(colleague,"select count(*) result from portal_private.staff_duty_tasks",[])).rejects.toMatchObject({code:"42501"});
});

it("keeps one canonical expenditure flag when a workflow is created or attached, including legacy commands and real purchase precedence",async()=>{
  const {id}=await newCase(draft("예산을 설정한 업무",{metadata:field()}));
  expect((await detail(id)).case.expenditure).toBe(true);
  const stored=await db.query<{standalone_expenditure:boolean|null}>("select standalone_expenditure from portal_private.staff_duty_tasks where id=$1",[id]);
  expect(stored.rows[0].standalone_expenditure).toBeNull();
  const before=await task(id);
  await workflow({op:"setExpenditure",id,expectedRevision:1,expenditure:false});
  const none=await task(id);
  expect(none.revision).toBeGreaterThan(before.revision!);
  expect(none.metadata).toEqual({...field(),expenditure:false,budgetSource:null,paymentMethod:null,amount:null});
  await expect(call(edit(before,{metadata:field({leadTeam:"행정팀"})}))).rejects.toThrow("revision_conflict");
  expect((await db.query<{p:Json}>("select planning p from portal_private.staff_duty_tasks where id=$1",[id])).rows[0].p).not.toHaveProperty("amount");
  const update=edit(none,{metadata:field({amount:0,budgetSource:null}),title:"합성 일정"});
  const token=randomUUID();
  const result=await call(update,owner,token);
  expect(await call(update,owner,token)).toEqual(result);
  expect((await detail(id)).case.expenditure).toBe(true);
  expect((await task(id)).metadata?.amount).toBe(0);
  await call(edit(await task(id),{metadata:{...emptyDutyMetadata,leadTeam:"교육팀"}}));
  await db.query("insert into portal_private.staff_purchase_executions(project_id,case_id,state) values($1,$2,'requested')",[project,id]);
  const linked=await task(id);
  expect(linked).toMatchObject({purchaseLinked:true,metadata:{expenditure:true,paymentMethod:null,budgetSource:null}});
  await expect(call(edit(linked,{metadata:emptyDutyMetadata}))).rejects.toThrow("purchase_expenditure");
  await call(edit(linked,{metadata:field({paymentMethod:"계좌이체"})}));
  expect((await db.query("select state from portal_private.staff_purchase_executions where case_id=$1",[id])).rows).toEqual([{state:"requested"}]);
  await db.query("update portal_private.staff_purchase_executions set state='cancelled' where case_id=$1",[id]);
  expect((await task(id)).metadata).toEqual({...emptyDutyMetadata,leadTeam:"교육팀",memo:field().memo});
  await db.query("update portal_private.staff_purchase_executions set state='requested' where case_id=$1",[id]);
  expect((await task(id)).metadata?.amount).toBeNull();
  const plain=await call(draft("사후에 절차 연결",{metadata:field({expenditure:false,amount:null,budgetSource:null,paymentMethod:null})}));
  await workflow({op:"attach",dutyId:plain.id,category:"general",year:2026});
  expect((await detail(plain.id)).case.expenditure).toBe(false);
  expect((await task(plain.id)).metadata?.leadTeam).toBe("교육팀");
});

it("saves times and calendar settings with the title and metadata, preserving old-client updates and sibling schedules",async()=>{
  const {id}=await call(draft("일정 편집",{structure:{section:"기타",workType:null,checklist:[{title:"준비",workType:null},{title:"형제",workType:null}]}}));
  const calendar={...defaultSharedDutyCalendar,startOn:"2026-12-10",startTime:"15:00",endTime:"09:15",recurring:true,repeat:"weekly",defaultColor:"#534376"};
  const cmd=edit(await task(id),{title:"밤샘 일정",dueOn:"2026-12-11",calendar,metadata:field()});
  await call(cmd);
  let row=await task(id);
  expect(row).toMatchObject({title:"밤샘 일정",dueOn:"2026-12-11",calendar,metadata:field()});
  await expect(call(edit(row,{dueOn:"2026-12-10",metadata:emptyDutyMetadata}))).rejects.toThrow("calendar_time_range");
  expect((await task(id)).metadata).toEqual(field());
  await call({op:"setCalendar",id,expectedRevision:row.revision,calendar:{...defaultSharedDutyCalendar,startOn:"2026-12-10",importance:"high"}});
  row=await task(id);
  expect(row.calendar).toMatchObject({importance:"high",startTime:"15:00",endTime:"09:15",defaultColor:"#534376"});
  const schedule={startOn:"2026-12-03",dueOn:"2026-12-09",recurring:true,repeat:"weekly"};
  await call({...edit(row,{title:"하위 일정",schedule}),childIndex:0});
  const next=await task(id);
  expect(next.structure?.checklist[0]).toMatchObject({title:"하위 일정",schedule});
  expect(next.structure?.checklist[1]).toEqual(row.structure?.checklist[1]);
  expect(next.calendar).toEqual(row.calendar);
  await expect(call({...edit(next,{metadata:field()}),childIndex:0})).rejects.toThrow("invalid_command");
  const clear={...next.calendar!,startTime:null,endTime:null};
  await call(edit(next,{calendar:clear}));
  expect((await task(id)).calendar).toMatchObject({startTime:null,endTime:null});
  const anchor=await call(draft("시작일만 반복",{dueOn:null,calendar:{
    ...defaultSharedDutyCalendar,startOn:"2026-12-10",recurring:true,repeat:"monthly",startTime:"10:00",endTime:"12:00",
  }}));
  await call(edit(await task(anchor.id),{calendar:{...defaultSharedDutyCalendar,recurring:true,startTime:null,endTime:null}}));
  const unanchored=await task(anchor.id);
  expect(unanchored.calendar).toMatchObject({startOn:null,recurring:true,startTime:null,endTime:null});
  expect(unanchored.calendar).not.toHaveProperty("repeat");
});

it("saves the four calendar band scopes independently of access and preserves them through older clients",async()=>{
  const calendar={...defaultSharedDutyCalendar,importance:"high"};
  expect((await task(legacy)).calendar ?? {}).not.toHaveProperty("bandScope");
  for(const bandScope of ["institution","administration","education","personal"]) {
    const {id}=await call(draft("분류된 띠 업무",{calendar:{...calendar,bandScope},metadata:field()}));
    expect(await task(id)).toMatchObject({calendar:{bandScope},visibility:"private",metadata:{leadTeam:"교육팀"}});
    expect(await fetchTask(id,colleague)).toBeUndefined();
  }

  const {id}=await newCase(draft("공유된 띠 업무",{visibility:"team",calendar:{...calendar,bandScope:"personal"}}));
  expect(await fetchTask(id,colleague)).toMatchObject({calendar:{bandScope:"personal"},visibility:"team"});
  let row=await task(id);
  await call({op:"setCalendar",id,expectedRevision:row.revision,calendar:{...calendar,color:"#154b71"}});
  row=await task(id);
  expect(row.calendar).toMatchObject({bandScope:"personal",color:"#154B71"});
  await call(edit(row,{calendar:{...calendar,startOn:"2026-12-07"}}));
  row=await task(id);
  expect(row.calendar).toMatchObject({bandScope:"personal",startOn:"2026-12-07"});

  for(const bandScope of ["team",42,false,{},[]]) {
    await expect(call(edit(row,{calendar:{...calendar,bandScope}}))).rejects.toMatchObject({code:"22023"});
  }
  expect(await task(id)).toEqual(row);
  await call(edit(row,{calendar:{...calendar,bandScope:null}}));
  expect((await task(id)).calendar).toMatchObject({bandScope:null});
});

it("registers a whole map source with the selected plan once and retains source visibility and the original plan",async()=>{
  const source=await newCase(draft("지도 원본",{metadata:field(),visibility:"team",calendar:{
    ...defaultSharedDutyCalendar,importance:"high",defaultColor:"#245683",bandScope:"administration",
  }}));
  const token=randomUUID();
  const register=(actor:string)=>asActor<{created:{dutyId:string}[]}>(actor,"select public.portal_staff_workflow_map_register_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project,actor,token,["duty:"+source.id],"week","2026-12-08",{}]);
  const saved=await register(colleague);
  expect(await register(colleague)).toEqual(saved);
  expect(await fetchTask(saved.created[0].dutyId,colleague)).toMatchObject({
    metadata:field(),calendar:{defaultColor:"#245683",bandScope:"administration"},visibility:"private",
  });
  await call(edit(await task(source.id),{visibility:"private"}));
  await expect(register(colleague)).rejects.toMatchObject({code:"42501"});
});
