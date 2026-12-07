import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

const mime = "text/plain", sha256 = "a".repeat(64);
function request(actor: string, duty: string, op: string, meta: object = {}) {
  return asActor<any>(actor,"select public.portal_staff_duty_originals_v1($1,$2,$3,$4,$5) result",[project,actor,duty,op,meta]);
}
function object(actor: string, path: string, insert: boolean) {
  return asActor<boolean>(actor,"select portal_private.staff_duty_original_object($1,$2) result",[path,insert]);
}
async function duty(title: string) {
  const result = await asActor<{id:string}>(owner,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"create",title,assigneeId:owner,dueOn:null,visibility:"private"}]);
  return result.id;
}
beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const name of ["20261203060500_staff_duty_coassignees","20261207111900_staff_duty_original_attachments"]) {
    await db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8"));
  }
},45000);
afterAll(() => db.close());

it("keeps originals on a standalone duty, retries the same reservation, and enforces the current duty scope on bytes and metadata",async () => {
  const id = await duty("합성 원본 보관"), fid = randomUUID();
  const file = {id:fid,name:"합성.txt",mime,size:5,sha256};
  const prepared = await request(owner,id,"prepare",file);
  expect(prepared).toEqual({path:[project,id,fid].join("/"),file:null});
  expect(await request(owner,id,"list")).toEqual([]);
  expect(await object(owner,prepared.path,true)).toBe(true);
  expect(await object(colleague,prepared.path,true)).toBe(false);
  await expect(request(colleague,id,"list")).rejects.toMatchObject({code:"42501"});
  await expect(request(owner,id,"commit",{id:fid})).rejects.toMatchObject({code:"55000"});
  await asActor(owner,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-duty',$1,$2,$3) returning true result",
    [prepared.path,owner,{size:5,mimetype:mime}]);
  const saved = await request(owner,id,"commit",{id:fid});
  expect(saved).toMatchObject(file);
  expect(await request(owner,id,"commit",{id:fid})).toEqual(saved);
  expect((await request(owner,id,"prepare",file)).file).toEqual(saved);
  await expect(request(owner,id,"prepare",{...file,name:"변경.txt"})).rejects.toMatchObject({code:"22023"});
  expect(await request(manager,id,"list")).toEqual([saved]);
  expect(await object(owner,prepared.path,false)).toBe(true);
  expect(await object(colleague,prepared.path,false)).toBe(false);
  expect(await object(owner,prepared.path,true)).toBe(false);
  expect(await asActor<number>(colleague,"select count(*)::int result from storage.objects where bucket_id='hwasun-staff-duty'",[])).toBe(0);
  expect((await db.query("select id from portal_private.staff_workflow_cases where id=$1",[id])).rows).toEqual([]);
});
