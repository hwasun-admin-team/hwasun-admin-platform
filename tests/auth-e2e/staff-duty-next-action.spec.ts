import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { activeTitle, earlierId, material, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

for (const width of [320,1149]) test("점 업무 진행 중 해당 단계의 공통 자료를 한 번에 열고 돌아온다 "+width,async({page},info)=>{
  await page.setViewportSize({width,height:909});
  const task=seedCase(false);
  task.dueOn=seoulToday();
  task.steps=[{...seedStep,key:"prepare",title:"준비",subtasks:[{key:"proof",title:"예산 대조",important:false,done:false}]},
    {...seedStep,key:"last",title:"결과 확인"}];
  const upload={...material,name:"합성_예산안과_세부과목별_집행계획을_함께_확인하는_자료.txt"};
  const file={caseId:earlierId,id:"98000000-0000-4000-8000-000000000096",stepKey:"prepare",kind:"material" as const,
    name:upload.name,mime:upload.mimeType,size:upload.buffer.length,sha256:createHash("sha256").update(upload.buffer).digest("hex"),
    uploadedAt:recordedAt,uploaderName:staffName};
  const {commands}=await scenario(page,"staff",[task],{files:[file],uploadFiles:[upload]});
  let visible=true;
  await page.route("**/rpc/portal_staff_workflow_stage_references_v1",route=>{
    expect(route.request().postDataJSON().p_command).toEqual({op:"list"});
    const rows=[{stepKey:"prepare",sourceTitle:"합성 원본",file},{stepKey:"last",sourceTitle:"합성 원본",file:{...file,name:"결과용.txt"}}];
    return route.fulfill({json:{items:visible?rows:[],canEdit:true}});
  });
  const drawer=await openCalendarRecord(page,activeTitle);
  const card=drawer.getByRole("group",{name:"다음 할 일"});
  const shortcut=card.getByRole("button",{name:/^단계 공통 자료 열기 · /});
  await expect(shortcut).toHaveCount(1);
  await expect(shortcut).toContainText(upload.name);
  await expect(card).not.toContainText("결과용");
  expect(await card.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("common-"+width+".png")});
  await shortcut.press("Enter");
  const preview=page.getByRole("dialog",{name:"받은 자료 미리보기"});
  await expect(preview.getByLabel("원본 내용")).toHaveValue(upload.buffer.toString());
  await expect(preview.getByLabel("원본 내용")).not.toBeEditable();
  await page.keyboard.press("Escape");
  await expect(shortcut).toBeFocused();
  await expect(card).toContainText("예산 대조");
  if(width===320) {
    visible=false;
    await page.route("**/rpc/portal_staff_workflow_file_list_v1",route=>route.fulfill({json:[]}));
    await shortcut.click();
    await expect(card).toContainText("원본 열람 권한");
    await expect(preview).toHaveCount(0);
    await expect(shortcut).toHaveCount(0);
  }
  expect(commands).toEqual([]);
});

for (const width of [320,1149]) test("calendar guides a person through DOTs and mandatory steps only at "+width, async ({page}, info) => {
  await page.setViewportSize({width,height:909});
  const task=seedCase(false);
  task.dueOn=seoulToday();
  task.steps=[
    {...seedStep,key:"pre", title:"선택 자료 준비", requirement:"optional"},
    {...seedStep,key:"first",title:"준비",subtasks:[
      {key:"a",title:"교육 신청 인원과 강의실 현황을 다시 확인하기",important:false,done:false,evidenceHint:"시설 점검표"},
      {key:"b",title:"강사에게 안내하기",important:false,done:false},
    ]},
    {...seedStep,key:"last",title:"결과 보고"},
  ];
  const {commands,cases}=await scenario(page,"staff",[task]);
  const drawer=await openCalendarRecord(page,activeTitle);
  const card=drawer.locator(".workflow-calendar-case .duty-next-action");
  const next=card.locator("button.duty-next-primary");
  await expect(card).toContainText("시설 점검표");
  await expect(drawer.locator(".duty-current-step button")).toContainText("준비");
  await expect(drawer.locator('[data-workflow-step="first"]')).toHaveAttribute("aria-current","step");
  await expect(next).toHaveText("점 업무 완료");
  expect(await card.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("guide-"+width+".png")});
  await next.press("Enter");
  await expect(card).toContainText("강사에게 안내하기");
  await expect(next).toBeFocused();
  expect(commands).toHaveLength(1);
  await next.click();
  await expect(next).toHaveText("이 단계 완료");
  await next.click();
  await expect(card).toContainText("결과 보고");
  await next.press("Enter");
  await expect(card).toContainText("선택·조건부 1단계");
  expect(cases.get(task.id)?.steps.map(step=>step.status)).toEqual(["pending","done","done"]);
  expect(commands).toHaveLength(4);
  await next.click();
  await expect(drawer.getByRole("button",{name:"완료 저장",exact:true})).toBeVisible();
  expect(commands).toHaveLength(4);
});

test("waiting stage guidance takes the user to the stage without completing anything", async({page})=>{
  const task=seedCase(false);
  task.dueOn=seoulToday();
  task.steps=[{...seedStep,status:"waiting",note:"자료 수신 후 검토",followUpOn:task.dueOn}];
  const {commands}=await scenario(page,"staff",[task]);
  const drawer=await openCalendarRecord(page,activeTitle);
  const card=drawer.locator(".workflow-calendar-case .duty-next-action");
  await expect(card).toContainText("자료 수신 후 검토");
  await card.getByRole("button",{name:"대기 내용 보기"}).click();
  await expect(drawer.locator("button.workflow-stage-toggle").first()).toBeFocused();
  expect(commands).toEqual([]);
});
