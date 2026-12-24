import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

type Row = { id: string; revision: number; assigneeId: string | null; updatedAt: string; reason: string; values: Record<string,string> };
type Listing = { canWrite: boolean; records: Row[]; assignees: { id: string; name: string }[] };
const staff = randomUUID(), peer = randomUUID(), otherPage = randomUUID(), outsider = randomUUID(), helper = randomUUID();
const pages = ["documents-correspondence","operations-safety","operations-volunteers"];
const denied = { code: "42501" }, invalid = { code: "22023" }, stale = { code: "40001" };
const duplicate = { code: "23505" }, overlap = { code: "23P01" };
const common = { date:"2024-01-02", title:"점검", owner:"담당 부서" };
const incoming = (number: string) => ({...common, number, direction:"수신", status:"접수", agency:"시험 기관"});
const facility = { ...common, facility:"1관", place:"2층", status:"조치 필요", due:"2024-01-10" };
const shift = { ...common, code:"ab-1", place:"도서실", status:"활동 확인", start:"09:00", end:"12:00",
  rest:"15", checked:"2024-01-03", evidence:"현장 확인서" };

function rpc<T = Row>(kind: string, command: object, actor: string = admin, scope = project, expected=actor) {
  return asActor<T>(actor, "select public.portal_office_ledgers_v1($1,$2,$3,$4) result", [scope,expected,kind,command]);
}
const list = (kind: string, actor: string = admin, scope = project) => rpc<Listing>(kind,{op:"list"},actor,scope);
const history = (kind: string,id: string, actor: string = admin) => rpc<{records:Row[]}>(kind,{op:"history",id},actor);
const create = (values: object, assigneeId: string | null = null) => ({
  op:"save",id:randomUUID(),values,requestId:randomUUID(),expectedRevision:0,reason:"최초 등록",assigneeId,
});
const update = (row:Row, patch:object, reason="내용 정정") => ({
  ...create({...row.values,...patch},row.assigneeId),id:row.id,expectedRevision:row.revision,reason,
});
const save = (kind: string,values: object) => rpc(kind,create(values));

beforeAll(async () => {
  await openAccountLinkDatabase([]);
  const privileges = async () => (await db.query(
    "select member,grantor,admin_option,inherit_option,set_option,has_schema_privilege(roleid,'portal_private','create') can_create " +
    "from pg_auth_members where roleid='portal_foundation_executor'::regrole order by member,grantor"
  )).rows;
  const before = await privileges();
  await db.exec("set session authorization account_migrator");
  await db.exec("create function storage.allow_only_operation(op text) returns boolean language sql stable as $$select false$$");
  for (const suffix of ["work_form_folders", "office_ledgers"]) {
    const path = readdirSync("supabase/migrations").find(f=>f.endsWith("_"+suffix+".sql"));
    if(!path) throw Error("migration missing");
    await db.exec(readFileSync("supabase/migrations/"+path,"utf8"));
  }
  await db.exec("set session authorization postgres");
  expect(await privileges()).toEqual(before);

  const signup = (actor: string, scope: string | null, command: object) =>
    asActor<{id:string;revision:number}>(actor, "select public.portal_account_command($1,$2,$3,$4) result",
      [scope,actor,randomUUID(),command]);
  for(const [index,actor] of [staff,peer,otherPage,outsider,helper].entries()) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [actor,"ledger"+index+"@example.invalid"]);
    if(actor===outsider) continue;
    const kind = actor===helper ? "volunteer" : "staff";
    const request = await signup(actor,null,{type:"requestSignup",institutionCode:"hwasun",name:"합성 직원"+index,phone:"010-0000-0000",kind});
    await signup(admin,project,{type:"approveSignup",requestId:request.id,expectedRevision:request.revision,
      preset:actor===helper?"volunteer":"education",instructorId:null,expectedInstructorRevision:null,expectedAccountRevision:0});
    await db.query("insert into public.portal_role_page_extras(project_id,user_id,identity_kind,pages,updated_by) values($1,$2,$3,$4,$5)",
      [project,actor,kind,JSON.stringify(actor===otherPage?[pages[1]]:pages),admin]);
  }
},90_000);
afterAll(async()=>db?.close());

it("checks exact project, caller, menu and staff eligibility, with no direct ledger or history grants",async()=>{
  expect((await db.query("select has_function_privilege('anon','public.portal_office_ledgers_v1(uuid,uuid,text,jsonb)','execute') anon, " +
    "has_function_privilege('service_role','public.portal_office_ledgers_v1(uuid,uuid,text,jsonb)','execute') service")).rows)
    .toEqual([{anon:false,service:false}]);
  for(const actor of [admin,staff]) {
    for(const table of ["entries","versions"]) {
      await expect(asActor(actor,"select * from portal_private.office_ledger_"+table,[])).rejects.toMatchObject(denied);
    }
  }
  for(const attempt of [
    ()=>rpc("official",{op:"list"},staff,project,admin),()=>list("official",outsider),
    ()=>list("official",otherPage),()=>list("volunteer",helper),()=>list("safety",peer,other),
    ()=>rpc("official",create(incoming("X")),staff),()=>history("safety",randomUUID(),staff),
  ]) await expect(attempt()).rejects.toMatchObject(denied);
  expect(await list("official",staff)).toEqual({canWrite:false,records:[],assignees:[]});
  const app=await list("official");
  expect(app.canWrite).toBe(true);
  expect(app.assignees).toEqual([{id:staff,name:"합성 직원0"},{id:peer,name:"합성 직원1"}]);
  expect((await list("safety")).assignees.map(x=>x.id)).toContain(otherPage);
  await expect(rpc("unknown",{op:"list"})).rejects.toMatchObject(invalid);
  await expect(rpc("safety",{op:"delete",id:randomUUID()})).rejects.toMatchObject(invalid);
});

it("limits visibility to the current assignment and records the actual writer durably on every revision",async()=>{
  const first = create(incoming("ORG-1"),staff);
  const row = await rpc("official",first);
  expect(row).toEqual({id:first.id,values:first.values,assigneeId:staff,revision:1,reason:first.reason,updatedAt:expect.any(String)});
  expect((await list("official",staff)).records).toEqual([row]);
  expect((await list("official",peer)).records).toEqual([]);
  expect((await list("official",admin,other)).records).toEqual([]);
  expect((await history("safety",row.id)).records).toEqual([]);
  for(const assigneeId of [outsider,otherPage,helper]) {
    await expect(rpc("official",{...update(row,{}),assigneeId})).rejects.toMatchObject(invalid);
  }
  const change = {...update(row,{status:"배부"},"담당 교체"),assigneeId:peer};
  const assigned = await rpc("official",change);
  await expect(rpc("official",first)).resolves.toEqual(row);
  await expect(rpc("official",change)).resolves.toEqual(assigned);
  await expect(rpc("official",{...change,assigneeId:staff})).rejects.toMatchObject(stale);
  await expect(rpc("official",update(row,{status:"취소"}))).rejects.toMatchObject(stale);
  await expect(rpc("official",update(assigned,{status:"처리 중"}),peer)).rejects.toMatchObject(denied);
  await expect(history("official",row.id,peer)).rejects.toMatchObject(denied);
  expect((await list("official",staff)).records).toEqual([]);
  expect((await list("official",peer)).records).toEqual([assigned]);
  expect((await history("official",row.id)).records).toEqual([assigned,row]);
  expect((await db.query("select revision,actor_id from portal_private.office_ledger_versions where id=$1 order by revision",
    [row.id])).rows).toEqual([{revision:1,actor_id:admin},{revision:2,actor_id:admin}]);
  expect((await db.query("select has_table_privilege('portal_foundation_executor','portal_private.office_ledger_versions','update,delete') mutates")).rows)
    .toEqual([{mutates:false}]);
});

it("denies an assignment after suspension, page withdrawal, a role block or document revocation",async()=>{
  const row=await rpc("safety",create({...facility,status:"정상"},staff));
  expect((await list("safety",staff)).records).toContainEqual(row);
  const scope=" where project_id=$1 and user_id=$2", account="update public.portal_access_accounts set ";
  const reset="update public.portal_role_page_extras set pages=";
  const check=async()=>{
    await expect(list("safety",staff)).rejects.toMatchObject(denied);
    expect((await list("safety")).assignees.some(a=>a.id===staff)).toBe(false);
    await expect(rpc("safety",update(row,{}))).rejects.toMatchObject(invalid);
  };
  for(const [revoke,restore] of [
    [account+"status='suspended'",account+"status='active'"],
    [account+"permissions=jsonb_set(permissions,'{documents,read}','false')",
      account+"permissions=jsonb_set(permissions,'{documents,read}','true')"],
    [reset+"'[]'",reset+"'"+JSON.stringify(pages)+"'"],
  ]) {
    await db.query(revoke+scope,[project,staff]);
    try {await check();} finally {await db.query(restore+scope,[project,staff]);}
  }
  await db.transaction(async tx=>{
    await tx.query("insert into public.portal_role_page_settings(project_id,policies,revision,updated_by,blocked_pages) "+
      "values($1,'{}',1,$2,$3) on conflict(project_id) do update set blocked_pages=excluded.blocked_pages",
      [project,admin,{education:[pages[1]]}]);
  });
  try {await check();} finally {
    await db.query("update public.portal_role_page_settings set blocked_pages='{}' where project_id=$1",[project]);
  }
  expect((await list("safety",staff)).records).toContainEqual(row);
},20_000);

it("validates record shape, date, text and retry identity without trusting client audit fields",async()=>{
  for(const patch of [
    {id:"bad"}, {reason:" "}, {reason:"잘못된 등록"}, {requestId:null}, {actorId:staff},
    {assigneeId:12}, {expectedRevision:"0"}, {expectedRevision:0.3}, {values:null}, {values:[]},
  ]) await expect(rpc("official",{...create(incoming("bad-1")),...patch})).rejects.toMatchObject(invalid);
  for(const patch of [
    {date:"2025-02-29"}, {date:"2200-12-30"}, {owner:null}, {agency:[]}, {title:"\ufeff합성"},
    {note:42}, {note:"문자\r제한"}, {note:"\u3000"}, {title:"가".repeat(121)}, {action:""}, {status:"취소"},
    {note:"가".repeat(501)}, {title:"두\n줄"}, {title:"가\u202e나"}, {status:""},
  ]) await expect(save("official",{...incoming("bad-2"),...patch})).rejects.toMatchObject(invalid);
  const valid=await save("official",{...incoming("valid"),note:"운영\n기록",due:"",evidence:"가".repeat(500)});
  for(const reason of ["", "최초 등록","가".repeat(121),"가\n나"]) {
    await expect(rpc("official",update(valid,{status:"취소"},reason))).rejects.toMatchObject(invalid);
  }
  expect((await history("official",valid.id)).records).toEqual([valid]);
},20_000);

it("requires reply or delivery evidence and enforces distinct annual identifiers across receipt and dispatch",async()=>{
  const values={...incoming("AAA 12"),receipt:"INT 01",due:"2199-01-01",agency:"기관 A"};
  const row=await save("official",values);
  await expect(save("official",{...values,number:"aaa12",agency:"기관a",receipt:"INT 02"})).rejects.toMatchObject(duplicate);
  const outgoing={...values,direction:"발신",status:"발신 준비",receipt:"int01"};
  await expect(save("official",outgoing)).rejects.toMatchObject(duplicate);
  const otherYear={...values,date:"2023-04-01"};
  await expect(save("official",otherYear)).resolves.toMatchObject({revision:1});
  const sent={status:"회신 완료",reply:"reply-1",sentTime:"09:30",sentDate:"2024-01-03",evidence:"검토 기록"};
  for(const data of [
    {status:"발송 완료"}, {status:"회신 불필요"}, {sentTime:"12:13"}, {sentDate:values.date},
    {...sent,sentDate:"2023-12-30"}, {...sent,sentTime:"24:00"}, {...sent,evidence:""},
    {...sent,reply:""}, {...sent,sentDate:"2200-01-01"}, {due:"2023-12-01"},
  ]) await expect(rpc("official",update(row,data))).rejects.toMatchObject(invalid);
  await expect(rpc("official",update(row,sent))).resolves.toMatchObject({revision:2,values:sent});
  let tx=await save("official",{...outgoing,receipt:"INT-3"});
  for(const status of ["부분 발송","반송","발송 완료"]) {
    await expect(rpc("official",update(tx,{status,evidence:""}))).rejects.toMatchObject(invalid);
    tx=await rpc("official",update(tx,{...sent,status}));
  }
  expect(tx.revision).toBe(4);
  await expect(rpc("official",update(tx,{status:"취소"},"요청 취소"))).resolves.toMatchObject({revision:5});
  await expect(save("official",{...outgoing,receipt:""})).rejects.toMatchObject(duplicate);
},20_000);

it("prevents silently closing outstanding facility actions without reinspection, including unsuccessful visits",async()=>{
  const pending=await save("safety",facility);
  for(const data of [
    {status:"미점검"}, {status:"해당 없음"}, {due:""}, {date:"2200-01-01"}, {due:"2024-01-01"},
    {checked:"2024-01-03"}, {next:"2024-01-02"}, {status:"재점검 대기"}, {status:"재점검 완료"},
  ]) await expect(save("safety",{...facility,...data})).rejects.toMatchObject(invalid);
  await expect(save("safety",{...facility,status:"점검 예정",date:"2200-01-01",due:""})).resolves.toMatchObject({revision:1});
  const repaired=await rpc("safety",update(pending,{status:"재점검 대기",action:"보완\n작업",actionDate:"2024-01-03"}));
  const outcome={status:"재점검 보완",reviewer:"재확인 담당",checked:"2024-01-04",evidence:"현장 결과표"};
  for(const data of [
    {status:"정상"}, {status:"해당 없음",note:"현장 확인"}, {...outcome,checked:"2024-01-02"},
    {...outcome,reviewer:""}, {...outcome,actionDate:""}, {...outcome,action:""}, {...outcome,evidence:""},
  ]) await expect(rpc("safety",update(repaired,data))).rejects.toMatchObject(invalid);
  const follow=await rpc("safety",update(repaired,outcome,"추가 조치 필요"));
  await expect(rpc("safety",update(follow,{status:"정상"}))).rejects.toMatchObject(invalid);
  await expect(rpc("safety",update(follow,{status:"재점검 완료",evidence:"재방문 기록",checked:"2024-01-09"})))
    .resolves.toMatchObject({revision:4});
  expect((await history("safety",pending.id)).records.map(r=>r.values.status))
    .toEqual(["재점검 완료","재점검 보완","재점검 대기","조치 필요"]);
},20_000);

it("separates planned and confirmed volunteer slots, including rest, cancellation and half-open collisions",async()=>{
  const planned={...common,code:"AB1",place:"1관",status:"배치 예정",planStart:"08:00",planEnd:"16:00"};
  const first=await save("volunteer",planned);
  await expect(save("volunteer",{...planned,code:"ab-1",planStart:"09:00",planEnd:"10:00"})).rejects.toMatchObject(overlap);
  await expect(save("volunteer",{...planned,planStart:"16:00",planEnd:"17:00"})).resolves.toMatchObject({revision:1});
  await expect(save("volunteer",{...planned,planEnd:""})).rejects.toMatchObject(invalid);
  const actual=await save("volunteer",shift);
  await expect(save("volunteer",{...shift,start:"12:00",end:"13:30",rest:"0"})).resolves.toMatchObject({revision:1});
  const issue={...shift,code:"AB1",status:"발급 기록",certificate:"합성-17"};
  await expect(save("volunteer",{...issue,start:"08:50",end:"13:40"})).rejects.toMatchObject(overlap);
  await expect(rpc("volunteer",update(first,issue))).rejects.toMatchObject(overlap);
  await expect(save("volunteer",{...issue,code:"AB2"})).resolves.toMatchObject({revision:1});
  await rpc("volunteer",update(actual,{status:"취소"},"확인 기록 취소"));
  const confirmed=await rpc("volunteer",update(first,issue));
  await expect(rpc("volunteer",update(confirmed,{end:"12:01"}))).rejects.toMatchObject(overlap);
  await expect(rpc("volunteer",update(confirmed,{start:"10:00"}))).resolves.toMatchObject({revision:3});
  for(const data of [
    {code:"한글1"}, {code:"a"}, {rest:""}, {rest:"-1"}, {rest:"01"}, {rest:"180"},
    {status:"발급 기록"}, {start:""}, {end:"12:60"}, {end:"08:59"}, {checked:""}, {evidence:""},
    {date:"2200-05-05",checked:"2200-05-05"}, {checked:"2024-01-01"},
    {status:"확인 보류",start:"",end:"",rest:"0"}, {status:"확인 보류",planStart:"11:00",planEnd:"09:00"},
  ]) await expect(save("volunteer",{...shift,code:"AB9",...data})).rejects.toMatchObject(invalid);
},20_000);

it("checks same-day delivery and confirmed end against Seoul wall time",async()=>{
  const valid=async(kind:string,values:object)=>(
    await db.query<{allowed:boolean}>("select portal_private.office_ledger_valid($1,$2,null,timestamp '2024-01-02 12:00:00') allowed",
      [kind,values])).rows[0].allowed;
  const delivery={...incoming("TEST"),direction:"발신",status:"발송 완료",sentDate:common.date,evidence:"기록"};
  expect(await valid("official",{...delivery,sentTime:"12:00"})).toBe(true);
  expect(await valid("official",{...delivery,sentTime:"12:01"})).toBe(false);
  expect(await valid("volunteer",{...shift,checked:common.date})).toBe(true);
  expect(await valid("volunteer",{...shift,checked:common.date,end:"12:01"})).toBe(false);
});
