import { expect, test, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty, type SharedDutyCommand } from "../../src/shared-staff-duty-api";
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

function sharedDutiesFixture(initialTasks: SharedDuty[] = [], publishedPlan?: DutyPlan) {
  let board = publishedPlan ? { revision: "91000000-0000-4000-8000-000000000015", plan: publishedPlan, updatedAt: now } : null;
  const tasks = [...initialTasks];
  const commands: SharedDutyCommand[] = [];
  const people = [
    { id: ids.operator, name: managerName, team: null },
    { id: ids.staff, name: staffName, team: "교육팀" },
    ...(initialTasks.some(task => task.assigneeId === teammate.id) ? [teammate] : []),
  ];
  return {
    commands,
    get tasks() { return structuredClone(tasks); },
    get publishedBoard() { return board; },
    async attach(page: Page, isManager: boolean) {
      const actor = isManager ? people[0] : people[1];
      await page.route(dutiesUrl + "board_get_v1", route => {
        expect(route.request().postDataJSON()).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: actor.id });
        return route.fulfill({ json: { board } });
      });
      await page.route(dutiesUrl + "board_save_v1", route => {
        const args = route.request().postDataJSON();
        expect(isManager).toBe(true);
        expect(args).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: actor.id });
        if (args.p_expected_revision !== (board?.revision ?? null)) {
          return route.fulfill({ status: 409, json: { code: "40001", message: "Synthetic revision conflict" } });
        }
        board = { revision: args.p_revision, plan: args.p_plan, updatedAt: now };
        return route.fulfill({ json: { board } });
      });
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
        if (command.op === "editDetails") {
          expect(isManager || task.assigneeId === actor.id).toBe(true);
          expect(command.expectedRevision).toBe(task.revision ?? 1);
          if (command.title !== undefined) {
            if (command.childIndex === null) task.title = command.title;
            else task.structure!.checklist[command.childIndex].title = command.title;
          }
          task.revision = command.expectedRevision + 1;
          return route.fulfill({ json: { id: task.id, revision: task.revision } });
        }
        if (command.op === "setSchedule") {
          expect(isManager || task.assigneeId === actor.id).toBe(true);
          expect(command.expectedRevision).toBe(task.revision ?? 1);
          if (command.childIndex === null) {
            const { dueOn, ...calendar } = command.schedule;
            task.dueOn = dueOn;
            task.calendar = { ...defaultSharedDutyCalendar, ...task.calendar, ...calendar };
          } else {
            task.structure!.checklist[command.childIndex].schedule = command.schedule;
          }
          task.revision = command.expectedRevision + 1;
          return route.fulfill({ json: { id: task.id, revision: task.revision } });
        }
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

function calendarTab(panel: Locator) {
  return panel.getByRole("tab", { name: "캘린더", exact: true });
}

function boardTab(panel: Locator) {
  return panel.getByRole("tab", { name: "업무분장표", exact: true });
}

function boardPanel(page: Page) {
  return page.getByRole("tabpanel", { name: "업무분장표", exact: true });
}

async function openWorkList(panel: Locator) {
  await panel.getByRole("button", { name: "목록·완료 체크", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
}

for (const mobile of [false, true]) test(`an existing child keeps its parent when renamed and placed on another day (${mobile ? "touch and keyboard" : "drag"})`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, hasTouch: mobile, isMobile: mobile });
  try {
    const page = await context.newPage();
    const today = seoulToday();
    const target = dutyDateAdd(today, 1);
    const firstId = "98000000-0000-4000-8000-000000000020";
    const secondId = "98000000-0000-4000-8000-000000000021";
    const original = "합성 공통 점검", renamed = "합성 교육 교구 점검";
    const section = "합성 교육 분류", otherSection = "합성 행정 분류";
    const parent = "합성 교육 준비", otherParent = "합성 행정 준비";
    const completed = { index: 1, completedAt: now, completedByName: staffName };
    const standard = { assigneeId: ids.staff, assigneeName: staffName, assignedByName: managerName,
      assignedAt: now, dueOn: today, visibility: "private", completedAt: null, completedByName: null, revision: 1 } as const;
    const fixture = sharedDutiesFixture([
      { ...standard, id: firstId, title: parent, structure: { section, workType: null, checklist: [
        { title: original, workType: "primary" }, { title: "합성 완료 형제", workType: "secondary" },
      ] }, completedSubtasks: [completed] },
      { ...standard, id: secondId, title: otherParent, structure: { section: otherSection, workType: null, checklist: [
        { title: original, workType: "secondary" },
      ] } },
    ], dutyFixture({ title: original, roleId: "education", domainId: "education", workType: "primary" }));
    await rolePageRouteService("education").attach(page);
    await fixture.attach(page, false);
    await loginAccessActor(page, "staff");
    await goTo(page, staffDutyPage);

    const workCalendar = calendar(page.locator(".common-duty-shared"));
    const rail = workCalendar.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
    const search = rail.getByRole("searchbox", { name: "자주 쓰는 업무 검색" });
    if (mobile) await rail.getByText("자주 쓰는 업무", { exact: true }).tap();
    await search.fill(original);
    const chooseChild = (name: string, category: string, parentTitle: string) =>
      rail.getByRole("button", { name: `${name} · ${category} · ${parentTitle} · 업무 열기`, exact: true });
    await expect(chooseChild(original, otherSection, otherParent)).toBeVisible();
    await expect(rail.getByRole("button", { name: new RegExp(original + ".*새 업무 등록") })).toBeVisible();
    await chooseChild(original, section, parent).press("Enter");
    const edit = page.getByRole("dialog", { name: original, exact: true });
    await expect(edit.getByText(parent, { exact: true })).toBeVisible();
    await edit.getByRole("button", { name: "기본 정보 변경", exact: true }).click();
    await edit.getByRole("textbox", { name: "하위업무 이름", exact: true }).fill(renamed);
    await edit.getByRole("button", { name: "수정 저장", exact: true }).click();
    const renamedDetail = page.getByRole("dialog", { name: renamed, exact: true });
    await expect(renamedDetail).toBeVisible();
    await renamedDetail.getByRole("button", { name: "닫기", exact: true }).click();
    await search.fill(renamed);

    const day = (value: string) => workCalendar.locator(`[data-shared-calendar-date="${value}"]`);
    if (mobile) {
      await day(today).press("ArrowRight");
      await expect(day(target)).toBeFocused();
      await rail.getByRole("button", { name: `업무 도구 · ${renamed} · ${section} · ${parent}`, exact: true }).tap();
      await rail.getByRole("button", { name: "선택일에 배치", exact: true }).tap();
    } else {
      await chooseChild(renamed, section, parent).dragTo(workCalendar.locator(`[data-calendar-cell="${target}"]`));
    }
    await expect(renamedDetail.getByLabel("마감일", { exact: true })).toHaveValue(target);
    expect(fixture.commands).toHaveLength(1);
    await renamedDetail.getByRole("button", { name: "일정 저장", exact: true }).click();
    await expect(workCalendar.locator(".shared-duty-calendar-agenda").getByText(renamed, { exact: true })).toBeVisible();
    if (await renamedDetail.isVisible()) await renamedDetail.getByRole("button", { name: "닫기", exact: true }).click();
    expect(fixture.commands).toMatchObject([
      { op: "editDetails", id: firstId, childIndex: 0, title: renamed, expectedRevision: 1 },
      { op: "setSchedule", id: firstId, childIndex: 0, expectedRevision: 2, schedule: { dueOn: target } },
    ]);

    await page.reload();
    const agenda = workCalendar.locator(".shared-duty-calendar-agenda");
    await expect(day(target)).toHaveAttribute("aria-pressed", "true");
    await expect(agenda.getByText(renamed, { exact: true })).toBeVisible();
    await expect(agenda.getByText(parent, { exact: true })).toBeVisible();
    await expect(agenda.getByText(otherParent, { exact: true })).toHaveCount(0);
    await day(target).press("ArrowLeft");
    await expect(agenda.getByText(renamed, { exact: true })).toHaveCount(0);
    await expect(agenda.getByText("합성 완료 형제", { exact: true })).toBeVisible();
    await expect(agenda.getByText(otherParent, { exact: true })).toBeVisible();
    expect(fixture.tasks[0]).toMatchObject({ dueOn: today, completedSubtasks: [completed] });
    expect(fixture.tasks[0].structure!.checklist[1]).not.toHaveProperty("schedule");
    expect(fixture.tasks[1]).toMatchObject({ id: secondId, dueOn: today, revision: 1 });

    if (mobile) await rail.getByText("자주 쓰는 업무", { exact: true }).tap();
    await search.fill(original);
    await rail.getByRole("button", { name: new RegExp(original + ".*새 업무 등록") }).press("Enter");
    const registration = page.getByRole("dialog", { name: "새 업무 등록", exact: true });
    await expect(registration.getByRole("textbox", { name: "업무명", exact: true })).toHaveValue(original);
    await registration.getByRole("button", { name: "등록 저장", exact: true }).click();
    await expect(registration).toBeHidden();
    expect(fixture.commands).toHaveLength(3);
    expect(fixture.commands.at(-1)).toMatchObject({ op: "create", title: original, dueOn: today });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  } finally { await context.close(); }
});

for (const mobile of [false, true]) test(`approved staff open common duties without reading personnel data (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const service = rolePageRouteService("education");
  await service.attach(page);
  const publishedTitle = "합성 기관 발행 업무";
  await sharedDutiesFixture([], dutyFixture({ title: publishedTitle, roleId: "education", domainId: "education", workType: "primary" })).attach(page, false);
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
  const openBoard = boardTab(workspace);
  await expect(workspace.getByRole("tablist").getByRole("tab").first()).toHaveText("캘린더");
  await expect(workspace.getByRole("tablist").getByRole("tab").nth(1)).toHaveText("업무분장표");
  const next = dutyDateAdd(seoulToday(), 1);
  const date = calendar(workspace).locator(`[data-shared-calendar-date="${next}"]`);
  await date.click();
  await expect(date).toHaveAttribute("aria-pressed", "true");
  await openBoard.press("Enter");
  const publishedBoard = boardPanel(page);
  await expect(openBoard).toHaveAttribute("aria-selected", "true");
  await expect(calendar(workspace)).toBeHidden();
  await expect(publishedBoard).toContainText(publishedTitle);
  await expect(publishedBoard.locator('#dp-save, [contenteditable="true"], [draggable="true"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await calendarTab(workspace).press("Enter");
  await expect(calendarTab(workspace)).toBeFocused();
  await expect(publishedBoard).toBeHidden();
  await expect(date).toHaveAttribute("aria-pressed", "true");
  await openWorkList(workspace);
  await page.goto(`/?view=${staffDutyView}&dutyView=admin`);
  await expect(page).toHaveURL(/dutyView=board/);
  await expect(boardPanel(page)).toContainText(publishedTitle);
  await expect(boardPanel(page).locator("#staff-duty-workspace")).toHaveCount(0);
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
  const managerSection = "합성 기관 점검 분류";
  const seed = [
    { title: selfTitle, assigneeId: ids.staff, assigneeName: staffName, dueOn: today, visibility: "private" },
    { title: nextTitle, assigneeId: ids.staff, assigneeName: staffName, dueOn: tomorrow, visibility: "private" },
    { title: teamTitle, assigneeId: teammate.id, assigneeName: teammate.name, dueOn: today, visibility: "team" },
    { title: managerTitle, assigneeId: ids.operator, assigneeName: managerName, dueOn: today, visibility: "private" },
  ] as const;
  const fixture = sharedDutiesFixture(seed.map((task, index) => ({
    ...task, id: `98000000-0000-4000-8000-00000000000${index + 2}`,
    assignedByName: managerName, assignedAt: now, completedByName: null, completedAt: null,
    structure: task.assigneeId === ids.operator ? { section: managerSection, workType: null, checklist: [] } : null,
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
      await expect(calendarTab(panel)).toHaveAttribute("aria-selected", "true");
      await expect(workCalendar).toBeVisible();
      await expect(day(workCalendar, today)).toHaveAttribute("aria-current", "date");
      await expect(panel.getByRole("heading", { name: "오늘", exact: true })).toHaveCount(0);
    }
    await expect(staffAgenda.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(day(staffCalendar, today)).toHaveAccessibleName(/업무 2건, 공유 업무 있음/);
    expect(await staffCalendar.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect(await staff.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    const touchTarget = await day(staffCalendar, today).boundingBox();
    expect(touchTarget?.width).toBeGreaterThanOrEqual(40);
    expect(touchTarget?.height).toBeGreaterThanOrEqual(44);
    await expect(staffAgenda.getByText(teamTitle, { exact: true })).toBeVisible();
    await expect(staffAgenda.getByRole("button", { name: `완료 · ${teamTitle}`, exact: true })).toHaveCount(0);
    await expect(staffPanel.getByText(managerTitle, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("button", { name: "업무분장표 초안", exact: true })).toHaveCount(0);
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
    const categoryFilter = adminPanel.getByRole("combobox", { name: "캘린더 분류", exact: true });
    await expect(adminPanel.locator(".shared-calendar-board-rail").getByRole("button", { name: /업무분장표/ })).toHaveCount(0);
    await categoryFilter.selectOption({ label: managerSection });
    const selectedCategory = await categoryFilter.inputValue();
    await expect(day(managerCalendar, today)).toHaveAccessibleName(/업무 1건/);
    await expect(managerAgenda.getByText(managerTitle, { exact: true })).toBeVisible();
    await expect(managerAgenda.getByText(teamTitle, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("option", { name: managerSection, exact: true })).toHaveCount(0);
    await boardTab(adminPanel).click();
    await expect(boardPanel(manager)).toBeVisible();
    await calendarTab(adminPanel).click();
    await expect(categoryFilter).toHaveValue(selectedCategory);
    await expect(managerAgenda.getByText(managerTitle, { exact: true })).toBeVisible();
    await categoryFilter.selectOption("");
    await adminPanel.getByRole("combobox", { name: "담당자별 보기", exact: true }).selectOption(ids.staff);
    await expect(managerAgenda.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(managerCalendar.getByText(managerTitle, { exact: true })).toHaveCount(0);
    await expect(managerCalendar.getByText(teamTitle, { exact: true })).toHaveCount(0);

    await openWorkList(staffPanel);
    const todayList = staffPanel.getByRole("region", { name: "오늘", exact: true });
    await expect(todayList.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(todayList.getByText(teamTitle, { exact: true })).toHaveCount(0);
    const teamList = staffPanel.locator("details").filter({ has: staff.locator("summary", { hasText: "팀에서 공유한 업무" }) });
    await expect(teamList.getByText(teamTitle, { exact: true })).toBeHidden();
    await staffPanel.getByText(/팀에서 공유한 업무/).click();
    await expect(teamList.getByText(teamTitle, { exact: true })).toBeVisible();
    await expect(staffPanel.getByRole("button", { name: `완료 · ${teamTitle}`, exact: true })).toHaveCount(0);

    await staff.goto(`/?view=${staffDutyView}&dutyView=admin&dutyRole=director`);
    await expect(staffAgenda.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(staff.locator("[data-common-duty-draft], #staff-duty-workspace")).toHaveCount(0);
    await expect(staffPanel.getByText(managerTitle, { exact: true })).toHaveCount(0);
    await expect(staff).not.toHaveURL(/dutyView=admin|dutyRole=/);
    expect(fixture.commands).toEqual([]);

    await managerAgenda.getByRole("button", { name: `업무 상세 보기 · ${selfTitle}`, exact: true }).click();
    const managerDrawer = manager.getByRole("dialog", { name: selfTitle, exact: true });
    await managerDrawer.getByRole("button", { name: "기본 정보 변경", exact: true }).click();
    const revised = "합성 관리자 수정 업무";
    await managerDrawer.getByRole("textbox", { name: "업무명", exact: true }).fill(revised);
    await managerDrawer.getByRole("button", { name: "수정 저장", exact: true }).click();
    await expect.poll(() => fixture.commands).toEqual([{
      op: "editDetails", id: "98000000-0000-4000-8000-000000000002",
      childIndex: null, expectedRevision: 1, title: revised,
    }]);
    await staff.reload();
    await expect(staffAgenda.getByText(revised, { exact: true })).toBeVisible();
  } finally {
    await Promise.all([staffContext.close(), managerContext.close()]);
  }
});

test("education lead separates personal work from read-only shared team duties", async ({ page }) => {
  const [own, shared, privatePeer, otherTeam] = [
    "합성 팀장 준비 업무", "합성 팀원 공유 일정", "합성 팀원 개인 일정", "합성 타팀 공유 일정",
  ];
  const seed = [
    { title: own, assigneeId: ids.staff, assigneeName: staffName, visibility: "private" },
    { title: shared, assigneeId: teammate.id, assigneeName: teammate.name, visibility: "team" },
    { title: privatePeer, assigneeId: teammate.id, assigneeName: teammate.name, visibility: "private" },
    { title: otherTeam, assigneeId: ids.operator, assigneeName: managerName, visibility: "team" },
  ] as const;
  const fixture = sharedDutiesFixture(seed.map((task, index) => ({
    ...task, id: `98000000-0000-4000-8000-00000000000${index + 2}`, dueOn: seoulToday(),
    assignedByName: managerName, assignedAt: now, completedByName: null, completedAt: null, structure: null,
  })));
  await rolePageRouteService("education-lead").attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await page.goto(`/?view=${staffDutyView}`);
  const panel = page.locator(".common-duty-shared"), agenda = calendar(panel).locator(".shared-duty-calendar-agenda");
  const myTasks = panel.getByRole("button", { name: "내 업무", exact: true });
  const teamTasks = panel.getByRole("button", { name: "팀원 공유 업무", exact: true });
  await expect(myTasks).toHaveAttribute("aria-pressed", "true");
  await expect(agenda.getByText(own, { exact: true })).toBeVisible();
  await expect(agenda.getByText(shared, { exact: true })).toHaveCount(0);
  await teamTasks.click();
  await expect(teamTasks).toHaveAttribute("aria-pressed", "true");
  for (const title of [own, privatePeer, otherTeam]) {
    await expect(agenda.getByText(title, { exact: true })).toHaveCount(0);
  }
  await agenda.getByRole("button", { name: `업무 상세 보기 · ${shared}`, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: shared, exact: true });
  await expect(drawer.getByText(teammate.name, { exact: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: /^(기본 정보 변경|삭제|완료)$/ })).toHaveCount(0);
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  await openWorkList(panel);
  await expect(panel.getByRole("region", { name: "오늘", exact: true }).getByText(shared, { exact: true })).toBeVisible();
  await myTasks.click();
  await expect(panel.getByRole("region", { name: "오늘", exact: true }).getByText(own, { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
  expect(fixture.commands).toHaveLength(0);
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
  const emptySection = plan.domains.find(domain => domain.id === "finance")!;
  emptySection.title = "합성 보관 분류";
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
    const board = boardPanel(manager);
    await expect(board.locator("#staff-duty-workspace")).toBeVisible();
    await expect(manager).toHaveURL(/dutyView=board/);
    await expect(board.locator(".dp-view-tabs, [data-role-status], #staff-duty-status-workspace")).toHaveCount(0);
    const staffBoardButton = boardTab(staffPanel);
    await staffBoardButton.click();
    const published = boardPanel(staff);
    await expect(published).toContainText("아직 기관에 게시된 업무분장표가 없습니다.");
    await expect(published).not.toContainText(emptySection.title);
    const closePublished = calendarTab(staffPanel);
    await closePublished.click();
    expect(fixture.publishedBoard).toBeNull();

    await board.locator("#dp-save").click();
    await board.locator("#dp-save-confirm").click();
    await expect.poll(() => fixture.publishedBoard?.plan.tasks.map(task => task.title)).toContain(title);
    await expect(board.locator("#dp-save")).toBeDisabled();
    const publishedLocal = await manager.evaluate(key => localStorage.getItem(key), savedDraft.key);
    await staff.reload();
    await staffBoardButton.click();
    await expect(published).toContainText(title);
    await expect(published).toContainText(emptySection.title);
    await expect(published.locator("#dp-save")).toHaveCount(0);
    await closePublished.click();

    const closeBoard = calendarTab(adminPanel);
    await closeBoard.click();
    const openBoard = boardTab(adminPanel);
    await openBoard.press("Enter");
    await expect(board).toBeVisible();
    await closeBoard.click();
    await expect(closeBoard).toBeFocused();

    await adminPanel.getByRole("button", { name: "전체 업무", exact: true }).click();
    const sectionFilter = adminPanel.getByRole("combobox", { name: "캘린더 분류", exact: true });
    await sectionFilter.selectOption({ label: emptySection.title });
    await calendar(adminPanel).getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const registration = manager.getByRole("dialog", { name: "새 업무 배정", exact: true });
    await expect(registration.getByRole("textbox", { name: "업무 분류", exact: true })).toHaveValue(emptySection.title);
    await expect(registration.getByLabel("마감일", { exact: true })).toHaveValue(today);
    await registration.getByRole("button", { name: "닫기", exact: true }).click();
    expect(fixture.commands).toEqual([]);
    await sectionFilter.selectOption("");
    await openWorkList(adminPanel);
    await openWorkList(staffPanel);
    await expect(staffPanel.locator(".shared-duty-groups").getByText(title, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
    await adminPanel.getByRole("button", { name: "업무 배정", exact: true }).click();
    const templates = registration.getByRole("combobox", { name: "분장표에서 불러오기" });
    const option = templates.locator("option").filter({ hasText: title });
    await expect(option).toHaveCount(1);
    await templates.selectOption(await option.getAttribute("value") as string);
    await expect(registration.getByRole("textbox", { name: "업무명", exact: true })).toHaveValue(title);
    await registration.getByRole("combobox", { name: "담당자", exact: true }).selectOption(ids.staff);
    await registration.getByLabel("마감일", { exact: true }).fill(today);
    expect(fixture.commands).toEqual([]);
    await registration.getByRole("button", { name: "배정 저장", exact: true }).click();
    await expect.poll(() => fixture.commands).toEqual([{
      op: "create", title, assigneeId: ids.staff, dueOn: today, visibility: "private",
      structure: { section: section.title, workType: "primary", checklist: checklist.map(({ title, workType }) => ({ title, workType })) },
    }]);
    await expect(adminPanel.getByRole("list", { name: `${title} 하위업무` }).getByRole("listitem")).toHaveText(checklist.map(item => new RegExp(item.title)));
    await expect(adminList.getByRole("heading", { name: section.title, exact: true })).toBeVisible();
    await adminPanel.getByRole("button", { name: "내 업무", exact: true }).click();
    await expect(adminList.getByText(title, { exact: true })).toHaveCount(0);
    await adminPanel.getByRole("button", { name: "전체 업무", exact: true }).click();
    await expect(adminList.getByText(title, { exact: true })).toBeVisible();
    await expect(adminPanel.getByRole("button", { name: `완료 · ${title}`, exact: true })).toHaveCount(0);

    await staffPanel.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect(staffPanel.getByRole("region", { name: "오늘", exact: true }).getByRole("heading", { name: section.title, exact: true })).toBeVisible();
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
    expect(await manager.evaluate(key => localStorage.getItem(key), savedDraft.key)).toBe(publishedLocal);
  } finally {
    await staffContext.close();
    await managerContext.close();
  }
});

test("the board stages title drag until O is pressed and requires an explicit work type", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 900 });
  await rolePageRouteService().attach(page);
  const fixture = sharedDutiesFixture();
  await fixture.attach(page, true);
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
  await expect.poll(() => fixture.publishedBoard?.plan.domains[0].id).toBe("finance");
  const persisted = fixture.publishedBoard!.plan;
  expect(persisted.domains.slice(0, 2).map(domain => domain.id)).toEqual(["finance", "education"]);
  expect(persisted.tasks.slice(-2).map(({ title, domainId, workType }) => ({ title, domainId, workType }))).toEqual([
    { title: "합성 주업무", domainId: "education", workType: "primary" },
    { title: "합성 부업무", domainId: "education", workType: "secondary" },
  ]);
  await page.reload();
  await expect(board.locator(".dp-table tbody [data-domain-row]").first()).toHaveAttribute("data-domain-row", "finance");
});

test("concurrent board editors keep the published version and can recover a stale draft", async ({ browser }) => {
  const startingPlan = dutyFixture({ title: "합성 공동 초안", domainId: "education", roleId: "director" });
  const fixture = sharedDutiesFixture([], startingPlan);
  const first = await browser.newPage(), second = await browser.newPage();
  const firstTitle = "합성 먼저 게시된 업무", staleTitle = "합성 다른 기기 초안";
  const boardEditor = boardPanel;
  let allowReload: () => void = () => {};
  try {
    await Promise.all([first, second].map(async page => {
      await rolePageRouteService().attach(page);
      await fixture.attach(page, true);
      await loginAccessActor(page, "operator");
      await page.goto(`/?view=${staffDutyView}&dutyView=plan`);
      const board = boardEditor(page);
      await board.locator('[data-new-in="education"][data-new-work-type="primary"]').click();
      await board.locator("#dp-dialog-title").fill(page === first ? firstTitle : staleTitle);
      await board.locator('#dp-dialog-form button[type="submit"]').click();
    }));
    for (const page of [first, second]) {
      const board = boardEditor(page);
      await board.locator("#dp-save").click();
      await board.locator("#dp-save-confirm").click();
      if (page === first) await expect.poll(() => fixture.publishedBoard?.plan.tasks.at(-1)?.title).toBe(firstTitle);
    }
    const staleEditor = boardEditor(second);
    const reload = staleEditor.getByRole("button", { name: "최신 기관 저장본 다시 불러오기", exact: true });
    await expect(reload).toBeVisible();
    await expect(staleEditor).toContainText(staleTitle);
    expect(fixture.publishedBoard!.plan.tasks.some(task => task.title === staleTitle)).toBe(false);
    const waitForReload = new Promise<void>(resolve => { allowReload = resolve; });
    await second.route("**/rest/v1/rpc/portal_staff_duty_board_get_v1", async route => {
      await waitForReload;
      await route.fallback();
    });
    second.once("dialog", dialog => dialog.accept());
    await reload.click();
    const editingArea = staleEditor.locator("#staff-duty-workspace");
    await expect(editingArea).toHaveAttribute("inert", "");
    await expect(editingArea).toHaveAttribute("aria-busy", "true");
    allowReload();
    await expect(staleEditor).toContainText(firstTitle);
    await expect(staleEditor).not.toContainText(staleTitle);
    await expect(editingArea).not.toHaveAttribute("inert", "");
  } finally {
    allowReload();
    await Promise.all([first.close(), second.close()]);
  }
});
