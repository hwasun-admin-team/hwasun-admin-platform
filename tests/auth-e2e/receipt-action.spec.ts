import { expect, test, type Page } from "@playwright/test";
import type { StageHelpRequest } from "../../src/staff-workflow-stage-help-api";
import type { Receipt } from "../../src/work-receipts";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, activeTitle, managerName, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

async function openFromShelf(page: Page, kind: "shared" | "stage", date:string|null = null) {
  const row:Receipt = { kind, id:activeId, date, title:activeTitle, requesterId:ids.operator, requesterName:managerName,
    recipientId:ids.staff, recipientName:staffName, turnAt:recordedAt, stageName:null, parentTitle:null, startDate:null, dueDate:null,
    seenAt:recordedAt, decision:"start", decidedAt:recordedAt, remindAt:null,done:false,revision:1,
    canRespond:true,canDefer:true,canNudge:false,alert:null,alertAt:null };
  await page.context().route("**/rest/v1/rpc/portal_staff_work_receipts_v1", route => {
    const { p_actor_id, p_command } = route.request().postDataJSON();
    expect(p_actor_id).toBe(ids.staff);
    expect(["list","inbox"]).toContain(p_command.op);
    return route.fulfill({json:{rows:[row],fromDate:"2026-11-01",toDate:"2026-12-31",nextDate:null}});
  });
  await page.goto("/?view=common-staff-duties");
  const fold = page.locator('.mw-fold[data-surface="calendar"]');
  await fold.locator("summary").click();
  const link = fold.locator("li[data-working] a").filter({hasText:activeTitle});
  await expect(link).toHaveAttribute("href","?view=common-staff-duties&"+(kind==="stage"?"stageHelp":"resultDuty")+"="+activeId+
    (date?"&resultDate="+date:""));
  const [opened] = await Promise.all([page.waitForEvent("popup"),link.click()]);
  await opened.setViewportSize(page.viewportSize()!);
  return opened;
}

test("진행 중인 자료 요청은 캘린더에서 요청을 열고 답변 제출만 강조한다", async ({page}) => {
  await page.setViewportSize({width:320,height:900});
  const row: StageHelpRequest = {id:activeId, caseId:activeId, caseTitle:activeTitle, stepKey:seedStep.key,
    stepTitle:seedStep.title, senderId:ids.operator, senderName:managerName, recipientId:ids.staff, recipientName:staffName,
    state:"requested", note:"합성 자료를 제출해 주세요.", response:"", requestedAt:recordedAt, answeredAt:null, resolvedAt:null,
    resolverName:null, canAnswer:true, canResolve:false, canOpenCase:false, files:[] };
  const { commands } = await scenario(page, "staff", [], {
    browserContext:page.context(),
    helpRpc: (route,rpc) => route.fulfill({json:rpc.endsWith("_count_v1")?0:rpc.endsWith("_help_v1")?[row]:[]}),
  });
  const target = await openFromShelf(page,"stage");
  const dialog = target.getByRole("dialog",{name:"단계 자료 요청",exact:true});
  await expect(dialog).toContainText(row.note);
  const send = dialog.getByRole("button",{name:"답변 보내기",exact:true});
  await expect(send).toBeDisabled();
  await dialog.getByLabel("메시지 내용").fill("합성 자료 확인");
  await expect(send).toBeEnabled();
  await expect(send).toHaveCSS("background-color","rgb(163, 71, 9)");
  expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  expect(commands).toEqual([]);
});

test("반복 업무 바로가기는 해당 날짜의 완료만 강조하고 전날 기록을 구분한다",async({page})=>{
  const today = seoulToday(), yesterday = dutyDateAdd(today,-1);
  const task = seedCase(false);
  task.dueOn = yesterday;
  const { commands } = await scenario(page,"staff",[task],{browserContext:page.context(),calendarOverrides:new Map([[task.id,{
    assignmentRole:"primary",completedOccurrences:{[yesterday]:yesterday+"T03:00:00Z"},
    calendar:{startOn:null,importance:"low",recurring:true,repeat:"daily",repeatRule:{until:today},color:null},
  }]])});
  const target = await openFromShelf(page,"shared",today);
  const dialog = target.getByRole("dialog",{name:task.title,exact:true});
  const check = dialog.locator(".duty-day-check");
  await expect(check).toHaveAttribute("data-occurrence-date",today);
  await expect(check).toHaveAttribute("data-receipt-working","true");
  await expect(check.getByRole("button")).toHaveText("이날 완료");
  await expect(check.getByRole("button")).toHaveCSS("background-color","rgb(163, 71, 9)");
  await target.goto("/?view=common-staff-duties&resultDuty="+activeId+"&resultDate="+yesterday);
  await expect(check).toHaveAttribute("data-occurrence-date",yesterday);
  await expect(check.getByRole("button")).toHaveText("완료 취소");
  await expect(dialog.locator("[data-receipt-working]")).toHaveCount(0);
  expect(commands).toEqual([]);
});

for (const role of ["primary","coassignee"] as const) {
  test("공유 업무 바로가기는 대표 담당자만 전체 완료 확인창을 열 수 있다 · "+role, async ({page}) => {
    const task = seedCase(false);
    if (role === "coassignee") Object.assign(task,{assigneeId:ids.operator,assigneeName:managerName,
      assignmentRole:role,coAssignees:[{id:ids.staff,name:staffName}]});
    const {commands} = await scenario(page, "staff", [task], {browserContext:page.context(),calendarOverrides:new Map([[task.id,{
      assignmentRole:role,assigneeName:task.assigneeName,coAssignees:task.coAssignees,
    }]])});
    const target = await openFromShelf(page,"shared");
    const dialog = target.getByRole("dialog",{name:task.title,exact:true});
    const finish = dialog.getByRole("button",{name:"업무 전체 완료",exact:true});
    if (role === "primary") {
      await expect(finish).toHaveCSS("background-color","rgb(163, 71, 9)");
      await finish.click();
      await expect(dialog.getByRole("button",{name:"완료 저장",exact:true})).toBeVisible();
    } else {
      await expect(dialog.locator(".receipt-work-step")).toContainText("전체 완료는 대표 담당자");
      await expect(finish).toHaveCount(0);
    }
    expect(commands).toEqual([]);
  });
}
