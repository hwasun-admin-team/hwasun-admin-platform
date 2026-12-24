import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { activeId, earlierId, material, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

const today = "2026-12-24";
const closed = {
  caseId: activeId, caseTitle: "겨울방학 교육 프로그램 운영", stepKey: seedStep.key, stepTitle: "결과",
  dotKey: "receipts", dotTitle: "강사별 지급 내역서와 교재비 영수증 확인", hint: "이번 달 영수증", dueOn: null, done: true,
};
type Gap = Omit<typeof closed, "dueOn"> & { dueOn: string | null; planId?:string; role?:string; canUpload?:boolean; ownerName?:string; assigneeName?:string; perDay?:boolean; occurrenceOn?:string };
const later: Gap = { ...closed, caseId: earlierId, caseTitle: "다음 달 운영비 정산",
  dotKey: "ledger", dotTitle: "지출 대장 대조", dueOn: "2026-12-26", done: false };
const ordinary = { key: "ordinary", title: "일반 안내만 있는 점 업무", done: true, important: false, evidenceHint: "이전 계획서" };

async function setup(page: Page, surface: "calendar" | "today" | "notifications", items: Gap[]) {
  await page.clock.setFixedTime(new Date(today+"T02:10:00Z"));
  const actor = surface === "notifications" ? "operator" : "staff";
  const files: StaffWorkflowFile[] = [];
  const reads: number[] = [];
  const uploadPlans=new Map<string,string>();
  const writes: { p_case_id:string; p_dot_key:string; p_step_key:string }[] = [];
  // Page routes precede the context-level, synthetic workflow and storage handlers.
  await page.route("**/rpc/portal_staff_pending_materials_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject({p_project_id: ids.project, p_expected_actor_id: ids[actor]});
    const pending = items.filter(item => !files.some(file => file.caseId === item.caseId &&
      file.stepKey === item.stepKey && file.dotKey === item.dotKey && !file.originalFileId &&
      uploadPlans.get(file.id) === item.planId));
    reads.push(pending.length);
    return route.fulfill({ json: { items: pending } });
  });
  page.on("request", request => {
    if (request.url().endsWith("/rpc/portal_staff_workflow_dot_file_prepare_v1")) writes.push(request.postDataJSON());
    if (request.url().endsWith("/rpc/portal_staff_workflow_dot_plan_file_prepare_v1")) {
      const body=request.postDataJSON();
      uploadPlans.set(body.p_file_id, body.p_plan_id);
      writes.push(body);
    }
  });
  // A plain text hint on a historical dot must not create another reminder.
  const work = { ...seedCase(true), id:activeId, dutyId:activeId, title:closed.caseTitle, year:2026, dueOn:null,
    steps:[{...seedStep, title:closed.stepTitle, status:"done" as const, subtasks:[ordinary,
      {...ordinary, key:closed.dotKey, title:closed.dotTitle, evidenceHint:"[자료 등록 필요] "+closed.hint}]}] };
  const state = await scenario(page,actor,[work],{ browserContext:page.context(), files });
  if (surface === "today") await page.goto("/?view=common-staff-duties&dutyWindow=today");
  if (surface === "notifications") await page.goto("/?view=notifications");
  const panel = page.getByRole("region", {name:"자료 등록 필요",exact:true});
  return { panel, rows:panel.locator(".mg-row"), files, reads, writes, state };
}

for (const surface of ["calendar","today"] as const) {
  test("완료한 업무의 등록 필요 자료를 바로 제출 · "+surface, async ({page},info) => {
    const mobile = surface === "today";
    await page.setViewportSize(mobile ? {width:320,height:740} : {width:1149,height:909});
    const items = mobile ? [closed,later] : [closed];
    const { panel, rows, files, reads, writes, state } = await setup(page,surface,items);
    const toggle = panel.getByRole("button",{name:new RegExp("자료 등록 필요\\s*"+items.length+"건")});
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAccessibleDescription("완료 후 미등록");
    await toggle.press("Enter");
    await expect(rows).toHaveCount(items.length);
    await expect(panel).not.toContainText(ordinary.title);
    if (mobile) await expect(panel).toContainText(later.dotTitle);
    const row = rows.filter({hasText:closed.dotTitle});
    await expect(row).toContainText(closed.caseTitle);
    await expect(row).toContainText("완료");
    await expect(row.getByLabel(closed.dotTitle+" 파일 선택",{exact:true})).toHaveCount(1);
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      row.getByRole("button",{name:"자료 등록",exact:true}).press("Enter"),
    ]);
    await chooser.setFiles(material);
    const submit = page.getByRole("button",{name:"등록하기",exact:true});
    await expect(submit).toBeEnabled();
    expect(writes).toHaveLength(0);
    expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:info.outputPath(surface+"-upload.png")});
    await submit.press("Enter");
    await expect.poll(()=>files.length).toBe(1);
    await expect(row).toHaveCount(0);
    await expect(page.locator(".mg-notice")).toContainText("자료 등록 완료");
    expect(writes).toMatchObject([{p_case_id:activeId,p_step_key:closed.stepKey,p_dot_key:closed.dotKey,
      p_expected_actor_id:ids.staff,p_project_id:ids.project}]);
    expect(files).toMatchObject([{caseId:activeId,stepKey:closed.stepKey,dotKey:closed.dotKey,name:material.name}]);
    expect(state.commands).toEqual([]);
    expect(state.cases.get(activeId)?.status).toBe("closed");
    if (!mobile) await expect(panel).toHaveCount(0);
    const before = reads.length;
    await page.reload();
    await expect.poll(()=>reads.length).toBeGreaterThan(before);
    expect(reads.at(-1)).toBe(items.length-1);
    if (mobile) await expect(panel).toContainText(/자료 등록 필요\s*1건/);
    else await expect(panel).toHaveCount(0);
  });
}

test("다른 창에서 이미 등록한 자료를 제출하면 중복 업로드를 중단", async ({page}) => {
  const items: Gap[] = [closed];
  const {panel,rows,writes,files} = await setup(page,"calendar",items);
  await panel.getByRole("button",{name:"자료 등록 필요 1건",exact:true}).click();
  await rows.getByLabel(closed.dotTitle+" 파일 선택",{exact:true}).setInputFiles(material);
  await expect(rows).toContainText(material.name);
  items.pop();
  await rows.getByRole("button",{name:"등록하기",exact:true}).click();
  await expect(panel).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(files).toEqual([]);
});

test("목록 재조회와 업로드 재시도 중 선택한 파일을 유지", async ({page}) => {
  const {panel,rows,files} = await setup(page,"calendar",[closed]);
  await panel.getByRole("button",{name:"자료 등록 필요 1건"}).click();
  await rows.getByLabel(closed.dotTitle+" 파일 선택",{exact:true}).setInputFiles(material);
  const path="**/rpc/portal_staff_pending_materials_v1";
  await page.route(path,route=>route.fulfill({status:403,json:{message:"forbidden"}}),{times:1});
  const save=rows.getByRole("button",{name:"등록하기",exact:true});
  await save.click();
  await expect(rows.getByRole("alert")).toContainText("자료 목록을 불러오지 못했습니다");
  await expect(rows).toContainText(material.name);
  expect(files).toHaveLength(0);
  await save.click();
  await expect.poll(()=>files.length).toBe(1);
  await expect(panel).toHaveCount(0);
});

test("알림은 완료 후 미등록, 기한 경과, 당일과 전날만 표시", async ({page},info) => {
  await page.setViewportSize({width:1149,height:909});
  const make = (key:string,title:string,dueOn:string|null):Gap => ({...later,dotKey:key,dotTitle:title,dueOn});
  const urgent = [closed, make("late","기한 지난 집행 증빙","2026-12-23"),
    make("due","당일 처리 내역",today),make("soon","내일 제출할 확인서","2026-12-25")];
  const quiet = [later,make("undated","마감 미정 자료",null)];
  const items = [...quiet,...urgent.slice().reverse()];
  const {panel,rows,reads,writes} = await setup(page,"notifications",items);
  await expect(rows).toHaveCount(urgent.length);
  const bell = page.getByRole("button",{name:/내 알림/});
  await expect(bell).toHaveAccessibleName(/자료 등록 필요 4건/);
  await expect(rows.locator(".mg-caption b")).toHaveText(["완료 후 미등록","마감 지남","오늘 마감","내일 마감"]);
  for (const item of urgent) await expect(rows.filter({hasText:item.dotTitle})).toBeVisible();
  for (const item of quiet) await expect(panel).not.toContainText(item.dotTitle);
  await page.screenshot({path:info.outputPath("notifications.png")});
  items.splice(quiet.length);
  const before = reads.length;
  await page.reload();
  await expect.poll(()=>reads.length).toBeGreaterThan(before);
  await expect(panel).toHaveCount(0);
  await expect(bell).not.toHaveAccessibleName(/자료 등록 필요/);
  expect(writes).toEqual([]);
});

function day(date:string, role:"monitor"|"delegate"|"owner", done=false):Gap {
  return {...closed, role, done, occurrenceOn:date, perDay:true, dueOn:date,
    planId:"12cda642-aa09-4539-941e-0000000000"+date.slice(-2),
    hint:"날짜별 참석 확인서", ownerName:"테스트 요청자", assigneeName:"테스트 담당자", canUpload:role!=="monitor"};
}
test("매일 협조 · 어제 자료를 제출해도 오늘 자료와 담당자가 남는다",async({page},info)=>{
  await page.setViewportSize({width:320,height:780});
  const prior=day("2026-12-23","delegate",true), current=day(today,"delegate");
  const {panel,rows,files,writes}=await setup(page,"today",[current,prior]);
  await panel.getByRole("button",{name:"자료 등록 필요 2건"}).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("테스트 요청자");
  await expect(rows.first()).toContainText("2026-12-23 회차");
  await rows.first().locator('input[type="file"]').setInputFiles(material);
  await expect(rows.first().locator(".mg-confirm")).toContainText("2026-12-23 회차");
  expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("daily.png")});
  await rows.first().getByRole("button",{name:"등록하기"}).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(today+" 회차");
  expect(writes).toMatchObject([{p_plan_id:prior.planId,p_dot_key:prior.dotKey}]);
  expect(files).toHaveLength(1);
  await page.reload();
  await page.getByRole("button",{name:"자료 등록 필요 1건"}).click();
  await expect(rows).toContainText(today+" 회차");
  await rows.locator('input[type="file"]').setInputFiles(material);
  await rows.getByRole("button",{name:"등록하기"}).click();
  await expect(panel).toHaveCount(0);
  expect(writes[1]).toMatchObject({p_plan_id:current.planId});
  expect(files).toHaveLength(2);
});

test("알림 · 요청자에게는 완료 후와 기한 경과만 안내하고 내일 일일 자료는 제외",async({page},info)=>{
  const {panel,rows,writes}=await setup(page,"notifications",[
    day("2026-12-21","monitor",true),day("2026-12-22","monitor"),day(today,"monitor"),
    day(today,"owner"),day("2026-12-25","delegate")]);
  await expect(page.getByRole("button",{name:/내 알림/})).toHaveAccessibleName(/자료 등록 필요 3건/);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(today+" 회차");
  await panel.getByRole("button",{name:"제출 대기 2",exact:true}).click();
  await expect(rows).toHaveCount(2);
  await expect(panel).not.toContainText(today+" 회차");
  await expect(rows.first()).toContainText("테스트 담당자님 등록 대기");
  await expect(panel.locator('input[type="file"]')).toHaveCount(0);
  await expect(panel.getByRole("link",{name:"협조 보기"})).toHaveCount(2);
  await page.screenshot({path:info.outputPath("monitor.png")});
  expect(writes).toHaveLength(0);
});

test("배정 변경 후 다른 사람의 자료를 대신 업로드하지 않는다",async({page})=>{
  const items=[day(today,"owner")];
  const {panel,rows,writes}=await setup(page,"calendar",items);
  await panel.getByRole("button",{name:"자료 등록 필요 1건"}).click();
  await rows.locator('input[type="file"]').setInputFiles(material);
  items[0]=day(today,"monitor");
  await rows.getByRole("button",{name:"등록하기"}).click();
  await expect(panel.getByRole("button",{name:"자료 제출 대기 1건"})).toBeVisible();
  await expect(rows).toContainText("테스트 담당자");
  await expect(rows.locator('input[type="file"]')).toHaveCount(0);
  expect(writes).toHaveLength(0);
});
