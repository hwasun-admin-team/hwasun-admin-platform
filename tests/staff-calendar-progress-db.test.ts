import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { dotHelperC, dotWorkflowCommand, sourceStep } from "./staff-workflow-dot-plans-db.fixture";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";

beforeAll(async () => {
  await setupCooperationDatabase();
  for (const name of ["20261222030139_staff_calendar_read_efficiency", "20261222030226_staff_calendar_progress"]) {
    await db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));
  }
}, 90_000);
afterAll(() => db.close());

type Progress = {
  cases: { id:string; status:string; workCompletedAt:string | null;
    stages: { key:string; status:string; dots: { key:string; done:boolean }[] }[] }[];
  links: { caseId:string; stepKey:string; occurrenceOn:string | null; completedAt:string | null }[];
};
const map = "portal_staff_workflow_map_v2";
const progress = "portal_staff_calendar_progress_v1";
const read = (actor: string, rpc = progress, expectedActor = actor, institution: string = project) =>
  asActor<Progress>(actor, `select public.${rpc}($1,$2) result`, [institution, expectedActor]);
const workflow = (cmd: unknown) => asActor<{id:string}>(owner,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project, owner, randomUUID(), cmd]);
const duty = (cmd: unknown) => asActor<{id:string}>(owner,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project, owner, randomUUID(), cmd]);
const create = async (fields = {}) => {
  const base = dotWorkflowCommand();
  return (await workflow({ ...base, task: { ...base.task, ...fields } })).id;
};

async function verify(actor: string) {
  const full = await read(actor, map);
  const lean = await read(actor);
  expect(lean).toEqual({
    cases: full.cases.map(({id, status, workCompletedAt, stages}) => ({
      id, status, workCompletedAt,
      stages: stages.map(({key, status, dots}) => ({ key, status, dots: dots.map(({key, done}) => ({key, done})) })),
    })),
    links: full.links.map(({caseId, stepKey, occurrenceOn, completedAt}) => ({ caseId, stepKey, occurrenceOn, completedAt })),
  });
  return lean;
}

async function measure(rpc: string) {
  const samples: number[] = [];
  let bytes = 0;
  for (let i = 0; i < 8; i++) {
    const start = performance.now();
    const payload = await read(owner, rpc);
    if (i) samples.push(performance.now() - start);
    bytes = Buffer.byteLength(JSON.stringify(payload));
  }
  return { medianMs: Number(samples.sort((a,b) => a - b)[3].toFixed(2)), bytes };
}

it("matches authorized map progress for private, team and co-assigned workflows with dated, whole and child links", async () => {
  expect(await verify(owner)).toEqual({ cases: [], links: [] });
  const head = await create({visibility:"team"});
  const shared = await create({coAssigneeIds:[colleague]});
  const hidden = await create();
  const base = dotWorkflowCommand();
  const {id:plain} = await duty({...base.task, visibility:"team"});
  await duty({op:"complete",id:plain});
  const {id:checklist} = await duty({...base.task, visibility:"team", structure:{
    section:"교육운영", workType:null, checklist:[{title:"준비물",workType:null},{title:"확인서",workType:null}],
  }});
  await duty({op:"completeSubtask",id:checklist,childIndex:0,expectedRevision:1});
  await workflow({op:"setDotDone",id:head,stepKey:sourceStep,dotKey:"inspect",expectedRevision:1,done:true});
  await db.query(`insert into portal_private.staff_workflow_dot_links
    (project_id,case_id,step_key,duty_id,linked_by,whole_case,occurrence_on,child_index) values
    ($1,$2,$3,$4,$5,true,null,null),($1,$2,$3,$6,$5,true,null,null),
    ($1,$2,$3,$7,$5,false,'2026-12-20',0),($1,$2,$3,$7,$5,false,null,1),
    ($1,$2,$3,$8,$5,true,null,null),($1,$8,$3,$4,$5,true,null,null)`,
    [project, head, sourceStep, plain, owner, shared, checklist, hidden]);
  const mine = await verify(owner);
  expect(mine.links).toHaveLength(6);
  expect(mine.links.filter(row => row.completedAt)).toHaveLength(3);
  expect(mine.links.some(row => row.occurrenceOn && row.completedAt)).toBe(true);
  expect((await verify(manager)).links).toHaveLength(6);
  const helper = await verify(colleague);
  expect(helper.cases.map(c => c.id).sort()).toEqual([head, shared].sort());
  expect(helper.links).toHaveLength(4);
  const viewer = await verify(dotHelperC);
  expect(viewer.cases.map(c => c.id)).toEqual([head]);
  expect(viewer.links).toHaveLength(3);
  await expect(read(dotHelperC, progress, owner)).rejects.toMatchObject({code:"42501"});
  await expect(read(owner, progress, owner, randomUUID())).rejects.toMatchObject({code:"42501"});
  await db.query("update public.portal_access_accounts set status='suspended' where user_id=$1", [colleague]);
  await expect(read(colleague)).rejects.toMatchObject({code:"42501"});
  const grants = await db.query(`select prosecdef,
    has_function_privilege('authenticated',oid,'execute') as staff,
    has_function_privilege('anon',oid,'execute') as anonymous,
    has_function_privilege('service_role',oid,'execute') as service
    from pg_proc where oid='public.portal_staff_calendar_progress_v1(uuid,uuid)'::regprocedure`);
  expect(grants.rows).toEqual([{prosecdef:false,staff:true,anonymous:false,service:false}]);

  for (let i = 0; i < 45; i++) await create({title:"대량 사례 " + (i+1)});
  expect((await verify(owner)).cases).toHaveLength(48);
  const before = await measure(map), after = await measure(progress);
  console.info("calendar progress with 48 workflows", {before, after});
  expect(after.bytes).toBeLessThan(before.bytes);

  await db.query(`update portal_private.staff_duty_tasks
    set completed_at=now(), completed_by=assignee_id, completed_by_name=assignee_name
    where project_id=$1 and id=$2`, [project,hidden]);
  const completed = await verify(owner);
  expect(completed.cases.find(c => c.id===hidden)?.workCompletedAt).toBeTruthy();
  expect(completed.links.filter(l => l.completedAt)).toHaveLength(4);
  await db.query("update portal_private.staff_duty_tasks set deleted_at=now() where project_id=$1 and id=$2",
    [project,shared]);
  const removed = await verify(manager);
  expect(removed.cases.some(c => c.id===shared)).toBe(false);
  expect(removed.links).toHaveLength(5);
},60_000);
