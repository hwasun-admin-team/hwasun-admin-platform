import {test,expect,type Page} from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, scenario, seedStep, staffName } from "./staff-workflow-fixture";
import { dotAssignmentHref } from "../../src/workflow-dot-assignment-events";
import { mockDotReceipt } from "./dot-receipt.fixture";

const question="확인할 명단은 어디에서 찾을 수 있나요?";
async function setup(page:Page,width:number,sender=false) {
  await page.setViewportSize({width,height:width===320?640:909});
  const plan={id:"98000000-0000-4000-8000-000000000090",caseId:activeId,dutyId:activeId,caseTitle:"겨울 학기 교육 운영",
    stepKey:seedStep.key,stepTitle:"진행",dotKey:"check",dotTitle:"겨울 학기 교육 프로그램 참여 인원 확인",
    occurrenceOn:null,startOn:"2026-12-23",dueOn:"2026-12-24",requesterId:sender?ids.staff:ids.operator,
    requesterName:sender?staffName:managerName,assigneeId:sender?ids.operator:ids.staff,assigneeName:sender?managerName:staffName,
    requestedBy:sender?{id:ids.staff,name:staffName}:{id:ids.operator,name:managerName},
    note:"참여 인원과 준비물 수량을 확인해 주세요.",response:"",revision:1,done:false,canManage:sender,canWork:true,
    metadata:{...emptyDutyMetadata,leadTeam:"교육팀"},files:[],sharedFiles:[]};
  await scenario(page,"staff",[],{dotPlanRpc:route=>route.fulfill({json:{rows:[plan]}})});
  const feed=await mockDotReceipt(page,plan,ids.staff);
  feed.row.requesterName=plan.requesterName;
  feed.row.recipientName=plan.assigneeName;
  if(sender){
    feed.messages.push({id:"msg",authorId:plan.assigneeId,authorName:managerName,kind:"question",sentAt:"2026-12-23T01:30:00Z",body:question});
    feed.row.decision="question";feed.row.seenAt=feed.row.decidedAt=feed.row.lastMessageAt=feed.messages[0].sentAt;
  }
  const href="/"+dotAssignmentHref(plan.id);
  await page.goto(href);
  const detail=page.locator(".workflow-dot-detail");
  const panel=detail.locator(".wr-panel");
  await expect(panel).toBeVisible();
  return {feed,plan,href,detail,panel};
}
for(const width of [1149,320])test("협조 질문 중단, 복구, 실패 후 재전송 "+width,async({page},info)=>{
  const {feed,href,detail,panel}=await setup(page,width);
  const fan=panel.locator(".wr-fan");
  const pop=page.locator("dialog.dot-question-window");
  const done=detail.getByRole("button",{name:"해당 업무 완료",exact:true});
  const hard=()=>fan.getByRole("button",{name:"어려움",exact:true}).press("Enter");
  const ask=()=>fan.getByRole("button",{name:"질문 하기",exact:true}).press("Enter");
  await expect(fan).toBeVisible();
  await expect(detail.getByText("진행이 어려운가요?")).toHaveCount(0);
  await expect(done).toBeInViewport();
  await page.screenshot({path:info.outputPath("first.png")});
  await hard();await ask();
  await expect(pop.getByRole("textbox")).toBeFocused();
  await pop.getByRole("textbox").fill(question);
  await page.keyboard.press("Escape");
  await expect(pop).not.toBeVisible();
  await expect.poll(()=>feed.actions).toEqual(["beginDifficulty"]);
  await expect(done).toBeDisabled();
  expect(feed.row.decision).toBeNull();
  await page.goto(href);
  await expect(panel).toContainText("다시 알림");
  await hard();await ask();
  await expect(pop.getByRole("textbox")).toHaveValue(question);
  await page.screenshot({path:info.outputPath("question.png")});
  feed.failNext=true;
  await pop.getByText("질문 보내기").click();
  await expect(pop.getByRole("alert")).toContainText("다시 보내세요");
  await expect(pop.getByRole("textbox")).toHaveValue(question);
  await pop.getByText("질문 보내기").click();
  await expect(pop).not.toBeVisible();
  await expect(panel).toContainText("질문 보냄");
  await expect(panel).not.toContainText("다시 알림");
  await expect(fan).not.toBeVisible();
  await expect(done).toBeEnabled();
  await expect(detail.locator(".dq-thread")).toContainText(question);
  await expect(done).toBeInViewport();
  await expect(detail.getByRole("button",{name:"파일 제출"})).toBeVisible();
  await detail.getByRole("button",{name:"수행 내용",exact:true}).click();
  await expect(detail.getByRole("textbox",{name:"수행 내용"})).toHaveValue("");
  await detail.locator(".dot-files").scrollIntoViewIfNeeded();
  await detail.locator(".dot-files").evaluate(el=>el.scrollIntoView({block:"start",behavior:"instant"}));
  const submit=detail.getByRole("button",{name:"파일 제출"});
  await expect(submit).toBeInViewport();
  await expect.poll(async()=> (await submit.boundingBox())!.y + (await submit.boundingBox())!.height <= (await done.boundingBox())!.y).toBe(true);
  await page.screenshot({path:info.outputPath("sent.png")});
  await expect(done).toBeInViewport();
  expect(await detail.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  expect(feed.messages).toHaveLength(1);
  expect(feed.row.done).toBe(false);
});
test("요청자는 질문에 답변해도 담당자의 응답·완료를 바꾸지 않는다",async({page})=>{
  const {feed,detail}=await setup(page,1149,true);
  await expect(detail.locator(".dq-thread")).toContainText(question);
  await expect(detail.locator(".wr-fan")).toHaveCount(0);
  await detail.getByRole("textbox",{name:"협조 담당자에게 답변"}).fill("공유 폴더에서 확인해 주세요.");
  await detail.getByText("답변 보내기").click();
  await expect(detail.locator(".dq-thread")).toContainText("공유 폴더");
  expect(feed.messages.map(m=>m.kind)).toEqual(["question","reply"]);
  expect(feed.row.decision).toBe("question");
  expect(feed.row.done).toBe(false);
});
test("알림에서 어려움을 선택하면 재알림 전환 중에도 질문창이 유지된다",async({page})=>{
  const {feed}=await setup(page,1149);
  feed.row.seenAt="2026-12-23T01:00:00Z";
  feed.row.alert="decision";
  feed.row.remindAt=feed.row.alertAt=new Date().toISOString();
  await page.goto("/?view=common-staff-duties");
  await page.locator(".work-alert-toast").getByText("지금 선택").click();
  const fan=page.locator("dialog.wr-dialog .wr-fan");
  await fan.getByRole("button",{name:"어려움",exact:true}).press("Enter");
  await expect(page.locator("dialog.wr-dialog")).toContainText("다시 알림");
  await fan.getByRole("button",{name:"질문 하기",exact:true}).press("Enter");
  const pop=page.locator("dialog.dot-question-window");
  await pop.getByRole("textbox").fill(question);
  await pop.getByText("질문 보내기").click();
  await expect(pop).not.toBeVisible();
  await expect(page.locator(".work-alert-toast")).toHaveCount(0);
  expect(feed.actions).toEqual(["beginDifficulty","message"]);
  await page.goto("/"+dotAssignmentHref(feed.row.id));
  await page.locator(".dq-modes").getByText("질문 하기").click();
  await expect(page.getByRole("textbox",{name:"요청자에게 질문"})).toHaveValue("");
});
