import { enterSetting, applySetting } from "./staff-duty-editor-helper";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { dutyBoardPlan } from "../../src/staff-duty-board-api";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { dutyFixture } from "../staff-duty-fixture";
import { asActor, db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { expandCalendarStage, openCalendarRecord, scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const finance = "합성 교육비 증빙", education = "합성 교육 분류";
const expenseDomain = "education-receipts";
const middleTitle = "자료 정리", differentMiddle = "교육 일정 점검";
const financeTask = "finance-records", educationTask = "education-records";
const childTitle = "월말 증빙 모으기", directTitle = "회의 서류 확인", dotTitle = "지출 서류 대조";
const primaryName = "교육 실무자", partnerName = "합성 협업자", observerName = "합성 미참여자";

async function setupInstitution() {
  await setupDotPlanDatabase();
  await db.exec(await readFile("supabase/migrations/20261210103300_staff_duty_band_scope.sql", "utf8"));
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1),($2),($3),($4)", [ids.operator, ids.staff, ids.applicant, ids.teacher]);
  await db.query("insert into public.portal_memberships values ($1,$2,'coordinator')", [ids.project, ids.operator]);
  await db.query("insert into public.portal_foundation_operators values ($1,$2,true)", [ids.project, ids.operator]);
  for (const [actor, name] of [[ids.staff, primaryName], [ids.applicant, partnerName], [ids.teacher, observerName]]) {
    await db.query("insert into public.portal_access_accounts values ($1,$2,$3,'staff','active',false)", [ids.project, actor, name]);
  }

  // The education staff account cannot open the finance menu. Use a custom
  // institution category for its own supporting documents and keep the same
  // middle title under both accessible domains.
  const plan = dutyFixture(
    { id: financeTask, title: middleTitle, roleId: "educator", domainId: expenseDomain,
      checklist: [{ id: "optional-file-check", title: "기준 서류 확인", workType: null, schedule: null }] },
    { id: educationTask, title: middleTitle, roleId: "educator", domainId: "education" },
    { id: "review", title: differentMiddle, roleId: "educator", domainId: "education" },
  );
  plan.domains.push({id:expenseDomain,title:finance,menuKey:null});
  plan.domains.find(item => item.id === "education")!.title = education;
  await asActor(ids.operator, "select public.portal_staff_duty_board_save_v1($1,$2,null,$3,$4) result",
    [ids.project, ids.operator, randomUUID(), JSON.stringify(dutyBoardPlan(plan))]);
}

async function openCalendar(page: Page, actor: "staff" | "applicant", service: ReturnType<typeof workflowSqlService>) {
  await scenario(page, actor, []);
  await service.attachRpcs(page, ids[actor], [
    "portal_staff_duty_list_v1", "portal_staff_duty_command_v1", "portal_staff_duty_board_get_v1",
    "portal_staff_duty_defaults_get_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
    "portal_staff_workflow_command_v1", "portal_staff_workflow_flow_v1", "portal_staff_workflow_file_list_v1",
  ]);
  await page.reload();
  await expect(page.getByRole("region", { name: "업무 캘린더", exact: true })).toBeVisible();
}

async function captureRegistration(page: Page, filename: string) {
  const directory = process.env.STAFF_WORKFLOW_SCREENSHOTS;
  if (directory) await page.screenshot({ path: join(directory, filename) });
}

async function registration(page: Page) {
  await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
  return page.getByRole("dialog", { name: "새 업무", exact: true });
}

test("hierarchy entry stores the chosen board identity, optional child and private collaborators on one case across two calendars", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const service = workflowSqlService();
  const visibleDuties = async (actor: string) => (await service.run<{ tasks: SharedDuty[] }>(actor,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [ids.project, actor])).tasks;
  try {
    await setupInstitution();
    await openCalendar(page, "staff", service);
    const form = await registration(page);
    const major = form.getByRole("combobox", { name: "대분류(선택)", exact: true });
    const middle = form.getByRole("combobox", { name: "중분류 선택하기", exact: true });
    const child = form.getByRole("textbox", { name: "업무 명", exact: true });
    await expect(form.getByRole("textbox", { name: "업무명", exact: true })).toHaveCount(0);
    await expect(form.getByRole("textbox", { name: "업무 분류", exact: true })).toHaveCount(0);
    await enterSetting(form,"classification");
    await major.selectOption({ label: education });
    await expect(major.getByRole("option",{name:"예산·회계",exact:true})).toHaveCount(0);
    const matchingMiddle = middle.getByRole("option", { name: new RegExp(middleTitle) });
    await expect(matchingMiddle).toHaveCount(1);
    const educationOption = (await matchingMiddle.getAttribute("value"))!;
    await middle.selectOption(educationOption);
    await major.selectOption({ label: finance });
    await expect(middle.getByRole("option", { name: new RegExp(differentMiddle) })).toHaveCount(0);
    await expect(matchingMiddle).toHaveCount(1);
    const financeOption = (await matchingMiddle.getAttribute("value"))!;
    expect(financeOption).not.toBe(educationOption);
    await middle.selectOption(financeOption);
    await applySetting(form);
    await enterSetting(form,"stages");
    await expect(form.getByRole("button", { name: "분장표 하위업무 불러오기", exact: true })).toBeVisible();
    await applySetting(form);
    await expect(child).toBeEmpty();
    await form.getByRole("button", { name: "저장", exact: true }).click();
    await expect(form).toBeHidden();
    expect(await visibleDuties(ids.staff)).toMatchObject([{ title: middleTitle,
      structure: { section: finance, checklist: [] }, boardSource: { taskId: financeTask, itemId: null } }]);

    await registration(page);
    await enterSetting(form,"classification");
    await major.selectOption({ label: finance });
    await middle.selectOption(financeOption);
    await applySetting(form);
    await child.fill(childTitle);
    await enterSetting(form,"people");
    await expect(form.getByText("담당자 변경", { exact: true })).toHaveCount(0);
    await expect(form.locator(".duty-registration-sharing-guide")).toContainText("공동 담당자");
    await expect(form.locator(".duty-registration-sharing-guide")).toContainText("공유·협조");
    const participants = form.locator(".duty-registration-sharing > summary");
    await expect(participants).toHaveText("참여자1명");
    await expect(form.getByRole("checkbox", { name: new RegExp(partnerName) })).toBeHidden();
    await participants.focus();
    await participants.press("Enter");
    await expect(form.locator(".duty-registration-participant")).toContainText(primaryName);
    const coworkers = form.getByRole("group", { name: "함께 수행할 직원", exact: true });
    await coworkers.getByRole("checkbox", { name: new RegExp(partnerName) }).check();
    await expect(participants).toHaveText("참여자2명");
    await expect(form.locator(".duty-registration-participant").filter({ hasText: "공동 담당자" })).toContainText(partnerName);
    await expect(form.getByRole("checkbox", { name: /같은 팀에 공유/ })).not.toBeChecked();
    await captureRegistration(page, "registration-desktop.png");
    await applySetting(form);
    await enterSetting(form,"stages");
    await form.getByRole("button", { name: "새로 설계", exact: true }).click();
    await form.getByRole("button", { name: /^1단계 펼치기/ }).click();
    const firstStage = form.locator("[data-workflow-stage-plan]").first();
    await firstStage.locator(":scope > summary").click();
    await firstStage.getByRole("button", { name: "1단계 점업무 추가", exact: true }).click();
    await firstStage.getByRole("textbox", { name: "1단계 1번 점업무명", exact: true }).fill(dotTitle);
    await applySetting(form);
    await form.getByRole("button", { name: "저장", exact: true }).click();
    const confirmation = form.getByRole("group", {name: "담당·공유 확인"});
    await expect(confirmation).toContainText(partnerName);
    await expect(confirmation).toContainText("팀 공유 안 함");
    expect((await visibleDuties(ids.applicant)).some(task => task.title === childTitle)).toBe(false);
    await confirmation.getByRole("button", {name: "담당·공유 확인 후 저장"}).click();
    await expect(form).toBeHidden();

    const [shared] = (await visibleDuties(ids.staff)).filter(task => task.title === childTitle);
    expect(shared).toMatchObject({ title: childTitle, visibility: "private", assignmentRole: "primary", assigneeId: ids.staff,
      coAssignees: [{ id: ids.applicant, name: partnerName }], boardSource: { taskId: financeTask, itemId: null },
      structure: { section: finance } });
    expect(await visibleDuties(ids.applicant)).toMatchObject([{ id: shared.id, assignmentRole: "coassignee" }]);
    expect(await visibleDuties(ids.teacher)).toEqual([]);
    const workflows = (actor: string) => service.run<{ cases: { id: string }[] }>(actor,
      "select public.portal_staff_workflow_list_v1($1,$2) result", [ids.project, actor]);
    for (const actor of [ids.operator, ids.staff, ids.applicant])
      expect((await workflows(actor)).cases.map(row => row.id)).toEqual([shared.id]);
    expect((await workflows(ids.teacher)).cases).toEqual([]);

    const coworker = await mobile.newPage();
    await openCalendar(coworker, "applicant", service);
    const agenda = coworker.locator(".shared-duty-calendar-agenda");
    await expect(agenda.getByRole("button", { name: "업무 상세 보기 · " + childTitle, exact: true })).toHaveCount(1);
    const drawer = await openCalendarRecord(coworker, childTitle);
    const summary = drawer.getByRole("region", { name: "업무 기본 정보", exact: true });
    await expect(summary.locator(".shared-duty-drawer-kicker")).toContainText("대분류" + finance);
    await expect(summary.locator("dl > div").filter({ has: coworker.getByText("중분류", { exact: true }) }).locator("dd")).toHaveText(middleTitle);
    await expect(drawer.getByRole("heading", { name: childTitle, exact: true })).toBeVisible();
    await expect(summary.getByText("체크 항목", { exact: true })).toHaveCount(0);
    const people = summary.locator("dl > div").filter({ has: coworker.getByText("담당자", { exact: true }) }).locator("dd");
    await expect(people).toContainText(primaryName);
    await expect(people).toContainText(partnerName);
    await expect(drawer.getByRole("heading", { name: "진행 타임라인", exact: true })).toBeVisible();
    await expandCalendarStage(drawer, "prepare");
    await expect(drawer.getByRole("button", { name: "점 업무 더보기 · " + dotTitle, exact: true })).toHaveCount(0);
    const mark = "점 업무 완료 · " + dotTitle, undo = "점 업무 완료 취소 · " + dotTitle;
    await drawer.getByRole("button", { name: mark, exact: true }).click();
    await expect(drawer.getByRole("button", { name: undo, exact: true })).toBeEnabled();
    await page.reload();
    let ownerDrawer = await openCalendarRecord(page, childTitle);
    await expandCalendarStage(ownerDrawer, "prepare");
    await expect(ownerDrawer.getByRole("button", { name: undo, exact: true })).toBeEnabled();
    await drawer.getByRole("button", { name: undo, exact: true }).click();
    await expect(drawer.getByRole("button", { name: mark, exact: true })).toBeEnabled();
    await page.reload();
    ownerDrawer = await openCalendarRecord(page, childTitle);
    await expandCalendarStage(ownerDrawer, "prepare");
    await expect(ownerDrawer.getByRole("button", { name: mark, exact: true })).toBeEnabled();
    await drawer.getByRole("button", { name: "닫기", exact: true }).click();

    const direct = await registration(coworker);
    await enterSetting(direct,"classification");
    await direct.getByRole("combobox", { name: "대분류(선택)", exact: true }).selectOption({ label: education });
    await applySetting(direct);
    await direct.getByRole("textbox", { name: "업무 명", exact: true }).fill(directTitle);
    await enterSetting(direct,"schedule");
    await direct.getByRole("switch", { name: "반복 업무로 표시", exact: true }).check();
    await direct.getByRole("combobox", { name: "반복 주기", exact: true }).selectOption("weekly");
    await applySetting(direct);
    await captureRegistration(coworker, "registration-mobile.png");
    await direct.getByRole("button", { name: "저장", exact: true }).click();
    await expect(direct).toBeHidden();
    const custom = (await visibleDuties(ids.applicant)).find(task => task.title === directTitle);
    expect(custom).toMatchObject({ assigneeId: ids.applicant, title: directTitle, calendar: { recurring: true, repeat: "weekly" }, structure: { section: education, checklist: [] } });
    expect(custom?.boardSource).toBeFalsy();
    expect((await visibleDuties(ids.staff)).map(task => task.title)).not.toContain(directTitle);
  } finally {
    await mobile.close();
    await db.close();
  }
});

test("calendar chooses the map procedure by the board identity and edits only the active draft", async ({page}) => {
  test.setTimeout(90_000);
  const service = workflowSqlService();
  const base = {category:"general",revision:1,domainKey:expenseDomain,section:finance,middleTitle,
    steps:[{key:"prepare",title:"계약 원본 대조",requirement:"required",subtasks:[{key:"file",title:"첨부 확인",important:true,done:false}]},
      {key:"closing",title:"증빙 정리",requirement:"optional"}]};
  try {
    await setupInstitution();
    await openCalendar(page, "staff", service);
    await page.route("**/rest/v1/rpc/portal_staff_workflow_procedure_list_v1", route => route.fulfill({json:{procedures:[
      {...base,id:randomUUID(),boardTaskId:financeTask},
      {...base,id:randomUUID(),boardTaskId:educationTask,domainKey:"education",section:education,
        steps:[{key:"edu",title:"교육 일정 확인",requirement:"required"}]},
    ]}}));
    await page.reload();
    const form = await registration(page);
    const major = form.getByRole("combobox",{name:"대분류(선택)",exact:true});
    const middle = form.getByRole("combobox",{name:"중분류 선택하기"});
    await enterSetting(form,"classification");
    await major.selectOption({label:finance});
    await middle.selectOption(financeTask);
    await applySetting(form);
    await enterSetting(form,"stages");
    await form.getByRole("button",{name:/^1단계 펼치기/}).click();
    await expect(form.getByLabel("단계 1",{exact:true})).toHaveValue("계약 원본 대조");
    await form.getByLabel("단계 1",{exact:true}).fill("이번 달 원본 확인");
    await form.getByRole("button",{name:"1단계 아래로 이동"}).click();
    await expect(form.getByLabel("단계 2",{exact:true})).toHaveValue("이번 달 원본 확인");
    const stage = form.locator("[data-workflow-stage-plan=prepare]");
    await stage.locator(":scope > summary").click();
    await stage.getByLabel("2단계 1번 점업무명").fill("이번 회차 첨부");
    await stage.getByRole("button",{name:"2단계 점업무 추가"}).click();
    await stage.getByLabel("2단계 2번 점업무명").fill("서명 확인");
    await applySetting(form);
    await enterSetting(form,"classification");
    await major.selectOption({label:education});
    const review = form.getByRole("alert").filter({hasText:"이번 업무에 작성한 단계"});
    await expect(review).toBeVisible();
    await review.getByRole("button",{name:"현재 분류 유지"}).click();
    await expect(major).toHaveValue(finance);
    await applySetting(form);
    await enterSetting(form,"stages");
    await expect(form.getByLabel("단계 2",{exact:true})).toHaveValue("이번 달 원본 확인");
    await applySetting(form);
    await enterSetting(form,"classification");
    await major.selectOption({label:education});
    await review.getByRole("button",{name:"분류 변경"}).click();
    await middle.selectOption(educationTask);
    await applySetting(form);
    await enterSetting(form,"stages");
    await form.getByRole("button",{name:/^1단계 펼치기/}).click();
    await expect(form.getByLabel("단계 1",{exact:true})).toHaveValue("교육 일정 확인");
    await applySetting(form);
    await enterSetting(form,"classification");
    await major.selectOption({label:finance});
    await middle.selectOption(financeTask);
    await applySetting(form);
    await enterSetting(form,"stages");
    await form.getByRole("button",{name:/^1단계 펼치기/}).click();
    await expect(form.getByLabel("단계 1",{exact:true})).toHaveValue("계약 원본 대조");
    await stage.locator(":scope > summary").click();
    await expect(stage.getByLabel("1단계 1번 점업무명")).toHaveValue("첨부 확인");
    await expect(stage.getByLabel("1단계 2번 점업무명")).toHaveCount(0);
  } finally { await db.close(); }
});
