import { test, expect, type Page } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { educationOrigin } from "./education-shared-fixture";
import { goTo } from "../ui-navigation";

const rpc = educationOrigin + "/rest/v1/rpc/portal_journal_";
const candidate = "91000000-0000-4000-8000-000000000008";
const staff = [{id:ids.staff,name:"김담당",role:"education"}, {id:candidate,name:"이담당",role:"education-lead"}];
const at = "2026-11-07T13:30:00Z";
const submitted = {programId:ids.program,instructorId:ids.instructor,session:2,status:"submitted",submittedAt:at};
const title = "손으로 그리는 하루";
function scenario(allowTeamLeadOperator = false) {
  const candidates = allowTeamLeadOperator
    ? [...staff, { id: ids.operator, name: "합성팀장", role: "education-lead" }] : staff;
  let revision=0, managerId: string | null = null, conflict=false;
  const writes: unknown[] = [];
  async function visit(page:Page,role:"operator"|"deputy"|"education") {
    const actor=role==="operator" ? "operator" : "staff";
    const actorId=ids[actor];
    const service = rolePageRouteService(role==="deputy" ? "deputy":"education");
    service.policies.set("education", ["dashboard-staff","education-journal"]);
    const api = await service.attach(page);
    const program = api.operations.programs.find(p=>p.id===ids.program)!;
    const programs = [{id:ids.program,instructorId:ids.instructor,instructorName:"서강사",assignmentRevision:1,revision:1,
      canWrite:role!=="deputy",data:{...program.data,title,notes:"",sessionDates:["2025-03-07","2025-03-14"]}}];
    const teacher=()=>({id:ids.instructor, name:"서강사", managerName:candidates.find(s=>s.id===managerId)?.name??null});
    const base={projectId:ids.project, actorId, programs};
    const snapshot=()=>({...base,canManage:true,canReview:role==="operator"||managerId===actorId,
      canApprove:role==="operator",canAssignManagers:role==="operator",managers:role==="operator"?candidates:[],
      instructors:[{...teacher(),linked:true,managerRevision:revision,managerId},
        {id:ids.candidate,name:"조강사",linked:false,managerRevision:0,managerId:null,managerName:null}],
      journals:[{...submitted,topic:"두 번째 수업",content:"수업을 마쳤습니다.",reason:null,photos:[null,null],
        updatedAt:at,revision:2,canReview:role==="operator"||managerId===actorId}]});
    const reads:string[]=[], notificationCounts:number[]=[];
    await page.route(rpc+"snapshot",route=>{ reads.push("snapshot"); return route.fulfill({json:snapshot()}); });
    await page.route(rpc+"overview",route=>{
      reads.push("overview");
      expect(route.request().postDataJSON()).toEqual({p_project_id:ids.project,p_expected_actor_id:actorId});
      return route.fulfill({json:{...base,canManage:false,overviewOnly:true,canReview:false,canApprove:false,
        journals:[submitted],instructors:[teacher()]}});
    });
    await page.route(rpc+"notifications",route=>{
      reads.push("notifications");
      expect(route.request().postDataJSON()).toEqual({p_project_id:ids.project,p_expected_actor_id:actorId});
      const items=managerId===actorId ? [{...submitted,at,title,instructorName:teacher().name}] : [];
      notificationCounts.push(items.length);
      return route.fulfill({json:{projectId:ids.project,actorId,items}});
    });
    await page.route(rpc+"assign_manager",route=>{
      const body = route.request().postDataJSON();
      expect(actorId).toBe(ids.operator);
      expect(body).toEqual({p_project_id:ids.project,p_expected_actor_id:ids.operator,p_instructor_id:ids.instructor,
        p_manager_id:body.p_manager_id,p_expected_revision:revision});
      writes.push(body);
      if (conflict) { conflict=false; return route.fulfill({status:409,json:{code:"40001"}}); }
      managerId=body.p_manager_id;
      revision++;
      return route.fulfill({json:snapshot()});
    });
    await loginAccessActor(page,actor);
    await goTo(page,"교육일지 작업실");
    await expect(page.locator(".jw-frame")).toBeVisible();
    return {reads,service,notificationCounts};
  }
  return {visit,writes,collide:()=>{conflict=true;}};
}

async function expectWorkBellOnly(page: Page) {
  const bell = page.locator('.admin-notification[data-go="알림"]');
  await expect(bell).toBeAttached();
  await expect(page.getByRole("button", {name: /^(내 )?알림$/}).first()).toBeVisible();
  await expect(bell).not.toHaveAttribute("aria-label", /교육일지/);
  await expect(bell).not.toHaveAttribute("data-stage-help-count", /\d+/);
  await expect(page.locator("[data-journal-bell], .jn-popup, [data-journal-notices] a")).toHaveCount(0);
}

test("assign and move pending submissions using the roster, then revoke without a broadcast",async({page,browser},info)=>{
  const api=scenario();
  const director=await api.visit(page,"operator");
  await expect.poll(() => director.notificationCounts.at(-1)).toBe(0);
  await expectWorkBellOnly(page);
  const owner=await browser.newPage({baseURL:new URL(page.url()).origin});
  const roster=page.locator('[data-mode="instructors"]');
  const open=page.locator('[data-assign-manager="'+ids.instructor+'"]');
  const choice=page.locator("[data-manager-choice]"), save=page.locator("[data-save-manager]");
  const bell=owner.locator("[data-journal-bell]");
  const resume=async (expected:number)=>{
    await owner.bringToFront();
    const response=owner.waitForResponse(r=>r.url()===rpc+"notifications");
    await owner.evaluate(()=>window.dispatchEvent(new Event("focus")));
    await response;
    if(expected) await expect(bell).toHaveAttribute("data-stage-help-count",String(expected));
    else await expect(bell).not.toHaveAttribute("data-stage-help-count",/\d+/);
  };
  try {
    await api.visit(owner,"education");
    await resume(0);
    await owner.locator('[data-mode="instructors"]').click();
    await expect(owner.locator("[data-assign-manager]")).toHaveCount(0);
    await page.bringToFront();
    await roster.click();
    await page.locator(".ja-tools input").fill("서강사");
    await page.locator("[data-manager-filter]").selectOption("unassigned");
    await open.press("Enter");
    await expect(choice).toBeFocused();
    await expect(choice.locator('option[value="'+ids.operator+'"]')).toHaveCount(0);
    await expect(save).toBeDisabled();
    await choice.selectOption(ids.staff);
    await page.keyboard.press("Escape");
    expect(api.writes).toHaveLength(0);
    await open.click();
    await choice.selectOption(ids.staff);
    await save.click();
    await expect(page.locator(".ja-confirmed")).toContainText("김담당");
    await expect(open).toHaveCount(0);
    await page.locator("[data-manager-filter]").selectOption("all");
    await expect(page.locator(".ja-manager")).toContainText("김담당");
    await page.screenshot({path:info.outputPath("roster.png")});
    await page.reload();
    await roster.click();
    await expect(page.locator(".ja-list")).toContainText("김담당");
    await resume(1);
    await bell.click();
    await owner.locator("dialog [data-journal-notices] a").click();
    await expect(owner.locator("#jw-session")).toHaveValue("2");
    await expect(owner.locator("[data-return]")).toBeVisible();
    await owner.locator('[data-mode="status"]').click();
    await owner.locator("[data-manager-filter]").selectOption("mine");
    await expect(owner.locator(".ja-list")).toContainText("김담당");
    await page.bringToFront();
    await page.setViewportSize({width:320,height:760});
    await open.click();
    await choice.selectOption(candidate);
    const dialog=page.locator(".ja-manager-dialog");
    await expect(dialog).toContainText("이담당");
    expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:info.outputPath("change.png")});
    api.collide();
    await save.click();
    await expect(dialog.locator('[role="alert"]')).toContainText("다른 곳");
    await expect(choice).toHaveValue(candidate);
    await page.locator("[data-cancel-manager]").click();
    await page.locator("[data-refresh]").click();
    await open.click();
    await choice.selectOption(candidate);
    await save.click();
    await expect(page.locator(".ja-confirmed")).toContainText("이담당");
    await resume(0);
    await page.bringToFront();
    await page.locator('[data-mode="status"]').click();
    await page.locator(".ja-tools input").fill("이담당");
    await expect(page.locator(".ja-list")).toContainText(title);
    await expect(page.locator(".ja-list")).toContainText("검토 대기");
    await roster.click();
    await open.click();
    await choice.selectOption("");
    await save.click();
    await expect(page.locator(".ja-confirmed")).toContainText("해제");
    await expect(page.locator(".ja-list")).not.toContainText("이담당");
    expect(api.writes).toHaveLength(4);
    expect(director.reads).toContain("notifications");
    expect(director.notificationCounts.every(count => count === 0)).toBe(true);
    await expectWorkBellOnly(page);
  } finally { await owner.close(); }
});

test("별도 허용된 전체관리자는 지정된 강사의 제출 알림만 받고 해제 뒤에도 전체관리 권한을 유지한다", async ({ page }) => {
  const api = scenario(true);
  const { service, notificationCounts } = await api.visit(page, "operator");
  const bell = page.locator('.admin-notification[data-go="알림"]');
  const roster = page.locator('[data-mode="instructors"]');
  const open = page.locator('[data-assign-manager="' + ids.instructor + '"]');
  const choice = page.locator("[data-manager-choice]");
  const save = page.locator("[data-save-manager]");
  await expect.poll(() => notificationCounts.at(-1)).toBe(0);
  await expectWorkBellOnly(page);

  await roster.click();
  await open.click();
  await expect(roster).toHaveText("강사별 담당자");
  const option = choice.locator('option[value="' + ids.operator + '"]');
  await expect(option).toHaveText("합성팀장 · 교육팀장");
  await choice.selectOption(ids.operator);
  await save.click();
  await expect(page.locator(".ja-confirmed")).toContainText("합성팀장");
  await expect.poll(() => notificationCounts.at(-1)).toBe(1);
  await expect(bell).toHaveAttribute("data-stage-help-count", "1");
  await expect(bell).toHaveAttribute("aria-label", /교육일지 1건/);
  await expect(page.locator("[data-journal-bell]")).toHaveCount(0);

  await bell.click();
  await expect(page.locator("main [data-stage-notification-list]")).toHaveCount(1);
  const link = page.locator("main [data-journal-notices] a");
  await expect(link).toHaveCount(1);
  await expect(link).toContainText(title);
  await expect(link).toContainText("서강사");
  await expect(link).toContainText("2강");
  await link.press("Enter");
  await expect(page).toHaveURL(({ searchParams: p }) => p.get("view") === "education-journal" &&
    p.get("journalProgram") === ids.program && p.get("journalInstructor") === ids.instructor && p.get("journalLesson") === "2");
  await expect(page.locator("#jw-session")).toHaveValue("2");
  await expect(page.locator('[data-sj-field="topic"]')).toHaveValue("두 번째 수업");
  await expect(page.locator('[data-action="review"]')).toBeVisible();
  await page.locator('[data-mode="status"]').click();
  await page.locator("[data-manager-filter]").selectOption("mine");
  await expect(page.locator(".ja-list")).toContainText("합성팀장");

  await roster.click();
  await open.click();
  await expect(choice).toHaveValue(ids.operator);
  await choice.selectOption("");
  await save.click();
  await expect(page.locator(".ja-confirmed")).toContainText("해제");
  await expect.poll(() => notificationCounts.at(-1)).toBe(0);
  await expectWorkBellOnly(page);
  await expect(open).toBeEnabled();
  await bell.click();
  await expect(page.locator("main [data-stage-notification-list]")).toHaveCount(1);
  await expect(page.locator("main [data-journal-notices] a")).toHaveCount(0);

  await goTo(page, "사용자·권한");
  await expect(page.locator("#role-page-access-workspace")).toBeVisible();
  await expect(page.locator("#aa-tab-operations")).toBeVisible();
  expect(service.commands).toEqual([]);
  expect(service.reads.every(read => read.actorId === ids.operator && read.role === "operator")).toBe(true);
  expect(api.writes).toMatchObject([
    { p_manager_id: ids.operator, p_expected_revision: 0 },
    { p_manager_id: null, p_expected_revision: 1 },
  ]);
});

test("deputy opens only the full submission status from a mobile menu and respects a role block",async({page},info)=>{
  await page.setViewportSize({width:320,height:740});
  const api=scenario();
  const {reads,service}=await api.visit(page,"deputy");
  await expect(page.locator(".jw-tabs [data-admin-only]")).toHaveText(["전체 제출 현황","교육 통계·인쇄"]);
  await page.locator("[data-journal-guide]").click();
  await expect(page.locator('.jg-guide[data-role="overview"]')).toBeVisible();
  await expect(page.locator(".jg-guide")).not.toContainText("담당자 지정 기준");
  await page.keyboard.press("Escape");
  await expect(page.locator(".ja-list")).toContainText("서강사");
  await expect(page.locator(".ja-list")).toContainText("2강");
  await expect(page.locator(".ja-list")).toContainText("검토 대기");
  await expect(page.locator(".jw-editor,[data-session],[data-assign-manager],[data-mode=edit],[data-mode=flex],[data-mode=instructors]")).toHaveCount(0);
  expect(await page.locator(".jw-frame").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("overview.png")});
  await page.locator('[data-mode="report"]').click();
  await expect(page.locator("[data-jr-print]").first()).toBeVisible();
  await expect(page.locator(".jw-editor,[data-session],[data-assign-manager]")).toHaveCount(0);
  expect(reads).toContain("overview");
  expect(reads.every(r=>r==="overview")).toBe(true);
  await goTo(page,"안내");
  service.blockedPages.set("deputy",["education-journal"]);
  await page.goto("/?view=education-journal");
  await expect(page.locator("#role-page-access-gate")).toContainText("차단");
  await expect(page.locator(".ja-list")).toHaveCount(0);
});

test("education staff open the journal guide by mouse or keyboard and read assignment rules at 320px",async({page},info)=>{
  const api=scenario();
  await api.visit(page,"education");
  const trigger=page.locator("[data-journal-guide]");
  const guide=page.locator('dialog[aria-labelledby="jg-title"]');
  await expect(trigger).toHaveAccessibleName("교육일지 사용법");
  await expect(page.locator(".jw-tabs [data-admin-only]")).toHaveText(["전체 제출 현황","교육 통계·인쇄","강사 명부"]);
  await expect(page.locator(".jw-writing button")).toHaveText(["일지 작성","특강·활동 일지"]);
  await expect(page.locator(".jp-summary")).toHaveCount(0);
  const status=page.locator('[data-mode="status"]');
  await expect(status).toHaveCSS("border-top-color","rgb(211, 106, 27)");
  await status.press("Enter");
  await expect(status).toHaveAttribute("aria-pressed","true");
  await expect(status).toHaveCSS("border-top-color","rgb(255, 144, 46)");
  await expect(page.locator(".ja-list")).toBeVisible();
  await page.screenshot({path:info.outputPath("management.png")});
  await trigger.click();
  await expect(guide).toBeVisible();
  await expect(guide).toHaveAccessibleName("교육일지 사용법");
  await expect(guide.locator(".jg-steps > li svg")).toHaveCount(4);
  await expect(guide.locator("details[open]")).toHaveCount(0);
  for (const label of ["내 담당","검토 대기","보완 요청","검토 완료","최종 승인"]) {
    await expect(guide).toContainText(label);
  }
  await page.screenshot({path:info.outputPath("journal-guide.png")});
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.setViewportSize({width:320,height:760});
  await trigger.press("Enter");
  await expect(guide).toBeVisible();
  const rules=guide.locator("details").filter({has:page.locator("summary",{hasText:"담당자 지정 기준"})});
  await rules.locator("summary").press("Enter");
  await expect(rules).toHaveJSProperty("open",true);
  for (const label of ["전체관리자","교육과정·시간표","기초자료 연결·교육일지"]) {
    await expect(rules).toContainText(label);
  }
  const bounds=await guide.evaluate(el=>({
    left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,overflow:el.scrollWidth-el.clientWidth,
  }));
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(320);
  expect(bounds.overflow).toBeLessThanOrEqual(1);
  await rules.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("journal-guide-rules-320.png")});
  await guide.getByRole("button",{name:"가이드 닫기",exact:true}).click();
  await expect(guide).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(api.writes).toHaveLength(0);
});
