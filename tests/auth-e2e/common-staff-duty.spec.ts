import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty, SharedDutyCommand } from "../../src/shared-staff-duty-api";
import { staffDutyPage, staffDutyView } from "../../src/staff-duty-access";
import type { DutyPlan } from "../../src/staff-duty-model";
import { dutyStorageKey } from "../../src/staff-duty-storage";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { dutyFixture } from "../staff-duty-fixture";
import { goTo } from "../ui-navigation";

const dutiesUrl = "https://gbqmrsyjxdoyusfcjlna.supabase.co/rest/v1/rpc/portal_staff_duty_";
const staffName = "합성 직원", managerName = "합성 관리자";
const taskId = "98000000-0000-4000-8000-000000000001";
const now = "2026-11-30T02:01:00Z";

function sharedDutiesFixture() {
  const tasks: SharedDuty[] = [];
  const commands: SharedDutyCommand[] = [];
  const people = [
    { id: ids.operator, name: managerName, team: null },
    { id: ids.staff, name: staffName, team: "교육팀" },
  ];
  return {
    commands,
    async attach(page: Page, isManager: boolean) {
      const actor = isManager ? people[0] : people[1];
      await page.route(dutiesUrl + "list_v1", route => {
        const args = route.request().postDataJSON();
        expect(args).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: actor.id });
        expect(isManager ? ["mine", "institution"] : ["mine"]).toContain(args.p_view);
        const all = args.p_view === "institution";
        return route.fulfill({ json: {
          canManage: isManager, actorName: actor.name, actorTeam: actor.team, assignees: all ? people : [],
          tasks: all ? tasks : tasks.filter(task => task.assigneeId === actor.id || task.visibility === "team" && actor.team && people.find(person => person.id === task.assigneeId)?.team === actor.team),
        } });
      });
      await page.route(dutiesUrl + "command_v1", route => {
        const args = route.request().postDataJSON();
        expect(args).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: actor.id });
        expect(args.p_request_id).toMatch(/^[\da-f-]{36}$/);
        const command = args.p_command as SharedDutyCommand;
        commands.push(command);
        if (command.op === "create") {
          expect(isManager || command.assigneeId === actor.id).toBeTruthy();
          const assignee = people.find(person => person.id === command.assigneeId)!;
          tasks.push({
            id: taskId, title: command.title, assigneeId: assignee.id, assigneeName: assignee.name,
            dueOn: command.dueOn, visibility: command.visibility, assignedByName: actor.name,
            assignedAt: now, completedByName: null, completedAt: null, structure: command.structure ?? null,
          });
          return route.fulfill({ json: { id: taskId } });
        }
        const task = tasks.find(item => item.id === command.id)!;
        expect(task.assigneeId).toBe(actor.id);
        task.completedByName = actor.name;
        task.completedAt = now;
        return route.fulfill({ json: { id: task.id } });
      });
    },
  };
}

async function putBoard(page: Page, plan: DutyPlan) {
  const scope = { userId: ids.operator, projectId: ids.project };
  const key = dutyStorageKey(scope);
  return page.evaluate(({ key, plan, scope }) => {
    const raw = JSON.stringify({ storageVersion: 2, ...scope, revision: "synthetic-before", plan });
    localStorage.setItem(key, raw);
    return { key, raw };
  }, { key, plan, scope });
}

for (const mobile of [false, true]) test(`approved staff open common duties without reading personnel data (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const service = rolePageRouteService("education");
  await service.attach(page);
  await sharedDutiesFixture().attach(page, false);
  let rosterReads = 0;
  page.on("request", request => { if (request.url().includes("/rpc/portal_staff_directory_")) rosterReads++; });

  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  await expect(page).toHaveURL(new RegExp(`view=${staffDutyView}`));
  const workspace = page.getByRole("region", { name: "공통업무 통합 업무분장" });
  await expect(workspace.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
  await expect(workspace.getByRole("button", { name: "내 업무 등록" })).toBeEnabled();
  await expect(workspace.getByRole("heading", { name: "기관 업무 배정", exact: true })).toHaveCount(0);
  await expect(workspace.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
  await expect(page.locator("#staff-duty-workspace")).toBeHidden();
  await workspace.locator("[data-common-duty-draft] > summary").click();
  await expect(page.locator("#staff-duty-workspace")).toContainText("브라우저 초안");
  await expect(workspace.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
  await expect(workspace.getByRole("tab", { name: "직책별 미리보기" })).toHaveCount(0);
  await expect(page.locator("#staff-directory-workspace")).toHaveCount(0);
  expect(rosterReads).toBe(0);

  service.failRead(ids.staff, "42501");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(workspace).toHaveCount(0);
  expect(rosterReads).toBe(0);
});

test("outsiders cannot use the direct common duties address", async ({ page }) => {
  const service = rolePageRouteService();
  await service.attach(page);
  await page.goto(`/?view=${staffDutyView}`);
  await expect(page.locator("#staff-duty-workspace")).toHaveCount(0);
  await loginAccessActor(page, "teacher");
  await page.goto(`/?view=${staffDutyView}`);
  await expect(page.getByText("현재 기관에서 승인된 내부직원 계정만 이용할 수 있습니다.")).toBeVisible();
  await expect(page.locator("#staff-duty-workspace")).toHaveCount(0);
});

test("verified director opens the personal checklist from home without reading personnel data", async ({ page }) => {
  const service = rolePageRouteService();
  await service.attach(page);
  await sharedDutiesFixture().attach(page, true);
  let rosterReads = 0;
  page.on("request", request => { if (request.url().includes("/rpc/portal_staff_directory_")) rosterReads++; });
  await loginAccessActor(page, "operator");
  await page.goto("/");
  const checklist = page.getByRole("link", { name: /오늘의 업무 체크리스트/ });
  await expect(checklist).toHaveAttribute("href", `?view=${staffDutyView}&dutyView=personal`);
  await checklist.click();
  await expect(page).toHaveURL(new RegExp(`view=${staffDutyView}&dutyView=personal`));
  await expect(page.getByRole("region", { name: "공통업무 통합 업무분장" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
  expect(rosterReads).toBe(0);
});

test("one shared workspace copies a saved board task and its children only on explicit assignment", async ({ browser }) => {
  const managerContext = await browser.newContext({ viewport: { width: 1109, height: 900 } });
  const staffContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const manager = await managerContext.newPage(), staff = await staffContext.newPage();
  const fixture = sharedDutiesFixture();
  const title = "합성 프로그램 준비";
  const today = seoulToday();
  const checklist = [
    { id: "synthetic-child-one", title: "합성 교실 점검", workType: "primary" as const, schedule: null },
    { id: "synthetic-child-two", title: "합성 준비물 대조", workType: "secondary" as const, schedule: null },
  ];
  const plan = dutyFixture({ title, domainId: "education", workType: "primary", checklist });
  const section = plan.domains.find(domain => domain.id === "education")!;
  section.title = "합성 교육운영 분류";
  try {
    await rolePageRouteService().attach(manager);
    await rolePageRouteService().attach(staff);
    await fixture.attach(manager, true);
    await fixture.attach(staff, false);
    await loginAccessActor(manager, "operator");
    await loginAccessActor(staff, "staff");
    const savedDraft = await putBoard(manager, plan);
    await manager.goto(`/?view=${staffDutyView}&dutyView=plan`);
    await goTo(staff, staffDutyPage);
    const adminPanel = manager.locator(".common-duty-shared");
    const staffPanel = staff.locator(".common-duty-shared");
    await expect(adminPanel.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
    await expect(staffPanel.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
    await expect(manager.locator("#staff-duty-workspace")).toBeVisible();
    await expect(staffPanel.getByText(title, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
    await adminPanel.getByRole("button", { name: "업무 배정", exact: true }).click();
    const templates = adminPanel.getByRole("combobox", { name: "분장표에서 불러오기" });
    const option = templates.locator("option").filter({ hasText: title });
    await expect(option).toHaveCount(1);
    await templates.selectOption(await option.getAttribute("value") as string);
    await expect(adminPanel.getByRole("textbox", { name: "업무명", exact: true })).toHaveValue(title);
    await adminPanel.getByRole("combobox", { name: "담당자", exact: true }).selectOption(ids.staff);
    await adminPanel.getByLabel("마감일", { exact: true }).fill(today);
    expect(fixture.commands).toEqual([]);
    await adminPanel.getByRole("button", { name: "배정 저장", exact: true }).click();
    await expect.poll(() => fixture.commands).toEqual([{
      op: "create", title, assigneeId: ids.staff, dueOn: today, visibility: "private",
      structure: { section: section.title, workType: "primary", checklist: checklist.map(({ title, workType }) => ({ title, workType })) },
    }]);
    await expect(adminPanel.getByRole("list", { name: `${title} 하위업무` }).getByRole("listitem")).toHaveText(checklist.map(item => new RegExp(item.title)));
    await expect(adminPanel.getByText(section.title, { exact: true })).toBeVisible();
    await adminPanel.getByRole("button", { name: "내 업무", exact: true }).click();
    await expect(adminPanel.getByText(title, { exact: true })).toHaveCount(0);
    await adminPanel.getByRole("button", { name: "전체 업무", exact: true }).click();
    await expect(adminPanel.getByText(title, { exact: true })).toBeVisible();
    await expect(adminPanel.getByRole("button", { name: `완료 · ${title}`, exact: true })).toHaveCount(0);

    await staffPanel.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect(staffPanel.getByText(section.title, { exact: true })).toBeVisible();
    await expect(staffPanel.getByRole("list", { name: `${title} 하위업무` }).getByRole("listitem")).toHaveText(checklist.map(item => new RegExp(item.title)));
    expect(await staff.evaluate(key => localStorage.getItem(key), savedDraft.key)).toBeNull();
    await staffPanel.getByRole("button", { name: `완료 · ${title}`, exact: true }).click();
    await expect.poll(() => fixture.commands.at(-1)).toEqual({ op: "complete", id: taskId });
    await manager.reload();
    await adminPanel.getByRole("button", { name: "전체 업무", exact: true }).click();
    await adminPanel.getByRole("button", { name: "완료 기록 1건", exact: true }).click();
    await adminPanel.getByLabel(`완료 기록 · ${title}`, { exact: true }).click();
    await expect(adminPanel.getByText(staffName, { exact: false }).last()).toBeVisible();
    await expect(adminPanel.getByRole("list", { name: `${title} 하위업무` })).toBeVisible();
    expect(await manager.evaluate(key => localStorage.getItem(key), savedDraft.key)).toBe(savedDraft.raw);
  } finally {
    await staffContext.close();
    await managerContext.close();
  }
});

test("the board stages title drag until O is pressed and requires an explicit work type", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 900 });
  await rolePageRouteService().attach(page);
  await sharedDutiesFixture().attach(page, true);
  await loginAccessActor(page, "operator");
  const plan = dutyFixture({ title: "합성 분류 보호", domainId: "education", roleId: "director" });
  const education = plan.domains.find(domain => domain.id === "education")!;
  const finance = plan.domains.find(domain => domain.id === "finance")!;
  plan.domains = [education, finance, ...plan.domains.filter(domain => domain.id !== "education" && domain.id !== "finance")];
  const savedDraft = await putBoard(page, plan);
  const saved = () => page.evaluate(key => localStorage.getItem(key), savedDraft.key);
  await page.goto(`/?view=${staffDutyView}&dutyView=plan`);
  const board = page.locator("#staff-duty-workspace");
  const categoryTitle = board.locator('[data-drag-domain="education"] .dp-domain-title');
  await expect(categoryTitle).toHaveText("교육운영");
  expect(await categoryTitle.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return { mode: getComputedStyle(node).writingMode, lines: range.getClientRects().length };
  })).toEqual({ mode: "horizontal-tb", lines: 1 });
  await expect(board.locator("[data-domain-up], [data-domain-down], .dp-hint, #dp-board-resize-help")).toHaveCount(0);
  await expect(board).not.toContainText("일정·주·부 구분은 각 업무의 설정에서 확인하세요.");
  await expect(board.locator('[data-delete-domain="education"]')).toBeDisabled();
  await expect(board.locator('[data-delete-domain="finance"]')).toBeEnabled();
  await page.evaluate(() => {
    const from = document.querySelector('[data-drag-domain="finance"] .dp-domain-title')!;
    const to = document.querySelector('[data-domain-row="education"]')!;
    const dataTransfer = new DataTransfer();
    const rect = to.getBoundingClientRect();
    from.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer }));
    to.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer, clientY: rect.top + 1 }));
    to.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer, clientY: rect.top + 1 }));
    from.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
  });
  await expect(board.locator(".dp-table tbody [data-domain-row]").first()).toHaveAttribute("data-domain-row", "finance");
  await expect(board.locator("#dp-save")).toBeEnabled();
  expect(await saved()).toBe(savedDraft.raw);
  await board.locator("#dp-save").click();
  const decision = page.locator("#dp-save-dialog");
  await expect(decision).toContainText("변경된 내용을 저장하시겠습니까?");
  await decision.locator("#dp-save-cancel").click();
  await expect(decision).toBeHidden();
  await expect(board.locator(".dp-table tbody [data-domain-row]").first()).toHaveAttribute("data-domain-row", "finance");
  expect(await saved()).toBe(savedDraft.raw);

  for (const [kind, heading] of [["primary", "합성 주업무"], ["secondary", "합성 부업무"]] as const) {
    await board.locator(`[data-new-in="education"][data-new-work-type="${kind}"]`).click();
    await expect(page.locator("#dp-dialog-worktype")).toHaveValue(kind);
    await page.locator("#dp-dialog-title").fill(heading);
    await page.locator('#dp-dialog-form button[type="submit"]').click();
    expect(await saved()).toBe(savedDraft.raw);
  }
  await board.locator("#dp-save").click();
  await decision.locator("#dp-save-confirm").click();
  await expect(board.locator("#dp-save")).toBeDisabled();
  const persisted = JSON.parse((await saved())!).plan as DutyPlan;
  expect(persisted.domains.slice(0, 2).map(domain => domain.id)).toEqual(["finance", "education"]);
  expect(persisted.tasks.slice(-2).map(({ title, domainId, workType }) => ({ title, domainId, workType }))).toEqual([
    { title: "합성 주업무", domainId: "education", workType: "primary" },
    { title: "합성 부업무", domainId: "education", workType: "secondary" },
  ]);
  await page.reload();
  await expect(board.locator(".dp-table tbody [data-domain-row]").first()).toHaveAttribute("data-domain-row", "finance");
});
