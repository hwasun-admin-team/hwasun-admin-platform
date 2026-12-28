import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const name="예산 계획 및 운영 관리";
const date=seoulToday();
const title="합성 영수증과 세금계산서 일치 여부 확인";
const longStage="예산집행을위한부서별세부내역과지출증빙대조".repeat(4);
const longDot="월별세금계산서와영수증누락여부를확인하고누락된증빙보완".repeat(4);
const unrelated="합성 강좌 출석부 정리";
const check=(picker: Locator, name: string)=>picker.getByRole("checkbox",{name,exact:true});
async function expandStage(picker: Locator, stage: string, firstDot: string) {
  await expect(check(picker,"단계 선택 · "+stage)).toBeVisible();
  if (!await check(picker,"점 업무 선택 · "+firstDot).isVisible()) {
    await picker.getByRole("button",{name:"단계 펼치기 · "+stage,exact:true}).press("Enter");
  }
  await expect(check(picker,"점 업무 선택 · "+firstDot)).toBeVisible();
}

async function openBare(page:Page, width:number, shared=false, multiple=false, previous=false) {
  await page.setViewportSize({width,height:909});
  const old=seedCase(true);
  old.title=name;
  old.dueOn="2025-10-16";
  old.steps=[{...seedStep,status:"done",note:"지난 기록",subtasks:[{key:"inspect",title,done:true,important:false,evidenceHint:"영수증"}]}];
  const files:StaffWorkflowFile[]=[];
  if (multiple) {
    old.steps=[
      {...seedStep,key:"prepare",title:"자료 수집",status:"done",subtasks:[
        {key:"collect",title:"증빙 요청",done:true,important:false},
      ]},
      {...seedStep,key:"inspect",title:longStage,status:"done",subtasks:[
        {key:"check",title:longDot,done:true,important:true,evidenceHint:"증빙"},
        {key:"match",title:"누락 확인",done:true,important:false},
        {key:"sign",title:"확인자 서명",done:true,important:false},
      ]},
      {...seedStep,key:"evidence",title:"결과",status:"done"},
    ];
    const file:StaffWorkflowFile={id:"98000000-0000-4000-8000-000000000601",caseId:old.id,stepKey:"inspect",
      dotKey:null,name:"단계별내역서.pdf",mime:"application/pdf",size:100,sha256:"f".repeat(64),
      kind:"material",uploadedAt:recordedAt,uploaderName:staffName};
    files.push(file,
      {...file,id:"98000000-0000-4000-8000-000000000602",dotKey:"check",name:"지출대상과목별검토사항".repeat(8)+".pdf"},
      {...file,id:"98000000-0000-4000-8000-000000000603",dotKey:"check",name:"제외할영수증.pdf"},
      {...file,id:"98000000-0000-4000-8000-000000000604",dotKey:"match",name:"미선택점업무.pdf"},
      {...file,id:"98000000-0000-4000-8000-000000000605",stepKey:"prepare",name:"미선택단계.pdf"});
  }
  const otherId="98000000-0000-4000-8000-000000000606";
  const other={...seedCase(true),id:otherId,dutyId:otherId,title:unrelated};
  const olderId="98000000-0000-4000-8000-000000000652";
  const earlier={...old,id:olderId,dutyId:olderId,dueOn:"2025-09-16",steps:[{...seedStep,title:"전월 단계"}]};
  const state=await scenario(page,"staff",previous ? [earlier,other,old] : [old,other],{files});
  const task:SharedDuty={id:activeId,title:name,dueOn:date,assignedAt:date+"T02:00:00Z",
    assignedByName:staffName,assignedByMe:true,assigneeId:ids.staff,assigneeName:staffName,
    visibility:shared?"team":"private",revision:5,completedAt:null,completedByName:null,
    structure:{section:"예산·회계",workType:null,checklist:[]},
    calendar:{...defaultSharedDutyCalendar,importance:width===320?"low":"high",bandScope:"personal"}};
  await page.route("**/rpc/portal_staff_duty_list_v1",route=>route.fulfill({json:{
    canManage:false,actorName:staffName,actorTeam:"교육팀",assignees:[],tasks:[task]}}));
  const plans:{selection:{omittedSteps:string[];materials:unknown[]}}[]=[];
  await page.route("**/rpc/portal_staff_calendar_reuse_v1",route=>{
    const body=route.request().postDataJSON();
    expect(body).toMatchObject({p_source_id:old.id,p_source_revision:1,p_duty_id:activeId,p_duty_revision:5,
      p_project_id:ids.project,p_expected_actor_id:ids.staff});
    expect(JSON.stringify(body)).not.toContain("지난 기록");
    state.cases.set(activeId,{...seedCase(false),...body.p_plan,id:activeId,dutyId:activeId,title:name,dueOn:date,
      steps:body.p_plan.steps.map((step:typeof seedStep)=>({...step,status:"pending",note:"",followUpOn:null}))});
    plans.push(body.p_plan);
    return route.fulfill({json:{id:activeId,revision:1}});
  });
  await page.route("**/rpc/portal_staff_calendar_origin_v1",route=>route.fulfill({json:{sourceId:old.id}}));
  await page.reload();
  const drawer=await openCalendarRecord(page,name);
  return {drawer,old,files,plans,writes:()=>plans.length,commands:state.commands};
}
test("진행 단계 미리보기와 빈 단계 되돌리기는 저장 전 원본을 변경하지 않는다",async({page})=>{
  const {drawer,commands}=await openBare(page,320);
  let reads=0;
  await page.route("**/rpc/portal_staff_workflow_procedure_list_v1",route=>++reads===1
    ? route.fulfill({status:503,json:{code:"unavailable"}}) : route.fulfill({json:{procedures:[]}}));
  const start=drawer.getByRole("button",{name:"진행 단계 연결",exact:true});
  await start.press("Enter");
  const preview=page.getByRole("dialog",{name:"진행 단계 미리보기"});
  await expect(preview.getByRole("button",{name:"단계 연결 저장"})).toBeDisabled();
  await preview.getByRole("button",{name:"절차 다시 조회"}).press("Enter");
  await expect(preview.getByRole("listitem")).toHaveText(["준비","진행","결과"]);
  expect(await preview.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await preview.getByRole("button",{name:"빈 단계 되돌리기"}).press("Enter");
  await expect(preview.getByRole("button",{name:"단계 연결 저장"})).toBeDisabled();
  await preview.getByRole("button",{name:"절차 다시 적용"}).press("Enter");
  await expect(preview.getByRole("button",{name:"단계 연결 저장"})).toBeEnabled();
  await preview.getByRole("button",{name:"취소"}).press("Enter");
  await expect(preview).toHaveCount(0);
  await start.press("Enter");
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  expect(commands).toEqual([]);
  const writes:unknown[]=[];
  await page.route("**/rpc/portal_staff_workflow_command_v1", route=>{
    const data=route.request().postDataJSON();
    writes.push(data.p_command);
    return route.fulfill({json:{id:activeId,revision:1}});
  });
  await start.press("Enter");
  await preview.getByRole("button",{name:"단계 연결 저장"}).press("Enter");
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({op:"attach",dutyId:activeId,category:"general"});
  await expect(preview).toHaveCount(0);
});

for(const width of [320,1149]) test("기존 개인 업무에서 같은 사이드바로 이전 단계와 자료를 적용한다 "+width,async({page},info)=>{
  const {drawer,old,plans,writes,commands}=await openBare(page,width);
  const tools=drawer.getByRole("button",{name:"업무 도구",exact:true});
  const reuse=drawer.getByRole("button",{name:"이전 업무 불러오기",exact:true});
  await expect(reuse).toHaveClass(/duty-next-primary/);
  await expect(drawer.getByRole("button",{name:"진행 단계 연결",exact:true})).toBeVisible();
  await expect(drawer.locator("details:visible")).toHaveCount(0);
  expect(await drawer.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("bare-"+width+".png")});
  await tools.press("Enter");
  await expect(drawer.getByRole("button",{name:"업무 원본 첨부",exact:true})).toBeVisible();
  await expect(drawer.getByRole("button",{name:"연결된 참고 자료",exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tools).toBeFocused();
  const finish=drawer.getByRole("button",{name:"단계 없이 완료"});
  await finish.click();
  await page.keyboard.press("Escape");
  await expect(finish).toBeFocused();
  expect(commands).toEqual([]);
  await reuse.press("Enter");
  const picker=drawer.getByRole("region",{name:"이전 업무 불러오기"});
  await expandStage(picker,seedStep.title,title);
  await expect(picker.getByRole("searchbox")).toHaveCount(0);
  await expect(picker.getByText(unrelated)).toBeHidden();
  await expect(check(picker,"점 업무 선택 · "+title)).toBeChecked();
  await picker.getByRole("button",{name:"점 업무 수정 · "+title,exact:true}).press("Enter");
  const dot=picker.getByLabel("점 업무명",{exact:true});
  await dot.fill("수정한 점 업무");
  const hint=picker.getByLabel("자료 안내",{exact:true});
  await hint.fill("추가로 확인할 영수증");
  await page.keyboard.press("Escape");
  await expect(drawer.getByRole("alertdialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dot).toHaveValue("수정한 점 업무");
  await expect(hint).toHaveValue("추가로 확인할 영수증");
  await page.screenshot({path:info.outputPath("pick-"+width+".png")});
  expect(await picker.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  expect(writes()).toBe(0);
  await picker.getByRole("button",{name:"이 업무에 적용"}).click();
  await expect(drawer.locator(".workflow-calendar-case .duty-next-action")).toContainText("수정한 점 업무");
  await expect(drawer.locator(".calendar-copy-history")).toContainText("과거 기록 보관함");
  await expect(tools).toBeVisible();
  expect(writes()).toBe(1);
  expect(plans[0]).toMatchObject({steps:[
    {key:seedStep.key,subtasks:[{key:"inspect",title:"수정한 점 업무",done:false,evidenceHint:"추가로 확인할 영수증"}]},
  ]});
  expect(commands).toEqual([]);
  expect(old.steps[0].subtasks?.[0].done).toBe(true);
});

for (const width of [320,1149]) test("단계 전체와 일부 점 업무를 구분하고 선택한 자료만 한 번 적용한다 "+width,async({page},info)=>{
  const {drawer,old,plans,commands,files}=await openBare(page,width,false,true);
  const reads:string[]=[];
  page.on("request", request=>{
    if (request.method()!=="POST" || !request.url().includes("/rpc/portal_staff_workflow_")) return;
    if (request.postDataJSON().p_case_id===old.id) reads.push(request.url().split("/").pop()!);
  });
  await drawer.getByRole("button",{name:"이전 업무 불러오기",exact:true}).press("Enter");
  const picker=drawer.getByRole("region",{name:"이전 업무 불러오기"});
  const apply=picker.getByRole("button",{name:"이 업무에 적용",exact:true});
  const all=check(picker,"전체 선택");
  const stage=check(picker,"단계 선택 · "+longStage);
  await expect(apply).toBeEnabled();
  await expect(all).toBeChecked();
  await expect(stage).toBeChecked();
  await expect(check(picker,"단계 선택 · 결과")).toBeChecked();
  await expect(check(picker,"단계 선택 · 자료 수집")).toBeChecked();
  await page.screenshot({path:info.outputPath("overview-"+width+".png")});
  await all.press("Space");
  await expect(apply).toBeDisabled();
  await expect(stage).not.toBeChecked();
  await stage.press("Space");
  await expandStage(picker,longStage,longDot);
  for (const dot of [longDot,"누락 확인","확인자 서명"]) await expect(check(picker,"점 업무 선택 · "+dot)).toBeChecked();
  await expect(check(picker,"자료 선택 · "+files[0].name)).toBeChecked();
  await expect(check(picker,"자료 선택 · "+files[1].name)).toBeChecked();
  await expect(check(picker,"자료 선택 · "+files[2].name)).toBeChecked();
  await check(picker,"점 업무 선택 · 누락 확인").press("Space");
  await expect(stage).toHaveJSProperty("indeterminate",true);
  await expect(all).toHaveJSProperty("indeterminate",true);
  await check(picker,"자료 선택 · "+files[2].name).press("Space");
  await expect(check(picker,"자료 선택 · "+files[2].name)).not.toBeChecked();
  await expect(apply).toBeEnabled();
  for (const element of [picker,drawer]) expect(await element.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("subset-"+width+".png")});
  await picker.getByRole("button",{name:"단계 수정 · "+longStage,exact:true}).press("Enter");
  const stageName=picker.getByLabel("단계명",{exact:true});
  await stageName.fill("");
  await expect(apply).toBeDisabled();
  await stageName.fill("수정한 지출 검토");
  await expect(apply).toBeEnabled();
  // Editing and selecting must not refetch the previous case or its materials.
  for (const rpc of ["get","flow","file_list","stage_references"]) {
    expect(reads.filter(item=>item==="portal_staff_workflow_"+rpc+"_v1"),rpc).toHaveLength(1);
  }
  expect(plans).toHaveLength(0);
  await apply.press("Enter");
  await expect(drawer.locator(".workflow-calendar-case .duty-next-action")).toContainText(longDot);
  expect(plans).toHaveLength(1);
  expect(plans[0]).toMatchObject({
    steps:[{key:"inspect",title:"수정한 지출 검토",subtasks:[
      {key:"check",title:longDot,done:false,important:true,evidenceHint:"증빙"},
      {key:"sign",title:"확인자 서명",done:false},
    ]}],
    selection:{omittedSteps:expect.arrayContaining(["prepare","evidence"]),materials:expect.arrayContaining([
      expect.objectContaining({stepKey:"inspect",dotKey:null,sourceCaseId:old.id,fileId:files[0].id}),
      expect.objectContaining({stepKey:"inspect",dotKey:"check",sourceCaseId:old.id,fileId:files[1].id}),
    ])},
  });
  expect(plans[0].selection.materials).toHaveLength(2);
  expect(plans[0].selection.omittedSteps).toHaveLength(2);
  for (const excluded of files.slice(2)) expect(JSON.stringify(plans[0])).not.toContain(excluded.id);
  expect(commands).toEqual([]);
  expect(old.steps[1].title).toBe(longStage);
  expect(old.steps[1].subtasks?.map(dot=>dot.done)).toEqual([true,true,true]);
});

test("자료를 확인할 수 없으면 적용을 보류하고 다시 조회해도 아직 저장하지 않는다",async({page})=>{
  const {drawer,plans,commands}=await openBare(page,1149);
  await page.route("**/rpc/portal_staff_workflow_file_list_v1",
    route=>route.fulfill({status:503,json:{message:"synthetic offline"}}),{times:1});
  await drawer.getByRole("button",{name:"이전 업무 불러오기",exact:true}).click();
  const picker=drawer.getByRole("region",{name:"이전 업무 불러오기"});
  const apply=picker.getByRole("button",{name:"이 업무에 적용",exact:true});
  const retry=picker.getByRole("button",{name:"다시 확인",exact:true});
  await expect(retry).toBeVisible();
  await expect(apply).toBeDisabled();
  await retry.click();
  await expect(apply).toBeEnabled();
  await picker.getByRole("button",{name:"돌아가기",exact:true}).click();
  await expect(drawer.getByRole("button",{name:"이전 업무 불러오기",exact:true})).toBeFocused();
  expect(plans).toEqual([]);
  expect(commands).toEqual([]);
});

test("점 업무의 TXT 수정본은 적용할 때만 올리고 업로드가 끊기면 단계 재등록 없이 이어서 저장한다",async({page})=>{
  const {drawer,old,plans,commands,files}=await openBare(page,1149);
  const originalText="지출 내역서\n2025-10-16";
  const editedText="이번 회차 지출 내역서\n2026-12-21";
  const editedName="합성 지출 내역 수정";
  const textMetadata=(text:string)=>({
    size:Buffer.byteLength(text),sha256:createHash("sha256").update(text).digest("hex"),
  });
  const original:StaffWorkflowFile={
    id:"98000000-0000-4000-8000-000000000651",caseId:old.id,stepKey:seedStep.key,dotKey:"inspect",
    name:"합성 지출 내역.txt",mime:"text/plain",kind:"material",uploadedAt:recordedAt,uploaderName:staffName,
    ...textMetadata(originalText),
  };
  files.push(original);
  const path=(file:StaffWorkflowFile)=>[ids.project,file.caseId,file.id].join("/");
  const scope={p_expected_actor_id:ids.staff,p_project_id:ids.project,p_case_id:activeId};
  const prepared:string[]=[];
  let target:StaffWorkflowFile|undefined;
  let downloads=0, uploads=0, commits=0;
  await page.route("**/rpc/portal_staff_workflow_dot_file_prepare_v1",route=>{
    const body=route.request().postDataJSON();
    expect(plans).toHaveLength(1);
    expect(body).toMatchObject({...scope,p_step_key:seedStep.key,p_dot_key:"inspect",p_kind:"material",
      p_name:editedName+".txt",p_mime:"text/plain",p_size:Buffer.byteLength(editedText),
      p_sha256:textMetadata(editedText).sha256});
    expect(body.p_file_id).not.toBe(original.id);
    prepared.push(body.p_file_id);
    target={...original,id:body.p_file_id,caseId:activeId,name:body.p_name,...textMetadata(editedText)};
    return route.fulfill({json:{path:path(target),file:null}});
  });
  await page.route("**/storage/v1/object/**hwasun-staff-workflow/**",async route=>{
    const req=route.request();
    const key=new URL(req.url()).pathname.split("/hwasun-staff-workflow/")[1];
    if(req.method()==="GET" && key===path(original)){
      downloads++;
      return route.fulfill({contentType:original.mime,body:Buffer.from(originalText)});
    }
    expect(target).toBeDefined();
    expect(key).toBe(path(target!));
    // A failed upload is checked against storage in case only its acknowledgement was lost.
    if(req.method()==="GET") return route.fulfill({status:404,json:{message:"No staged file"}});
    expect(req.method()).toBe("POST");
    const bytes=req.postDataBuffer()!;
    const type=req.headers()["content-type"];
    const data=type.includes("multipart")
      ? (await new Response(new Uint8Array(bytes),{headers:{"content-type":type}}).formData()).get("") : null;
    expect(data && typeof data!=="string" ? Buffer.from(await data.arrayBuffer()) : bytes).toEqual(Buffer.from(editedText));
    uploads++;
    if(uploads===1) return route.fulfill({status:400,json:{statusCode:400,message:"Synthetic interruption"}});
    return route.fulfill({json:{Id:target!.id,Key:key}});
  });
  await page.route("**/rpc/portal_staff_workflow_file_commit_v1",route=>{
    expect(uploads).toBe(2);
    expect(route.request().postDataJSON()).toMatchObject({...scope,p_file_id:target!.id});
    files.push(target!);
    commits++;
    return route.fulfill({json:target});
  });
  await drawer.getByRole("button",{name:"이전 업무 불러오기",exact:true}).click();
  const picker=drawer.getByRole("region",{name:"이전 업무 불러오기"});
  await expandStage(picker,seedStep.title,title);
  await expect(check(picker,"자료 선택 · "+original.name)).toBeChecked();
  expect(downloads).toBe(0);
  await picker.getByRole("button",{name:/사본 편집/}).click();
  const editor=page.getByRole("dialog",{name:"사본 편집",exact:true});
  const body=editor.getByRole("textbox",{name:"사본 내용"});
  await expect(body).toHaveValue(originalText);
  await editor.getByRole("textbox",{name:/사본 이름/}).fill(editedName);
  await body.fill(editedText);
  await editor.getByRole("button",{name:"수정본 사용",exact:true}).click();
  await expect(editor).toBeHidden();
  expect(downloads).toBe(1);
  expect(plans).toEqual([]);
  expect(prepared).toEqual([]);
  expect(uploads).toBe(0);
  await picker.getByRole("button",{name:"이 업무에 적용",exact:true}).click();
  const retry=drawer.getByRole("button",{name:"같은 요청 다시 보내기",exact:true});
  await expect(retry).toBeEnabled();
  await expect(drawer.getByRole("button",{name:"수정본 없이 마치기",exact:true})).toBeVisible();
  expect(plans).toHaveLength(1);
  expect(plans[0]).toMatchObject({steps:[{key:seedStep.key,subtasks:[{key:"inspect",done:false}]}],selection:{materials:[]}});
  expect(JSON.stringify(plans[0])).not.toContain(editedText);
  expect(uploads).toBe(1);
  expect(commits).toBe(0);
  await retry.click();
  await expect.poll(()=>commits).toBe(1);
  await expect(retry).toBeHidden();
  await expect(drawer.locator(".workflow-calendar-case .duty-next-action")).toContainText(title);
  expect(plans).toHaveLength(1);
  expect(commands).toEqual([]);
  expect(new Set(prepared).size).toBe(1);
  expect(files).toEqual([original,target]);
  expect(files[0]).toMatchObject({caseId:old.id,name:"합성 지출 내역.txt",...textMetadata(originalText)});
});

test("동일한 제목의 최신 회차를 표시하고 재공유가 제한된 자료는 원본만 연결한다",async({page})=>{
  const {drawer,old,files,writes}=await openBare(page,320,false,false,true);
  files.push({id:"98000000-0000-4000-8000-000000000608",caseId:old.id,stepKey:seedStep.key,
    dotKey:"inspect",name:"제한된 자료.pdf",mime:"application/pdf",size:100,sha256:"f".repeat(64),
    kind:"material",uploadedAt:recordedAt,uploaderName:staffName,canShareOriginal:false,
    originalCaseId:"98000000-0000-4000-8000-000000000609",originalFileId:"98000000-0000-4000-8000-000000000610"});
  await drawer.getByRole("button",{name:"이전 업무 불러오기",exact:true}).click();
  const picker=drawer.getByRole("region",{name:"이전 업무 불러오기"});
  await expect(picker).toContainText("2025-10-16");
  await expandStage(picker,seedStep.title,title);
  await expect(picker.getByText("원본 연결만 가능")).toBeVisible();
  await expect(check(picker,"자료 선택 · 제한된 자료.pdf")).toBeChecked();
  await expect(picker.getByRole("button",{name:"사본 편집"})).toHaveCount(0);
  await picker.getByRole("button",{name:"이전 회차 선택"}).click();
  await expect(picker).not.toContainText(unrelated);
  await picker.getByRole("button",{name:/2025-09-16/}).click();
  await expect(check(picker,"단계 선택 · 전월 단계")).toBeChecked();
  expect(writes()).toBe(0);
});

test("공유한 업무에는 이전 비공개 자료를 붙이는 버튼이 없다",async({page})=>{
  const {drawer,writes}=await openBare(page,1149,true);
  await expect(drawer.getByRole("button",{name:"진행 단계 연결",exact:true})).toBeVisible();
  await expect(drawer.getByRole("button",{name:"이전 업무 불러오기"})).toHaveCount(0);
  expect(writes()).toBe(0);
});
