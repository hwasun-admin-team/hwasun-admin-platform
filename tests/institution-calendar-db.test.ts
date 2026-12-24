import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {beforeAll,afterAll,it,expect} from "vitest";
import {db,openStaffWorkflowDatabase,asActor,owner,colleague,manager,project} from "./staff-workflow-db-fixture";
beforeAll(async()=>{
 await openStaffWorkflowDatabase();
 // HR source schemas only. No source-table grants are added for calendar users.
 await db.exec(`create table public.portal_leave_requests(project_id uuid,id uuid,applicant jsonb,form jsonb,allocations jsonb,status text,revision integer);
 create table public.portal_hr_leaves(project_id uuid,id uuid,data jsonb,status text,revision integer);
 create table public.portal_hr_trips(project_id uuid,id uuid,data jsonb);
 alter table public.portal_leave_requests enable row level security;
 alter table public.portal_hr_leaves enable row level security;
 alter table public.portal_hr_trips enable row level security;`);
 await db.exec(readFileSync("supabase/migrations/20261210061000_institution_calendar.sql","utf8"));
 await db.exec(readFileSync("supabase/migrations/20261215111228_institution_calendar_actor_scope.sql","utf8"));
},30000);
afterAll(()=>db?.close());
const read=(actor=owner,expected=actor)=>asActor<any>(actor,"select public.portal_institution_calendar_read_v1($1,$2,'2026-12-01','2026-12-31') result",[project,expected]);
const save=(actor:string,id:string,revision:number,title="합성 행사")=>asActor<any>(actor,"select public.portal_institution_calendar_save_v1($1,$2,$3,$4,$5) result",[project,actor,id,revision,{title,kind:"event",start:"2026-12-10",end:"2026-12-11"}]);
it("shares only approved service dates and minimal names without exposing source documents",async()=>{
 for(const status of ["draft","submitted","approved","used","cancelRequested","cancelled","rejected"]){
  await db.query("insert into public.portal_leave_requests values($1,$2,$3,$4,$5,$6,1)",[project,randomUUID(),{displayName:"합성 "+status,contact:"PRIVATE_CONTACT"},{kind:"annual",reason:"PRIVATE_REASON",contact:"PRIVATE_CONTACT"},[{date:"2026-12-10",units:4}],status]);
 }
 await db.query("insert into public.portal_hr_trips values($1,$2,$3)",[project,randomUUID(),{people:[{name:"합성 출장자",userId:colleague,phone:"PRIVATE_PHONE"}],start:"2026-12-09T09:00",end:"2026-12-10T18:00",destination:"PRIVATE_LOCATION",content:"PRIVATE_CONTENT"}]);
 await db.query("insert into public.portal_leave_requests values($1,$2,$3,$4,$5,'approved',1)",[randomUUID(),randomUUID(),{displayName:"다른기관"},{kind:"annual"},[{date:"2026-12-10",units:4}]]);
 const result=await read();expect(result.events).toHaveLength(4);
 expect(result.events.map((e:any)=>e.title)).toEqual(expect.arrayContaining(["합성 approved · 연차","합성 used · 연차","합성 cancelRequested · 연차","합성 출장자 · 출장"]));
 expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|다른기관/);
 expect(Object.keys(result.events[0]).sort()).toEqual(["id","title","kind","start","end","revision","source"].sort());
 await expect(asActor(owner,"select * from public.portal_leave_requests",[])).rejects.toMatchObject({code:"42501"});
 await expect(read(owner,colleague)).rejects.toMatchObject({code:"42501"});
});
it("allows managers to register and revise shared events, rejects staff writes and stale revisions",async()=>{
 const id=randomUUID();await expect(save(owner,id,0)).rejects.toMatchObject({code:"42501"});
 expect(await save(manager,id,0)).toMatchObject({id,revision:1});
 expect((await read(colleague)).events).toContainEqual(expect.objectContaining({id,title:"합성 행사",source:"academic"}));
 await save(manager,id,1,"합성 수정 행사");
 await expect(save(manager,id,1)).rejects.toMatchObject({code:"40001"});
 await expect(save(manager,id,0)).rejects.toMatchObject({code:"40001"});
 await db.exec("set role anon");try{await expect(db.query("select public.portal_institution_calendar_read_v1($1,$2,'2026-12-01','2026-12-31')",[project,owner])).rejects.toMatchObject({code:"42501"});}finally{await db.exec("reset role");}
});
it("uses the staff executor only for identity checks and preserves the private boundary",async()=>{
 const permissions=await db.query(`select
   has_function_privilege('authenticated','portal_private.institution_calendar_actor(uuid,uuid,boolean)','execute') as direct,
   has_function_privilege('anon','portal_private.institution_calendar_actor(uuid,uuid,boolean)','execute') as guest,
   has_table_privilege('portal_foundation_executor','public.portal_leave_requests','select') as leave_source,
   pg_get_userbyid(proowner) as executor
   from pg_proc where oid='portal_private.institution_calendar_actor(uuid,uuid,boolean)'::regprocedure`);
 expect(permissions.rows[0]).toEqual({direct:false,guest:false,leave_source:false,executor:'portal_foundation_executor'});
 await expect(asActor(owner,"select * from portal_private.institution_calendar_actor($1,$2,false)",[project,owner])).rejects.toMatchObject({code:"42501"});
 await expect(read(randomUUID())).rejects.toMatchObject({code:"42501"});
 const blockedProject=randomUUID();
 await expect(asActor(owner,"select public.portal_institution_calendar_read_v1($1,$2,'2026-12-01','2026-12-31') result",[blockedProject,owner])).rejects.toMatchObject({code:"42501"});
});
