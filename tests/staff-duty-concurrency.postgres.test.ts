// Opt-in test with a fresh local PostgreSQL cluster. Never consume a connection
// URL or connect to an existing database. See docs/quality/skydive-followup.md.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { setupAttachUndoDatabase } from "./staff-cooperation-db.fixture";
import { changeDotPlan, createDotCase, dotHelperC, saveDotPlan, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

type Connection = {
  connect(): Promise<void>;
  query(sql: string, args?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
};
let admin: Connection, first: Connection, second: Connection;
// Use the same fixtures, functions and policies as the fast in-process tests.
vi.mock("@electric-sql/pglite", () => ({
  PGlite: class {
    exec(sql: string) { return admin.query(sql); }
    query(sql: string, args?: unknown[]) { return admin.query(sql, args); }
  },
}));

const tools = process.env.STAFF_PG_TOOLS;
describe.skipIf(!tools)("independent PostgreSQL transactions", () => {
  let cluster: string, bin: string, started = false;
  const clients: Connection[] = [];
  beforeAll(async () => {
    const load = createRequire(resolve(tools!, "package.json"));
    const {Client} = load("pg");
    bin = process.env.STAFF_PG_BIN || join(resolve(tools!), "node_modules/@embedded-postgres/linux-x64/native/bin");
    cluster = mkdtempSync("/tmp/duty-pg-");
    const data = join(cluster, "data");
    execFileSync(join(bin,"initdb"), ["-D",data,"-U","postgres","--no-locale","-E","UTF8","--auth-local=trust","--auth-host=reject"]);
    execFileSync(join(bin,"pg_ctl"), ["-D",data,"-l",join(cluster,"log"),"-o","-F -c listen_addresses='' -k " + cluster + " -p 5432","-w","start"]);
    started = true;
    for (let n = 0; n < 3; n++) {
      const client: Connection = new Client({host:cluster, user:"postgres", database:"postgres", port:5432, ssl:false});
      await client.connect();
      clients.push(client);
      await client.query("set statement_timeout='20s'");
    }
    [admin,first,second] = clients;
    await setupAttachUndoDatabase();
    // Match the production access lock on reads as well as writes. Account
    // membership is synthetic and the application RPCs still enforce identity.
    await db.exec(`create or replace function portal_private.access_lock(uuid, boolean)
      returns void language plpgsql as $$begin
        if $2 then perform pg_advisory_xact_lock(hashtextextended($1::text,0));
        else perform pg_advisory_xact_lock_shared(hashtextextended($1::text,0)); end if;
      end;$$;`);
  }, 120_000);
  afterAll(async () => {
    await Promise.all(clients.map(c => c.end()));
    if (started) execFileSync(join(bin,"pg_ctl"), ["-D",join(cluster,"data"),"-m","fast","-w","stop"]);
    if (cluster) rmSync(cluster,{recursive:true,force:true});
  }, 30_000);

  type Operation = { actor:string; sql:string; args:unknown[] };
  function write(actor:string, rpc:string, command:object, requestId=randomUUID()): Operation {
    return { actor, sql:"select public."+rpc+"($1,$2,$3,$4) result", args:[project,actor,requestId,command] };
  }
  async function transaction(client:Connection, actor:string) {
    await client.query("begin");
    await client.query("set local role authenticated");
    return (await client.query("select set_config('request.jwt.claim.sub',$1,true), pg_backend_pid() pid",[actor])).rows[0].pid;
  }
  // Hold the first change uncommitted until PostgreSQL itself reports the
  // second session waiting on this exact backend. No timing assumptions.
  async function overlap(a:Operation,b:Operation) {
    try {
      const blocker=await transaction(first,a.actor);
      const waiter=await transaction(second,b.actor);
      const result=(await first.query(a.sql,a.args)).rows[0].result;
      const next=second.query(b.sql,b.args).then(
        res=>({value:res.rows[0].result,error:null}),
        (error:Error & {code:string})=>({value:null,error}),
      );
      await expect.poll(async()=> (await admin.query("select $1::int = any(pg_blocking_pids($2::int)) waiting",[blocker,waiter])).rows[0].waiting,
        {timeout:5000,interval:25}).toBe(true);
      await first.query("commit");
      const later=await next;
      await second.query(later.error ? "rollback":"commit");
      return {result,...later};
    } catch (error) {
      await first.query("rollback");
      await second.query("rollback");
      throw error;
    }
  }
  const dutyRpc="portal_staff_duty_command_v1", shareRpc="portal_staff_duty_share_v1";
  const dotRpc="portal_staff_workflow_dot_plan_command_v1";
  const run=(op:Operation)=>asActor(op.actor,op.sql,op.args);
  const share=(dutyId:string,recipientId:string)=>write(manager,shareRpc,{scope:"whole",dutyId,recipientId,expectedRevision:1,note:"합성 업무"});
  const revoke=(id:string)=>write(owner,dutyRpc,{op:"editDetails",id,childIndex:null,expectedRevision:1,
    assigneeId:owner,coAssigneeIds:[],expectedCoAssigneeIds:[colleague]});

  it.each([true,false])("공동 담당 해제와 새 공유의 경합에서 먼저 확정한 변경만 남는다 · 해제 우선 %s",async(removeFirst)=>{
    const id=await createDotCase();
    const original=share(id,colleague);
    await run(original);
    const a=revoke(id),b=share(id,dotHelperC);
    const {error}=await overlap(removeFirst?a:b,removeFirst?b:a);
    expect(error).toMatchObject({code:"40001"});
    await run(original);
    const members=(await db.query<{user_id:string}>("select user_id from portal_private.staff_duty_coassignees where duty_id=$1",[id])).rows;
    expect(members.map(m=>m.user_id).sort()).toEqual(removeFirst?[]:[colleague,dotHelperC].sort());
    const list=await asActor<{tasks:{id:string;visibility:string}[]}>(owner,"select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner]);
    expect(list.tasks.find(t=>t.id===id)?.visibility).toBe("private");
  });
  it("해제 중 시작한 열람은 확정 후 이전 권한으로 업무를 읽지 못한다",async()=>{
    const id=await createDotCase();
    await run(share(id,colleague));
    const read={actor:colleague,sql:"select public.portal_staff_workflow_get_v1($1,$2,$3) result",args:[project,colleague,id]};
    await expect(run(read)).resolves.toMatchObject({case:{id}});
    const {error,value}=await overlap(revoke(id),read);
    expect(error).toMatchObject({code:"42501"});
    expect(value).toBeNull();
  });
  it.each([true,false])("점 업무 취소와 답변이 겹쳐도 제출 결과를 잃지 않는다 · 취소 우선 %s",async(cancelFirst)=>{
    const dutyId=await createDotCase();
    const {id}=await changeDotPlan(owner,saveDotPlan(dutyId,{assigneeId:colleague,note:"합성 점검"}));
    const cancel=write(owner,dotRpc,{op:"cancel",id,expectedRevision:1});
    const answer=write(colleague,dotRpc,{op:"respond",id,expectedRevision:1,response:"점검 완료"});
    const {error}=await overlap(cancelFirst?cancel:answer,cancelFirst?answer:cancel);
    expect(error).toMatchObject({code:cancelFirst?"42501":"40001"});
    await run(cancelFirst?cancel:answer);
    const row=(await db.query("select revision,assignee_id,response from portal_private.staff_workflow_dot_plans where id=$1",[id])).rows[0];
    expect(row).toMatchObject({revision:2,assignee_id:cancelFirst?null:colleague,response:cancelFirst?"":"점검 완료"});
    if (!cancelFirst) await expect(changeDotPlan(owner,{op:"cancel",id,expectedRevision:2})).rejects.toMatchObject({message:"staff_dot_plan_has_result"});
  });
  it("같은 업무 변경이 두 세션에서 재전송돼도 버전이 한 번만 올라간다", async()=>{
    const id=await createDotCase();
    const change=write(owner,dutyRpc,{op:"editDetails",id,expectedRevision:1,childIndex:null,title:"확정한 합성 제목"});
    const {result,value,error}=await overlap(change,change);
    expect(error).toBeNull();
    expect(value).toEqual(result);
    expect((await db.query("select title,revision from portal_private.staff_duty_tasks where id=$1",[id])).rows)
      .toEqual([{title:"확정한 합성 제목",revision:2}]);
  });

  it.each([true,false])("파일 제출 확정 중 점 업무 취소 · 취소 우선 %s", async(cancelFirst)=>{
    const dutyId=await createDotCase(), fileId=randomUUID();
    const {id}=await changeDotPlan(owner,saveDotPlan(dutyId,{assigneeId:colleague,note:"자료 확인"}));
    const {path}=await asActor<{path:string}>(colleague,
      "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','확인.txt','text/plain',3,$7) result",
      [project,colleague,dutyId,id,fileId,sourceStep,"a".repeat(64)]);
    await asActor(colleague,
      "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
      [path,colleague,{size:3,mimetype:"text/plain"}]);
    const cancel=write(owner,dotRpc,{op:"cancel",id,expectedRevision:1});
    const commit={actor:colleague,sql:"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",
      args:[project,colleague,dutyId,fileId]};
    const {error}=await overlap(cancelFirst?cancel:commit,cancelFirst?commit:cancel);
    expect(error).toMatchObject(cancelFirst ? {code:"42501"} : {code:"22023",message:"staff_dot_plan_has_result"});
    expect((await db.query("select assignee_id from portal_private.staff_workflow_dot_plans where id=$1",[id])).rows)
      .toEqual([{assignee_id:cancelFirst?null:colleague}]);
    expect((await db.query("select committed_at is not null as committed from portal_private.staff_workflow_files where id=$1",[fileId])).rows)
      .toEqual([{committed:!cancelFirst}]);
    if(cancelFirst) {
      const visible=await asActor(colleague,
        "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",[path]);
      expect(visible).toBe(false);
    }
  });
  const workflowRpc="portal_staff_workflow_command_v1";
  it("두 창에서 단계를 만들면 실제 생성한 요청에만 되돌리기 권한을 준다", async()=>{
    const {id}=await run(write(owner,dutyRpc,{op:"create",title:"합성 중복 요청",assigneeId:owner,
      visibility:"private",dueOn:"2026-12-28"})) as {id:string};
    const command={op:"attach",dutyId:id,category:"general",year:2026};
    const {result,value,error}=await overlap(write(owner,workflowRpc,command),write(owner,workflowRpc,command));
    expect(error).toBeNull();
    expect(result).toEqual({id,revision:1,canUndoAttach:true});
    expect(value).toEqual({id,revision:1,canUndoAttach:false});
    const counts=await db.query(`select
      (select count(*)::int from portal_private.staff_workflow_steps where case_id=$1) steps,
      (select count(*)::int from portal_private.staff_workflow_events where case_id=$1) events`,[id]);
    expect(counts.rows).toEqual([{steps:3,events:1}]);
  });
  async function attached() {
    const {id}=await run(write(owner,dutyRpc,{op:"create",title:"합성 절차",assigneeId:owner,
      visibility:"private",dueOn:"2026-12-28"})) as {id:string};
    const key=randomUUID();
    expect(await run(write(owner,workflowRpc,{op:"attach",dutyId:id,category:"general",year:2026},key)))
      .toMatchObject({id,revision:1,canUndoAttach:true});
    const undo={actor:owner,sql:"select public.portal_staff_workflow_undo_attach_v1($1,$2,$3,$4,$5) result",
      args:[project,owner,id,key,1]};
    return {id,undo};
  }
  it.each([true,false])("빈 단계 되돌리기와 단계 편집이 겹쳐도 새 변경을 지우지 않는다 · 되돌리기 우선 %s",async(undoFirst)=>{
    const {id,undo}=await attached();
    const edit=write(owner,workflowRpc,{op:"editTimeline",id,expectedRevision:1,action:"update",stepKey:"run",
      title:"수정한 단계",estimatedMinutes:null,subtasks:[]});
    const {error}=await overlap(undoFirst?undo:edit,undoFirst?edit:undo);
    expect(error).toMatchObject({code:undoFirst?"42501":"40001"});
    expect((await db.query("select title from portal_private.staff_workflow_steps where case_id=$1 and step_key='run'",[id])).rows)
      .toEqual(undoFirst?[]:[{title:"수정한 단계"}]);
    expect((await db.query("select id from portal_private.staff_duty_tasks where id=$1 and deleted_at is null",[id])).rows).toEqual([{id}]);
  });
  it("동일한 되돌리기를 동시에 요청해도 생성 이력을 한 건만 보관한다", async()=>{
    const {id,undo}=await attached();
    const {result,value,error}=await overlap(undo,undo);
    expect(error).toBeNull();
    expect(value).toEqual(result);
    expect((await db.query("select revision from portal_private.staff_workflow_attach_undos where duty_id=$1",[id])).rows)
      .toEqual([{revision:1}]);
  });
});
