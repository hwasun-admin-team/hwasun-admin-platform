import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

type Row = { id: string; revision: number; assigneeId: string | null; updatedAt: string; reason: string; values: Record<string,string> };
type Listing = { canWrite: boolean; records: Row[]; assignees: { id: string; name: string }[] };
const staff = randomUUID(), peer = randomUUID(), otherPage = randomUUID(), outsider = randomUUID(), helper = randomUUID();
const pages = ["documents-correspondence","operations-safety","operations-volunteers"];
const denied = { code: "42501" }, invalid = { code: "22023" }, stale = { code: "40001" };
const duplicate = { code: "23505" };
const common = { date:"2024-01-02", title:"점검", owner:"담당 부서" };
const incoming = (number: string) => ({...common, number, direction:"수신", status:"접수", agency:"시험 기관"});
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
  await db.exec("create function storage.allow_only_operation(op text) returns boolean language sql stable as $$select coalesce(current_setting('fixture.storage_operation',true)=op,false)$$");
  for (const suffix of ["work_form_folders", "office_ledgers", "incoming_official"]) {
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

const bucket="hwasun-incoming-official";
// Supabase Storage sets the authenticated caller and operation per HTTP
// request. All table permissions, guards and policies run inside Postgres.
function storage<T>(actor: string, operation: string, sql: string, values: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true),set_config('fixture.storage_operation',$2,true)",
      [actor, "storage.object." + operation]);
    return (await tx.query<{result: T}>(sql, values)).rows[0].result;
  });
}
const upload = (actor: string, path: string, owner = actor, size = 128, mimetype = "application/pdf", op = "upload") =>
  storage<string>(actor, op, "insert into storage.objects(bucket_id,name,owner_id,metadata) values($1,$2,$3,$4) returning name result",
    [bucket, path, owner, { size, mimetype }]);
const readable = (actor: string, path: string, operation = "get_authenticated") =>
  storage<boolean>(actor, operation, "select exists(select from storage.objects where bucket_id=$1 and name=$2) result", [bucket, path]);
const remove = (actor: string, path: string) =>
  storage<number>(actor, "delete_many", "with x as (delete from storage.objects where bucket_id=$1 and name=$2 returning 1) select count(*)::int result from x", [bucket, path]);

const simple = (visibility="private") => ({date:common.date,title:"받은 공문",direction:"수신",status:"접수",visibility});
const prepare = (id:string, name="본문.pdf", mime="application/pdf") =>
  ({op:"prepareFile", id, fileId:randomUUID(), name, mime, size:128, sha256:"e".repeat(64)});
const reserve = (data:object,actor:string=admin) => rpc<{id:string;path:string}>("official",data,actor);
const cancel = (data:ReturnType<typeof prepare>,actor=admin) =>
  rpc<{id:string}>("official",{op:"cancelFile",id:data.id,fileId:data.fileId},actor);
const files = (id:string,actor:string=admin) =>
  rpc<{files:{id:string;path:string;name:string}[]}>("official",{op:"listFiles",id},actor);
const visible = async (actor:string,id:string) => (await list("official",actor)).records.find(r=>r.id===id);
const team = async (actor:string,role:string) =>
  db.query("insert into public.portal_role_page_assignments(project_id,user_id,role,updated_by) values($1,$2,$3,$4) "+
    "on conflict(project_id,user_id) do update set role=excluded.role", [project,actor,role,admin]);

it("기본 수신 접수는 제목으로 가능하며 관리자만 열람한다",async()=>{
  const first=await save("official",simple());
  const second=await save("official",{...simple(),number:"",agency:"",owner:"",due:"2027-01-01"});
  await save("official",{...simple(),number:"",agency:""});
  expect(await visible(admin,first.id)).toEqual(first);
  for(const actor of [staff,peer]) {
    expect(await visible(actor,first.id)).toBeUndefined();
    expect(await visible(actor,second.id)).toBeUndefined();
    await expect(rpc("official",create(simple("staff")),actor)).rejects.toMatchObject(denied);
  }
});

it("본문과 붙임은 저장과 함께 공개하고 현재 파일만 허용한다",async()=>{
  const id=randomUUID(), main=prepare(id), otherFile=prepare(id,"붙임.hwp","application/x-hwp");
  const a=await reserve(main), b=await reserve(otherFile);
  expect(a).toEqual({id:main.fileId,path:project+"/"+main.fileId});
  await upload(admin,a.path);
  expect(await readable(admin,a.path)).toBe(true);
  expect(await readable(staff,a.path)).toBe(false);
  const initial={...create({...simple("staff"),files:[a.id,b.id].join(",")}),id};
  await expect(rpc("official",initial)).rejects.toMatchObject({code:"55000"});
  expect(await visible(admin,id)).toBeUndefined();
  expect(await readable(staff,a.path)).toBe(false);
  await upload(admin,b.path,admin,128,otherFile.mime);
  const saved=await rpc("official",initial);
  expect(await rpc("official",initial)).toEqual(saved);
  expect((await files(id,staff)).files.map(f=>f.name)).toEqual([main.name,otherFile.name]);
  expect(await readable(staff,a.path)).toBe(true);
  expect(await readable(staff,b.path)).toBe(true);
  await rpc("official",update(saved,{files:a.id}));
  expect((await files(id,staff)).files.map(f=>f.name)).toEqual([main.name]);
  expect(await readable(staff,b.path)).toBe(false);
},20_000);

it("새 수신은 공개 범위와 개별 지정이 일치해야 하며 기존 배정은 유지한다", async()=>{
  const legacy=await rpc("official",create(incoming("이전-01"),staff));
  expect(await visible(staff,legacy.id)).toEqual(legacy);
  expect(await visible(peer,legacy.id)).toBeUndefined();
  const confidential=await rpc("official",update(legacy,{visibility:"individual",note:"내부 검토용"},"내부 정정 사유"));
  expect((await visible(staff,legacy.id))?.values.note).toBeUndefined();
  expect((await visible(staff,legacy.id))?.reason).toBe("정정");
  expect(await visible(admin,legacy.id)).toEqual(confidential);
  await expect(history("official",legacy.id,staff)).rejects.toMatchObject(denied);
  await expect(rpc("official",{...update(confidential,{}),values:legacy.values})).rejects.toMatchObject(invalid);
  await rpc("official",{...update(confidential,{visibility:"private"}),assigneeId:null});
  expect(await visible(staff,legacy.id)).toBeUndefined();
  for(const action of [
    create(simple("private"),staff),create(simple("education"),peer),create(simple("staff"),staff),
    create(simple("individual")),create(simple("individual"),helper),create(simple("individual"),otherPage),
    create(simple("all")),create(simple("")),create({...simple(),visibility:null}),create({...simple(),files:""}),
  ])await expect(rpc("official",action)).rejects.toMatchObject(invalid);
  const assigned=await rpc("official",create(simple("individual"),peer));
  expect(await visible(staff,assigned.id)).toBeUndefined();
  expect(await visible(peer,assigned.id)).toEqual(assigned);
});

it("교육팀·교육팀장·행정팀은 현재 메뉴 권한 역할로 구분하고 부서 변경 즉시 파일도 차단한다",async()=>{
  await team(staff,"education");await team(peer,"admin");
  const id=randomUUID(), file=prepare(id), {path}=await reserve(file);
  await upload(admin,path);
  const shared=await rpc("official",{...create({...simple("education"),note:"비공개",files:file.fileId}),id});
  const check=async (actor:string,allowed:boolean)=>{
    const entry=await visible(actor,id);
    expect(!!entry).toBe(allowed);
    expect(entry?.values.note).toBeUndefined();
    expect(await readable(actor,path)).toBe(allowed);
    if(allowed)expect((await files(id,actor)).files[0].id).toBe(file.fileId);
    else await expect(files(id,actor)).rejects.toMatchObject(denied);
  };
  await check(staff,true);await check(peer,false);
  await team(staff,"education-lead");await check(staff,true);
  await team(staff,"staff");await check(staff,false);
  const adminTeam=await rpc("official",update(shared,{visibility:"admin"}));
  await check(peer,true);await check(staff,false);
  await team(peer,"education");await check(peer,false);
  const all=await rpc("official",update(adminTeam,{visibility:"staff"}));
  await check(staff,true);await check(peer,true);
  const named=await rpc("official",{...update(all,{visibility:"individual"}),assigneeId:staff});
  await check(staff,true);await check(peer,false);
  await rpc("official",{...update(named,{visibility:"private"}),assigneeId:null});
  await check(staff,false);await check(peer,false);
  expect(await readable(admin,path)).toBe(true);
  await team(staff,"education");
},25_000);

it("직원 공개도 서류·메뉴·기관·계정 검증을 우회하지 않으며 권한이 회수되면 즉시 차단한다",async()=>{
  const id=randomUUID(), file=prepare(id), {path}=await reserve(file);
  await upload(admin,path);
  await rpc("official",{...create({...simple("staff"),files:file.fileId}),id});
  for(const actor of [helper,otherPage,outsider]) {
    await expect(list("official",actor)).rejects.toMatchObject(denied);
    await expect(files(id,actor)).rejects.toMatchObject(denied);
    expect(await readable(actor,path)).toBe(false);
  }
  expect(await readable(staff,path)).toBe(true);
  await expect(rpc("official",{op:"listFiles",id},admin,other)).rejects.toMatchObject(denied);
  await expect(rpc("official",{op:"listFiles",id},staff,project,admin)).rejects.toMatchObject(denied);
  await expect(rpc("safety",{op:"listFiles",id})).rejects.toMatchObject(invalid);
  await expect(rpc("volunteer",file)).rejects.toMatchObject(invalid);
  expect((await list("official",admin,other)).records).toHaveLength(0);
  const scope=" where project_id=$1 and user_id=$2", account="update public.portal_access_accounts set ";
  const reset="update public.portal_role_page_extras set pages=";
  const check=async()=>{
    await expect(list("official",staff)).rejects.toMatchObject(denied);
    await expect(files(id,staff)).rejects.toMatchObject(denied);
    expect(await readable(staff,path)).toBe(false);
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
  await db.query("insert into public.portal_role_page_settings(project_id,policies,revision,updated_by,blocked_pages) "+
    "values($1,'{}',1,$2,$3) on conflict(project_id) do update set blocked_pages=excluded.blocked_pages",
    [project,admin,{education:[pages[0]]}]);
  try {await check();} finally {
    await db.query("update public.portal_role_page_settings set blocked_pages='{}' where project_id=$1",[project]);
  }
  expect(await readable(staff,path)).toBe(true);
},20_000);

it("수발신 고유번호와 회신 증빙, 타 대장과 발신의 기존 필수값은 유지한다",async()=>{
  for(const fields of [
    {...simple(),title:""}, {...simple(),title:null}, {...simple(),date:"2024-02-30"}, {...simple(),due:"2023-12-31"},
    {...simple(),owner:null}, {...simple(),number:[]}, {...simple(),status:"회신 완료"}, {...simple(),status:"회신 불필요"},
    {...simple(),direction:"발신",status:"발신 준비"},{direction:"발신",status:"발신 준비",...common},
  ]) await expect(save("official",fields)).rejects.toMatchObject(invalid);
  const complete={...simple(),number:"수신 A-1",agency:"발신 기관"};
  await save("official",complete);
  await expect(save("official",{...complete,number:"수신a-1",agency:"발신기관"})).rejects.toMatchObject(duplicate);
  await save("official",{...simple(),receipt:"접수001"});
  await expect(save("official",{...simple(),receipt:"접수 001"})).rejects.toMatchObject(duplicate);
  const outbound={...incoming("발신-1"),direction:"발신",status:"발신 준비"};
  await expect(save("official",{...outbound,visibility:"staff"})).rejects.toMatchObject(invalid);
  const dispatched=await rpc("official",create(outbound,peer));
  expect(await visible(peer,dispatched.id)).toEqual(dispatched);
  expect(await visible(staff,dispatched.id)).toBeUndefined();
  await expect(reserve(prepare(dispatched.id))).rejects.toMatchObject(stale);
  const safety={...common,facility:"별관",place:"교육실",status:"정상"};
  await expect(save("safety",{...safety,visibility:"staff"})).rejects.toMatchObject(invalid);
  expect((await save("safety",safety)).values).toEqual(safety);
});

it("등록할 수 없는 형식·경로·용량·대체 본문과 다른 대장의 첨부를 거절한다",async()=>{
  const id=randomUUID(), main=prepare(id), hwp=prepare(id,"붙임.hwp","application/x-hwp");
  for (const patch of [{mime:"text/csv"},{name:"../자료.pdf"},{name:"자료\\자료.pdf"},{name:"파일.exe"},
    {name:"\u202e사본.pdf"},{sha256:"a"},{size:0},{size:20971521},{claimedBy:staff},{fileId:"wrong"}]) {
    await expect(reserve({...main,...patch})).rejects.toMatchObject(invalid);
  }
  await expect(reserve(main,staff)).rejects.toMatchObject(denied);
  await expect(cancel(main,staff)).rejects.toMatchObject(denied);
  const file=await reserve(hwp);
  await upload(admin,file.path,admin,hwp.size,hwp.mime);
  const payload=(files:string)=>({...create({...simple(),files}),id});
  for (const manifest of [hwp.fileId,hwp.fileId.toUpperCase(),hwp.fileId+","+hwp.fileId,
    randomUUID(), Array.from({length:12},()=>randomUUID()).join(","), hwp.fileId+",", "value"]) {
    await expect(rpc("official",payload(manifest))).rejects.toMatchObject(invalid);
  }
  const one=await reserve(main);
  expect(await reserve(main)).toEqual(one);
  await expect(reserve({...main,name:"바뀜.pdf"})).rejects.toMatchObject(stale);
  await upload(admin,one.path);
  await expect(save("official",{...simple(),files:main.fileId})).rejects.toMatchObject(invalid);
  await expect(rpc("official",payload(one.id+","+one.id))).rejects.toMatchObject(invalid);
  const count=Array.from({length:3},()=>({...prepare(id),size:20971520}));
  for(const f of count)await upload(admin,(await reserve(f)).path,admin,f.size);
  await expect(rpc("official",payload(count.map(f=>f.fileId).join(",")))).rejects.toMatchObject(invalid);
  const bad=prepare(id);
  await upload(admin,(await reserve(bad)).path,admin,bad.size+1);
  await expect(rpc("official",payload(bad.fileId))).rejects.toMatchObject({code:"55000"});
  expect(await visible(admin,id)).toBeUndefined();
},20_000);

it("기관 밖·공유 경로와 전용 저장소를 분리하고 URL 발급·덮어쓰기·타인 삭제를 거부한다",async()=>{
  const file=prepare(randomUUID()), {path}=await reserve(file);
  expect((await db.query("select public,file_size_limit from storage.buckets where id=$1",[bucket])).rows)
    .toEqual([{public:false,file_size_limit:20971520}]);
  for(const actor of [admin,staff]) {
    await expect(asActor(actor,"select * from portal_private.incoming_official_files",[])).rejects.toMatchObject(denied);
    await expect(asActor(actor,"select portal_private.incoming_file_command($1,$2,$3) result",[project,admin,file])).rejects.toMatchObject(denied);
  }
  await db.exec("create policy fixture_extra on storage.objects for all to authenticated using(true) with check(true)");
  try{
    await expect(upload(staff,path)).rejects.toMatchObject(denied);
    await expect(upload(admin,path,staff)).rejects.toMatchObject(denied);
    await expect(upload(admin,project+"/"+randomUUID())).rejects.toMatchObject(denied);
    await upload(admin,path);
    for (const action of ["sign","sign_many","copy","list","list_v2","move","unknown"]) {
      expect(await readable(admin,path,action)).toBe(false);
    }
    expect(await readable(staff,path)).toBe(false);
    await rpc("official",{...create({...simple("staff"),files:file.fileId}),id:file.id});
    expect(await readable(staff,path)).toBe(true);
    for (const actor of [admin,staff]) {
      expect(await readable(actor,path,"sign")).toBe(false);
      expect(await readable(actor,path,"copy")).toBe(false);
      expect(await remove(actor,path)).toBe(0);
      await expect(upload(actor,path)).rejects.toMatchObject(denied);
      expect(await storage(actor,"upload_update","with x as (update storage.objects set name='wrong' where bucket_id=$1 and name=$2 returning 1) "+
        "select count(*)::int result from x",[bucket,path])).toBe(0);
    }
    await expect(cancel(file)).rejects.toMatchObject(stale);
  }finally{await db.exec("drop policy fixture_extra on storage.objects");}
},20_000);

it("연결 전 업로드 취소만 허용하며 취소한 경로는 재사용하지 않는다",async()=>{
  const file=prepare(randomUUID()), {path}=await reserve(file);
  await upload(admin,path);
  expect(await remove(admin,path)).toBe(0);
  expect(await cancel(file)).toEqual({id:file.fileId});
  expect(await cancel(file)).toEqual({id:file.fileId});
  const missing=prepare(randomUUID());
  expect(await cancel(missing)).toEqual({id:missing.fileId});
  expect(await readable(admin,path)).toBe(false);
  expect(await remove(staff,path)).toBe(0);
  expect(await remove(admin,path)).toBe(1);
  await expect(upload(admin,path)).rejects.toMatchObject(denied);
  await expect(reserve(file)).rejects.toMatchObject(stale);
  await expect(rpc("official",{...create({...simple(),files:file.fileId}),id:file.id})).rejects.toMatchObject(invalid);
});
