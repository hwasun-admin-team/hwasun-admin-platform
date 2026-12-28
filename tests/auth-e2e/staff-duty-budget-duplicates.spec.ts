import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import type { WorkflowCreate } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const title="예산 계획 및 운영 관리", section="예산·회계";
const month=seoulToday().slice(0,8), target=month+"25";
const key=(n:number)=>"98000000-0000-4000-8000-0000000009"+n;
for (const width of [1149,320,768]) test("최근 빈 사본·분장표와 구분해 단계가 있는 예산 원본으로 복사 "+width, async ({page},info)=>{
  const multiple=width===768;
  await page.setViewportSize({width,height:909});
  const work={...seedCase(false),title,section,dueOn:month+"02",category:"general" as const,basisVersion:"general-v1",
    steps:["prepare","run","evidence","custom"].map((key,i)=>({...seedStep,key,title:["준비","진행","결과","추가 확인"][i],
      status:i<2?"done" as const:"pending" as const,requirement:i===3?"optional" as const:"required" as const,
      ...(i===0?{subtasks:[{key:"proof",title:"합성 집행표 대조",evidenceHint:"합성 예산서",important:false,done:true}]}:{}),
      note:i===3?"지난 기록":""
    }))};
  const original:SharedDuty={id:activeId,title,dueOn:work.dueOn,assigneeId:ids.staff,assigneeName:staffName,
    assignedAt:month+"02T02:00:00Z",assignedByName:staffName,assignedByMe:true,visibility:"private",revision:2,
    structure:{section,workType:null,checklist:[]},completedAt:null,completedByName:null,
    calendar:{startOn:null,recurring:false,importance:"normal",color:null}};
  const bare={...original,calendar:{...original.calendar!,importance:"high" as const}};
  const tasks:SharedDuty[]=[original,
    {...bare,id:key(91),dueOn:month+"07",assignedAt:month+"04T02:00:00Z"},
    {...bare,id:key(92),dueOn:month+"28",assignedAt:month+"03T02:00:00Z",boardSource:{taskId:key(71),itemId:null}},
    {...bare,id:key(93),dueOn:null,assignedAt:month+"01T02:00:00Z"}];
  const second={...work,id:key(69),dutyId:key(69),dueOn:month+"01"};
  if (multiple) tasks.push({...original,id:second.id,dueOn:second.dueOn});
  const state=await scenario(page,"staff",multiple?[work,second]:[work],{calendarOverrides:new Map([[activeId,original]]),files:[{id:key(76),caseId:activeId,stepKey:"prepare",kind:"material",name:"합성 단계 공통 자료.txt",size:10,sha256:"a".repeat(64),mime:"text/plain",uploaderName:staffName,uploadedAt:month+"02T01:00:00Z"}]});
  await page.route("**/rpc/portal_staff_duty_list_v1", route=>route.fulfill({json:{canManage:false,actorName:staffName,actorTeam:"교육팀",assignees:[],tasks}}));
  const writes:WorkflowCreate[]=[];
  await page.route("**/rpc/portal_staff_calendar_copy_v1", route=>{
    const body=route.request().postDataJSON();
    expect(body.p_source_id).toBe(activeId);
    writes.push(body.p_command);
    return route.fulfill({json:{id:key(94),revision:1}});
  });
  await page.reload();
  await page.locator('[data-shared-calendar-date="'+target+'"]').click();
  const rail=page.getByRole("complementary",{name:"자주 쓰는 업무",exact:true});
  const expand=rail.getByRole("button",{name:"자주 쓰는 업무",exact:true});
  if(width===320) await page.getByRole("button",{name:"날짜 메뉴 닫기"}).click();
  if(await expand.getAttribute("aria-expanded")==="false") await expand.click();
  const row=rail.locator('.shared-calendar-quick-row').filter({has:page.locator('[data-calendar-quick-task="task:'+key(91)+'"]')});
  await expect(row).toContainText(title);
  await expect(rail.getByRole("button",{name:/단계 불러오기/})).toHaveCount(0);
  await expect(rail.getByText("분장표",{exact:true}).first()).toBeVisible();
  const item=row.locator(".shared-calendar-quick-item");
  await item.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("rail-"+width+".png")});
  if (width === 1149) {
    // This row has no workflow. A same-named earlier record does, but the
    // detail action must use the selected row and never substitute that record.
    await item.click();
    await row.getByRole("button",{name:"업무 상세",exact:true}).click();
    const detail=page.getByRole("dialog",{name:title,exact:true});
    await detail.getByRole("button",{name:"새 업무로 등록",exact:true}).click();
    const selected=page.getByRole("dialog",{name:"업무 등록 확인", exact:true});
    await expect(selected.getByRole("button",{name:"상세 설정 후 새 업무 등록",exact:true})).toBeEnabled();
    await expect(selected.getByRole("textbox",{name:"1단계 점 업무 1 이름"})).toHaveCount(0);
    await selected.getByRole("button",{name:"상세 설정 후 새 업무 등록",exact:true}).click();
    const editor=page.getByRole("dialog",{name:"새 업무",exact:true});
    await expect(editor.getByRole("textbox",{name:"업무 명",exact:true})).toHaveValue(title+" (1)");
    await expect(editor.getByText(/원본 자료 연결/)).toHaveCount(0);
    await editor.getByRole("button",{name:"닫기",exact:true}).click();
    await expect(editor).toBeHidden();
    await expect(item).toBeFocused();
    expect(writes).toHaveLength(0);
  }
  await item.click();
  await row.getByRole("button",{name:/에 복사$/}).click();
  const review=page.getByRole("dialog",{name:"업무 등록 확인"});
  if (multiple) {
    await expect(review.getByRole("button",{name:"새 업무 바로 등록",exact:true})).toBeDisabled();
    await expect(review.getByRole("button",{name:"상세 설정 후 새 업무 등록",exact:true})).toBeDisabled();
    await review.getByRole("button",{name:new RegExp(month+"02.*진행 단계 포함")}).press("Enter");
  }
  await expect(review.getByRole("button",{name:new RegExp(month+"02.*진행 단계 포함")})).toHaveAttribute("aria-pressed","true");
  await expect(review.getByRole("heading",{name:title+" (1)",exact:true})).toBeVisible();
  await expect(review).toContainText("단계 자료 1건");
  await expect(review.getByRole("textbox", {name:"1단계 점 업무 1 이름", exact:true})).toHaveValue("합성 집행표 대조");
  expect(await review.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(review).toContainText("점 업무 1개");
  await expect(review).toContainText("단계 4개");
  await page.screenshot({path:info.outputPath("review-"+width+".png")});
  expect(writes).toHaveLength(0);
  await review.getByRole("button",{name:"새 업무 바로 등록",exact:true}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].task).toMatchObject({title:title+" (1)",dueOn:target,visibility:"private",assigneeId:ids.staff});
  expect(writes[0].steps.map(step=>step.key)).toEqual(["prepare","run","evidence","custom"]);
  expect(writes[0].steps[0].subtasks).toEqual([{...work.steps[0].subtasks![0],done:false}]);
  expect(JSON.stringify(writes)).not.toContain("지난 기록");
  expect(state.commands).toEqual([]);
});
