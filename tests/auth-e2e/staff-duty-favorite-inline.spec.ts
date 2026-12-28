import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import type { WorkflowCreate } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, scenario, staffName } from "./staff-workflow-fixture";

const title="예산 계획 및 운영 관리", section="예산·회계";
const month=seoulToday().slice(0,8), target=month+"25";
const key=(n:number)=>"98000000-0000-4000-8000-0000000009"+n;
for (const width of [1149,320]) test("단계가 없던 띠 업무에 단계·점 업무·체크 항목을 직접 넣어 새로 등록 "+width, async ({page},info)=>{
  await page.setViewportSize({width,height:909});
  const original:SharedDuty={id:key(91),title,dueOn:month+"07",assigneeId:ids.staff,assigneeName:staffName,
    assignedAt:month+"02T02:00:00Z",assignedByName:staffName,assignedByMe:true,visibility:"private",revision:2,
    structure:{section,workType:null,checklist:[]},completedAt:null,completedByName:null,
    calendar:{startOn:month+"05",recurring:false,importance:"high",color:null}};
  await scenario(page,"staff",[]);
  await page.route("**/rpc/portal_staff_duty_list_v1", route=>route.fulfill({json:{canManage:false,actorName:staffName,actorTeam:"교육팀",assignees:[],tasks:[original]}}));
  const writes:WorkflowCreate[]=[];
  await page.route("**/rpc/portal_staff_workflow_command_v1", route=>{
    writes.push(route.request().postDataJSON().p_command);
    return route.fulfill({json:{id:activeId,revision:1}});
  });
  await page.reload();
  await page.locator('[data-shared-calendar-date="'+target+'"]').click();
  const rail=page.getByRole("complementary",{name:"자주 쓰는 업무",exact:true});
  const expand=rail.getByRole("button",{name:"자주 쓰는 업무",exact:true});
  if(width===320) await page.getByRole("button",{name:"날짜 메뉴 닫기"}).click();
  if(await expand.getAttribute("aria-expanded")==="false") await expand.click();
  const row=rail.locator('.shared-calendar-quick-row').filter({has:page.locator('[data-calendar-quick-task="task:'+key(91)+'"]')});
  await expect(row).toContainText(title);
  await row.locator(".shared-calendar-quick-item").click();
  await row.getByRole("button",{name:"업무 상세",exact:true}).click();
  await page.getByRole("dialog",{name:title,exact:true}).getByRole("button",{name:"새 업무로 등록",exact:true}).click();
  const review=page.getByRole("dialog",{name:"업무 등록 확인",exact:true});
  const btn=(name:string)=>review.getByRole("button",{name,exact:true});
  const input=(name:string)=>review.getByRole("textbox",{name,exact:true});
  await expect(btn("등록")).toBeEnabled();
  await expect(review.locator(".fr-buttons button")).toHaveText(["취소","등록"]);
  await expect(review.getByRole("button",{name:/^(그대로|변경)$/})).toHaveCount(0);
  await review.getByLabel("마감일",{exact:true}).fill(month+"22");
  await expect(review.getByText("시작 "+month+"20")).toBeVisible();
  await input("새 업무명").fill("다음 학기 예산 계획");
  await btn("＋ 체크 항목").click();
  await expect(input("체크 항목 1 이름")).toBeFocused();
  await input("체크 항목 1 이름").fill("교구비 확인");
  await btn("체크 항목 1 제외").click();
  await btn("체크 항목 1 다시 포함").click();
  await btn("＋ 진행 단계").press("Enter");
  await expect(input("1단계 이름")).toBeFocused();
  await btn("1단계 점 업무 추가").click();
  await expect(input("1단계 점 업무 1 이름")).toBeFocused();
  await expect(btn("등록")).toBeDisabled();
  await input("1단계 점 업무 1 이름").fill("비교\t견적서 수합");
  await btn("1단계 점 업무 1 제외").click();
  await btn("1단계 점 업무 1 다시 포함").click();
  await btn("＋ 단계 추가").click();
  await expect(btn("등록")).toBeDisabled();
  await input("4단계 이름").fill("실적 보고");
  await btn("4단계 제외").click();
  await btn("− 단계 빼기").click();
  await expect(input("1단계 이름")).toHaveCount(0);
  await btn("＋ 단계 복원").click();
  await expect(input("1단계 점 업무 1 이름")).toHaveValue("비교 견적서 수합");
  expect(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
  await page.screenshot({path:info.outputPath("inline-"+width+".png")});
  expect(writes).toHaveLength(0);
  await btn("등록").click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({mode:"new",op:"create",sourceCaseId:null,task:{title:"다음 학기 예산 계획",
    dueOn:month+"22",calendar:{startOn:month+"20"},assigneeId:ids.staff,visibility:"private",
    structure:{checklist:[{title:"교구비 확인",workType:null}]}}});
  expect(writes[0].steps).toHaveLength(3);
  expect(writes[0].steps[0].subtasks).toMatchObject([{title:"비교 견적서 수합",done:false}]);
  expect(writes[0]).not.toHaveProperty("calendarCopy");
});
