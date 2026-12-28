import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { setupAttachUndoDatabase } from "../staff-cooperation-db.fixture";
import { db } from "../staff-workflow-db-fixture";
import { openAdditionalTools, openCalendarRecord, openCalendarTools } from "./staff-workflow-fixture";
import { call, connect, day, node } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const title = "회의 준비와 일정 조율";
const rpc = "portal_staff_workflow_undo_attach_v1";
async function setup(page: Page, loseResponse = false) {
  await setupAttachUndoDatabase();
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1)", [ids.staff]);
  await db.query("insert into public.portal_access_accounts values ($1,$2,'교육 담당','staff','active',false)", [ids.project,ids.staff]);
  const {id} = await call<{id:string}>("portal_staff_duty_command_v1",randomUUID(),{
    op:"create", title, assigneeId:ids.staff, visibility:"private", dueOn:day,
    calendar:{startOn:day,importance:"high",recurring:false,color:null},
  });
  const service = workflowSqlService();
  const map = await connect(page, "staff", service);
  await service.attachRpcs(page,ids.staff,["portal_staff_workflow_procedure_list_v1"]);
  const requests: unknown[] = [];
  await page.route("**/rest/v1/rpc/" + rpc, async route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    expect(body).toMatchObject({p_project_id:ids.project,p_expected_actor_id:ids.staff,p_duty_id:id});
    try {
      const json = await service.run(ids.staff,"select public."+rpc+"($1,$2,$3,$4,$5) result",
        [ids.project,ids.staff,id,body.p_attach_request_id,body.p_expected_revision]);
      if (loseResponse && requests.length === 1)
        return route.fulfill({status:503,json:{message:"lost after commit"}});
      return route.fulfill({json});
    } catch (error) {
      const {message, code} = error as Error & {code:string};
      return route.fulfill({status:409,json:{message,code}});
    }
  });
  const current = async () => (await service.run<{cases:{id:string;revision:number}[]}>(ids.staff,
    "select public.portal_staff_workflow_list_v1($1,$2) result",[ids.project,ids.staff])).cases;
  const confirm = page.getByRole("dialog",{name:"빈 단계 되돌리기",exact:true});
  const create = page.getByRole("dialog",{name:"진행 단계 미리보기"}).getByRole("button",{name:"단계 만들기"});
  return {id,service,map,current,requests,confirm,create};
}

test.beforeEach(async () => test.setTimeout(100_000));
test.afterEach(async ({page}) => {
  await page.goto("about:blank");
  await db?.close();
});

test("빈 단계 취소·되돌리기·응답 유실 후 재확인은 같은 요청을 쓰고 기존 일정을 보존한다",async ({page},info)=>{
  const {id,current,requests,confirm,create} = await setup(page,true);
  await page.setViewportSize({width:320,height:720});
  await page.goto("/?view=common-staff-duties");
  const drawer=await openCalendarRecord(page,title);
  const start=drawer.getByRole("button",{name:"진행 단계 연결",exact:true});
  await start.click();
  await create.click();
  const undo=drawer.getByRole("button",{name:"빈 단계 되돌리기"});
  await undo.press("Enter");
  await expect(confirm).toContainText(title);
  expect(await confirm.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await confirm.screenshot({path:info.outputPath("undo-320.png")});
  await page.keyboard.press("Escape");
  await expect(undo).toBeFocused();
  expect(requests).toEqual([]);
  expect(await current()).toMatchObject([{id,revision:1}]);
  await undo.click();
  await confirm.getByRole("button",{name:"되돌리기",exact:true}).click();
  await expect(confirm.getByRole("alert")).toContainText("처리 결과를 확인하지 못했습니다");
  expect(await current()).toEqual([]);
  await confirm.getByRole("button",{name:"같은 요청 다시 확인"}).click();
  await expect(start).toBeEnabled();
  await expect(undo).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  await start.click();
  await create.click();
  await expect(undo).toBeEnabled();
  expect(await current()).toMatchObject([{id,revision:2,title,dueOn:day,assigneeId:ids.staff}]);
});

test("되돌리기 응답을 받지 못해 창을 닫으면 서버 상태로 복귀하고 다시 요청하지 않는다", async ({page})=>{
  const {current,requests,confirm,create} = await setup(page,true);
  await page.goto("/?view=common-staff-duties");
  const drawer=await openCalendarRecord(page,title);
  const start=drawer.getByRole("button",{name:"진행 단계 연결",exact:true});
  await start.click();
  await create.click();
  await drawer.getByRole("button",{name:"빈 단계 되돌리기"}).click();
  await confirm.getByRole("button",{name:"되돌리기",exact:true}).click();
  await expect(confirm.getByRole("alert")).toContainText("처리 결과를 확인하지 못했습니다");
  await confirm.getByRole("button",{name:"닫고 새로고침"}).click();
  await expect(start).toBeEnabled();
  expect(requests).toHaveLength(1);
  expect(await current()).toEqual([]);
});

test("지도에서 단계를 연결한 뒤 다른 창이 진행 내용을 수정하면 되돌리기를 거부한다", async ({page})=>{
  const {id,service,map,current,confirm,create} = await setup(page);
  await node(map,id).press("Enter");
  await map.getByRole("button",{name:"진행 타임라인 시작"}).click();
  await create.click();
  const undo=map.getByRole("button",{name:"빈 단계 되돌리기"});
  await undo.click();
  await expect(confirm).toBeVisible();
  await service.run(ids.staff,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [ids.project,ids.staff,randomUUID(),{op:"editTimeline",id,expectedRevision:1,action:"update",stepKey:"run",
      title:"다른 창에서 기록한 진행",estimatedMinutes:null,subtasks:[]}]);
  await confirm.getByRole("button",{name:"되돌리기",exact:true}).click();
  await expect(confirm.getByRole("alert")).toContainText("먼저 저장");
  await confirm.getByRole("button",{name:"닫고 새로고침"}).click();
  await expect(undo).toHaveCount(0);
  expect(await current()).toMatchObject([{id,revision:2}]);
  const data=await service.run(ids.staff,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",[ids.project,ids.staff,id]);
  expect(data).toMatchObject({case:{steps:expect.arrayContaining([expect.objectContaining({title:"다른 창에서 기록한 진행"})])}});
});

test("업무 지도에서 빈 단계를 되돌리면 같은 카드에서 다시 시작할 수 있다", async ({page})=>{
  const {id,map,current,confirm,create} = await setup(page);
  await node(map,id).press("Enter");
  const start=map.getByRole("button",{name:"진행 타임라인 시작"});
  await start.click();
  await create.click();
  await map.getByRole("button",{name:"빈 단계 되돌리기"}).click();
  await confirm.getByRole("button",{name:"되돌리기",exact:true}).click();
  await expect(confirm).toHaveCount(0);
  await expect(start).toBeEnabled();
  await expect(node(map,id)).toHaveAttribute("aria-pressed","true");
  expect(await current()).toEqual([]);
});

test("상세정보 연동으로 만든 보관함도 비어 있을 때만 취소하고 자료 추가 창을 닫는다",async ({page})=>{
  const {current,confirm,create}=await setup(page);
  await page.goto("/?view=common-staff-duties");
  const drawer=await openCalendarRecord(page,title);
  await openCalendarTools(drawer);
  await openAdditionalTools(drawer);
  await drawer.getByRole("button",{name:"상세정보 연동",exact:true}).click();
  const relations=page.getByRole("dialog",{name:"상세정보 연동",exact:true});
  const prepare=relations.getByRole("button",{name:"업무 보관함 만들고 자료 추가"});
  await prepare.click();
  await create.click();
  const evidence=page.getByRole("dialog",{name:"단계별 자료 추가",exact:true});
  await evidence.getByRole("button",{name:"빈 단계 되돌리기"}).click();
  await confirm.getByRole("button",{name:"되돌리기",exact:true}).click();
  await expect(evidence).toHaveCount(0);
  await expect(prepare).toBeEnabled();
  expect(await current()).toEqual([]);
});

test("되돌리기 요청이 서버에 닿지 않았다면 목록 확인 후 원래 요청으로 처리한다", async ({page})=>{
  const {id,current,requests,confirm,create} = await setup(page);
  let first: unknown;
  await page.route("**/rest/v1/rpc/" + rpc, async route => {
    first = route.request().postDataJSON();
    await route.fulfill({status:503,json:{message:"not submitted"}});
  }, {times:1});
  await page.goto("/?view=common-staff-duties");
  const drawer=await openCalendarRecord(page,title);
  const start=drawer.getByRole("button",{name:"진행 단계 연결",exact:true});
  await start.click();
  await create.click();
  const undo=drawer.getByRole("button",{name:"빈 단계 되돌리기"});
  await undo.click();
  await confirm.getByRole("button",{name:"되돌리기",exact:true}).click();
  const check=page.waitForResponse("**/rest/v1/rpc/portal_staff_workflow_list_v1");
  await confirm.getByRole("button",{name:"닫고 새로고침"}).click();
  await check;
  expect(await current()).toMatchObject([{id,revision:1}]);
  await undo.click();
  await confirm.getByRole("button",{name:/같은 요청 다시 확인|^되돌리기$/}).click();
  await expect(start).toBeEnabled();
  expect(requests).toEqual([first]);
  expect(await current()).toEqual([]);
});

test("업무 지도에서 이미 취소한 예전 생성 요청이 거절되면 다음 확인에는 새 번호를 쓴다",async ({page})=>{
  const {id,map,create,current}=await setup(page);
  const commands:string[]=[];
  await page.route("**/rest/v1/rpc/portal_staff_workflow_command_v1",async route=>{
    commands.push(route.request().postDataJSON().p_request_id);
    if(commands.length === 1) return route.fulfill({status:409,json:{code:"40001",message:"staff_workflow_request_conflict"}});
    return route.fallback();
  });
  await node(map,id).press("Enter");
  const start=map.getByRole("button",{name:"진행 타임라인 시작"});
  await start.click();
  await create.click();
  await expect.poll(()=>commands.length).toBe(1);
  await expect(start).toBeEnabled();
  expect(await current()).toEqual([]);
  await start.click();
  await create.click();
  await expect(map.getByRole("button",{name:"빈 단계 되돌리기"})).toBeEnabled();
  expect(commands).toHaveLength(2);
  expect(commands[0]).not.toBe(commands[1]);
  expect(await current()).toMatchObject([{id,revision:1}]);
});
