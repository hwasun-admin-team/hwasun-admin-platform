import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";
import { educationOrigin } from "./education-shared-fixture";

test("동명이인의 작성·제출을 구분하고 미작성·보완과 검토할 수업을 바로 확인한다", async ({page}, info) => {
  const service = rolePageRouteService("education");
  const api = await service.attach(page);
  const rpc = educationOrigin + "/rest/v1/rpc/portal_journal_";
  const data = api.operations.programs.find(p => p.id === ids.program)!.data;
  const instructorName = "합성강사";
  const programs = [ids.program, ids.otherProgram].map((id, i) => ({
    id, instructorId: i ? ids.candidate : ids.instructor, instructorName, assignmentRevision: 1, revision: 1,
    canWrite: true, data: { ...data, title: i ? "도예" : "그림 그리기", instructorName, notes: "",
      scheduleMode: "specific_dates", sessionDates: ["2025-03-07","2025-03-14","2025-03-21","2025-03-28","2099-01-01"] },
  }));
  const instructors = programs.map(p => ({id: p.instructorId, name: instructorName, linked: true, managerId:ids.operator, managerName:"합성담당"}));
  const at = "2025-03-14T09:00:00Z";
  const journals = ["submitted","returned","draft"].map((status, index) => ({
    status, programId: ids.program, instructorId: ids.instructor, session:index+1,
    submittedAt:status === "draft" ? null : at, topic:"그림", content:"풍경을 그렸습니다.", updatedAt:at,
    photos:[null,null], reason:status === "returned" ? "내용을 확인해 주세요." : null, revision:2, canReview:index === 0,
  }));
  const scope = {projectId: ids.project, actorId:ids.operator};
  await page.route(rpc+"snapshot", route=>route.fulfill({json:{
    ...scope, programs, instructors, journals, canManage:true, canReview:true, canApprove:true, canAssignManagers:false,
  }}));
  await page.route(rpc+"notifications",route=>route.fulfill({json:{...scope,items:[]}}));
  const writes: string[] = [];
  await page.route(rpc+"command",route=>{writes.push("command");return route.abort();});
  await loginAccessActor(page,"operator");
  await goTo(page,"교육일지 작업실");
  await page.locator('[data-mode="status"]').click();
  const first = page.locator(`[data-ja-id="${ids.instructor}"]`);
  const list = page.locator(".ja-list");
  const summary = page.locator(".ja-summary");
  const search = page.locator(".ja-tools input");
  await expect(summary.locator("[data-ja-teacher]")).toHaveCount(2);
  await expect(first.locator(".ja-rate b")).toHaveText("25%");
  await expect(first.locator("[data-ja-detail=written] b")).toHaveText("3");
  await expect(first.locator("[data-ja-detail=filed] b")).toHaveText("1");
  await expect(first.locator("[data-ja-detail=unwritten] b")).toHaveText("1");
  await page.screenshot({path:info.outputPath("teacher-overview.png")});
  await search.fill("ㄱ림");
  await expect(summary.locator("[data-ja-teacher]")).toHaveCount(1);
  await search.fill("ㅎ성ㄱㅅ");
  await expect(summary.locator("[data-ja-teacher]")).toHaveCount(2);
  await page.locator("[data-filter=submitted]").click();
  await first.locator("[data-ja-teacher]").press("Enter");
  await expect(page.locator(".ja-count")).toBeFocused();
  await expect(list.locator("tbody tr")).toHaveCount(2);
  await expect(list).toContainText("미작성");
  await expect(list).toContainText("보완 요청");
  await expect(list).not.toContainText(/도예|임시저장|풍경을 그렸습니다/);
  await first.locator("[data-ja-detail=returned]").click();
  await expect(list.locator("tbody tr")).toHaveCount(1);
  await expect(list).toContainText("2강");
  await expect(list.locator("[data-ja-return]")).toHaveCount(0);
  await page.locator("[data-ja-all]").click();
  await expect(first.locator("[data-ja-teacher]")).toBeFocused();
  await expect(search).toHaveValue("ㅎ성ㄱㅅ");
  await expect(page.locator("[data-filter=submitted]")).toHaveAttribute("aria-pressed","true");
  await page.setViewportSize({width:320,height:790});
  await summary.scrollIntoViewIfNeeded();
  expect(await summary.evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.locator(".ja-scroll").evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("teacher-overview-320.png")});
  await first.locator("[data-ja-detail=unwritten]").click();
  await expect(list.locator("tbody tr")).toHaveCount(1);
  await expect(list).toContainText("4강");
  await first.locator("[data-ja-detail=filed]").click();
  await list.locator("[data-ja-return]").click();
  await expect(page.locator("#jw-session")).toHaveValue("1");
  await expect(page.locator("[data-return]")).toHaveAttribute("aria-expanded","true");
  await expect(page.locator("[data-correction-field][value=topic]")).toBeVisible();
  expect(writes).toEqual([]);
});
