import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { asActor, db, project, manager, owner, colleague } from "./staff-workflow-db-fixture";
import { changeDotPlan } from "./staff-workflow-dot-plans-db.fixture";
import { setupRoadmapCalendarDatabase } from "./roadmap-calendar-db.fixture";
import { januaryWorkflow } from "../src/january-roadmap-model";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";

const item = { id:"guide-4", title:"캘린더 업무 등록 및 사용 테스트", categoryId:"area-1", team:"",
  idea:"일정 흐름", priority:"우선", status:"구상", assigneeId:"", dueOn:"2027-01-29" };
const custom = { ...item, id:randomUUID() };
const board = { categories:[{id:item.categoryId,title:"공동"}], items:[item,custom,
  { ...item, id:"other", title:"다른 담당자 자료", assigneeId:colleague },
  { ...item, id:"closed", title:"이전 완료 자료", status:"완료" }] };
const plan = (actor = owner) => ({
  op:"create", task:{op:"create",title:item.title,assigneeId:actor,visibility:"private",dueOn:item.dueOn,
    structure:{section:"2027년 1월 방학 로드맵",workType:null,checklist:[]},
    metadata:{...emptyDutyMetadata,memo:"내 완료 기준"},
    calendar:{importance:"high",priority:"normal",startOn:"2027-01-04",color:null,recurring:false}},
  ...januaryWorkflow({title:item.title,goal:"검증",weeks:["날짜","업무 지도","협조","안내서"]}),
});
type Sheet = {revision:number;document:typeof board};
type Staff = {revision:number;items:{id:string;mine:boolean}[]};
type Progress = {canRegister:boolean;rows:{done:number;total:number;dutyId:string|null}[]};
const save = (revision:number, doc:typeof board) => asActor<Sheet>(manager,
  "select public.portal_roadmap_sheet_v1($1,$2,$3,$4) result",[project,manager,revision,doc]);
const staff = (actor:string,id:string|null=null,rev:number|null=null,release=false,expected=actor) =>
  asActor<Staff>(actor,"select public.portal_roadmap_staff_v1($1,$2,$3,$4,$5) result",[project,expected,id,rev,release]);
const create = (cmd=plan(),request:string=randomUUID(),id=item.id,rev=2,actor=owner) =>
  asActor<{id:string;revision:number}>(actor,"select public.portal_roadmap_plan_create_v1($1,$2,$3,$4,$5,$6) result",
    [project,actor,request,cmd,id,rev]);
const progress = (actor:string,expected=actor) => asActor<Progress>(actor,
  "select public.portal_roadmap_progress_v1($1,$2) result",[project,expected]);
const claim = () => staff(owner,item.id,1);
const denied = {code:"42501"}, stale = {code:"40001"}, invalid = {code:"22023"}, duplicate = {code:"23505"};

beforeAll(setupRoadmapCalendarDatabase,90_000);
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{
  await db.exec("delete from portal_private.roadmap_calendar_links; delete from portal_private.roadmap_sheets; delete from public.portal_role_page_settings");
  await save(0,board);
});
it("limits staff to claimable and own items, keeps existing membership access controls", async()=>{
  const result=await staff(owner);
  expect(result.items.map(i=>i.id)).toEqual([item.id,custom.id]);
  expect(JSON.stringify(result)).not.toContain(colleague);
  expect(JSON.stringify(result)).not.toContain("다른 담당자");
  await expect(asActor(owner,"select public.portal_roadmap_sheet_v1($1,$2) result",[project,owner])).rejects.toMatchObject(denied);
  await expect(staff(owner,null,null,false,manager)).rejects.toMatchObject(denied);
  await expect(staff(owner,"other",1)).rejects.toMatchObject(stale);
  await expect(staff(owner,"closed",1)).rejects.toMatchObject(stale);
  expect((await claim()).items[0]).toMatchObject({mine:true});
  await expect(staff(colleague,item.id,1)).rejects.toMatchObject(stale);
  await expect(staff(colleague,item.id,2,true)).rejects.toMatchObject(stale);
  expect((await staff(owner,item.id,2,true)).revision).toBe(3);
});
it("creates a private calendar band once, with live week counts and no private identifiers for peers", async()=>{
  await claim();
  const token=randomUUID(), cmd=plan(), receipt=await create(cmd,token);
  expect(await create(cmd,token)).toEqual(receipt);
  await expect(create()).rejects.toMatchObject(duplicate);
  await expect(staff(owner,item.id,2,true)).rejects.toMatchObject(duplicate);
  expect(await progress(owner)).toMatchObject({canRegister:true,rows:[{itemId:item.id,dutyId:receipt.id,done:0,total:4,startOn:"2027-01-04",dueOn:item.dueOn}]});
  expect(await progress(manager)).toMatchObject({rows:[{dutyId:null,done:0,total:4}]});
  expect((await progress(colleague)).rows).toEqual([]);
  const dots=(await db.query<{id:string}>("select id from portal_private.staff_workflow_dot_plans where case_id=$1 order by start_on",[receipt.id])).rows;
  for (const {id} of dots) await changeDotPlan(owner,{op:"setDone",id,expectedRevision:1,done:true});
  expect((await progress(manager)).rows[0].done).toBe(4);
  await changeDotPlan(owner,{op:"setDone",id:dots[0].id,expectedRevision:2,done:false});
  expect((await progress(owner)).rows[0].done).toBe(3);
  expect((await staff(owner)).revision).toBe(2);
});
it("rejects stale, forged and overlapping commands; a failing nested step creates nothing",async()=>{
  await claim();
  await expect(create(plan(),randomUUID(),item.id,1)).rejects.toMatchObject(stale);
  await expect(create(plan(colleague))).rejects.toMatchObject(denied);
  await expect(create(plan(colleague),randomUUID(),item.id,2,colleague)).rejects.toMatchObject(denied);
  const overlap=plan(); overlap.dotPlans![1].startOn="2027-01-08";
  await expect(create(overlap)).rejects.toMatchObject(invalid);
  const long=plan(); long.dotPlans![0].dueOn="2027-01-11";
  await expect(create(long)).rejects.toMatchObject(invalid);
  const broken=plan(); broken.dotPlans![3].dotKey="absent";
  const count = async()=> (await db.query("select count(*) n from portal_private.staff_duty_tasks")).rows;
  const before=await count();
  await expect(create(broken)).rejects.toThrow();
  expect(await count()).toEqual(before);
  expect((await progress(owner)).rows).toEqual([]);
});

it("blocks stale and cross-item receipt reuse even for two identical titles",async()=>{
  await claim();
  const token=randomUUID(), first=await create(plan(),token);
  await staff(owner,custom.id,2);
  await expect(create(plan(),token,custom.id,3)).rejects.toMatchObject(stale);
  const second=await create(plan(),randomUUID(),custom.id,3);
  expect(second.id).not.toBe(first.id);
  expect((await progress(owner)).rows.map(x=>x.dutyId).sort()).toEqual([first.id,second.id].sort());
});
it("hides abandoned private work from a new owner and permits a new plan after soft deletion",async()=>{
  await claim();
  const original=await create();
  const changed={...board,items:[{...item,assigneeId:colleague},...board.items.slice(1)]};
  await save(2,changed);
  expect((await progress(manager)).rows).toEqual([]);
  expect((await progress(owner)).rows).toEqual([]);
  const replacement=await create(plan(colleague),randomUUID(),item.id,3,colleague);
  expect(replacement.id).not.toBe(original.id);
  await db.query("update portal_private.staff_duty_tasks set deleted_at=statement_timestamp() where id=$1",[replacement.id]);
  expect((await progress(colleague)).rows).toEqual([]);
  const fresh=await create(plan(colleague),randomUUID(),item.id,3,colleague);
  expect(fresh.id).not.toBe(replacement.id);
  expect((await progress(colleague)).rows.map(x=>x.dutyId)).toEqual([fresh.id]);
});
it("rejects blocked accounts, mismatched actors, unrelated projects and direct table access",async()=>{
  await claim();
  await expect(progress(colleague,owner)).rejects.toMatchObject(denied);
  await expect(asActor(owner,"select public.portal_roadmap_progress_v1($1,$2) result",[randomUUID(),owner])).rejects.toMatchObject(denied);
  await expect(asActor(owner,"select count(*) result from portal_private.roadmap_calendar_links",[])).rejects.toMatchObject(denied);
  for(const page of ["roadmap","common-staff-duties"]){
    await db.query("insert into public.portal_role_page_settings values($1,$2)",[project,{education:[page]}]);
    await expect(staff(owner)).rejects.toMatchObject(denied);
    await expect(progress(owner)).rejects.toMatchObject(denied);
    await expect(create()).rejects.toMatchObject(denied);
    await db.exec("delete from public.portal_role_page_settings");
  }
});
it("keeps prior whole-sheet controls and reports a coordinator's plan without publishing private IDs",async()=>{
  await staff(manager,item.id,1);
  const receipt=await create(plan(manager),randomUUID(),item.id,2,manager);
  expect(await progress(manager)).toMatchObject({canRegister:true,rows:[{dutyId:receipt.id}]});
  const reviewer=randomUUID();
  await db.query("insert into auth.users values($1)",[reviewer]);
  await db.query("insert into public.portal_memberships values($1,$2,'reviewer')",[project,reviewer]);
  expect(await progress(reviewer)).toMatchObject({canRegister:false,rows:[{dutyId:null,total:4}]});
  await expect(staff(reviewer)).rejects.toMatchObject(denied);
});
