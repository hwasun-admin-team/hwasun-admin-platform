import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

test("request a menu on mobile, retain a draft after a failed save, then review and see approval", async ({page, browser, baseURL}) => {
  test.setTimeout(90000);
  const service = rolePageRouteService("staff");
  const target = "operations-meetings";
  const calls: string[] = [];
  let fail = true;
  let row: { id:string; status:string; decidedAt:string|null } | null = null;
  async function attach(surface: Page, actor: string) {
    await service.attach(surface);
    await surface.route("**/rpc/portal_account_page_requests", async route => {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({p_project_id:ids.project,p_expected_actor_id:actor});
      const action = body.p_action;
      calls.push(action);
      const admin = actor === ids.operator;
      if (action === "request") {
        expect(body.p_page).toBe(target);
        if (fail) { fail = false; return route.fulfill({status:503,json:{code:"unavailable"}}); }
        row = { id:body.p_id, status:"pending", decidedAt:null };
      }
      if (action === "approve") {
        expect(admin).toBe(true);
        expect(row?.id).toBe(body.p_id);
        row = { id:body.p_id, status:"approved", decidedAt:new Date().toISOString() };
        service.extras.set(ids.staff,[target]);
      }
      const items = row ? [{...row, createdAt:"2026-12-15T00:00:00Z", userId:ids.staff,
        name:admin ? "합성신청자 <strong>실행되지 않는 이름</strong>" : "",page:target}] : [];
      return route.fulfill({json:{actorId:actor, projectId:ids.project,admin,choices:admin || row ? [] : [target],items}});
    });
  }
  await page.setViewportSize({width:375,height:812});
  await attach(page,ids.staff);
  await loginAccessActor(page,"staff");
  await page.locator("#ac-tab-pages").click();
  const select = page.locator("#pr-page"), submit = page.locator("#pr-submit");
  await expect(submit).toBeDisabled();
  await select.selectOption(target);
  await page.locator("#ac-tab-pages").press("ArrowLeft");
  await page.locator("#ac-tab-link").press("ArrowRight");
  await expect(select).toHaveValue(target);
  await submit.click();
  await expect(page.locator("#pr-result")).toContainText("처리 결과를 확인하지 못했습니다");
  await page.locator("#pr-refresh").click();
  await expect(select).toHaveValue(target);
  await submit.click();
  await expect(page.locator(".pr-status")).toHaveText("검토 대기");
  await expect(page.locator("[data-pr-action=cancel]")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  const adminContext=await browser.newContext({baseURL});
  try {
    const reviewer=await adminContext.newPage();
    await attach(reviewer,ids.operator);
    await reviewer.route("**/rpc/portal_account_review_overview", route => {
      expect(route.request().postDataJSON()).toEqual({p_project_id:ids.project,p_expected_actor_id:ids.operator});
      return route.fulfill({json:{actorId:ids.operator,projectId:ids.project,asOf:new Date().toISOString(),
        signups:0,links:0,pages:Number(row?.status==="pending"),autoLinks:0,changes:0,activity:[]}});
    });
    await loginAccessActor(reviewer,"operator");
    await goTo(reviewer,"사용자·권한");
    await expect(reviewer.locator("#aa-panel-people #pr-review")).toHaveCount(0);
    await reviewer.locator("#aa-tab-review").click();
    await reviewer.locator('[data-review-queue="pages"]').click();
    await expect(reviewer.locator("#ar-work #pr-review")).toBeVisible();
    await expect(reviewer.locator("#ar-total")).toHaveText("처리 대기 1건");
    await expect(reviewer.locator(".pr-history")).toContainText("<strong>실행되지 않는 이름</strong>");
    await reviewer.locator("[data-pr-action=approve]").click();
    await expect(reviewer.locator(".pr-status")).toHaveText("승인");
    await expect(reviewer.locator("#ar-total")).toHaveText("처리 대기 0건");
    await page.locator("#pr-refresh").click();
    await expect(page.locator(".pr-status")).toHaveText("승인");
    await expect(page.locator("[data-pr-action=cancel]")).toHaveCount(0);
    expect(calls.filter(action=>action==="approve")).toHaveLength(1);
    expect(calls.filter(action=>action==="request")).toHaveLength(2);
    await expect(page.locator('#workspace-route option[value="회의 관리"]')).toHaveCount(1);
    await goTo(page,"회의 관리");
    await expect(page.getByRole("region",{name:"회의 관리"})).toContainText("조회 전용");
    await expect(page.locator("#meeting-workspace")).toHaveCount(0);
  } finally { await adminContext.close(); }
});
