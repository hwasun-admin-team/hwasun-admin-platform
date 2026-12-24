import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { mockVerifiedAccessQueue, verifiedRequestId } from "../verified-access-queue-route-fixture";
import { goTo } from "../ui-navigation";

const reviewURL = "/?view=settings-access&permissionTab=review";
const at = "2026-12-15T01:22:00Z";
const queue = (page: Page, key: string) => page.locator('[data-review-queue="' + key + '"]');
async function setup(page: Page) {
  const api = await mockVerifiedAccessQueue(page, "화순장애인평생교육원");
  const profile = api.seedVerified("staff");
  const staff = api.requests.find(r => r.id === verifiedRequestId)!;
  profile.name = staff.name = "박하늘";
  const teacher = api.requests.find(r => r.id === ids.request)!;
  const candidate = api.people.people.find(row => row.id === ids.candidate)!;
  teacher.name = candidate.data.name = "정가람";
  const program = api.operations.programs.find(row => row.id === ids.otherProgram);
  if (program) program.data.title = "생활 도예 교실";
  api.accounts.get(ids.staff)!.name = "이서윤";
  const actorId = ids.operator, projectId = ids.project;
  const calls = {overview:0, history:0, approvals:0, mode:"ok", page:"pending"};
  await page.route("**/rpc/portal_account_review_overview", route => {
    expect(route.request().postDataJSON()).toEqual({p_project_id:projectId, p_expected_actor_id:actorId});
    calls.overview++;
    if (calls.mode === "denied") return route.fulfill({status:403,json:{code:"42501",message:"PRIVATE_DETAIL"}});
    if (calls.mode === "error") return route.fulfill({status:503,json:{message:"PRIVATE_DETAIL"}});
    return route.fulfill({json:{actorId,projectId:calls.mode === "wrong" ? ids.teacher : projectId, asOf:at,
      signups:Number(staff.status === "pending"),links:Number(teacher.status === "pending"),
      pages:Number(calls.page === "pending"),autoLinks:1,changes:3,
      activity:[{userId:ids.staff,id:ids.request,kind:"staff",at,name:"이서윤"}]}});
  });
  await page.route("**/rpc/portal_account_page_requests", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({p_project_id:projectId,p_expected_actor_id:actorId});
    if (body.p_action === "approve") {
      expect(body.p_id).toBe(ids.request);
      calls.approvals++;
      calls.page = "approved";
    } else expect(body.p_action).toBe("review");
    return route.fulfill({json:{actorId,projectId,admin:true,choices:[],items:[
      {id:ids.request,userId:ids.staff,name:"이서윤",page:"operations-meetings",createdAt:at,
       decidedAt:calls.page === "pending" ? null : at,status:calls.page}
    ]}});
  });
  await page.route("**/rpc/portal_account_profile_history", route => {
    calls.history++;
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({p_project_id:projectId,p_expected_actor_id:actorId});
    const common = {userId:ids.staff,label:"이서윤",changedAt:at};
    const changes = [{...common, id:"3",field:"password",previous:null,current:null},
      {...common,id:"2",field:"display_name",previous:"서윤",current:"이서윤"},
      {...common,id:"1",field:"email",previous:"h***@e***",current:"s***@e***"}];
    return route.fulfill({json:{actorId,projectId,hasMore:false,changes:changes.filter(row=>!body.p_field || row.field === body.p_field)}});
  });
  return {api, calls, staff};
}
async function openDashboard(page: Page) {
  await page.goto("/?view=account");
  await page.locator("#login-form [name=email]").fill("operator@example.invalid");
  await page.locator("#auth-password").fill("synthetic-only-password");
  await page.locator("#login-form button[type=submit]").click();
  await expect(page).toHaveURL(/view=dashboard-director/);
  await expect(page.locator("[data-admin-review]")).toBeVisible();
  await page.getByRole("link", { name: "내 계정", exact: true }).click();
  await page.getByRole("button", { name: "대시보드", exact: true }).click();
  await expect(page).toHaveURL(/view=home/);
  await page.locator("[data-admin-review]").click();
  await expect(page).toHaveURL(/permissionTab=review/);
}
const fits = (page: Page) => page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1);
async function capture(page: Page, name:string) {
  if (!process.env.LOCAL_REVIEW_CAPTURES) return;
  await page.locator(".ar-hero h2").click();
  await page.mouse.move(1,1);
  if (name === "review-mobile-history") await page.locator("#ar-work").evaluate(node=>node.scrollIntoView({block:"start"}));
  else await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:test.info().outputPath(name + ".png"),fullPage:!name.includes("mobile")});
}
test("director handles signups and page requests from review cards without losing drafts", async ({page})=>{
  await page.setViewportSize({width:1149,height:909});
  const {api,calls}=await setup(page);
  await openDashboard(page);
  await expect(page.locator("#ar-total")).toHaveText("처리 대기 3건");
  await expect(queue(page,"signups")).toHaveAttribute("aria-pressed","true");
  const approve = page.locator("[data-aa-signup-approve]");
  await expect(approve).toBeDisabled();
  await capture(page,"review-hub");
  await page.locator("#ar-signup-search").fill("없음");
  await expect(page.locator("#ar-work")).toContainText("조건에 맞는 신청자");
  await page.locator("#ar-signup-reset").click();
  await page.getByRole("radio",{name:"교육팀",exact:true}).check();
  await queue(page,"links").click();
  await expect(page.locator("#ar-work #aa-request-detail")).toContainText("정가람");
  await expect(page.locator("[data-aa-approve]")).toBeDisabled();
  await capture(page,"review-roster");
  await queue(page,"signups").click();
  await expect(page.getByRole("radio",{name:"교육팀",exact:true})).toBeChecked();
  await approve.click();
  await expect(page.locator("#ar-total")).toHaveText("처리 대기 2건");
  await expect(page.locator("#ar-next button")).toContainText("강사 명부 연결");
  expect(api.signupCommands).toHaveLength(1);
  expect(api.accounts.get(ids.applicant)?.permissions.learners.read).toBe(true);
  await page.locator("#ar-next button").click();
  await expect(queue(page,"links")).toBeFocused();
  await page.locator("[data-aa-confirm]").check();
  await page.locator("[data-aa-approve]").click();
  await expect(page.locator("#ar-total")).toHaveText("처리 대기 1건");
  expect(api.accounts.get(api.requests.find(row => row.id === ids.request)!.userId)?.instructorId).toBe(ids.candidate);
  await queue(page,"pages").click();
  await expect(page.locator("#ar-work .pr-history")).toContainText("이서윤");
  await capture(page,"review-pages");
  await page.locator("[data-pr-action=approve]").click();
  await expect(page.locator("#ar-total")).toHaveText("처리 대기 0건");
  await expect(page.locator("#ar-next")).toBeHidden();
  expect(calls.approvals).toBe(1);
  expect(calls.history).toBe(0);
  await queue(page,"changes").click();
  await expect(page.locator("#ar-work tbody tr")).toHaveCount(3);
  await capture(page,"review-history");
  await page.locator(".ach-filters select").selectOption("password");
  await expect(page.locator("#ar-work tbody tr")).toHaveCount(1);
  await queue(page,"autoLinks").click();
  await expect(page.locator("#ar-work")).toContainText("이서윤");
  await capture(page,"review-auto");
  await page.locator("[data-review-user]").click();
  await expect(page.locator("#aa-tab-people")).toHaveAttribute("aria-selected","true");
  await expect(page.locator('[data-aa-disclosure="'+ids.staff+'"]')).toHaveAttribute("aria-expanded","true");
  await expect(page.locator('[data-aa-edit="'+ids.staff+'"]')).toBeFocused();
  await expect(page.locator("#aa-panel-people #pr-review, #aa-panel-people #aa-verified-queue")).toHaveCount(0);
  await expect(page.locator("#pr-review")).not.toBeVisible();
  await page.locator("#aa-tab-history").click();
  await expect(page.locator("#aa-panel-history tbody tr")).toHaveCount(1);
  await expect(page.locator(".ach-filters select")).toHaveValue("password");
  await goTo(page,"내 계정");
  await expect(page).not.toHaveURL(/reviewQueue|permissionTab/);
  expect(api.unexpected).toEqual([]);
});

test("a stale review load cannot reinsert the queue after the administrator leaves",async({page})=>{
  await setup(page);
  let release!:()=>void;
  const gate = new Promise<void>(done=>{ release=done; });
  let held = false;
  await page.route("**/rpc/portal_account_review_overview",async route=>{
    held=true; await gate; await route.fallback();
  },{times:1});
  await openDashboard(page);
  try {
    await expect.poll(()=>held).toBe(true);
    await page.locator("#aa-tab-people").click();
    await expect(page.locator("#aa-panel-people #aa-account-list")).toBeVisible();
    await expect(page.locator("#aa-panel-people #aa-verified-queue")).toHaveCount(0);
    await expect(page.locator("#ar-work")).toBeEmpty();
  } finally { release(); }
  await page.locator("#aa-tab-history").click();
  await expect(page.locator("#aa-panel-history tbody tr")).toHaveCount(3);
  await expect(page.locator("#ar-work")).toBeEmpty();
  await page.locator("#aa-tab-review").click();
  await expect(page.locator("#ar-work #aa-verified-queue")).toBeVisible();
  await expect(page.locator("#account-access-workspace")).toHaveCount(1);
});
test("mobile review deep link, keyboard and long names", async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  const {staff}=await setup(page);
  await loginAccessActor(page,"operator");
  await goTo(page,"사용자·권한");
  await page.locator("#aa-tab-people").press("ArrowLeft");
  await expect(page.locator("#aa-tab-review")).toBeFocused();
  await expect(page.locator("#ar-work")).toContainText("박하늘");
  await capture(page,"review-mobile");
  await queue(page,"changes").press("Enter");
  await expect(page.locator("#ar-work tbody")).toContainText("비밀번호 변경 완료");
  await page.reload();
  await expect(queue(page,"changes")).toHaveAttribute("aria-pressed","true");
  await expect(page.locator("#ar-work tbody")).toContainText("비밀번호 변경 완료");
  await capture(page,"review-mobile-history");
  staff.name = "가나다라마바사아자차카타파하".repeat(4);
  await page.setViewportSize({width:320,height:740});
  await page.locator("#ar-refresh").click();
  await queue(page,"signups").click();
  await expect(page.locator("#ar-work")).toContainText(staff.name);
  for (const key of ["signups","links","pages","autoLinks","changes"]) {
    await queue(page,key).click();
    await expect(page.locator("#ar-work")).not.toBeEmpty();
    expect(await fits(page),key).toBe(true);
  }
});
test("invalid scope, failed read and revocation never present zero or another account's activity",async({page})=>{
  const {calls}=await setup(page);
  calls.mode="wrong";
  await loginAccessActor(page,"operator");
  await page.goto(reviewURL+"&reviewQueue=autoLinks");
  await expect(page.locator("#ar-status")).toContainText("확인하지 못했습니다");
  await expect(page.locator("#ar-total")).not.toContainText("0건");
  await expect(page.locator("#ar-work")).not.toContainText("이서윤");
  calls.mode="ok";
  await page.locator("#ar-refresh").click();
  await expect(page.locator("#ar-work")).toContainText("이서윤");
  calls.mode="error";
  await page.locator("#ar-refresh").click();
  await expect(page.locator("#ar-status")).toContainText("확인하지 못했습니다");
  await expect(page.locator("#ar-work")).not.toContainText("이서윤");
  calls.mode="denied";
  await page.locator("#ar-refresh").click();
  await expect(page.locator("#ar-status")).toContainText("관리자 권한");
  await expect(queue(page,"pages")).toBeDisabled();
  await expect(page.locator("#ar-work")).toBeEmpty();
  await expect(page.locator("body")).not.toContainText("PRIVATE_DETAIL");
  expect(calls.overview).toBe(4);
});
test("a regular staff member cannot open the review route or trigger a review read",async({page})=>{
  const {calls}=await setup(page);
  await loginAccessActor(page,"staff");
  await expect(page.locator("[data-admin-review]")).toHaveCount(0);
  await page.goto(reviewURL);
  await expect(page.locator(".admin-shell")).toBeVisible();
  await expect(page.locator("#aa-panel-review,[data-admin-review]")).toHaveCount(0);
  expect(calls.overview).toBe(0);
});
