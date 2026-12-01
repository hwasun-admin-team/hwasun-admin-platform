import { expect, test, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty, SharedDutyCommand } from "../../src/shared-staff-duty-api";
import { staffDutyPage, staffDutyView } from "../../src/staff-duty-access";
import type { DutyPlan } from "../../src/staff-duty-model";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { dutyStorageKey } from "../../src/staff-duty-storage";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { dutyFixture } from "../staff-duty-fixture";
import { goTo } from "../ui-navigation";

const dutiesUrl = "https://gbqmrsyjxdoyusfcjlna.supabase.co/rest/v1/rpc/portal_staff_duty_";
const staffName = "합성 직원", managerName = "합성 관리자";
const teammate = { id: "91000000-0000-4000-8000-000000000010", name: "합성 교육팀 동료", team: "교육팀" };
const taskId = "98000000-0000-4000-8000-000000000001";
const now = "2026-11-30T02:01:00Z";

function sharedDutiesFixture(initialTasks: SharedDuty[] = []) {
  const tasks = [...initialTasks];
  const commands: SharedDutyCommand[] = [];
  const people = [
    { id: ids.operator, name: managerName, team: null },
    { id: ids.staff, name: staffName, team: "교육팀" },
    ...(initialTasks.some(task => task.assigneeId === teammate.id) ? [teammate] : []),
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
        if (command.op === "completeSubtask") {
          expect(command.expectedRevision).toBe(task.revision ?? 1);
          const checklist = task.structure!.checklist;
          expect(checklist[command.childIndex]).toBeDefined();
          const completedSubtasks = task.completedSubtasks ?? [];
          expect(completedSubtasks.some(item => item.index === command.childIndex)).toBe(false);
          task.completedSubtasks = [...completedSubtasks, {
            index: command.childIndex, completedAt: now, completedByName: actor.name,
          }];
          task.revision = command.expectedRevision + 1;
          if (task.completedSubtasks.length < checklist.length) {
            return route.fulfill({ json: { id: task.id, revision: task.revision } });
          }
        }
        task.completedByName = actor.name;
        task.completedAt = now;
        return route.fulfill({ json: { id: task.id, revision: task.revision } });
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

function calendar(panel: Locator) {
  return panel.getByRole("region", { name: "업무 캘린더", exact: true });
}

async function openWorkList(panel: Locator) {
  await panel.getByRole("button", { name: "목록·완료 체크", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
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
  await expect(calendar(workspace)).toBeVisible();
  await expect(workspace.getByRole("button", { name: "내 업무 등록" })).toBeEnabled();
  await expect(workspace.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
  await expect(workspace.locator("[data-common-duty-draft], #staff-duty-workspace")).toHaveCount(0);
  await openWorkList(workspace);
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

test("verified director opens the personal calendar from home without reading personnel data", async ({ page }) => {
  const service = rolePageRouteService();
  await service.attach(page);
  await sharedDutiesFixture().attach(page, true);
  let rosterReads = 0;
  page.on("request", request => { if (request.url().includes("/rpc/portal_staff_directory_")) rosterReads++; });
  await loginAccessActor(page, "operator");
  await page.goto("/");
  const entry = page.getByRole("link", { name: /나의 업무 캘린더/ });
  await expect(entry).toHaveAttribute("href", `?view=${staffDutyView}&dutyView=personal`);
  await entry.click();
  await expect(page).toHaveURL(new RegExp(`view=${staffDutyView}&dutyView=personal`));
  await expect(calendar(page.getByRole("region", { name: "공통업무 통합 업무분장" }))).toBeVisible();
  expect(rosterReads).toBe(0);
});

test("personal calendar opens first and uses the signed-in assignee while administrators can filter all", async ({ browser }) => {
  const managerContext = await browser.newContext({ viewport: { width: 1109, height: 900 } });
  const staffContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const manager = await managerContext.newPage(), staff = await staffContext.newPage();
  const today = seoulToday(), tomorrow = dutyDateAdd(today, 1);
  const selfTitle = "합성 직원 오늘 업무", nextTitle = "합성 직원 다음 날 업무";
  const teamTitle = "합성 동료의 팀 공유 업무", managerTitle = "합성 관리자 내부 업무";
  const seed = [
    { title: selfTitle, assigneeId: ids.staff, assigneeName: staffName, dueOn: today, visibility: "private" },
    { title: nextTitle, assigneeId: ids.staff, assigneeName: staffName, dueOn: tomorrow, visibility: "private" },
    { title: teamTitle, assigneeId: teammate.id, assigneeName: teammate.name, dueOn: today, visibility: "team" },
    { title: managerTitle, assigneeId: ids.operator, assigneeName: managerName, dueOn: today, visibility: "private" },
  ] as const;
  const fixture = sharedDutiesFixture(seed.map((task, index) => ({
    ...task, id: `98000000-0000-4000-8000-00000000000${index + 2}`,
    assignedByName: managerName, assignedAt: now, structure: null, completedByName: null, completedAt: null,
  })));
  const personalRoute = `/?view=${staffDutyView}&dutyView=personal`;
  const adminPanel = manager.locator(".common-duty-shared"), staffPanel = staff.locator(".common-duty-shared");
  const managerCalendar = calendar(adminPanel), staffCalendar = calendar(staffPanel);
  const managerAgenda = managerCalendar.locator(".shared-duty-calendar-agenda");
  const staffAgenda = staffCalendar.locator(".shared-duty-calendar-agenda");
  const day = (panel: Locator, date: string) => panel.locator(`[data-shared-calendar-date="${date}"]`);
  try {
    await Promise.all([
      rolePageRouteService().attach(manager), rolePageRouteService("education").attach(staff),
    ]);
    await Promise.all([fixture.attach(manager, true), fixture.attach(staff, false)]);
    await Promise.all([loginAccessActor(manager, "operator"), loginAccessActor(staff, "staff")]);
    await Promise.all([manager.goto(personalRoute), staff.goto(personalRoute)]);
    for (const [panel, workCalendar] of [[adminPanel, managerCalendar], [staffPanel, staffCalendar]]) {
      await expect(panel.getByRole("heading", { name: "나의 업무", exact: true })).toBeVisible();
      await expect(panel.getByRole("button", { name: "캘린더", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(workCalendar).toBeVisible();
      await expect(day(workCalendar, today)).toHaveAttribute("aria-current", "date");
      await expect(panel.getByRole("heading", { name: "오늘", exact: true })).toHaveCount(0);
    }
    await expect(staffAgenda.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(day(staffCalendar, today)).toHaveAccessibleName(/업무 1건/);
    expect(await staffCalendar.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect(await staff.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    const touchTarget = await day(staffCalendar, today).boundingBox();
    expect(touchTarget?.width).toBeGreaterThanOrEqual(40);
    expect(touchTarget?.height).toBeGreaterThanOrEqual(44);
    await expect(staffPanel.getByText(teamTitle, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByText(managerTitle, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("combobox", { name: "담당자별 보기", exact: true })).toHaveCount(0);
    await day(staffCalendar, today).press("ArrowRight");
    await expect(day(staffCalendar, tomorrow)).toHaveAttribute("aria-pressed", "true");
    await expect(day(staffCalendar, tomorrow)).toBeFocused();
    await expect(staffAgenda.getByText(nextTitle, { exact: true })).toBeVisible();
    await expect(staffAgenda.getByText(selfTitle, { exact: true })).toHaveCount(0);
    await day(staffCalendar, today).tap();
    await expect(staffAgenda.getByText(selfTitle, { exact: true })).toBeVisible();

    await expect(managerAgenda.getByText(managerTitle, { exact: true })).toBeVisible();
    await expect(managerCalendar.getByText(selfTitle, { exact: true })).toHaveCount(0);
    await adminPanel.getByRole("button", { name: "전체 업무", exact: true }).click();
    await expect(day(managerCalendar, today)).toHaveAccessibleName(/업무 3건/);
    for (const title of [managerTitle, selfTitle, teamTitle]) {
      await expect(managerAgenda.getByText(title, { exact: true })).toBeVisible();
    }
    await adminPanel.getByRole("combobox", { name: "담당자별 보기", exact: true }).selectOption(ids.staff);
    await expect(managerAgenda.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(managerCalendar.getByText(managerTitle, { exact: true })).toHaveCount(0);
    await expect(managerCalendar.getByText(teamTitle, { exact: true })).toHaveCount(0);

    await openWorkList(staffPanel);
    const todayList = staffPanel.getByRole("region", { name: "오늘", exact: true });
    await expect(todayList.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(todayList.getByText(teamTitle, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByText(teamTitle, { exact: true })).toBeHidden();
    await staffPanel.getByText(/팀에서 공유한 업무/).click();
    await expect(staffPanel.getByText(teamTitle, { exact: true })).toBeVisible();
    await expect(staffPanel.getByRole("button", { name: `완료 · ${teamTitle}`, exact: true })).toHaveCount(0);

    await staff.goto(`/?view=${staffDutyView}&dutyView=admin&dutyRole=director`);
    await expect(staffAgenda.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(staff.locator("[data-common-duty-draft], #staff-duty-workspace")).toHaveCount(0);
    await expect(staffPanel.getByText(managerTitle, { exact: true })).toHaveCount(0);
    await expect(staff).not.toHaveURL(/dutyView=admin|dutyRole=/);
    expect(fixture.commands).toEqual([]);
  } finally {
    await Promise.all([staffContext.close(), managerContext.close()]);
  }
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
    const adminList = adminPanel.locator(".shared-duty-groups");
    await openWorkList(adminPanel);
    await openWorkList(staffPanel);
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
    await expect(adminList.getByText(title, { exact: true })).toHaveCount(0);
    await adminPanel.getByRole("button", { name: "전체 업무", exact: true }).click();
    await expect(adminList.getByText(title, { exact: true })).toBeVisible();
    await expect(adminPanel.getByRole("button", { name: `완료 · ${title}`, exact: true })).toHaveCount(0);

    await staffPanel.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect(staffPanel.getByText(section.title, { exact: true })).toBeVisible();
    await expect(staffPanel.getByRole("list", { name: `${title} 하위업무` }).getByRole("listitem")).toHaveText(checklist.map(item => new RegExp(item.title)));
    expect(await staff.evaluate(key => localStorage.getItem(key), savedDraft.key)).toBeNull();
    await expect(staffPanel.getByRole("button", { name: `완료 · ${title}`, exact: true })).toHaveCount(0);
    for (const [childIndex, child] of checklist.entries()) {
      const complete = staffPanel.getByRole("button", { name: `완료 · ${child.title}`, exact: true });
      await complete.click();
      await expect.poll(() => fixture.commands.at(-1)).toEqual({
        op: "completeSubtask", id: taskId, childIndex, expectedRevision: childIndex + 1,
      });
      await expect(complete).toHaveCount(0);
    }
    await expect(staffPanel.getByRole("button", { name: "완료 기록 1건", exact: true })).toBeVisible();
    await manager.reload();
    await adminPanel.getByRole("button", { name: "전체 업무", exact: true }).click();
    await openWorkList(adminPanel);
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
