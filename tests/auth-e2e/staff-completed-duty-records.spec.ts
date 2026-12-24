import { expect, test } from "@playwright/test";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { recordedAt, scenario, seedCase, staffName } from "./staff-workflow-fixture";

test("completed rows open in place, keep partial child records separate, and read only the selected case", async ({ page }) => {
  await page.setViewportSize({width:390, height:844});
  const closed = seedCase(true), ongoing = seedCase(false);
  closed.steps[0].subtasks = [{key:"receipt",title:"합성 제출 확인",important:false,done:true}];
  const checklist = [{title:"합성 접수분",workType:null},{title:"합성 예정분",workType:null}];
  const overrides = new Map<string,Partial<SharedDuty>>([
    [closed.dutyId,{completedAt:recordedAt,completedByName:staffName}],
    [ongoing.dutyId,{structure:{section:"합성 교육",workType:null,checklist},completedSubtasks:[{index:0,completedAt:recordedAt,completedByName:staffName}]}],
  ]);
  await scenario(page,"staff",[closed,ongoing],{calendarOverrides:overrides});
  const records = page.getByRole("button",{name:"완료 기록 2건",exact:true});
  const reads: string[] = [];
  page.on("request", request => {
    if (request.url().endsWith("/portal_staff_workflow_get_v1")) reads.push(request.postDataJSON().p_case_id);
  });
  await records.click();
  const parent = page.locator("details.shared-duty-record").filter({has:page.getByLabel("완료 기록 · "+closed.title,{exact:true})});
  const child = page.locator("details.shared-duty-record").filter({has:page.getByLabel("완료 기록 · "+checklist[0].title,{exact:true})});
  await expect(parent).toBeVisible();
  await expect(child).toBeVisible();
  await expect(page.locator(".shared-duty-record")).toHaveCount(2);
  await expect(parent.getByRole("button", {name:"업무 열기", exact:true})).toHaveCount(0);
  await child.locator("summary").press("Enter");
  await expect(child).toContainText(ongoing.title);
  await expect(child).toContainText("합성 교육");
  expect(reads).toEqual([]);
  let deny = true;
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", route => deny
    ? route.fulfill({status:403,json:{code:"42501"}}) : route.fallback());
  await parent.locator("summary").press("Enter");
  await expect(parent).toContainText("단계와 결과를 불러오지 못했습니다.");
  await expect(parent).not.toContainText(closed.outcome);
  deny = false;
  await parent.getByRole("button", {name:"다시 조회",exact:true}).click();
  await expect(parent).toContainText(closed.outcome);
  await expect(parent).toContainText("필수 1/1개 완료");
  await expect(parent.getByText("점 업무(DOT)",{exact:true}).locator("+ dd")).toHaveText("1/1개 완료");
  expect(reads).toEqual([closed.id,closed.id]);
  await expect(page).not.toHaveURL(/dutyPanel=archive/);
  await parent.getByRole("button",{name:"업무 보관함 · "+closed.title,exact:true}).click();
  await expect(page.getByRole("region", {name:"이번 회차 적용 절차"})).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get("dutyCase") === closed.id);
  await page.reload();
  await expect(page.getByRole("region", {name:"이번 회차 적용 절차"})).toBeVisible();
  await expect(page.getByText(closed.outcome, {exact:true})).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get("dutyCase") === closed.id);
});

test("institution scope shows a staff completion and keeps a recurring DOT plan distinct from a dated completion", async ({page}) => {
  await page.setViewportSize({width:1280,height:900});
  const closed = seedCase(true);
  closed.steps[0].subtasks = [{key:"monthly",title:"합성 월간 점검",important:false,done:true}];
  await scenario(page,"operator",[closed],{calendarOverrides:new Map([[closed.id,{
    completedAt:recordedAt,completedByName:staffName,
    calendar:{...defaultSharedDutyCalendar,recurring:true},
  }]])});
  const all = page.getByRole("button",{name:"전체 업무",exact:true});
  const done = page.getByRole("button",{name:"완료 기록 1건",exact:true});
  await expect(all).toBeVisible();
  await expect(done).toHaveCount(0);
  await all.click();
  await done.click();
  const row = page.locator(".shared-duty-record").filter({has:page.getByLabel("완료 기록 · "+closed.title,{exact:true})});
  await row.locator("summary").click();
  await expect(row).toContainText(closed.outcome);
  await expect(row.getByText("점 업무(DOT)",{exact:true}).locator("+ dd")).toHaveText("계획 1개");
  await page.getByRole("button",{name:"내 업무",exact:true}).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText(closed.outcome,{exact:true})).toHaveCount(0);
});
