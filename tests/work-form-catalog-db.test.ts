import { randomUUID } from "node:crypto";
import { workTemplates } from "../src/work-forms-catalog";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

const member = randomUUID(), peer = randomUUID(), ungranted = randomUUID(), outsider = randomUUID();
const bucket = "hwasun-work-forms";
type Folder = { id: string; scope: "private" | "shared"; name: string; revision: number };
type FileRecord = { id: string; folderId: string; title: string; path: string; revision: number; uploadedAt: string };
type Listing = { canManage: boolean; folders: Folder[]; files: FileRecord[] };

function forms<T = unknown>(actor: string, command: object, scope = project, expected = actor) {
  return asActor<T>(actor, "select public.portal_work_forms_v1($1,$2,$3) result", [scope, expected, command]);
}
const list = (actor: string, scope = project) => forms<Listing>(actor, { op: "list" }, scope);
const folder = (actor: string, scope: Folder["scope"], name: string) =>
  forms<Folder>(actor, { op: "createFolder", scope, name, id: randomUUID() });
const metadata = (folderId: string) => ({
  op: "prepare", id: randomUUID(), folderId, title: "교육 준비 확인서", name: "합성 양식.hwpx",
  mime: "application/vnd.hancom.hwpx", size: 128, sha256: "e".repeat(64),
});
// Supabase Storage sets the authenticated caller and operation per HTTP
// request. All table permissions, guards and policies run inside Postgres.
function storage<T>(actor: string, operation: string, sql: string, values: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true),set_config('fixture.storage_operation',$2,true)",
      [actor, operation === "get_authenticated_info" ? "object." + operation : "storage.object." + operation]);
    return (await tx.query<{result: T}>(sql, values)).rows[0].result;
  });
}
const upload = (actor: string, path: string, owner = actor, size = 128, mimetype = "application/vnd.hancom.hwpx", op = "upload") =>
  storage<string>(actor, op, "insert into storage.objects(bucket_id,name,owner_id,metadata) values($1,$2,$3,$4) returning name result",
    [bucket, path, owner, { size, mimetype }]);
const readable = (actor: string, path: string, operation = "get_authenticated") =>
  storage<boolean>(actor, operation, "select exists(select from storage.objects where bucket_id=$1 and name=$2) result", [bucket, path]);
const remove = (actor: string, path: string) =>
  storage<number>(actor, "delete_many", "with x as (delete from storage.objects where bucket_id=$1 and name=$2 returning 1) select count(*)::int result from x", [bucket, path]);
const commit = (actor: string, id: string) => forms<FileRecord>(actor, { op: "commit", id });
const prepare = (actor: string, data: object) => forms<{ path: string; file: FileRecord | null }>(actor, data);
const denied = { code: "42501" };

beforeAll(async () => {
  await openAccountLinkDatabase([]);
  const grants = async () => (await db.query(
    "select member,grantor,admin_option,inherit_option,set_option,has_schema_privilege(roleid,'portal_private','create') can_create " +
    "from pg_auth_members where roleid='portal_foundation_executor'::regrole order by member,grantor"
  )).rows;
  const before = await grants();
  await db.exec("set session authorization account_migrator");
  await db.exec("create function storage.allow_only_operation(op text) returns boolean language sql stable as " +
    "$$ select coalesce(current_setting('fixture.storage_operation',true)=op,false) $$");
  for (const suffix of ["work_form_folders", "work_form_catalog", "work_form_authenticated_preview"]) {
    const name = readdirSync("supabase/migrations").find(f => f.endsWith("_"+suffix+".sql"));
    if (!name) throw new Error(suffix+" migration missing");
    await db.exec(readFileSync("supabase/migrations/"+name, "utf8"));
  }
  await db.exec("set session authorization postgres");
  expect(await grants()).toEqual(before);

  const signup = (actor: string, scope: string | null, command: object) =>
    asActor<{ id: string; revision: number }>(actor, "select public.portal_account_command($1,$2,$3,$4) result",
      [scope, actor, randomUUID(), command]);
  for (const [index, actor] of [member, peer, ungranted, outsider].entries()) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [actor, "form" + index + "@example.invalid"]);
    if (actor === outsider) continue;
    const request = await signup(actor, null, {
      type: "requestSignup", institutionCode: "hwasun", name: "합성 직원", phone: "010-0000-0000", kind: "staff",
    });
    await signup(admin, project, { type: "approveSignup", requestId: request.id, expectedRevision: request.revision,
      preset: "education", instructorId: null, expectedInstructorRevision: null, expectedAccountRevision: 0 });
    if (actor !== ungranted) {
      await db.query("insert into public.portal_role_page_extras(project_id,user_id,identity_kind,pages,updated_by) " +
        "values($1,$2,'staff',$3,$4)", [project, actor, JSON.stringify(["documents-templates"]), admin]);
    }
  }
}, 90_000);
afterAll(async () => db?.close());

type Card = {
  id:string; title:string; group:string; rank:number; description:string; revision:number;
  versions:{ version:number; file:FileRecord }[];
};
const invalid={code:"22023"},stale={code:"40001"};
const catalog=(actor:string=admin,scope=project)=>forms<{items:Card[]}>(actor,{op:"catalog"},scope);
const staging=(actor:string=admin)=>forms<Folder>(actor,{op:"catalogFolder"});
const next=(id:string,expectedRevision:number,fileId:string|null=null)=>({
  op:"saveTemplate",id,expectedRevision,fileId,title:"기관 서식",group:"운영",rank:40,description:"업무용 빈 서식",
});
const save=(cmd:object,actor:string=admin)=>forms<Card>(actor,cmd);
const hide=(item:Card,version:number)=>({op:"removeVersion",id:item.id,expectedRevision:item.revision,version});
const archive=(file:FileRecord)=>forms(admin,{op:"archiveFile",id:file.id,expectedRevision:file.revision});
const stage=async (dest?:Folder)=>{
  const d=dest??await staging();
  const data=metadata(d.id), {path}=await prepare(admin,data);
  await upload(admin,path);
  return commit(admin,data.id);
};

it("서식 전용 폴더는 일반 목록에 섞이지 않고 판본이 공개되기 전에는 직원이 읽을 수 없다",async()=>{
  expect(await catalog()).toEqual({items:[]});
  const hidden=await staging();
  expect(await staging()).toEqual(hidden);
  expect(hidden.scope).toBe("shared");
  const file=await stage(hidden);
  for(const actor of [admin,member]){
    expect((await list(actor)).folders).toHaveLength(0);
    expect((await list(actor)).files).toHaveLength(0);
  }
  expect(await readable(member,file.path)).toBe(false);
  expect(await readable(admin,file.path)).toBe(true);
  await archive(file);
  expect(await readable(admin,file.path)).toBe(false);
  await expect(save(next(randomUUID(),0,file.id))).rejects.toMatchObject(denied);
  await expect(forms(admin,{op:"deleteFolder",id:hidden.id,expectedRevision:1})).rejects.toMatchObject(denied);
  await expect(forms(admin,{op:"renameFolder",id:hidden.id,name:"별도",expectedRevision:1})).rejects.toMatchObject(denied);
});

it("공통 서식의 분류 편집은 판본을 만들지 않으며 원본과 과거 판본을 보호한다",async()=>{
  const v1=await stage(),v2=await stage(),v3=await stage(),id=randomUUID();
  const initial=next(id,0,v1.id),card=await save(initial);
  expect(card.versions).toEqual([{version:1,file:v1}]);
  expect(await save(initial)).toEqual(card);
  expect(await readable(member,v1.path,"get_authenticated_info")).toBe(true);
  expect(await readable(member,v1.path)).toBe(true);
  const moved=await save({...next(id,1),group:"교육자료",rank:1,description:""});
  expect(moved).toMatchObject({group:"교육자료",rank:1,revision:2,description:"",versions:card.versions});
  await expect(save(next(id,1,v2.id))).rejects.toMatchObject(stale);
  const published=await save(next(id,2,v2.id));
  expect(published.versions).toEqual([{version:2,file:v2},{version:1,file:v1}]);
  expect((await catalog(member)).items).toEqual([published]);
  expect(await readable(member,v2.path)).toBe(true);
  expect(await readable(member,v1.path)).toBe(true);
  for(const file of [v1,v2]){
    await expect(archive(file)).rejects.toMatchObject(denied);
    await expect(forms(admin,{op:"renameFile",id:file.id,title:"기타",expectedRevision:1})).rejects.toMatchObject(denied);
    await expect(save(next(randomUUID(),0,file.id))).rejects.toMatchObject(denied);
    expect(await remove(admin,file.path)).toBe(0);
  }
  await expect(save(hide(published,2))).rejects.toMatchObject(stale);
  await expect(save(hide(published,1),member)).rejects.toMatchObject(denied);
  const hidden=await save(hide(published,1));
  expect(hidden.revision).toBe(4);
  expect(hidden.versions).toEqual([{version:2,file:v2}]);
  for(const actor of [admin,member]){
    expect((await catalog(actor)).items).toEqual([hidden]);
    expect(await readable(actor,v1.path,"get_authenticated_info")).toBe(false);
    expect(await readable(actor,v2.path,"get_authenticated_info")).toBe(true);
    expect(await readable(actor,v1.path)).toBe(false);
    expect(await readable(actor,v2.path)).toBe(true);
    expect((await list(actor)).files).toHaveLength(0);
  }
  expect((await db.query("select removed_by from portal_private.work_catalog_versions where file_id=$1",[v1.id])).rows)
    .toEqual([{removed_by:admin}]);
  expect((await save(next(id,4,v3.id))).versions.map(v=>v.version)).toEqual([3,2]);
},20_000);

it("공용·개인 폴더 자료와 승인되지 않은 파일을 판본으로 승격할 수 없다",async()=>{
  for (const scope of ["shared","private"] as const) {
    const source=await folder(admin,scope,"기존 "+scope);
    const file=await stage(source);
    await expect(save(next(randomUUID(),0,file.id))).rejects.toMatchObject(denied);
    expect((await list(admin)).files).toContainEqual(file);
    expect(await readable(member,file.path)).toBe(scope==="shared");
  }
  const d=await staging(),pending=metadata(d.id),{path}=await prepare(admin,pending);
  await upload(admin,path);
  await expect(save(next(randomUUID(),0,pending.id))).rejects.toMatchObject(denied);
  await expect(prepare(member,metadata(d.id))).rejects.toMatchObject(denied);
  await expect(commit(member,pending.id)).rejects.toMatchObject(denied);
  const unpublished=await commit(admin,pending.id);
  await expect(forms(admin,next(randomUUID(),0,unpublished.id),other)).rejects.toMatchObject(denied);
  await archive(unpublished);
  await expect(save(next(randomUUID(),0,unpublished.id))).rejects.toMatchObject(denied);
});

it("메뉴 권한과 계정 상태를 판본 목록, 파일, 관리자 명령에 각각 적용한다",async()=>{
  const id=randomUUID(),f=await stage(),cmd=next(id,0,f.id);
  for(const actor of [member,peer]){
    await expect(staging(actor)).rejects.toMatchObject(denied);
    await expect(save(cmd,actor)).rejects.toMatchObject(denied);
    await expect(save(next("official",0),actor)).rejects.toMatchObject(denied);
  }
  const card=await save(cmd);
  for(const actor of [ungranted,outsider]){
    await expect(catalog(actor)).rejects.toMatchObject(denied);
    expect(await readable(actor,f.path,"get_authenticated_info")).toBe(false);
    expect(await readable(actor,f.path)).toBe(false);
  }
  for(const actor of [admin,member]){
    for(const table of ["items","versions"])
      await expect(asActor(actor,"select * from portal_private.work_catalog_"+table,[])).rejects.toMatchObject(denied);
    await expect(asActor(actor,"select portal_private.work_catalog_command($1,$2,$3,true) result",
      [project,admin,cmd])).rejects.toMatchObject(denied);
    for(const operation of ["sign","list","copy","move","get_public_info","head_authenticated_info"])
      expect(await readable(actor,f.path,operation)).toBe(false);
  }
  expect((await catalog(peer)).items).toContainEqual(card);
  expect((await catalog(admin,other)).items).toHaveLength(0);
  const where=" where project_id=$1 and user_id=$2";
  await db.query("update public.portal_role_page_extras set pages='[]'"+where,[project,peer]);
  try{
    await expect(catalog(peer)).rejects.toMatchObject(denied);
    expect(await readable(peer,f.path,"get_authenticated_info")).toBe(false);
    expect(await readable(peer,f.path)).toBe(false);
  }finally{
    await db.query("update public.portal_role_page_extras set pages=$3"+where,[project,peer,JSON.stringify(["documents-templates"])]);
  }
  expect(await readable(peer,f.path)).toBe(true);
  const account="update public.portal_access_accounts set ";
  for(const [revoke,restore] of [
    ["status='suspended'","status='active'"],
    ["permissions=jsonb_set(permissions,'{documents,read}','false')",
     "permissions=jsonb_set(permissions,'{documents,read}','true')"],
  ]){
    await db.query(account+revoke+where,[project,peer]);
    try{
      await expect(catalog(peer)).rejects.toMatchObject(denied);
      expect(await readable(peer,f.path)).toBe(false);
    }finally{await db.query(account+restore+where,[project,peer]);}
  }
},20_000);

it("등록 요청의 제목, 분류, 설명, 순서와 확장 키를 서버에서 검사한다",async()=>{
  for(const patch of [
    {id:"미지원"},{id:randomUUID()},{expectedRevision:-1},{title:" "},{title:"가".repeat(121)},{group:""},
    {group:"팀\n자료"},{group:"나".repeat(61)},{rank:1.5},{rank:1000001},{rank:-1},{rank:"0"},
    {description:"다".repeat(301)},{description:null},{fileId:"x"},{uploader:admin},{canManage:true},
  ]) await expect(save({...next("official",0),...patch})).rejects.toMatchObject(invalid);
  await expect(forms(admin,{op:"catalog",scope:"private"})).rejects.toMatchObject(invalid);
});

it("내장 서식은 파일 없이 이동하고 첫 판본을 추가할 수 있다",async()=>{
  for(const [rank,source] of workTemplates.entries()){
    const changed=await save({...next(source.id,0),title:source.title,rank});
    expect(changed).toEqual({id:source.id,title:source.title,group:"운영",rank,
      description:"업무용 빈 서식",revision:1,versions:[]});
  }
  const attached=await stage();
  const uploaded=await save(next("official",1,attached.id));
  expect(uploaded.versions).toEqual([{version:1,file:attached}]);
  expect((await catalog(peer)).items).toContainEqual(uploaded);
},30_000);
