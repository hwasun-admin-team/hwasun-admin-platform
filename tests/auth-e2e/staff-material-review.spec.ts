import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { dotAssignmentHref } from "../../src/workflow-dot-assignment-events";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const previous = "2026-12-23", today = "2026-12-24";
const planId = "12cda642-aa09-4539-941e-000000000023";
const firstId = "22cda642-aa09-4539-941e-000000000023";
const dot = { key:"attendance", title:"겨울방학 프로그램 출석부 확인", done:true, important:false,
  evidenceHint:"[자료 등록 필요][날짜별] 서명이 있는 출석부" };
const reason = "23일 출석부의 두 번째 장에 서명이 보이지 않습니다. 서명이 잘 보이도록 다시 올려 주세요.";
const original = { name:"출석부-23일.txt", mimeType:"text/plain", buffer:Buffer.from("Demo attendance: page one") };
const corrected = { ...original, name:"출석부-23일-서명추가.txt", buffer:Buffer.from("Demo attendance: both pages signed") };
const current = { ...original, name:"출석부-24일.txt", buffer:Buffer.from("Demo attendance: next day") };
function record(id:string, source:typeof original):StaffWorkflowFile {
  return { id, caseId:activeId, kind:"material", stepKey:seedStep.key, dotKey:dot.key, name:source.name,
    mime:source.mimeType, size:source.buffer.length, sha256:createHash("sha256").update(source.buffer).digest("hex"),
    uploadedAt:"2026-12-23T05:20:00Z", uploaderName:staffName };
}

type Status = "review" | "correction" | "approved";
type DeadlineClock = {
  now:string; phase:"initial"|"due"|"soon"|"overdue"|"late"; reminder:string|null;
  returnDates:string[]; due?:string;
};
function deadlineClock():DeadlineClock {
  return {now:today+"T02:10:00Z",phase:"due",reminder:null,
    // The 25th is a holiday followed by a weekend. These are the server's available dates.
    returnDates:["2026-12-28","2026-12-29","2026-12-30","2026-12-31","2027-01-04"]};
}
// A second, already approved occurrence of the same dot must never acquire the reason or a new alert.
function collaboration(clock?:DeadlineClock) {
  const files = [record(firstId,original),record("22cda642-aa09-4539-941e-000000000024",current)];
  const decisions: {p_file_id:string;p_decision:string;p_reason:string;p_due_on?:string}[] = [];
  const prepares: {p_plan_id:string;p_file_id:string}[] = [];
  let decision:Status = "review", note = "";
  async function enter(page:Page, actor:"operator"|"staff", surface:"notifications"|"today"|"calendar"|"drawer"|"restricted") {
    await page.clock.setFixedTime(new Date(clock?.now??today+"T02:10:00Z"));
    const monitor = actor==="operator";
    const work = {...seedCase(true), id:activeId, dutyId:activeId, title:"겨울방학 프로그램 운영",
      assigneeId:ids.operator, assigneeName:managerName, year:2026,
      steps:[{...seedStep,status:"done" as const,subtasks:[{...dot}]}]};
    const common = { caseId:activeId, caseTitle:work.title, stepKey:seedStep.key, stepTitle:seedStep.title,
      dotKey:dot.key, dotTitle:dot.title, perDay:true, done:true, hint:"서명이 있는 출석부",
      role:monitor?"monitor":"delegate", ownerName:managerName, assigneeName:staffName };
    function item(file:StaffWorkflowFile, date:string, status:Status, message:string) {
      const id=date===previous?planId:"12cda642-aa09-4539-941e-000000000024";
      const correction=status==="correction";
      const timing=clock && status!=="approved" ? {
        deadlineOn:correction ? clock.due??clock.returnDates[1] : file.id===firstId ? today : clock.returnDates[0],
        followUp:clock.phase,escalated:correction && monitor && clock.phase==="late",remindAt:clock.reminder
      } : {};
      return {...common, ...timing, planId:id, filePlanId:id,
        occurrenceOn:date, dueOn:date, fileName:file.name, fileId:file.id, status, reason:message,
        submittedAt:date===today?"2026-12-24T00:40:00Z":file.id===firstId?file.uploadedAt:"2026-12-24T01:25:00Z",
        reviewedAt:status==="review"?null:status==="correction"?"2026-12-24T01:00:00Z":"2026-12-24T01:30:00Z",
        reviewerName:status==="review"&&!message?"":managerName, canReview:monitor&&status==="review",
        canUpload:!monitor&&status==="correction" };
    }
    const identity = {p_expected_actor_id:ids[actor],p_project_id:ids.project};
    // Page routes override the shared synthetic account, calendar and upload handlers.
    await page.route("**/rpc/portal_staff_pending_materials_v1",route=>{
      expect(route.request().postDataJSON()).toMatchObject(identity);
      const latest=files.length===2 ? files[0] : files[files.length-1];
      const status=decision==="correction" && latest.id!==firstId ? "review" : decision;
      return route.fulfill({json:{
        ...(clock && {returnDates:clock.returnDates,serverAt:clock.now}),
        items:[],reviews:[item(latest,previous,status,note),item(files[1],today,"approved","")]
      }});
    });
    await page.route("**/rpc/portal_staff_material_review_v{1,2}",route=>{
      const command=route.request().postDataJSON();
      expect(monitor).toBe(true);
      expect(command).toMatchObject({...identity,p_plan_id:planId});
      const latest=files.length===2 ? files[0] : files[files.length-1];
      if (command.p_file_id!==latest.id)
        return route.fulfill({status:409,json:{code:"40001",message:"staff_material_review_changed"}});
      decisions.push(command);
      if(command.p_decision==="return"){
        if(clock) {
          expect(route.request().url()).toMatch(/portal_staff_material_review_v2$/);
          expect(clock.returnDates).toContain(command.p_due_on);
          clock.due=command.p_due_on;
          clock.phase="initial"; clock.reminder=null;
        }
        decision="correction";
        note=command.p_reason;
      } else decision="approved";
      return route.fulfill({json:{ok:true}});
    });
    page.on("request",req=>{
      if (req.url().endsWith("/rpc/portal_staff_workflow_dot_plan_file_prepare_v1"))
        prepares.push(req.postDataJSON());
    });
    const state = await scenario(page,actor,[work],{
      browserContext:page.context(),files,uploadFiles:[original,corrected,current],
      dotPlanRpc:async (route,rpc)=>{
        expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
        const body=route.request().postDataJSON();
        if(body.p_mode!=="one") return route.fulfill({json:{rows:[]}});
        expect(body.p_plan_id).toBe(planId);
        const plan={ ...common,id:planId,dutyId:activeId,occurrenceOn:previous,startOn:previous,dueOn:previous,
          requesterId:ids.operator,requesterName:managerName,assigneeId:ids.staff,
          note:"서명이 있는 출석부를 제출해 주세요.",response:"",done:true,completedAt:"2026-12-23T06:00:00Z",
          requestedBy:{id:ids.operator,name:managerName},materialRule:{byOwner:false,perDay:true},
          revision:3,canManage:monitor,canWork:true,
          metadata:emptyDutyMetadata,files:files.filter(file=>file!==files[1]),sharedFiles:[] };
        return route.fulfill({json:{rows:[plan]}});
      },
    });
    if (surface==="notifications") await page.goto("/?view=notifications");
    if (surface==="today") await page.goto("/?view=common-staff-duties&dutyWindow=today");
    if (surface==="drawer") await page.goto("/"+dotAssignmentHref(planId));
    const panel=page.locator(".material-gaps[data-surface]");
    const toggle=panel.locator(".mg-toggle");
    if (surface==="calendar"||surface==="today") await toggle.press("Enter");
    const row=panel.locator(".mg-row").filter({hasText:previous});
    return {state,panel,toggle,row};
  }
  return {files,decisions,prepares,enter,requestCorrection(){decision="correction";note=reason;}};
}
function button(row:Locator,name:string) {
  return row.getByRole("button",{name,exact:true});
}
async function checkWidth(panel:Locator) {
  await expect(panel).toBeVisible();
  expect(await panel.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
}

test("보완 요청부터 재등록·검토까지 양쪽 알림과 날짜를 구분하고 업무 완료 기록을 보존한다",async({browser,page,baseURL},info)=>{
  test.slow();
  const flow=collaboration();
  await page.setViewportSize({width:1149,height:909});
  const requester=await flow.enter(page,"operator","notifications");
  const {panel,row}=requester;
  const bell=page.getByRole("button",{name:/내 알림/});
  await expect(bell).toHaveAccessibleName(/자료 검토 필요 1건/);
  await expect(row).toContainText("검토 대기");
  await expect(row).toContainText("업무 완료");
  await expect(row).toContainText(original.name);
  await expect(panel).not.toContainText(current.name);
  await expect(panel.locator('input[type="file"]')).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent("download"),button(row,"파일 받기").press("Enter")]);
  expect(download.suggestedFilename()).toBe(original.name);
  expect(await download.failure()).toBeNull();
  await button(row,"보완 요청").press("Enter");
  const input=row.getByRole("textbox",{name:"보완 사유"});
  const send=button(row,"재등록 요청 보내기");
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(button(row,"보완 요청")).toBeFocused();
  await button(row,"보완 요청").press("Enter");
  await input.fill("   ");
  await expect(send).toBeDisabled();
  await input.fill(reason+"  ");
  await expect(send).toBeEnabled();
  await checkWidth(panel);
  await page.screenshot({path:info.outputPath("request.png")});
  await page.route("**/rpc/portal_staff_material_review_v1",route=>route.fulfill({status:503,json:{message:"temporary"}}),{times:1});
  await send.press("Enter");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(input).toHaveValue(reason+"  ");
  expect(flow.decisions).toHaveLength(0);
  await send.press("Enter");
  await expect.poll(()=>flow.decisions.length).toBe(1);
  expect(flow.decisions[0]).toMatchObject({p_file_id:firstId,p_decision:"return",p_reason:reason});
  await expect(bell).not.toHaveAccessibleName(/자료 (검토|보완) 필요/);
  await expect(requester.toggle).toContainText("검토 기록");
  await expect(requester.toggle).toHaveAttribute("aria-expanded","false");

  await requester.toggle.press("Enter");
  await expect(row).toContainText("재등록 대기");
  await expect(row).toContainText(reason);
  await expect(button(row,"검토 완료")).toHaveCount(0);

  const context=await browser.newContext({baseURL,viewport:{width:320,height:800},serviceWorkers:"block"});
  try {
    const phone=await context.newPage();
    const worker=await flow.enter(phone,"staff","today");
    await expect(worker.row).toContainText("보완 요청");
    await expect(worker.row).toContainText(reason);
    await expect(worker.row).toContainText("업무 완료");
    await expect(button(worker.row,"검토 완료")).toHaveCount(0);
    await checkWidth(worker.panel);
    await phone.screenshot({path:info.outputPath("correction-320.png")});
    const [picker]=await Promise.all([phone.waitForEvent("filechooser"),button(worker.row,"자료 재등록").press("Enter")]);
    await picker.setFiles(corrected);
    await expect(worker.row).toContainText(corrected.name);
    await checkWidth(worker.panel);
    expect(flow.prepares).toHaveLength(0);
    await button(worker.row,"재등록하기").press("Enter");
    await expect.poll(()=>flow.files.length).toBe(3);
    expect(flow.prepares).toMatchObject([{p_plan_id:planId,p_file_id:flow.files[2].id,p_expected_actor_id:ids.staff}]);
    expect(flow.files.map(file=>file.name)).toEqual([original.name,current.name,corrected.name]);
    await expect(worker.toggle).toContainText("검토 기록");
    await expect(worker.toggle).toHaveAttribute("aria-expanded","false");
    await worker.toggle.press("Enter");
    await expect(worker.row).toContainText("재검토 대기");
    await expect(worker.row).toContainText("업무 완료");

    await page.reload();
    await expect(bell).toHaveAccessibleName(/자료 검토 필요 1건/);
    await expect(row).toContainText("재검토 대기");
    await expect(row).toContainText(corrected.name);
    await expect(row.getByText("이전 보완 사유",{exact:true})).toBeVisible();
    await expect(row.getByText(reason,{exact:true})).toBeVisible();
    await expect(panel).not.toContainText(current.name);
    await button(row,"검토 완료").press("Enter");
    expect(flow.decisions).toHaveLength(1);
    await page.screenshot({path:info.outputPath("recheck.png")});
    await button(row,"완료 확정").press("Enter");
    await expect.poll(()=>flow.decisions.length).toBe(2);
    expect(flow.decisions[1]).toMatchObject({p_file_id:flow.files[2].id,p_decision:"approve",p_reason:""});
    await expect(bell).not.toHaveAccessibleName(/자료 (검토|보완) 필요/);
    await expect(requester.toggle).toContainText("검토 기록");
    await expect(requester.toggle).toHaveAttribute("aria-expanded","false");

    await phone.reload();
    await worker.toggle.press("Enter");
    await expect(worker.row).toContainText("검토 완료");
    await expect(worker.row).toContainText(corrected.name);
    const other=worker.panel.locator(".mg-row").filter({hasText:today});
    await expect(other).toContainText(current.name);
    await expect(other).not.toContainText(reason);
    await expect(worker.panel.locator('input[type="file"]')).toHaveCount(0);
    await checkWidth(worker.panel);
    await phone.screenshot({path:info.outputPath("record-320.png")});
    for (const session of [worker,requester]) {
      expect(session.state.commands).toEqual([]);
      expect(session.state.cases.get(activeId)).toMatchObject({status:"closed",steps:[{status:"done",subtasks:[{done:true}]}]});
    }
  } finally { await context.close(); }
});

test("검토 확정 직전에 바뀐 제출물에는 앞선 판단을 적용하지 않는다",async({page})=>{
  const flow=collaboration();
  const {row,state}=await flow.enter(page,"operator","calendar");
  await expect(row).toContainText(original.name);
  await button(row,"검토 완료").press("Enter");
  const confirm=button(row,"완료 확정");
  await expect(confirm).toBeVisible();
  flow.files.push(record("22cda642-aa09-4539-941e-000000000025",corrected));
  await confirm.press("Enter");
  await expect(row).toContainText(corrected.name);
  await expect(row).toContainText("검토 대기");
  await expect(confirm).toHaveCount(0);
  expect(flow.decisions).toEqual([]);
  expect(state.commands).toEqual([]);
});

test("보완 알림에서 다른 창의 재등록을 감지하고 중복 업로드를 막는다",async({page})=>{
  const flow=collaboration();
  flow.requestCorrection();
  const {state}=await flow.enter(page,"staff","restricted");
  const bell=page.locator(".workflow-scope-notification");
  await expect(bell).toHaveAccessibleName(/자료 보완 필요 1건/);
  await bell.press("Enter");
  const dialog=page.getByRole("dialog",{name:"업무 요청과 결과"});
  const panel=dialog.locator('.material-gaps[data-surface="alerts"]');
  const row=panel.locator(".mg-row").filter({hasText:previous});
  const toggle=panel.locator(".mg-toggle");
  await expect(row).toContainText(reason);
  await row.locator('input[type="file"]').setInputFiles(corrected);
  const save=button(row,"재등록하기");
  await expect(save).toBeEnabled();
  flow.files.push(record("22cda642-aa09-4539-941e-000000000025",corrected));
  await save.click();
  await expect(toggle).toContainText("검토 기록");
  await expect(bell).toHaveCount(0);
  await expect(save).not.toBeVisible();
  expect(flow.prepares).toEqual([]);
  expect(flow.decisions).toEqual([]);
  expect(state.commands).toEqual([]);
});

test("보낸 협조 상세에서 해당 회차의 검토만 마치고 완료 시각을 유지한다",async({page},info)=>{
  await page.setViewportSize({width:1149,height:909});
  const flow=collaboration();
  const {state}=await flow.enter(page,"operator","drawer");
  const dialog=page.getByRole("dialog",{name:"점 업무 상세",exact:true});
  const review=dialog.getByRole("region",{name:"자료 검토",exact:true});
  const completion=dialog.locator('.workflow-dot-facts time[datetime="2026-12-23T06:00:00Z"]');
  await expect(completion).toBeVisible();
  await expect(review).toContainText(previous);
  await expect(review).toContainText(original.name);
  await expect(review).not.toContainText(current.name);
  await expect(review).toContainText("업무 완료");
  await expect(button(review,"보완 요청")).toBeEnabled();
  await button(review,"검토 완료").press("Enter");
  await checkWidth(review);
  await dialog.screenshot({path:info.outputPath("detail.png")});
  await button(review,"완료 확정").press("Enter");
  await expect(review).toContainText("검토 완료");
  await expect(button(review,"보완 요청")).toHaveCount(0);
  await expect(completion).toBeVisible();
  expect(flow.decisions).toMatchObject([{p_file_id:firstId,p_decision:"approve",p_reason:""}]);
  expect(state.commands).toEqual([]);
});

for (const custom of [false,true]) {
  test("업무 마감 후 새 재등록 기한을 지정하고 처리 상태를 보존한다 · "+(custom?"직접 선택":"두 번째 근무일"),async({page},info)=>{
    const clock=deadlineClock();
    const flow=collaboration(clock);
    await page.setViewportSize(custom?{width:1149,height:909}:{width:320,height:850});
    const {state,panel,row,toggle}=await flow.enter(page,"operator","notifications");
    await expect(row).toContainText("업무 완료");
    await expect(row).toContainText("업무 마감 "+previous);
    const deadline=row.locator(".mg-deadline");
    await expect(deadline).toContainText("검토 기한");
    await expect(deadline).toContainText(today+" 17:00");
    await expect(deadline).toHaveAttribute("data-phase","due");
    await button(row,"보완 요청").press("Enter");
    const dates=row.getByRole("combobox",{name:"재등록 기한"});
    const text=row.getByRole("textbox",{name:"보완 사유"});
    const send=button(row,"재등록 요청 보내기");
    await expect(dates).toHaveValue(clock.returnDates[1]);
    expect(await dates.locator("option").evaluateAll(options=>options.map(option=>(option as HTMLOptionElement).value)))
      .toEqual(clock.returnDates);
    const chosen=clock.returnDates[custom?4:1];
    if(custom)await dates.selectOption(chosen);
    await text.fill(reason);
    await checkWidth(panel);
    await page.screenshot({path:info.outputPath(custom?"deadline-custom.png":"deadline-default-320.png")});
    if(custom){
      await page.route("**/rpc/portal_staff_material_review_v2",route=>route.fulfill({status:503,json:{message:"temporary"}}),{times:1});
      await send.press("Enter");
      await expect(row.getByRole("alert")).toBeVisible();
      await expect(text).toHaveValue(reason);
      await expect(dates).toHaveValue(chosen);
      expect(flow.decisions).toHaveLength(0);
      // The office can close a date while the draft is open. Keep the reason and never silently choose a new date.
      const unavailable=clock.returnDates[0];
      await dates.selectOption(unavailable);
      await page.route("**/rpc/portal_staff_material_review_v2",route=>{
        expect(route.request().postDataJSON().p_due_on).toBe(unavailable);
        clock.returnDates=clock.returnDates.filter(date=>date!==unavailable);
        return route.fulfill({status:400,json:{code:"22023",message:"staff_material_deadline_invalid"}});
      },{times:1});
      await send.press("Enter");
      await expect(dates).toHaveAttribute("aria-invalid","true");
      await expect(dates).toHaveValue(unavailable);
      await expect(row).toContainText("기한을 다시 선택해 주세요.");
      await expect(text).toHaveValue(reason);
      await expect(send).toBeDisabled();
      await dates.selectOption(chosen);
      await expect(send).toBeEnabled();
      expect(flow.decisions).toHaveLength(0);
    }
    await send.press("Enter");
    await expect(toggle).toContainText("검토 기록");
    expect(flow.decisions).toEqual([expect.objectContaining({p_file_id:firstId,p_decision:"return",p_reason:reason,p_due_on:chosen})]);
    await toggle.press("Enter");
    await expect(row).toContainText("재등록 대기");
    await expect(deadline).toContainText("재등록 기한");
    await expect(deadline).toContainText(chosen+" 17:00");
    await expect(row).toContainText("업무 마감 "+previous);
    await expect(row).toContainText("업무 완료");
    await checkWidth(panel);
    expect(state.commands).toEqual([]);
  });
}

test("검토 기한 알림을 닫으면 같은 시각에 반복하지 않고 다음 시각에 다시 알린다",async({page},info)=>{
  test.slow();
  const clock=deadlineClock();
  const flow=collaboration(clock);
  await page.setViewportSize({width:1149,height:909});
  const {state,toggle}=await flow.enter(page,"operator","calendar");
  // Enable the timed slot after the account fixture has navigated to the calendar.
  clock.reminder=today+"T00:00:00Z";
  await page.reload();
  const popup=page.locator('[aria-label="자료 기한 알림"]');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText("검토");
  await button(popup,"닫기").press("Enter");
  await expect(popup).not.toBeVisible();
  await page.reload();
  await expect(toggle).toContainText("자료 검토 필요");
  await expect(popup).not.toBeVisible();
  const preference=page.locator("[data-stage-help-popup-preference]");
  await page.goto("/?view=notifications");
  await expect(preference).toHaveAttribute("aria-checked","true");
  await preference.press("Enter");
  await expect(preference).toHaveAttribute("aria-checked","false");
  clock.phase="soon";clock.reminder=today+"T06:00:00Z";clock.now=today+"T06:01:00Z";
  // Keep the synthetic auth session live while serverAt and remindAt move ahead.
  await page.goto("/?view=common-staff-duties");
  await expect(toggle).toContainText("자료 검토 필요");
  await expect(popup).not.toBeVisible();
  await page.goto("/?view=notifications");
  await preference.press("Enter");
  await expect(preference).toHaveAttribute("aria-checked","true");
  await page.goto("/?view=common-staff-duties");
  await expect(popup).toBeVisible();
  await page.screenshot({path:info.outputPath("deadline-popup.png")});
  await button(popup,"확인하기").press("Enter");
  const dialog=page.getByRole("dialog",{name:"업무 요청과 결과"});
  const active=dialog.locator(".mg-row").filter({hasText:previous});
  const deadline=active.locator(".mg-deadline");
  await expect(deadline).toHaveAttribute("data-phase","soon");
  await expect(deadline).toContainText("마감 임박");
  await expect(active).not.toContainText(current.name);
  await button(active,"검토 완료").press("Enter");
  await button(active,"완료 확정").press("Enter");
  await expect.poll(()=>flow.decisions.length).toBe(1);
  await page.reload();
  await expect(toggle).toContainText("검토 기록");
  await expect(page.getByRole("button",{name:/내 알림/})).not.toHaveAccessibleName(/자료 검토 필요/);
  await expect(popup).not.toBeVisible();
  expect(state.commands).toEqual([]);
});

test("재등록 지연은 다음 근무일 요청자에게 알리고 담당자만 파일을 보완한다",async({browser,page,baseURL},info)=>{
  test.slow();
  const clock=deadlineClock();
  clock.phase="overdue";clock.now="2026-12-29T09:10:00Z";clock.due="2026-12-29";
  clock.returnDates=["2026-12-30","2026-12-31","2027-01-04","2027-01-05"];
  const flow=collaboration(clock);
  flow.requestCorrection();
  await page.setViewportSize({width:1149,height:909});
  const {state,panel,row,toggle}=await flow.enter(page,"operator","notifications");
  await expect(toggle).toContainText("검토 기록");
  const bell=page.getByRole("button",{name:/내 알림/});
  await expect(bell).not.toHaveAccessibleName(/재등록 지연/);
  clock.phase="late";clock.now="2026-12-30T00:10:00Z";clock.reminder="2026-12-30T00:00:00Z";
  clock.returnDates=clock.returnDates.slice(1);
  // Keep the synthetic auth session live while serverAt and remindAt move ahead.
  await page.reload();
  await expect(toggle).toContainText("재등록 지연");
  await expect(bell).toHaveAccessibleName(/재등록 지연 안내 1건/);
  await page.setViewportSize({width:320,height:850});
  await expect(row).toHaveAttribute("data-escalated","true");
  await expect(row).toContainText("재등록 지연");
  await expect(row).toContainText(reason);
  await expect(row.locator(".mg-deadline")).toContainText("2026-12-29 17:00");
  await expect(row.locator(".mg-deadline")).toHaveAttribute("data-phase","late");
  await expect(row).toContainText("업무 완료");
  await expect(row.locator('input[type="file"]')).toHaveCount(0);
  await expect(button(row,"검토 완료")).toHaveCount(0);
  await expect(button(row,"보완 요청")).toHaveCount(0);
  await checkWidth(panel);
  await page.screenshot({path:info.outputPath("deadline-monitor-320.png")});
  await page.setViewportSize({width:1149,height:909});
  const context=await browser.newContext({baseURL,viewport:{width:320,height:850},serviceWorkers:"block"});
  try{
    const phone=await context.newPage();
    clock.reminder=null;
    const worker=await flow.enter(phone,"staff","today");
    await expect(worker.row.locator(".mg-deadline")).toContainText("기한 경과");
    await expect(worker.row).toContainText(reason);
    await expect(button(worker.row,"자료 재등록")).toBeEnabled();
    await checkWidth(worker.panel);
    await phone.screenshot({path:info.outputPath("deadline-worker-320.png")});
    await worker.row.locator('input[type="file"]').setInputFiles(corrected);
    clock.phase="initial";
    await button(worker.row,"재등록하기").press("Enter");
    await expect.poll(()=>flow.files.length).toBe(3);
    await page.reload();
    await expect(row).toContainText("재검토 대기");
    await expect(row.locator(".mg-deadline")).toContainText("2026-12-31 17:00");
    await expect(panel).not.toContainText("재등록 지연");
    await expect(bell).not.toHaveAccessibleName(/재등록 지연/);
    await expect(row).toContainText("업무 완료");
    await expect(bell).toHaveAccessibleName(/자료 검토 필요 1건/);
    expect(state.commands).toEqual([]);
    expect(worker.state.commands).toEqual([]);
    expect(flow.decisions).toEqual([]);
  }finally{await context.close();}
});
