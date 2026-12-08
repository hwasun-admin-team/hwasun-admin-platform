import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const filename = "합성 원본 확인서.txt";
const sourceFile = randomUUID();
let originalCase: string;
let linkedCase: string;
const apply = (name: string) => db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));

function rpc<T>(actor: string, query: string, values: unknown[]) {
  return asActor<T>(actor, query, [project, actor, ...values]);
}

async function createSharedCase(actor: string, title: string) {
  const command = dotWorkflowCommand();
  const task = { ...command.task, assigneeId: actor, title, visibility: "team",
    structure: { section: "공통 업무", workType: null, checklist: [] } };
  return (await rpc<{id:string}>(actor,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [randomUUID(), { ...command, task }])).id;
}

async function putCommitted(actor: string, caseId: string, fileId: string, path: string) {
  await asActor(actor, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path, actor, {size:3, mimetype:"text/plain"}]);
  await rpc(actor, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [caseId, fileId]);
}

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const name of ["20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope"]) await apply(name);

  // Create the original, DOT alias and saved calendar reference using the previous release.
  originalCase = await createSharedCase(owner, "합성 원본 업무");
  linkedCase = await createSharedCase(colleague, "합성 연결 업무");
  const prepared = await rpc<{path:string}>(owner,
    "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,'inspect',$6,'text/plain',3,$7) result",
    [originalCase, sourceFile, sourceStep, filename, "a".repeat(64)]);
  await putCommitted(owner, originalCase, sourceFile, prepared.path);
  await rpc(colleague, "select public.portal_staff_workflow_link_material_v1($1,$2,$3,$4,'inspect',$5,$6) result",
    [linkedCase, sourceStep, originalCase, sourceFile]);
  await rpc(colleague, "select public.portal_staff_duty_add_reference_files_v1($1,$2,$3,$4,$5) result",
    [randomUUID(), linkedCase, [{sourceCaseId:originalCase, fileId:sourceFile}]]);
  await apply("20261208012029_staff_evidence_access");
  await apply("20261208012104_staff_submission_recall");
}, 90_000);
afterAll(() => db.close());

type ProjectedFile = { id: string; originalFileId?: string; name: string };
type FilePage = {items:{file: ProjectedFile}[]};
async function expectProjection(actor: string, visible: boolean) {
  const wanted = visible ? [sourceFile] : [];
  const map = await rpc<{cases:{id:string;materialCount:number;rollupMaterialCount:number}[]}>(actor,
    "select public.portal_staff_workflow_map_v1($1,$2) result", []);
  for (const id of [originalCase, linkedCase]) {
    expect(map.cases.find(c => c.id === id)).toMatchObject({ materialCount:wanted.length, rollupMaterialCount:wanted.length });
    const evidence = await rpc<FilePage & {total:number}>(actor,
      "select public.portal_staff_workflow_map_evidence_v1($1,$2,$3,0) result", [id]);
    expect(evidence.total).toBe(wanted.length);
    expect(evidence.items.map(i => i.file.id)).toEqual(wanted);
  }
  const library = await rpc<FilePage>(actor,
    "select public.portal_staff_workflow_material_library_v1($1,$2,$3,'','',0,'') result", [filename]);
  const refs = await rpc<FilePage>(actor, "select public.portal_staff_workflow_map_files_v1($1,$2,$3,0) result",
    [{caseId:linkedCase, referencesOnly:true}]);
  const linked = await rpc<ProjectedFile[]>(actor, "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result", [linkedCase]);
  expect(library.items.map(i => i.file.id)).toEqual(wanted);
  expect(refs.items.map(i => i.file.id)).toEqual(wanted);
  expect(linked.map(i => i.originalFileId)).toEqual(wanted);
  expect(await asActor<boolean>(actor, "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",
    [[project, originalCase, sourceFile].join("/")])).toBe(visible);
}

it("applies private defaults and live recipient changes to legacy aliases, references, file counts, archives and Storage", async () => {
  const acl = (action:string, visibility:string|null, recipients:string[], revision:number|null) =>
    rpc<{revision:number}>(owner,"select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,$5,$6,$7,$8) result",
      [originalCase, sourceFile, action, visibility, recipients, revision]);
  await expectProjection(owner, true);
  await expectProjection(manager, true);
  await expectProjection(colleague, false);
  await expectProjection(dotHelperC, false);

  const current = await acl("get", null, [], null);
  const selected = await acl("set", "selected", [colleague], current.revision);
  await expectProjection(colleague, true);
  await expectProjection(dotHelperC, false);

  const shared = await acl("set", "project", [], selected.revision);
  await expectProjection(dotHelperC, true);
  await acl("set", "private", [], shared.revision);
  await expectProjection(colleague, false);
  await expectProjection(dotHelperC, false);
  await expectProjection(manager, true);
}, 30_000);

it("removes a withdrawn answer from the former requester's historical suggestions and the map evidence used for bundles", async () => {
  const caseId = await createSharedCase(owner, "합성 요청 원본");
  const subsequentCase = await createSharedCase(colleague, "후속 요청");
  const help = (actor:string, command:object) => rpc<{id:string}>(actor,
    "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [randomUUID(),command]);
  const first = await help(owner, {op:"request", caseId, stepKey:sourceStep, dotKey:"inspect",
    recipientId:colleague, note:"합성 확인 자료를 보내 주세요."});
  const file = randomUUID();
  const name = "합성 제출 및 회수.txt";
  const {path} = await rpc<{path:string}>(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,$7,'text/plain',3,$8) result",
    [caseId,first.id,file,sourceStep,name,"b".repeat(64)]);
  await putCommitted(colleague, caseId, file, path);
  const note = "합성 답변 내용";
  await help(colleague, {op:"answer", id:first.id, note});

  // A subsequent request to the original requester can surface yesterday's exchange as a suggestion.
  const next = await help(colleague, {op:"request", caseId:subsequentCase, stepKey:sourceStep, dotKey:"inspect",
    recipientId:owner, note:"합성 후속 자료를 보내 주세요."});
  const history = () => rpc<{request:{id:string;files:ProjectedFile[];response:string}}[]>(owner,
    "select public.portal_staff_workflow_help_history_v1($1,$2,$3) result", [next.id]);
  const sources = () => rpc<FilePage & {total:number}>(owner,
    "select public.portal_staff_workflow_map_evidence_v1($1,$2,$3,0) result", [caseId]);
  expect((await history()).find(item => item.request.id === first.id)?.request).toMatchObject({response:note,files:[{id:file}]});
  expect((await sources()).items.map(item => item.file.id)).toContain(file);

  const [details] = await rpc<{replyRevision:number}[]>(colleague,
    "select public.portal_staff_workflow_help_v1($1,$2,null,$3) result", [first.id]);
  await rpc(colleague, "select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [randomUUID(),{kind:"stage",targetId:first.id,fileId:null,expectedRevision:details.replyRevision,expectedFiles:[file]}]);
  const remaining = JSON.stringify(await history());
  expect(remaining).not.toContain(name);
  expect(remaining).not.toContain(note);
  expect(remaining).not.toContain(file);
  expect(await sources()).toMatchObject({total:0,items:[]});
  const direct = await rpc<ProjectedFile[]>(owner, "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result", [caseId]);
  expect(direct.map(row => row.id)).not.toContain(file);
  expect(await asActor<boolean>(owner, "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",
    [path])).toBe(false);
}, 30_000);

it("lets the project administrator read active stage and delegated DOT submissions from a private case's shelf and map", async () => {
  const id = await createDotCase();
  const stageFile = randomUUID();
  const dotFile = randomUUID();
  const {id:request} = await rpc<{id:string}>(owner,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [randomUUID(), {op:"request",caseId:id,stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"합성 단계 요청"}]);
  const stage = await rpc<{path:string}>(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'합성 단계 자료.txt','text/plain',3,$7) result",
    [id, request, stageFile, sourceStep, "c".repeat(64)]);
  await putCommitted(colleague, id, stageFile, stage.path);
  await rpc(colleague,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [randomUUID(), {op:"answer",id:request,note:"확인 완료"}]);

  const {id:plan} = await changeDotPlan(owner, saveDotPlan(id,{assigneeId:colleague,note:"합성 점 요청"}));
  const dot = await rpc<{path:string}>(colleague,
    "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','합성 점 자료.txt','text/plain',3,$7) result",
    [id, plan, dotFile, sourceStep, "d".repeat(64)]);
  await putCommitted(colleague, id, dotFile, dot.path);

  const expected = [stageFile,dotFile].sort();
  const shelf = await rpc<ProjectedFile[]>(manager, "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[id]);
  expect(shelf.map(row => row.id).sort()).toEqual(expected);
  const evidence = await rpc<FilePage & {total:number}>(manager,
    "select public.portal_staff_workflow_map_evidence_v1($1,$2,$3,0) result",[id]);
  expect(evidence.total).toBe(expected.length);
  expect(evidence.items.map(row => row.file.id).sort()).toEqual(expected);
  for (const path of [stage.path, dot.path]) {
    const readable = "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result";
    expect(await asActor<boolean>(manager,readable,[path])).toBe(true);
    expect(await asActor<boolean>(dotHelperC,readable,[path])).toBe(false);
  }
}, 30_000);

it("keeps the current and closed request correspondence out of a shared calendar viewer's projections", async () => {
  const caseId = await createSharedCase(owner, "부서 일정 공유");
  const requestNote = "합성 요청 본문";
  const material = "합성 요청 자료명";
  const response = "합성 답변 본문";
  const send = (actor:string, cmd:object) => rpc<{id:string}>(actor,
    "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[randomUUID(),cmd]);
  const {id} = await send(owner, {op:"request",caseId,stepKey:sourceStep,recipientId:colleague,note:requestNote,material});
  await send(colleague, {op:"answer",id,note:response});
  async function verify() {
    const records = await rpc<{id:string;note:string;material:string;response:string}[]>(manager,
      "select public.portal_staff_workflow_help_v1($1,$2,$3,null) result",[caseId]);
    expect(records.find(row=>row.id===id)).toMatchObject({note:requestNote,material,response});
    const visible = await rpc<unknown>(dotHelperC, "select public.portal_staff_workflow_help_v1($1,$2,$3,null) result",[caseId]);
    for (const secret of [requestNote,material,response]) expect(JSON.stringify(visible)).not.toContain(secret);
    const detail = await rpc<unknown>(dotHelperC, "select public.portal_staff_workflow_help_v1($1,$2,null,$3) result", [id])
      .catch((err:unknown) => {
        expect(err).toMatchObject({code:"42501"});
        return [];
      });
    for (const secret of [requestNote,material,response]) expect(JSON.stringify(detail)).not.toContain(secret);
  }
  await verify();
  await send(owner, {op:"resolve",id});
  await verify();
});

it("shows only a private case's explicitly selected original on the recipient's request and removes its metadata after revocation", async () => {
  const caseId = await createDotCase();
  const fileId = randomUUID();
  const prepared = await rpc<{path:string}>(owner,
    "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,'inspect',$6,'text/plain',3,$7) result",
    [caseId, fileId, sourceStep, "합성 선택 자료.txt", "e".repeat(64)]);
  await putCommitted(owner, caseId, fileId, prepared.path);
  const set = (visibility:string, recipients:string[], revision:number) => rpc<{revision:number}>(owner,
    "select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set',$5,$6,$7) result",
    [caseId, fileId, visibility, recipients, revision]);
  const selected = await set("selected", [colleague], 0);
  const {id} = await rpc<{id:string}>(owner,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [randomUUID(), {op:"request", caseId, stepKey:sourceStep, dotKey:"inspect", recipientId:colleague, note:"선택 항목 확인", sharedFileIds:[fileId]}]);
  const detail = async () => (await rpc<{sharedFiles:ProjectedFile[]}[]>(colleague,
    "select public.portal_staff_workflow_help_v1($1,$2,null,$3) result",[id]))[0].sharedFiles;
  expect(await detail()).toMatchObject([{id:fileId, name:"합성 선택 자료.txt"}]);
  await set("private", [], selected.revision);
  expect(await detail()).toEqual([]);
}, 30_000);
