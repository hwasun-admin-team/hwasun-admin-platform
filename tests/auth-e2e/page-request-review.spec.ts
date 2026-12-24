import { test, expect } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

test("review filters protect own request, keep keyboard focus and signal verified rejection once", async ({page}) => {
  test.setTimeout(90000);
  await rolePageRouteService().attach(page);
  const createdAt = "2026-12-15T01:30:00Z", items = [
    { id:ids.program,userId:ids.teacher,name:"합성강사",page:"education-calendar",status:"approved",createdAt,decidedAt:createdAt as string|null },
    { id:ids.item,userId:ids.staff,name:"합성직원",page:"operations-meetings",status:"pending",createdAt,decidedAt:null as string|null },
    { id:ids.movement,userId:ids.operator,name:"합성관리자",page:"education-meals",status:"pending",createdAt,decidedAt:null },
  ];
  let rejections=0;
  await page.route("**/rpc/portal_account_review_overview", route => {
    expect(route.request().postDataJSON()).toEqual({p_project_id:ids.project, p_expected_actor_id:ids.operator});
    return route.fulfill({json:{actorId:ids.operator, projectId:ids.project, asOf:createdAt,
      signups:1, links:0, pages:items.filter(item => item.status === "pending").length,
      autoLinks:0, changes:0, activity:[]}});
  });
  await page.route("**/rpc/portal_account_page_requests", async route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({p_project_id:ids.project,p_expected_actor_id:ids.operator});
    if (body.p_action==="reject") {
      expect(body.p_id).toBe(ids.item);
      rejections++;
      items[1].status="rejected";
      items[1].decidedAt=createdAt;
    } else expect(body.p_action).toBe("review");
    return route.fulfill({json:{actorId:ids.operator,projectId:ids.project,admin:true,choices:[],items}});
  });
  await loginAccessActor(page,"operator");
  await goTo(page,"사용자·권한");
  await expect(page.locator("#aa-panel-people #pr-review")).not.toBeVisible();
  await page.locator("#aa-tab-review").click();
  const requests = page.locator("[data-review-queue=pages]");
  await expect(requests.locator("b")).toHaveText("2건");
  await requests.click();
  await expect(requests).toHaveAttribute("aria-pressed", "true");
  const panel=page.locator("#ar-work #page-request-workspace");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".pr-history li").first()).toContainText("합성직원");
  await expect(panel.locator("[data-pr-action=approve]")).toHaveCount(1);
  await panel.locator("#pr-filter-done").click();
  await expect(panel.locator("li:visible")).toHaveCount(1);
  await expect(panel.locator("li:visible")).toContainText("합성강사");
  await panel.locator("#pr-filter-pending").click();
  const search=panel.locator("#pr-search");
  await search.fill("합성강사");
  await expect(panel.locator("#pr-empty")).toBeVisible();
  await search.fill("합성직원 회의");
  await expect(search).toBeFocused();
  await expect(panel.locator("li:visible")).toHaveCount(1);
  await page.evaluate(() => {
    document.addEventListener("account-review-updated", event => {
      if ((event.target as HTMLElement)?.id==="page-request-workspace")
        document.body.dataset.reviewSignal=String(Number(document.body.dataset.reviewSignal ?? "0")+1);
    });
  });
  await panel.locator("[data-pr-action=reject]").press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-review-signal","1");
  await expect(requests.locator("b")).toHaveText("1건");
  await expect(panel.locator("#pr-result")).toContainText("반려");
  await expect(panel.locator("#pr-result")).toBeFocused();
  await expect(search).toHaveValue("합성직원 회의");
  await expect(panel.locator("#pr-empty")).toBeVisible();
  await panel.locator("#pr-reset").click();
  await expect(search).toBeFocused();
  await expect(panel.locator("li:visible")).toHaveCount(3);
  expect(rejections).toBe(1);
});
