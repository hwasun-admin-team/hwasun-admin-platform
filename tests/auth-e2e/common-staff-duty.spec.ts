import { enterSetting, applySetting } from "./staff-duty-editor-helper";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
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

type StaffBoardRole = "education" | "education-lead";
type SyntheticDefaults = {
  actorId: string; taskId: string; itemId: string | null; title?: string; domainId?: string | null; domainLabel?: string;
  workType?: "primary" | "secondary" | null; recurring?: boolean;
};

function sharedDutiesFixture(initialTasks: SharedDuty[] = [], publishedPlan?: DutyPlan, staffRole: StaffBoardRole = "education") {
  let board = publishedPlan ? { revision: "91000000-0000-4000-8000-000000000015", plan: publishedPlan, updatedAt: now } : null;
  const tasks = [...initialTasks];
  const commands: SharedDutyCommand[] = [];
  let createdCount = 0;
  const memos = new Map<string, Map<string, string>>();
  const stickers = new Map<string, Map<string, { id: string; text: string; color: string; revision: number; createdAt: string }>>();
  const defaults = new Map<string, SyntheticDefaults>();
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
      function requestArgs(route: Route) {
        const args = route.request().postDataJSON();
        expect(args).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: actor.id });
        return args;
      }
      function readDefaults() {
        const role = isManager ? "operator" : staffRole;
        const boardRoleId = isManager ? "director" : staffRole === "education" ? "educator" : "education";
        return { role, boardRoleId,
          overrides: [...defaults.values()].filter(value => isManager || value.actorId === actor.id)
            .map(value => ({ ...value, own: value.actorId === actor.id })),
        };
      }
      await page.route(dutiesUrl + "defaults_get_v1", route => {
        requestArgs(route);
        return route.fulfill({ json: readDefaults() });
      });
      await page.route(dutiesUrl + "defaults_set_v1", route => {
        const { p_task_id: taskId, p_item_id: itemId, p_values: values } = requestArgs(route);
        const original = board?.plan.tasks.find(task => task.id === taskId);
        expect(original).toBeDefined();
        expect(isManager || original?.roleId === readDefaults().boardRoleId).toBe(true);
        expect(itemId === null || original?.checklist.some(item => item.id === itemId)).toBe(true);
        const key = JSON.stringify([actor.id, taskId, itemId]);
        const value: SyntheticDefaults = { ...defaults.get(key), ...values, actorId: actor.id, taskId, itemId };
        defaults.set(key, value);
        return route.fulfill({ json: readDefaults() });
      });
      await page.route(dutiesUrl + "memo_read_v1", route => {
        requestArgs(route);
        const saved = memos.get(actor.id);
        return route.fulfill({ json: { memos: Array.from(saved ?? [], ([date, text]) => ({ date, text })),
          stickers: Array.from(stickers.get(actor.id)?.values() ?? []) } });
      });
      await page.route(dutiesUrl + "sticker_set_v1", route => {
        const { p_id: id, p_text: text, p_color: color, p_revision: revision, p_content: content } = requestArgs(route);
        const saved = stickers.get(actor.id) ?? new Map();
        stickers.set(actor.id, saved);
        if (text === null) {
          saved.delete(id);
          return route.fulfill({ json: { id, deleted: true } });
        }
        const row = { id, text, color, content, revision: revision + 1, createdAt: saved.get(id)?.createdAt ?? new Date().toISOString() };
        saved.set(id, row);
        return route.fulfill({ json: row });
      });
      await page.route(dutiesUrl + "memo_set_v1", route => {
        const { p_date: date, p_text: text, p_expected_text: expected } = requestArgs(route);
        const saved = memos.get(actor.id) ?? new Map<string, string>();
        if ((saved.get(date) ?? null) !== expected) {
          return route.fulfill({ status: 409, json: { code: "40001", message: "Synthetic revision conflict" } });
        }
        if (text === null) saved.delete(date);
        else saved.set(date, text);
        memos.set(actor.id, saved);
        return route.fulfill({ json: { date, text } });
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
          const source = command.boardSource;
          const quickDay = source?.quickPlacement ? command.dueOn : null;
          const linked = quickDay && tasks.find(task => task.assigneeId === assignee.id && !task.completedAt
            && task.boardSource?.quickPlacement && task.boardSource.taskId === source?.taskId
            && task.boardSource.itemId === source?.itemId);
          if (linked && quickDay) {
            linked.datePresence = [...(linked.datePresence ?? []).filter(row => row.date !== quickDay || row.childIndex !== null),
              { date: quickDay, childIndex: null, visible: true }];
            linked.revision = (linked.revision ?? 1) + 1;
            return route.fulfill({ json: { id: linked.id } });
          }
          const id = "98000000-0000-4000-8000-" + String(++createdCount).padStart(12, "0");
          tasks.push({
            id, title: command.title, assigneeId: assignee.id, assigneeName: assignee.name,
            dueOn: command.dueOn, visibility: command.visibility, assignedByName: actor.name,
            assignedAt: now, completedByName: null, completedAt: null, structure: command.structure ?? null,
            ...(command.calendar ? { calendar: command.calendar } : {}),
            ...(source ? { boardSource: source } : {}),
            ...(quickDay ? { datePresence: [{ date: quickDay, childIndex: null, visible: true }] } : {}),
          });
          return route.fulfill({ json: { id } });
        }
        const task = tasks.find(item => item.id === command.id)!;
        if (command.op === "editDetails") {
          expect(isManager || task.assigneeId === actor.id).toBe(true);
          expect(command.expectedRevision).toBe(task.revision ?? 1);
          if (command.metadata) task.metadata = command.metadata;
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
            task.calendar = { ...defaultSharedDutyCalendar, ...task.calendar, repeat: undefined, ...calendar };
          } else {
            task.structure!.checklist[command.childIndex].schedule = command.schedule;
          }
          task.revision = command.expectedRevision + 1;
          return route.fulfill({ json: { id: task.id, revision: task.revision } });
        }
        if (command.op === "setDatePresence") {
          expect(isManager || task.assigneeId === actor.id).toBe(true);
          expect(command.expectedRevision).toBe(task.revision ?? 1);
          const records = (task.datePresence ?? []).filter(row => row.date !== command.date || row.childIndex !== command.childIndex);
          task.datePresence = [...records, { date: command.date, childIndex: command.childIndex, visible: command.visible }];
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

async function showBoardTemplates(rail: Locator) {
  await rail.getByRole("button", { name: "나의 업무 설정", exact: true }).click();
  const settings = rail.page().getByRole("dialog", { name: "나의 업무 설정", exact: true });
  await settings.getByRole("checkbox", { name: "분장표의 직급 배정 업무도 보기" }).check();
  await settings.getByRole("button", { name: "저장", exact: true }).click();
  await expect(settings).toBeHidden();
}

test("frequently used tasks reuse completed work and offer daily DOTs first", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const today = seoulToday(), old = dutyDateAdd(today, -110);
  const bandTitle = "합성 지난 띠 업무", dailyTitle = "합성 매일 점검", anotherDot = "합성 일회 확인", templateTitle = "합성 직급 기본 양식";
  const base: SharedDuty = { id: taskId, title: bandTitle, assignedAt: old + "T08:00:00+09:00",
    assigneeId: ids.staff, assigneeName: staffName, assignedByName: managerName, revision: 1,
    visibility: "private", dueOn: old, completedAt: old + "T15:00:00+09:00", completedByName: staffName, structure: null };
  const dot = { ...base, assignedAt: today + "T09:00:00+09:00", dueOn: today, completedAt: null, completedByName: null };
  const fixture = sharedDutiesFixture([base,
    { ...dot, id: "98000000-0000-4000-8000-000000000041", title: dailyTitle,
      calendar: { ...defaultSharedDutyCalendar, recurring: true, repeat: "daily" } },
    { ...dot, id: "98000000-0000-4000-8000-000000000042", title: anotherDot,
      assignedAt: today + "T15:00:00+09:00", calendar: { ...defaultSharedDutyCalendar, importance: "low" } },
  ], dutyFixture({ title: templateTitle, roleId: "educator", domainId: "education", workType: "primary" }));
  const registrations: unknown[] = [];
  await rolePageRouteService("education").attach(page);
  await fixture.attach(page, false);
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_register_v1", route => {
    registrations.push(route.request().postDataJSON());
    return route.fulfill({ json: { startOn: today, dueOn: today, covered: [],
      created: [{ nodeId: "duty:" + taskId, dutyId: "98000000-0000-4000-8000-000000000043" }] } });
  });
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const workCalendar = calendar(page.locator(".common-duty-shared"));
  const rail = workCalendar.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const railTask = (title: string) => rail.getByRole("button", { name: new RegExp(`^${title} ·`) });
  await expect(railTask(templateTitle)).toHaveCount(0);
  await railTask(bandTitle).click();
  await rail.getByRole("button", { name: "새 업무로 다시 등록" }).click();
  const registration = page.getByRole("dialog", { name: "새 업무", exact: true });
  await expect(registration.getByRole("list", { name: "등록할 항목" })).toContainText(bandTitle);
  expect(registrations).toEqual([]);
  await registration.getByRole("button", { name: "캘린더에 등록", exact: true }).click();
  await expect(registration.getByRole("status")).toContainText("업무 1건을 등록했습니다");
  expect(registrations).toEqual([expect.objectContaining({ p_node_ids: ["duty:" + taskId], p_anchor_on: today })]);
  expect(fixture.commands).toEqual([]);
  await page.reload();
  await expect(railTask(bandTitle)).toBeVisible();
  await rail.getByRole("button", { name: "점", exact: true }).click();
  await expect(rail.locator(".shared-calendar-quick-title").first()).toHaveText(dailyTitle);
  await workCalendar.locator(`[data-shared-calendar-date="${today}"]`).click();
  await workCalendar.getByRole("button", { name: "점 일정 등록", exact: true }).click();
  const suggested = registration.getByRole("combobox", { name: "다시 등록할 점 업무" });
  await expect(suggested.getByRole("option").nth(1)).toHaveText(dailyTitle + " · 매일 반복");
  await suggested.selectOption({ label: dailyTitle + " · 매일 반복" });
  await expect(registration.getByRole("textbox", { name: "업무 명", exact: true })).toHaveValue(dailyTitle);
  await expect(registration.getByRole("button", { name: "점 업무", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(registrations).toHaveLength(1);
  expect(fixture.commands).toEqual([]);
  await page.reload();
  await showBoardTemplates(rail);
  await expect(railTask(templateTitle)).toBeVisible();
  await page.reload();
  await expect(railTask(templateTitle)).toBeVisible();
});

test("register a standalone DOT on the chosen date before choosing any goal or official duty", async ({ page }) => {
  const title = "합성 책 반납 확인";
  const fixture = sharedDutiesFixture();
  await rolePageRouteService().attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await page.goto("/?view=" + staffDutyView);
  await page.locator(`[data-shared-calendar-date="${seoulToday()}"]`).click();
  await page.getByRole("button", { name: "점 일정 등록", exact: true }).click();
  const shape = page.getByRole("group", { name: "캘린더 표시 방식" });
  await expect(shape.getByRole("button", { name: "점 업무", exact: true })).toHaveAttribute("aria-pressed", "true");
  const name = page.getByRole("textbox", { name: "업무 명", exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("placeholder", "예) 버스 예약 확인");
  const help = page.getByRole("dialog",{name:"새 업무"}).locator(".duty-shape-guide details");
  await help.locator("summary").click();
  await expect(help).toContainText("‘체험학습 준비’는 띠로 등록");
  await expect(help).toContainText("‘버스 예약 확인’은 점으로 등록");
  await help.locator("summary").click();
  expect(fixture.commands).toHaveLength(0);
  await expect(page.getByRole("combobox", { name: "주·부 구분", exact: true })).toHaveCount(0);
  await name.fill(title);
  await page.getByRole("button", { name: "저장", exact: true }).click();
  const agenda = page.locator(".shared-duty-calendar-agenda");
  await expect(agenda.getByText(title, { exact: true })).toBeVisible();
  expect(fixture.commands).toHaveLength(1);
  expect(fixture.commands[0]).toMatchObject({ op: "create", title, assigneeId: ids.staff, visibility: "private",
    dueOn: seoulToday(), calendar: { importance: "low", startTime: "09:00", endTime: "17:00", bandScope: "personal" } });
  expect(fixture.tasks[0].structure).toBeNull();
  expect(fixture.tasks[0].boardSource).toBeUndefined();
  await page.reload();
  await agenda.getByRole("button", { name: "업무 상세 보기 · " + title }).click();
  await page.getByRole("button", { name: "중분류 설정", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "중분류 설정" }).getByRole("combobox", { name: "상위 분장 업무" })).toBeVisible();
});

test("a manager can register a band by name for themselves while viewing another person's calendar", async ({ page }) => {
  const fixture = sharedDutiesFixture();
  await rolePageRouteService().attach(page);
  await fixture.attach(page, true);
  await loginAccessActor(page, "operator");
  await page.goto("/?view=" + staffDutyView);
  const panel = page.locator(".common-duty-shared");
  await panel.getByRole("button", { name: "전체 업무", exact: true }).click();
  await panel.getByRole("combobox", { name: "담당자별 보기", exact: true }).selectOption(ids.staff);
  const date = seoulToday();
  const title = "합성 교실 배치 확인";
  let workflows = 0;
  page.on("request", request => { if (request.url().endsWith("/rpc/portal_staff_workflow_command_v1")) workflows++; });
  const submit = async (name: string, withSection: boolean) => {
    await panel.locator(`[data-shared-calendar-date="${date}"]`).click();
    await panel.getByRole("button", { name: "띠 일정 등록", exact: true }).click();
    const form = page.getByRole("dialog", { name: "새 업무", exact: true });
    const titleInput = form.getByRole("textbox", { name: "업무 명", exact: true });
    const section = form.getByRole("combobox", { name: "대분류(선택)", exact: true });
    await titleInput.fill(name);
    if (withSection) {
      await enterSetting(form,"classification");
      await expect(section).toHaveValue("");
      await section.selectOption({index:1});
      await applySetting(form);
    }
    await form.getByRole("button", { name: "저장", exact: true }).click();
    await expect(form).toBeHidden();
  };
  await submit(title, false);
  await submit(title + " 후속", true);
  expect(fixture.commands).toMatchObject([title, title + " 후속"].map(name => ({
    op: "create", title: name, assigneeId: ids.operator, visibility: "private", dueOn: date,
    calendar: { importance: "high" },
  })));
  expect(fixture.tasks[0].structure).toBeNull();
  expect(fixture.tasks[1].structure).toMatchObject({ section: expect.any(String), workType: null, checklist: [] });
  expect(workflows).toBe(0);
});

test("a staff member can save an undated duty from the main register button by typing only its name", async ({ page }) => {
  const fixture = sharedDutiesFixture();
  await rolePageRouteService("education").attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await page.goto("/?view=" + staffDutyView);
  await page.getByRole("button", { name: "내 업무 등록", exact: true }).click();
  const form = page.getByRole("dialog", { name: "새 업무", exact: true });
  await form.getByRole("textbox", { name: "업무 명", exact: true }).fill("합성 서류 정리");
  await form.getByRole("button", { name: "저장", exact: true }).click();
  await expect(form).toBeHidden();
  expect(fixture.commands).toEqual([{
    op: "create", title: "합성 서류 정리", assigneeId: ids.staff, dueOn: null, visibility: "private",
    calendar: { ...defaultSharedDutyCalendar, bandScope: "personal" },
  }]);
});

test("optional hours and a remembered owner stay separate from the shape and team sharing", async ({ page }) => {
  const fixture = sharedDutiesFixture();
  await rolePageRouteService("education").attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await page.goto("/?view=" + staffDutyView);
  const form = page.getByRole("dialog", { name: "새 업무", exact: true });
  const today = seoulToday();
  const begin = form.getByLabel("시작 시간", {exact: true});
  const end = form.getByLabel("종료 시간", {exact: true});
  const owner = form.getByRole("group", {name: "주관", exact: true});
  const team = form.getByRole("group", {name: "주관 팀", exact: true});
  const useDefault = form.getByRole("checkbox", {name: /기본값으로 사용/});
  await page.getByRole("button", {name: "내 업무 등록", exact: true}).click();
  await form.getByRole("textbox", {name: "업무 명", exact: true}).fill("합성 마감 확인");
  await enterSetting(form, "schedule");
  await expect(begin).toHaveCount(0);
  await form.getByLabel("마감일", {exact: true}).fill(today);
  await expect(begin).toHaveValue("09:00");
  await expect(end).toHaveValue("17:00");
  await end.fill("08:45");
  await expect(form.getByRole("alert")).toContainText("종료 시간");
  await form.getByLabel("시작일", {exact: true}).fill(dutyDateAdd(today, -1));
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByRole("button", {name:"마감만"}).click();
  await expect(begin).toHaveValue("");
  await expect(end).toHaveValue("08:45");
  await applySetting(form);
  await expect(form.locator("[data-editor-row=schedule]")).toContainText("마감 08:45");
  await enterSetting(form, "schedule");
  await form.getByRole("button", {name:"시간 없음"}).click();
  await expect(end).toHaveValue("");
  await form.getByRole("button", {name:"취소", exact:true}).click();
  await form.getByRole("button", {name:"점 업무", exact:true}).click();
  await enterSetting(form, "classification");
  await owner.getByRole("radio", {name:"내 업무"}).press("ArrowRight");
  await expect(team.getByRole("radio", {name:"교육팀"})).toBeChecked();
  await team.getByRole("radio", {name:"행정팀"}).check();
  await useDefault.check();
  for (const width of [320, 360, 1109]) {
    await page.setViewportSize({width, height: 820});
    expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    if (process.env.CALENDAR_EDITOR_SCREENSHOTS) await page.screenshot({path:process.env.CALENDAR_EDITOR_SCREENSHOTS + "/owner-" + width + ".png"});
  }
  await applySetting(form);
  await expect(form.getByRole("button", {name:"점 업무", exact:true})).toHaveAttribute("aria-pressed","true");
  expect(fixture.commands).toHaveLength(0);
  await form.getByRole("button", {name:"저장", exact:true}).click();
  await expect(form).toBeHidden();
  expect(fixture.commands).toMatchObject([{op:"create", visibility:"private", metadata:{leadTeam:"행정팀"},
    calendar:{startTime:null, endTime:"08:45", importance:"low", bandScope:"administration"}}]);
  await page.reload();
  await page.getByRole("button", {name:"이 날짜에 업무 등록", exact:true}).click();
  await enterSetting(form, "classification");
  await expect(owner.getByRole("radio", {name:"팀 업무"})).toBeChecked();
  await expect(team.getByRole("radio", {name:"행정팀"})).toBeChecked();
  await owner.getByRole("radio", {name:"내 업무"}).check();
  await expect(team).toHaveCount(0);
  await applySetting(form);
  await enterSetting(form, "schedule");
  for (const width of [320, 360, 1109]) {
    await page.setViewportSize({width, height:820});
    expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    if (process.env.CALENDAR_EDITOR_SCREENSHOTS) await page.screenshot({path:process.env.CALENDAR_EDITOR_SCREENSHOTS + "/schedule-" + width + ".png"});
  }
  await form.getByRole("button", {name:"시간 없음"}).click();
  await applySetting(form);
  await form.getByRole("textbox", {name:"업무 명", exact: true}).fill("합성 시간 미지정");
  await form.getByRole("button", {name:"저장", exact:true}).click();
  await expect(form).toBeHidden();
  expect(fixture.commands[1]).toMatchObject({op:"create", visibility:"private",
    calendar:{startTime:null, endTime:null, bandScope:"personal"}});
  expect(fixture.commands[1]).not.toHaveProperty("metadata");
});

test("an independently completed DOT can later be associated with its official board duty on another visit", async ({ page }) => {
  const official = "합성 안전 자료 관리", other = "합성 타 직책 행정";
  const board = dutyFixture(
    { title: official, domainId: "education", roleId: "educator" },
    { title: other, domainId: "finance", roleId: "director" },
  );
  const task: SharedDuty = {
    id: taskId, title: "합성 안전표지 사진 취합", visibility: "private", dueOn: seoulToday(),
    assignedByName: staffName, assigneeId: ids.staff, assigneeName: staffName, assignedAt: now,
    completedAt: now, completedByName: staffName, structure: null,
    calendar: { ...defaultSharedDutyCalendar, importance: "low" },
  };
  const before = structuredClone(task);
  const fixture = sharedDutiesFixture([task], board);
  await rolePageRouteService().attach(page);
  await fixture.attach(page, false);
  let writes = 0;
  await page.route(dutiesUrl + "board_association_set_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids.staff, p_duty_id: taskId,
      p_expected_revision: writes, p_board_task_id: writes === 0 ? board.tasks[0].id : null, p_board_item_id: null });
    task.boardAssociationRevision = ++writes;
    if (body.p_board_task_id) task.boardSource = { taskId: board.tasks[0].id, itemId: null,
      retrospective: { title: official, domainId: board.tasks[0].domainId } };
    else delete task.boardSource;
    return route.fulfill({ json: writes });
  });
  await loginAccessActor(page, "staff");
  await page.goto("/?view=" + staffDutyView);
  const open = () => page.locator(".shared-duty-calendar-agenda").getByRole("button", { name: "업무 상세 보기 · " + task.title }).click();
  const association = page.getByRole("region", { name: "업무분장표 연결" });
  const middleDialog = page.getByRole("dialog", { name: "중분류 설정", exact: true });
  const middleAction = page.getByRole("button", { name: "중분류 설정", exact: true });
  const basic = page.getByRole("region", { name: "업무 기본 정보", exact: true });
  await open();
  await middleAction.click();
  const picker = association.getByRole("combobox", { name: "상위 분장 업무" });
  await expect(picker.getByRole("option", { name: new RegExp(other) })).toHaveCount(0);
  const assigned = await picker.getByRole("option", { name: new RegExp(official) }).textContent();
  await picker.selectOption({ label: assigned! });
  await middleDialog.getByRole("button", { name: "닫기", exact: true }).click();
  await middleDialog.getByRole("button", { name: "계속 작성" }).click();
  expect(writes).toBe(0);
  await association.getByRole("button", { name: "연결 저장" }).click();
  await expect(association.getByRole("status")).toHaveText("분장 업무에 연결했습니다.");
  await middleDialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(middleAction).toBeFocused();
  await expect(basic.locator("dt", { hasText: "중분류" }).locator("+ dd")).toHaveText(official);
  await expect(page.getByRole("dialog", { name: task.title, exact: true }).getByRole("heading", {name:task.title, exact:true})).toBeVisible();
  await expect(basic.locator("dt", { hasText: "하위업무" })).toHaveCount(0);
  await page.reload();
  await open();
  await expect(basic.locator("dt", { hasText: "중분류" }).locator("+ dd")).toHaveText(official);
  await middleAction.click();
  const defaultsAction = middleDialog.getByRole("button", {name:"내 중분류 기본값 수정"});
  await defaultsAction.click();
  const defaults = page.getByRole("dialog", {name:"업무 기본값 수정",exact:true});
  await expect(defaults.getByRole("textbox", {name:"업무명",exact:true})).toHaveValue(official);
  await defaults.getByRole("button", {name:"취소",exact:true}).click();
  await expect(defaultsAction).toBeFocused();
  await picker.selectOption("");
  await association.getByRole("button", { name: "연결 해제" }).click();
  await expect(association.getByRole("status")).toHaveText("분장 업무 연결을 해제했습니다.");
  expect(task).toEqual({ ...before, boardAssociationRevision: 2 });
  expect(fixture.commands).toEqual([]);
});

function calendarTab(panel: Locator) {
  return panel.page().locator("#admin-sidebar #shared-duty-shortcut-calendar");
}

function boardTab(panel: Locator) {
  return panel.page().locator("#admin-sidebar #shared-duty-shortcut-board");
}

async function selectSidebarTab(button: Locator) {
  await expect(button).toBeAttached();
  if (!await button.isVisible()) {
    await button.page().getByRole("button", {name:"전체 메뉴 열기", exact:true}).click();
  }
  await button.click();
}

function boardPanel(page: Page) {
  return page.getByRole("tabpanel", { name: "업무분장표", exact: true });
}

async function openWorkList(panel: Locator) {
  await panel.getByRole("button", { name: "목록·완료 체크", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
}

for (const mobile of [false, true]) test(`scheduled children stay in their parent and the optional role template remains available (${mobile ? "touch and keyboard" : "drag"})`, async ({ browser }) => {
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
      { ...standard, id: firstId, title: parent, calendar: { startOn: today, startTime: "08:45", endTime: "09:15", color: null, recurring: false, importance: "normal" }, structure: { section, workType: null, checklist: [
        { title: original, workType: "primary" }, { title: "합성 완료 형제", workType: "secondary" },
      ] }, completedSubtasks: [completed] },
      { ...standard, id: secondId, title: otherParent, structure: { section: otherSection, workType: null, checklist: [
        { title: original, workType: "secondary" },
      ] } },
    ], dutyFixture({ title: original, roleId: "educator", domainId: "education", workType: "primary" }));
    await rolePageRouteService("education").attach(page);
    await fixture.attach(page, false);
    await loginAccessActor(page, "staff");
    await goTo(page, staffDutyPage);

    const workCalendar = calendar(page.locator(".common-duty-shared"));
    const rail = workCalendar.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
    const searchRegion = workCalendar.getByRole("region", { name: "캘린더 업무 검색" });
    const search = searchRegion.getByRole("searchbox", { name: "업무 검색", exact: true });
    const template = rail.locator(".shared-calendar-quick-row[data-role-assigned]").getByRole("button", { name: new RegExp(`^${original} ·`) });
    const detailResult = (title: string, parentTitle: string) => searchRegion.locator("li").filter({
      has: page.getByText(`하위 · ${parentTitle}`, { exact: true }),
    }).getByRole("button", { name: `업무 상세 보기 · ${title}`, exact: true });
    if (mobile) await rail.getByText("자주 쓰는 업무", { exact: true }).tap();
    await showBoardTemplates(rail);
    await search.fill(original);
    await expect(template).toBeVisible();
    await expect(rail.getByRole("button", { name: /업무 열기$/ })).toHaveCount(0);
    await expect(detailResult(original, otherParent)).toBeVisible();
    await detailResult(original, parent).click();
    const edit = page.getByRole("dialog", { name: original, exact: true });
    const info = edit.getByRole("region", { name: "업무 기본 정보" });
    await expect(info.locator("dt", { hasText: "중분류" }).locator("+ dd")).toHaveText(parent);
    await expect(edit.getByRole("heading", {name:original, exact:true})).toBeVisible();
    await expect(info).not.toContainText("08:45");
    await expect(info.locator("dt", { hasText: "하위업무" })).toHaveCount(0);
    const middleAction = edit.getByRole("button", { name: "중분류 설정", exact: true });
    await middleAction.click();
    const middleDialog = page.getByRole("dialog", { name: "중분류 설정", exact: true });
    await expect(middleDialog.getByRole("heading", { name: parent, exact: true })).toBeVisible();
    await expect(middleDialog.getByText("등록 업무와 모든 하위업무에 같은 중분류 연결을 적용합니다.")).toBeVisible();
    await middleDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(middleAction).toBeFocused();
    const parentEdit = edit.getByRole("button", { name: "등록 업무 기본 정보 변경", exact: true });
    const parentDrawer = page.getByRole("dialog", { name: parent, exact: true });
    const editor = page.getByRole("dialog", { name: "업무 수정", exact: true });
    const titleField = editor.getByRole("textbox", { name: "업무 명", exact: true });
    await parentEdit.click();
    await titleField.fill("취소할 상위 업무명");
    await editor.getByRole("button", { name: "닫기", exact: true }).click();
    await editor.getByRole("button", { name: "변경 버리기", exact: true }).click();
    await expect(parentEdit).toBeFocused();
    await edit.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(detailResult(original, parent)).toBeFocused();

    await search.fill(parent);
    await searchRegion.getByRole("button", { name: "업무 상세 보기 · " + parent, exact: true }).click();
    await parentDrawer.getByText("하위업무 2건", { exact: true }).click();
    const childRow = parentDrawer.getByRole("button", { name: new RegExp("^" + original) });
    await childRow.click();
    await parentEdit.click();
    await titleField.press("Escape");
    await expect(parentEdit).toBeFocused();
    await edit.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(childRow).toBeFocused();
    await parentDrawer.getByRole("button", { name: "닫기", exact: true }).click();
    await search.fill(original);
    await detailResult(original, parent).click();
    await edit.getByRole("button", { name: "기본 정보 변경", exact: true }).click();
    await titleField.fill(renamed);
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    const renamedDetail = page.getByRole("dialog", { name: renamed, exact: true });
    const day = (value: string) => workCalendar.locator(`[data-shared-calendar-date="${value}"]`);
    await renamedDetail.getByRole("button", { name: "일정 설정", exact: true }).click();
    const startDate = renamedDetail.getByLabel("시작일", { exact: true });
    await expect(startDate).toHaveValue(today);
    await renamedDetail.getByLabel("마감일", { exact: true }).fill(target);
    await expect(startDate).toHaveValue(today);
    await startDate.fill(target);
    expect(fixture.commands).toHaveLength(1);
    await renamedDetail.getByRole("button", { name: "일정 저장", exact: true }).click();
    await expect(renamedDetail.getByRole("button", { name: "일정 설정", exact: true })).toBeVisible();
    await renamedDetail.getByRole("button", { name: "닫기", exact: true }).click();
    await day(today).press("ArrowRight");
    await expect(day(target)).toBeFocused();
    await expect(workCalendar.locator(".shared-duty-calendar-agenda").getByText(renamed, { exact: true })).toBeVisible();
    expect(fixture.commands).toMatchObject([
      { op: "editDetails", id: firstId, childIndex: 0, title: renamed, expectedRevision: 1 },
      { op: "setSchedule", id: firstId, childIndex: 0, expectedRevision: 2, schedule: { startOn: target, dueOn: target } },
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
    if (mobile) {
      await template.press("Enter");
      await rail.getByRole("button", { name: "선택일에 추가", exact: true }).tap();
    } else {
      await expect(template).toHaveAttribute("draggable", "true");
      const occupiedDate = workCalendar.locator(`[data-calendar-cell="${today}"]`);
      await expect(occupiedDate).toHaveAttribute("data-has-tasks", "true");
      const dropDate = day(today);
      await dropDate.evaluate(button => button.scrollIntoView({ block: "center", behavior: "instant" }));
      await template.dragTo(dropDate, { timeout: 5000 });
      const registration = page.getByRole("dialog", { name: "새 업무", exact: true });
      await expect(registration).toBeVisible();
      await enterSetting(registration,"classification");
      await expect(registration.getByRole("combobox", { name: "중분류 선택하기", exact: true }).locator("option:checked")).toContainText(original);
      await applySetting(registration);
      await registration.getByRole("button", { name: "저장", exact: true }).click();
      await expect(registration).toBeHidden();
    }
    await expect.poll(() => fixture.commands).toHaveLength(3);
    expect(fixture.commands.at(-1)).toMatchObject({ op: "create", title: original, dueOn: today });
    await expect(template).toHaveCount(1);
    if (!mobile) {
      const scheduled = agenda.getByRole("button", { name: "업무 상세 보기 · " + original, exact: true });
      await expect(scheduled).toHaveCount(2);
      await rail.locator(".shared-calendar-quick-row[data-role-assigned]")
        .getByRole("button", { name: new RegExp(`^업무 도구 · ${original} ·`) }).click();
      await rail.getByRole("button", { name: "선택일에서 제거", exact: true }).click();
      await expect(scheduled).toHaveCount(1);
      await expect(agenda.getByText(otherParent, { exact: true })).toBeVisible();
      await expect.poll(() => fixture.commands.at(-1)).toMatchObject({
        op: "setDatePresence", id: taskId, childIndex: null, date: today, visible: false,
      });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  } finally { await context.close(); }
});

for (const mobile of [false, true]) test(`approved staff open common duties without reading personnel data (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const service = rolePageRouteService("education");
  await service.attach(page);
  const publishedTitle = "합성 기관 발행 업무";
  await sharedDutiesFixture([], dutyFixture({ title: publishedTitle, roleId: "educator", domainId: "education", workType: "primary" })).attach(page, false);
  let rosterReads = 0;
  page.on("request", request => { if (request.url().includes("/rpc/portal_staff_directory_")) rosterReads++; });

  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  await expect(page).toHaveURL(new RegExp(`view=${staffDutyView}`));
  const workspace = page.getByRole("region", { name: "공통업무 통합 업무분장" });
  await expect(calendar(workspace)).toBeVisible();
  await expect(workspace.getByRole("button", { name: "내 업무 등록" })).toBeEnabled();
  const scope = workspace.getByRole("group", { name: "업무 범위", exact: true });
  await expect(scope.getByRole("button")).toHaveText(["내 업무", "공유 업무", "전체 업무"]);
  await expect(scope.getByRole("button", { name: "내 업무", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(workspace.getByRole("combobox", { name: "담당자별 보기", exact: true })).toHaveCount(0);
  await expect(workspace.locator("[data-common-duty-draft], #staff-duty-workspace")).toHaveCount(0);
  const openBoard = boardTab(workspace);
  await expect(calendarTab(workspace)).toHaveText("내 캘린더");
  await expect(openBoard).toHaveText("업무분장표");
  await expect(page.locator("#main > .admin-tabs, .admin-environment-note, .shared-duty-page-heading")).toHaveCount(0);
  await expect(page.locator("#notice")).not.toContainText(/로그인한 계정의 회원 권한을 확인합니다|현재 프로젝트의 접근 권한을 확인했습니다/);
  const next = dutyDateAdd(seoulToday(), 1);
  const date = calendar(workspace).locator(`[data-shared-calendar-date="${next}"]`);
  await date.click();
  await expect(date).toHaveAttribute("aria-pressed", "true");
  if (mobile) {
    await calendar(workspace).getByRole("button", { name: "캘린더 전체보기", exact: true }).click();
    const surface = page.locator("[data-calendar-focus]");
    await expect(surface).toBeVisible();
    const bounds = await surface.boundingBox();
    expect(bounds).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    expect(await surface.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await calendar(workspace).getByRole("button", { name: "캘린더 전체보기 종료", exact: true }).click();
    await expect(date).toHaveAttribute("aria-pressed", "true");
  }
  if (mobile) await page.getByRole("button", {name:"전체 메뉴 열기",exact:true}).click();
  await calendarTab(workspace).press("ArrowDown");
  const publishedBoard = boardPanel(page);
  await expect(openBoard).toHaveAttribute("aria-pressed", "true");
  await expect(workspace.getByRole("tab", { name: "업무분장표", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(calendar(workspace)).toBeHidden();
  await expect(publishedBoard).toContainText(publishedTitle);
  await expect(publishedBoard.locator('#dp-save, [contenteditable="true"], [draggable="true"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  if (mobile) await page.getByRole("button", {name:"전체 메뉴 열기",exact:true}).click();
  await openBoard.press("ArrowUp");
  if (mobile) await expect(page.getByRole("tabpanel", {name:"내 캘린더",exact:true})).toBeFocused();
  else await expect(calendarTab(workspace)).toBeFocused();
  await expect(publishedBoard).toBeHidden();
  await expect(date).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(publishedBoard).toBeVisible();
  await page.goForward();
  await expect(calendar(workspace)).toBeVisible();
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
  await expect(page.getByRole("button", { name: "캘린더 전체보기", exact: true })).toHaveCount(0);
});

test("calendar full view keeps day, week and keyboard focus through detail cancel and save", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const today = seoulToday(), target = dutyDateAdd(today, 1);
  const title = "합성 교구 점검", renamed = "합성 교구 수량 확인";
  const fixture = sharedDutiesFixture([{
    id: taskId, title, assigneeId: ids.staff, assigneeName: staffName, assignedByName: managerName,
    assignedAt: now, dueOn: target, visibility: "private", completedAt: null, completedByName: null,
    structure: null, revision: 1,
  }]);
  const service = rolePageRouteService("education");
  await service.attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const workCalendar = calendar(page.locator(".common-duty-shared"));
  const enter = workCalendar.getByRole("button", { name: "캘린더 전체보기", exact: true });
  const leave = workCalendar.getByRole("button", { name: "캘린더 전체보기 종료", exact: true });
  const quickRail = workCalendar.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const sideRail = workCalendar.locator(".shared-duty-calendar-right");
  const sidebar = page.getByRole("navigation", { name: "실무 업무 메뉴", exact: true });
  const selectedDay = workCalendar.locator(`[data-shared-calendar-date="${target}"]`);
  const week = workCalendar.getByRole("button", { name: "주간", exact: true });
  const detailButton = (name: string) => workCalendar.locator(".shared-duty-calendar-agenda")
    .getByRole("button", { name: "업무 상세 보기 · " + name, exact: true });
  await expect(quickRail).toBeVisible();
  await expect(sideRail).toBeVisible();
  await expect(sidebar).toBeVisible();
  await workCalendar.locator(`[data-shared-calendar-date="${today}"]`).press("ArrowRight");
  await week.click();
  await enter.press("Enter");
  await expect(leave).toBeFocused();
  await expect(quickRail).toBeHidden();
  await expect(sideRail).toBeHidden();
  expect(await page.locator("#admin-sidebar").evaluate(node => !!node.closest("[inert]"))).toBe(true);
  await expect(page.getByRole("tab", { name: "업무분장표", exact: true })).toHaveCount(0);
  const surface = page.locator("[data-calendar-focus]");
  await expect(surface).toBeVisible();
  expect(await surface.evaluate(node => {
    const { x, y, right, bottom } = node.getBoundingClientRect();
    return Math.max(Math.abs(x), Math.abs(y), Math.abs(innerWidth - right), Math.abs(innerHeight - bottom));
  })).toBeLessThanOrEqual(1);
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(selectedDay).toHaveAttribute("aria-pressed", "true");

  await selectedDay.press("Enter");
  await expect(selectedDay).toHaveAttribute("aria-expanded", "true");
  await selectedDay.press("Escape");
  await expect(selectedDay).toHaveAttribute("aria-expanded", "false");
  await expect(leave).toBeVisible();
  const agendaMenu = workCalendar.getByRole("button", { name: "업무 메뉴 · " + title, exact: true });
  await agendaMenu.press("Enter");
  const menu = surface.getByRole("group", { name: "업무 작업 선택", exact: true });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(agendaMenu).toBeFocused();

  await detailButton(title).press("Enter");
  const drawer = page.getByRole("dialog", { name: title, exact: true });
  const edit = drawer.getByRole("button", { name: "기본 정보 변경", exact: true });
  const editor = page.getByRole("dialog", { name: "업무 수정", exact: true });
  const field = editor.getByRole("textbox", { name: "업무 명", exact: true });
  await edit.press("Enter");
  await field.fill("취소할 변경");
  await field.press("Escape");
  await editor.getByRole("button", { name: "변경 버리기", exact: true }).click();
  await expect(edit).toBeFocused();
  expect(fixture.commands).toHaveLength(0);
  await edit.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(detailButton(title)).toBeFocused();
  await expect(leave).toBeVisible();

  await detailButton(title).click();
  await edit.click();
  await field.fill(renamed);
  await editor.getByRole("button", { name: "저장", exact: true }).click();
  const updated = page.getByRole("dialog", { name: renamed, exact: true });
  await updated.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(detailButton(renamed)).toBeFocused();
  expect(fixture.commands).toMatchObject([{ op: "editDetails", id: taskId, title: renamed }]);
  await leave.focus();
  await leave.press("Escape");
  await expect(enter).toBeFocused();
  await expect(quickRail).toBeVisible();
  await expect(sideRail).toBeVisible();
  await expect(sidebar).toBeVisible();
  await expect(page.getByRole("tab", { name: "업무분장표", exact: true })).toBeVisible();
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(selectedDay).toHaveAttribute("aria-pressed", "true");

  await enter.click();
  await leave.click();
  await expect(enter).toBeFocused();
  await enter.click();
  await detailButton(renamed).click();
  await updated.getByRole("button", { name: "지도에서 보기", exact: true }).click();
  await expect(page).toHaveURL(/dutyPanel=map/);
  await expect(surface).toHaveCount(0);
  const workspace = page.getByRole("region", { name: "공통업무 통합 업무분장" });
  await expect(workspace.getByRole("button", { name: "공유 업무 지도", exact: true })).toHaveAttribute("aria-pressed", "true");
  await calendarTab(workspace).click();
  await expect(quickRail).toBeVisible();
  await enter.click();
  service.failRead(ids.staff, "42501");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(workCalendar).toHaveCount(0);
  await expect(surface).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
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
  const plan = dutyFixture({ title: "합성 업무분장 기준", roleId: "director", domainId: "education" });
  plan.domains.find(domain => domain.id === "education")!.title = managerSection;
  const otherCategory = plan.domains.find(domain => domain.id === "finance")!.title;
  const seed = [
    { title: selfTitle, assigneeId: ids.staff, assigneeName: staffName, dueOn: today, visibility: "private" },
    { title: nextTitle, assigneeId: ids.staff, assigneeName: staffName, dueOn: tomorrow, visibility: "private" },
    { title: teamTitle, assigneeId: teammate.id, assigneeName: teammate.name, dueOn: today, visibility: "team" },
    { title: managerTitle, assigneeId: ids.operator, assigneeName: managerName, dueOn: today, visibility: "private" },
  ] as const;
  const fixture = sharedDutiesFixture(seed.map((task, index) => ({
    ...task, id: `98000000-0000-4000-8000-00000000000${index + 2}`,
    assignedByName: managerName, assignedAt: now, completedByName: null, completedAt: null,
    structure: task.assigneeId === ids.operator ? { section: managerSection, workType: null, checklist: [] }
      : task.title === selfTitle ? { section: "업무 추가", workType: null, checklist: [] } : null,
  })), plan);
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
      await expect(panel.getByRole("group", { name: "업무 도구", exact: true })).toBeVisible();
      await expect(calendarTab(panel)).toHaveAttribute("aria-pressed", "true");
      await expect(panel.getByRole("tab", { name: "내 캘린더", exact: true })).toHaveAttribute("aria-selected", "true");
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
    const sharedAgendaItem = staffAgenda.locator("[data-agenda-task]").filter({
      has: staff.getByText(teamTitle, { exact: true }),
    });
    await expect(sharedAgendaItem.getByRole("img", { name: "팀 공유", exact: true })).toBeVisible();
    await expect(staffAgenda.getByRole("button", { name: `완료 · ${teamTitle}`, exact: true })).toHaveCount(0);
    await expect(staffPanel.getByText(managerTitle, { exact: true })).toHaveCount(0);
    const staffScope = staffPanel.getByRole("group", { name: "업무 범위", exact: true });
    const staffCombined = staffScope.getByRole("button", { name: "전체 업무", exact: true });
    await staffCombined.click();
    await expect(staffCombined).toHaveAttribute("aria-pressed", "true");
    await expect(staffAgenda.getByText(selfTitle, { exact: true })).toBeVisible();
    await expect(staffAgenda.getByText(teamTitle, { exact: true })).toBeVisible();
    await expect(staffPanel.getByText(managerTitle, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("button", { name: "업무분장표 초안", exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("combobox", { name: "담당자별 보기", exact: true })).toHaveCount(0);
    await staffScope.getByRole("button", { name: "내 업무", exact: true }).click();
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
    await expect(categoryFilter.getByRole("option", { name: "업무 추가", exact: true })).toHaveCount(0);
    await expect(categoryFilter.getByRole("option", { name: "나의 업무", exact: true })).toHaveCount(1);
    await categoryFilter.selectOption({ label: managerSection });
    await expect(day(managerCalendar, today)).toHaveAccessibleName(/업무 1건/);
    await expect(managerAgenda.getByText(managerTitle, { exact: true })).toBeVisible();
    await expect(managerAgenda.getByText(teamTitle, { exact: true })).toHaveCount(0);
    const staffRail = staffCalendar.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
    await staffRail.getByText("자주 쓰는 업무", { exact: true }).tap();
    await expect(staffRail.getByRole("option", { name: managerSection, exact: true })).toHaveCount(1);
    await adminPanel.getByRole("button", { name: "나의 업무 설정", exact: true }).click();
    const personalCategories = manager.getByRole("dialog", { name: "나의 업무 설정", exact: true });
    await personalCategories.getByRole("checkbox", { name: managerSection, exact: true }).check();
    await personalCategories.getByRole("checkbox", { name: otherCategory, exact: true }).uncheck();
    await personalCategories.getByRole("checkbox", { name: "개인 분류·미지정 포함", exact: true }).uncheck();
    await personalCategories.getByRole("button", { name: "저장", exact: true }).click();
    await expect(personalCategories).toBeHidden();
    await categoryFilter.selectOption({ label: "나의 업무" });
    const selectedCategory = await categoryFilter.inputValue();
    await expect(day(managerCalendar, today)).toHaveAccessibleName(/업무 1건/);
    await expect(managerAgenda.getByText(managerTitle, { exact: true })).toBeVisible();
    await expect(managerAgenda.getByText(selfTitle, { exact: true })).toHaveCount(0);
    await boardTab(adminPanel).click();
    await expect(boardPanel(manager)).toBeVisible();
    await calendarTab(adminPanel).click();
    await expect(categoryFilter).toHaveValue(selectedCategory);
    await expect(managerAgenda.getByText(managerTitle, { exact: true })).toBeVisible();
    await adminPanel.getByRole("button", { name: "나의 업무 설정", exact: true }).click();
    await expect(personalCategories.getByRole("checkbox", { name: managerSection, exact: true })).toBeChecked();
    await expect(personalCategories.getByRole("checkbox", { name: otherCategory, exact: true })).not.toBeChecked();
    await personalCategories.getByRole("button", { name: "취소", exact: true }).click();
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
    const editor = manager.getByRole("dialog", { name: "업무 수정", exact: true });
    await editor.getByRole("textbox", { name: "업무 명", exact: true }).fill(revised);
    await editor.getByRole("button", { name: "저장", exact: true }).click();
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
  })), undefined, "education-lead");
  await rolePageRouteService("education-lead").attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await page.goto(`/?view=${staffDutyView}`);
  const panel = page.locator(".common-duty-shared"), agenda = calendar(panel).locator(".shared-duty-calendar-agenda");
  const myTasks = panel.getByRole("button", { name: "내 업무", exact: true });
  const teamTasks = panel.getByRole("button", { name: "공유 업무", exact: true });
  await expect(myTasks).toHaveAttribute("aria-pressed", "true");
  await expect(agenda.getByText(own, { exact: true })).toBeVisible();
  await expect(agenda.getByText(shared, { exact: true })).toHaveCount(0);
  const allCalendarTasks = panel.getByRole("button", { name: "전체 업무", exact: true });
  await allCalendarTasks.click();
  await expect(allCalendarTasks).toHaveAttribute("aria-pressed", "true");
  await expect(agenda.getByText(own, { exact: true })).toBeVisible();
  await expect(agenda.getByText(shared, { exact: true })).toBeVisible();
  for (const title of [privatePeer, otherTeam]) {
    await expect(agenda.getByText(title, { exact: true })).toHaveCount(0);
  }
  await teamTasks.click();
  await expect(teamTasks).toHaveAttribute("aria-pressed", "true");
  for (const title of [own, privatePeer, otherTeam]) {
    await expect(agenda.getByText(title, { exact: true })).toHaveCount(0);
  }
  await agenda.getByRole("button", { name: `업무 상세 보기 · ${shared}`, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: shared, exact: true });
  await expect(drawer.getByText(teammate.name, { exact: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: /^(기본 정보 변경|삭제|완료)$/ })).toHaveCount(0);
  const middleAction = drawer.getByRole("button", {name:"중분류 설정",exact:true});
  await middleAction.click();
  const middle = page.getByRole("dialog", {name:"중분류 설정",exact:true});
  await expect(middle.getByText("분장 업무 연결은 담당자 또는 관리자가 변경할 수 있습니다.")).toBeVisible();
  await expect(middle.getByRole("combobox")).toHaveCount(0);
  await middle.getByRole("button", {name:"닫기",exact:true}).click();
  await expect(middleAction).toBeFocused();
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  await openWorkList(panel);
  await expect(panel.getByRole("button", { name: "팀원 공유 업무", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("region", { name: "오늘", exact: true }).getByText(shared, { exact: true })).toBeVisible();
  await myTasks.click();
  await expect(panel.getByRole("region", { name: "오늘", exact: true }).getByText(own, { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
  expect(fixture.commands).toHaveLength(0);
});

test("board-role work is marked and staff defaults keep the source title on the published board", async ({ browser, page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const original = "합성 평생교육사 배정 업무";
  const revised = "합성 실무용 업무명";
  const alias = "합성 현장 진행 분류";
  const otherRole = "합성 교육원장 전용 업무";
  const plan = dutyFixture(
    { title: original, roleId: "educator", domainId: "education", workType: "primary" },
    { title: otherRole, roleId: "director", domainId: "finance", workType: "secondary" },
  );
  const fixture = sharedDutiesFixture([], plan);
  await rolePageRouteService("education").attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const workspace = page.locator(".common-duty-shared");
  const workCalendar = calendar(workspace);
  const rail = workCalendar.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const right = workCalendar.locator(".shared-duty-calendar-right");
  await showBoardTemplates(rail);
  const category = rail.getByRole("combobox", { name: "캘린더 분류", exact: true });
  await expect(category).toBeVisible();
  await expect(rail.getByRole("searchbox", { name: "업무 검색", exact: true })).toHaveCount(0);
  const search = workCalendar.getByRole("searchbox", { name: "업무 검색", exact: true });
  await expect(search).toBeVisible();
  const row = (title: string, host = rail) => host.locator(".shared-calendar-quick-row").filter({
    has: page.getByRole("button", { name: new RegExp(`^${title} ·`) }),
  });
  await expect(row(original)).toHaveAttribute("data-role-assigned", "true");
  await expect(row(otherRole)).toHaveCount(0);
  const title = row(original).locator(".shared-calendar-quick-item");
  await expect(title).toHaveAccessibleDescription(/띠 일정.*직급 배정 업무/);
  await expect(title).not.toContainText(/열기|등록/);
  await search.fill("합성 결과가 없는 검색");
  await expect(row(original)).toHaveCount(0);
  await search.fill(original);
  await title.dblclick();

  const editor = page.getByRole("dialog", { name: "업무 기본값 수정", exact: true });
  await editor.getByRole("textbox", { name: "업무명", exact: true }).fill(revised);
  const newDomain = plan.domains.find(domain => domain.id === "finance")!;
  await editor.getByRole("combobox", { name: "상위 카테고리", exact: true }).selectOption({ label: newDomain.title });
  await editor.getByRole("textbox", { name: "사이드바 분류명", exact: true }).fill(alias);
  await editor.getByRole("combobox", { name: "주·부 구분", exact: true }).selectOption("secondary");
  await editor.getByRole("combobox", { name: "반복 업무", exact: true }).selectOption("repeat");
  await editor.getByRole("button", { name: "기본값 저장", exact: true }).click();
  await expect(editor).toBeHidden();
  await search.fill("");
  const repeated = right.getByRole("complementary", { name: "반복 업무", exact: true });
  await expect(repeated).toContainText(revised);
  await expect(row(revised)).toHaveCount(0);
  await expect(row(revised, repeated).locator(".shared-calendar-quick-item")).toHaveAccessibleName(new RegExp(alias));
  await expect(row(revised, repeated).locator(".shared-calendar-quick-item")).toHaveAccessibleDescription(/점 일정/);
  await expect(category.getByRole("option", { name: alias, exact: true })).toHaveCount(0);
  await expect(category.getByRole("option", { name: newDomain.title, exact: true })).toHaveCount(1);
  expect(fixture.publishedBoard?.plan.tasks[0]).toMatchObject({ title: original, domainId: "education", workType: "primary" });
  expect(fixture.commands).toHaveLength(0);

  const managerContext = await browser.newContext();
  try {
    const manager = await managerContext.newPage();
    await rolePageRouteService().attach(manager);
    await fixture.attach(manager, true);
    await loginAccessActor(manager, "operator");
    await manager.goto(`/?view=${staffDutyView}&dutyView=board`);
    await expect(boardPanel(manager)).toContainText(original);
    await expect(boardPanel(manager).locator(".staff-duty-default-change:visible")).toContainText("현장 기본값 변경");
    await boardTab(workspace).click();
    await expect(boardPanel(page)).toContainText(original);
    await expect(boardPanel(page).locator(".staff-duty-default-change:visible")).toContainText("현장 기본값 변경");
  } finally {
    await managerContext.close();
  }
});

test("the right repeat rail and left role rail toggle only the selected day and keep unclassified repeats on the right", async ({ page }) => {
  const today = seoulToday(), tomorrow = dutyDateAdd(today, 1), deadline = dutyDateAdd(today, 2);
  const existing = "합성 매일 교실 확인";
  const otherRepeat = "합성 동료의 반복 순회";
  const source = "합성 분장표 배치 원본";
  const quickRepeat = "합성 신규 반복 순회";
  const plan = dutyFixture({ title: source, roleId: "educator", domainId: "education", workType: "primary" });
  const existingId = "98000000-0000-4000-8000-000000000020";
  const repeatingTask: SharedDuty = {
    id: existingId, title: existing, assigneeId: ids.staff, assigneeName: staffName, assignedByName: managerName,
    assignedAt: now, visibility: "private", dueOn: deadline, completedAt: null, completedByName: null, structure: null,
    revision: 1,
    calendar: { ...defaultSharedDutyCalendar, startOn: dutyDateAdd(today, -1), recurring: true, repeat: "daily" },
  };
  const fixture = sharedDutiesFixture([repeatingTask, {
    ...repeatingTask, id: "98000000-0000-4000-8000-000000000021", title: otherRepeat, assigneeId: teammate.id,
    assigneeName: teammate.name, visibility: "team",
  }], plan);
  await rolePageRouteService("education").attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const workCalendar = calendar(page.locator(".common-duty-shared"));
  const rail = workCalendar.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const agenda = workCalendar.locator(".shared-duty-calendar-agenda");
  await showBoardTemplates(rail);
  const date = (value: string) => workCalendar.locator(`[data-shared-calendar-date="${value}"]`);
  const repeatGroup = workCalendar.locator(".shared-duty-calendar-right").getByRole("complementary", { name: "반복 업무", exact: true });
  async function toggle(host: Locator, title: string, wasPlaced: boolean) {
    const tool = host.getByRole("button", { name: new RegExp(`^업무 도구 · ${title} ·`) });
    if (await tool.getAttribute("aria-expanded") !== "true") await tool.click();
    await host.getByRole("button", { name: wasPlaced ? "선택일에서 제거" : "선택일에 추가", exact: true }).click();
  }
  await expect(rail.getByRole("heading", { name: "반복 업무", exact: true })).toHaveCount(0);
  await expect(repeatGroup).toContainText(existing);
  await expect(repeatGroup).not.toContainText(otherRepeat);
  await expect(rail).not.toContainText(existing);
  await expect(agenda.getByText(existing, { exact: true })).toBeVisible();
  await toggle(repeatGroup, existing, true);
  await expect(agenda.getByText(existing, { exact: true })).toHaveCount(0);
  await expect.poll(() => fixture.commands.at(-1)).toMatchObject({
    op: "setDatePresence", id: existingId, childIndex: null, date: today, visible: false, expectedRevision: 1,
  });
  await date(today).press("ArrowRight");
  await expect(date(tomorrow)).toBeFocused();
  await expect(agenda.getByText(existing, { exact: true })).toBeVisible();
  await date(tomorrow).press("ArrowLeft");
  await repeatGroup.getByRole("button", { name: today + "에 추가 · " + existing, exact: true }).click();
  await expect(agenda.getByText(existing, { exact: true })).toBeVisible();
  expect(fixture.tasks.find(task => task.id === existingId)).toMatchObject({
    dueOn: deadline, calendar: { recurring: true, repeat: "daily" }, completedAt: null,
  });

  await toggle(rail, source, false);
  await expect(agenda.getByText(source, { exact: true })).toBeVisible();
  await expect.poll(() => fixture.commands.at(-1)).toMatchObject({
    op: "create", title: source, dueOn: today, boardSource: { taskId: plan.tasks[0].id, itemId: null, quickPlacement: true },
  });
  await expect(rail.locator(".shared-calendar-quick-item").filter({ hasText: source })).toHaveCount(1);
  await toggle(rail, source, true);
  await expect(agenda.getByText(source, { exact: true })).toHaveCount(0);
  await toggle(rail, source, false);
  await expect(agenda.getByText(source, { exact: true })).toBeVisible();
  expect(fixture.tasks.filter(task => task.title === source)).toHaveLength(1);

  await repeatGroup.getByRole("button", { name: "새 반복 업무 추가", exact: true }).click();
  const repeatEditor = page.getByRole("dialog", { name: "반복 업무 추가", exact: true });
  await repeatEditor.getByRole("textbox", { name: "업무명", exact: true }).fill(quickRepeat);
  await repeatEditor.getByRole("button", { name: "반복 업무 추가", exact: true }).click();
  await expect(repeatEditor).toBeHidden();
  await expect(repeatGroup).toContainText(quickRepeat);
  await expect(rail).not.toContainText(quickRepeat);
  await expect(agenda.getByText(quickRepeat, { exact: true })).toHaveCount(0);
  await expect.poll(() => fixture.commands.at(-1)).toMatchObject({
    op: "create", title: quickRepeat, dueOn: null, calendar: { recurring: true, importance: "low" }, structure: { section: "미지정" },
  });
  await repeatGroup.getByRole("button", { name: today + "에 추가 · " + quickRepeat }).click();
  await expect(agenda.getByText(quickRepeat, { exact: true })).toBeVisible();
  const added = fixture.tasks.find(task => task.title === quickRepeat)!;
  expect(fixture.commands.at(-1)).toMatchObject({ op: "setDatePresence", id: added.id, date: today, visible: true });
  await repeatGroup.getByRole("button", { name: today + " 업무 열기 · " + quickRepeat }).click();
  const details = page.locator("dialog.shared-duty-task-drawer");
  await expect(details).toContainText(quickRepeat);
  await details.getByRole("button", { name: "닫기", exact: true }).click();
  expect(fixture.tasks.filter(task => task.title === quickRepeat)).toHaveLength(1);
});

test("repeat shortcut saves an undated child without changing its parent, and finished sources stay reusable", async ({page}) => {
  const today = seoulToday();
  const parent = "합성 상위 일정", child = "합성 날짜 없는 점 업무", done = "합성 완료된 반복 업무";
  const base:SharedDuty = {
    id:taskId, title:parent, dueOn:today, assignedAt:today + "T09:00:00+09:00", assigneeId:ids.staff,
    assigneeName:staffName, assignedByName:managerName, revision:1, visibility:"private", completedAt:null, completedByName:null,
    structure:{section:"교육운영", workType:"primary", checklist:[{title:child,workType:"secondary",childKind:"dot"}]},
    calendar:{...defaultSharedDutyCalendar, importance:"high"},
  };
  const fixture = sharedDutiesFixture([base, {...base,id:"98000000-0000-4000-8000-000000000421",title:done,
    completedAt:today + "T10:00:00+09:00", completedByName:staffName, structure:null,
    calendar:{...defaultSharedDutyCalendar, importance:"low", recurring:true}}]);
  await rolePageRouteService().attach(page);
  await fixture.attach(page,false);
  await loginAccessActor(page,"staff");
  await goTo(page,staffDutyPage);
  const workCalendar = calendar(page.locator(".common-duty-shared"));
  const repeats = workCalendar.getByRole("complementary",{name:"반복 업무",exact:true});
  const search = workCalendar.getByRole("region",{name:"캘린더 업무 검색"});
  const input = search.getByRole("searchbox",{name:"업무 검색",exact:true});
  await input.fill(child);
  await search.getByRole("button",{name:"업무 상세 보기 · " + child,exact:true}).click();
  const detail = page.getByRole("dialog",{name:child,exact:true});
  await detail.getByRole("button",{name:"반복 업무로 지정"}).click();
  await expect(detail.getByRole("button",{name:"반복 업무 해제"})).toBeVisible();
  await detail.getByRole("button",{name:"닫기",exact:true}).click();
  await input.clear();
  await expect(repeats.getByRole("button",{name:today + "에 추가 · " + child})).toBeVisible();
  expect(fixture.commands).toEqual([{op:"setSchedule", id:taskId, childIndex:0, expectedRevision:1,
    schedule:{startOn:null,dueOn:null,recurring:true}}]);
  expect(fixture.tasks[0]).toMatchObject({dueOn:today,calendar:{recurring:false}});
  await repeats.getByText("완료한 반복 업무 1건",{exact:true}).click();
  await expect(repeats.getByRole("button",{name:today + "에 추가 · " + done})).toHaveCount(0);
  await repeats.getByRole("button",{name:"수정 후 사용 · " + done}).click();
  await expect(page.getByRole("dialog",{name:"새 업무",exact:true}).getByRole("textbox",{name:"업무 명",exact:true})).toHaveValue(done);
  expect(fixture.commands).toHaveLength(1);
});

for (const importance of ["low","high"] as const) {
  test("repeat shortcut keeps the " + importance + " source intact while customizing a separate dated task", async ({page}) => {
    const today = seoulToday(), selected = dutyDateAdd(today, today.endsWith("-01") ? 1 : -1);
    const startOn = importance === "low" ? null : dutyDateAdd(today,-2);
    const title = "합성 반복 지정 " + (importance === "low" ? "점" : "띠");
    const sourceId = "98000000-0000-4000-8000-000000000419";
    const source: SharedDuty = {
      id:sourceId, title, dueOn:today, assignedAt:today + "T09:00:00+09:00", assigneeId:ids.staff,
      assigneeName:staffName, assignedByName:managerName, revision:1, visibility:"private", completedAt:null, completedByName:null,
      structure:{section:"행정", workType:"primary", checklist:[]},
      calendar:{...defaultSharedDutyCalendar, startOn, importance, startTime:"08:15", endTime:"15:30", color:"#314d9b"},
      metadata:{leadTeam:null, expenditure:true, budgetSource:"교육청", paymentMethod:"카드", amount:5000, memo:"합성 메모"},
    };
    const fixture = sharedDutiesFixture([source]);
    await rolePageRouteService().attach(page);
    await fixture.attach(page,false);
    await loginAccessActor(page,"staff");
    await goTo(page,staffDutyPage);
    const workCalendar = calendar(page.locator(".common-duty-shared"));
    const repeats = workCalendar.getByRole("complementary",{name:"반복 업무",exact:true});
    const detail = page.getByRole("dialog",{name:title,exact:true});
    await page.locator(".shared-duty-calendar-agenda").getByRole("button",{name:"업무 상세 보기 · " + title,exact:true}).click();
    await detail.getByRole("button",{name:"반복 업무로 지정"}).click();
    await expect(detail.getByRole("button",{name:"반복 업무 해제"})).toHaveAttribute("aria-pressed","true");
    await detail.getByRole("button",{name:"닫기",exact:true}).click();
    await expect(repeats.getByText(title,{exact:true})).toBeVisible();
    expect(fixture.commands).toEqual([{op:"setSchedule",id:sourceId,childIndex:null,expectedRevision:1,
      schedule:{startOn,dueOn:today,recurring:true}}]);
    await workCalendar.locator('[data-shared-calendar-date="' + selected + '"]').click();
    await repeats.getByRole("button",{name:"수정 후 사용 · " + title}).click();
    const form = page.getByRole("dialog",{name:"새 업무",exact:true});
    await expect(form.getByRole("textbox",{name:"업무 명",exact:true})).toHaveValue(title);
    await expect(form).toContainText("원본은 유지");
    await form.getByRole("textbox",{name:"업무 명",exact:true}).fill(title + " 사본");
    expect(fixture.commands).toHaveLength(1);
    await form.getByRole("button",{name:"저장",exact:true}).click();
    await expect(form).toHaveCount(0);
    expect(fixture.commands[1]).toMatchObject({ op:"create", title:title + " 사본", dueOn:selected, visibility:"private",
      metadata:{memo:"합성 메모", amount:null, expenditure:null}, structure:{section:"행정", workType:"primary"},
      calendar:{ importance, startOn:startOn ? dutyDateAdd(selected,-2) : null, recurring:false, startTime:"08:15", endTime:"15:30", color:"#314d9b" } });
    expect(fixture.tasks.find(task => task.id === sourceId)).toMatchObject({title,dueOn:today,calendar:{startOn,recurring:true},metadata:{amount:5000}});
    await repeats.locator(".shared-calendar-quick-item").filter({hasText:title}).click();
    await detail.getByRole("button",{name:"반복 업무 해제"}).click();
    await expect(detail.getByRole("button",{name:"반복 업무로 지정"})).toBeVisible();
    await detail.getByRole("button",{name:"닫기",exact:true}).click();
    await expect(repeats.getByText(title,{exact:true})).toHaveCount(0);
    expect(fixture.commands[2]).toMatchObject({ op:"setSchedule",id:sourceId,expectedRevision:2,schedule:{startOn,dueOn:today,recurring:false}});
  });
}

test("repeat rail stores ribbons and adds a single date by drag without moving the weekly schedule", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const today = seoulToday();
  const adjacent = dutyDateAdd(today, today.endsWith("-01") ? 1 : -1);
  const title = "합성 매주 띠 업무";
  const fixture = sharedDutiesFixture();
  await rolePageRouteService().attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const workCalendar = calendar(page.locator(".common-duty-shared"));
  const repeats = workCalendar.getByRole("complementary", { name: "반복 업무", exact: true });
  await repeats.getByRole("button", { name: "새 반복 업무 추가" }).click();
  const form = page.getByRole("dialog", { name: "반복 업무 추가" });
  await form.getByLabel("업무명").fill(title);
  await form.getByRole("button", { name: "띠 업무", exact: true }).click();
  await form.getByLabel("캘린더에 표시").selectOption("weekly");
  await expect(form.getByLabel("첫 날짜")).toHaveValue(today);
  expect(fixture.commands).toHaveLength(0);
  await form.getByRole("button", { name: "반복 업무 추가" }).click();
  await expect(form).toBeHidden();
  await expect(repeats.getByRole("button", { name: today + " 업무 열기 · " + title })).toBeVisible();
  expect(fixture.commands).toEqual([expect.objectContaining({ op: "create", title, dueOn: today,
    calendar: expect.objectContaining({ importance: "high", recurring: true, repeat: "weekly", startTime: "09:00", endTime: "17:00" }) })]);
  await repeats.getByRole("button", { name: "점", exact: true }).click();
  await expect(repeats.getByText(title, { exact: true })).toHaveCount(0);
  await repeats.getByRole("button", { name: "띠", exact: true }).click();
  const source = repeats.locator(".shared-calendar-quick-item").filter({ hasText: title });
  await expect(source).toContainText("띠 · 매주");
  const target = workCalendar.locator(`[data-shared-calendar-date="${adjacent}"]`);
  // Keep both endpoints in view before pressing. Otherwise Playwright scrolls
  // under the sticky month heading before Chromium can initiate native drag.
  await target.evaluate(node => node.scrollIntoView({ block:"center" }));
  await source.dragTo(target);
  await expect(repeats.getByRole("button", { name: adjacent + " 업무 열기 · " + title })).toBeVisible();
  expect(fixture.commands.at(-1)).toMatchObject({ op: "setDatePresence", date: adjacent, visible: true });
  await source.dragTo(target);
  expect(fixture.commands).toHaveLength(2);
  expect(fixture.tasks[0]).toMatchObject({ dueOn: today, calendar: { importance: "high", repeat: "weekly", recurring: true } });
  await page.reload();
  await expect(repeats.getByRole("button", { name: adjacent + " 업무 열기 · " + title })).toBeVisible();
  await repeats.getByRole("button", { name: "업무 도구 · " + title }).click();
  await repeats.getByRole("button", { name: "반복 일정 설정" }).click();
  const schedule = page.getByRole("dialog").getByRole("group", { name: "업무 일정", exact: true });
  await expect(schedule.getByLabel("마감일", { exact: true })).toHaveValue(today);
  await expect(schedule.getByLabel("반복 주기")).toHaveValue("weekly");
  expect(fixture.commands).toHaveLength(2);
  await page.getByRole("dialog").getByRole("button",{name:"닫기",exact:true}).click();
  await source.click();
  const details = page.getByRole("dialog",{name:title,exact:true});
  await details.getByRole("button",{name:"반복 업무 해제"}).click();
  await details.getByRole("button",{name:"유지",exact:true}).click();
  expect(fixture.commands).toHaveLength(2);
  await details.getByRole("button",{name:"반복 업무 해제"}).click();
  await details.getByRole("button",{name:"자동 반복 해제",exact:true}).click();
  await expect(details.getByRole("button",{name:"반복 업무로 지정"})).toBeVisible();
  expect(fixture.commands.at(-1)).toMatchObject({op:"setSchedule", schedule:{recurring:false,dueOn:today}});
  expect(fixture.tasks[0].datePresence).toContainEqual({date:adjacent, childIndex:null, visible:true});
});

test("a mobile daily DOT stays available when another date is selected", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const fixture = sharedDutiesFixture();
  await rolePageRouteService().attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const workCalendar = calendar(page.locator(".common-duty-shared"));
  const repeats = workCalendar.getByRole("complementary", { name: "반복 업무", exact: true });
  const first = seoulToday().slice(0, 8) + "01", second = dutyDateAdd(first, 1), title = "합성 매일 운영 자료 검토";
  await repeats.getByRole("button", { name: "새 반복 업무 추가" }).click();
  const form = page.getByRole("dialog", { name: "반복 업무 추가" });
  await form.getByLabel("업무명").fill(title);
  await expect(form.getByRole("button", { name: "점 업무" })).toHaveAttribute("aria-pressed", "true");
  await form.getByLabel("캘린더에 표시").selectOption("daily");
  await form.getByLabel("첫 날짜").fill(first);
  expect(await form.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await form.getByRole("button", { name: "반복 업무 추가" }).click();
  await expect(form).toBeHidden();
  await expect(repeats.getByText("점 · 매일")).toBeVisible();
  await workCalendar.locator(`[data-shared-calendar-date="${second}"]`).click();
  await expect(repeats.getByRole("button", { name: second + " 업무 열기 · " + title })).toBeVisible();
  expect(await repeats.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  expect(fixture.commands).toHaveLength(1);
  expect(fixture.commands[0]).toMatchObject({ op: "create", title, dueOn: first, calendar: { repeat: "daily", importance: "low" } });
});

test("history isolation preserves records, survives reload and restores the original pin and keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const today = seoulToday(), title = "합성 지난 분기의 준비 자료와 긴 업무 이름 검토";
  const fixture = sharedDutiesFixture([{ id: taskId, title, dueOn: today, assignedAt: today + "T09:00:00+09:00",
    assigneeId: ids.staff, assigneeName: staffName, assignedByName: managerName, revision: 1,
    visibility: "private", completedAt: null, completedByName: null, structure: null }]);
  await rolePageRouteService().attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const workCalendar = calendar(page.locator(".common-duty-shared"));
  const rail = workCalendar.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const item = rail.locator(".shared-calendar-quick-item").filter({ hasText: title });
  await item.click();
  await rail.getByRole("button", { name: "업무 고정 · " + title }).click();
  await rail.getByRole("button", { name: "이력에서 격리" }).press("Enter");
  await expect(item).toHaveCount(0);
  const summary = rail.getByText("격리 1건", { exact: true });
  await expect(summary).toBeFocused();
  await expect(workCalendar.locator(".shared-duty-calendar-agenda").getByText(title, { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  await rail.getByRole("button", { name: "자주 쓰는 업무", exact: true }).click();
  await expect(item).toHaveCount(0);
  const restore = rail.getByRole("button", { name: "격리 해제 · " + title });
  await expect(restore).not.toBeVisible();
  await summary.click();
  await expect(restore).toBeVisible();
  expect(await rail.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await restore.press("Enter");
  await expect(item).toBeFocused();
  await expect(rail.locator("[data-calendar-pinned]")).toContainText(title);
  await expect(summary).toHaveCount(0);
  await page.reload();
  await rail.getByRole("button", { name: "자주 쓰는 업무", exact: true }).click();
  await expect(item).toBeVisible();
  expect(fixture.commands).toHaveLength(0);
});

test("calendar note list keeps closed drafts, shows pins and retains input on failed saves", async ({ page }) => {
  const fixture = sharedDutiesFixture([]);
  await rolePageRouteService().attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const sticker = page.getByRole("region", { name: "스티커 메모", exact: true });
  const editor = sticker.getByRole("textbox");
  const button = (name: string) => sticker.getByRole("button", { name, exact: true });
  const close = button("임시저장 후 닫기");
  const list = page.getByRole("dialog", { name: "메모 목록" });
  await expect(close).toBeVisible();
  await expect(editor).toHaveCount(0);
  await button("사이드바 설정 열기").click();
  await page.getByRole("button", { name: "설정 닫기", exact: true }).click();
  await button("새 스티커 메모").click();
  await close.click();
  await button("메모 목록").click();
  await expect(list.getByRole("article")).toHaveCount(0);
  await list.getByRole("button", { name: "목록 닫기" }).click();
  await button("새 스티커 메모").click();
  await editor.fill("작성 중인 메모");
  await editor.press("Control+a");
  await button("굵게").click();
  await page.route(dutiesUrl + "sticker_set_v1", route => route.fulfill({
    status: 409, json: { code: "40001", message: "Synthetic conflict" },
  }), { times: 1 });
  await close.click();
  await expect(sticker.getByRole("alert")).toContainText("다른 창");
  await expect(editor).toHaveText("작성 중인 메모");
  await close.click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await button("메모 목록").click();
  await expect(list.getByRole("article")).toHaveCount(1);
  await expect(list.getByRole("article")).toContainText("임시저장");
  await list.getByRole("button", { name: /사이드바에 고정/ }).click();
  await list.getByText("작성 중인 메모").click();
  await expect(editor.locator("b")).toHaveText("작성 중인 메모");
  await editor.fill("수정된 메모");
  await close.click();
  const pinned = page.getByRole("region", { name: "고정한 메모" });
  await expect(pinned.getByRole("article")).toHaveCount(1);
  await pinned.getByText("수정된 메모").click();
  await button("저장").click();
  await close.click();
  await expect(pinned).toContainText("수정된 메모");
  await button("메모 목록").click();
  await expect(list.getByRole("article")).toHaveCount(1);
  await expect(list.getByText("임시저장")).toHaveCount(0);
});

test("calendar note list restores rich stickers and supports image preview, download and removal", async ({ page }) => {
  const fixture = sharedDutiesFixture([]);
  await rolePageRouteService().attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const sticker = page.getByRole("region", { name: "스티커 메모", exact: true });
  const editor = sticker.getByRole("textbox");
  const button = (name: string) => sticker.getByRole("button", { name, exact: true });
  await button("새 스티커 메모").click();
  await editor.fill("회의 자료");
  await editor.press("Control+a");
  for (const label of ["굵게", "기울임꼴", "밑줄", "취소선", "글머리 기호 전환"]) await button(label).click();
  const png = await editor.screenshot();
  const add = () => sticker.locator('input[type="file"]').setInputFiles({name:"자료.png", mimeType:"image/png", buffer:png});
  await add();
  await expect(button("이미지 1 메뉴")).toBeVisible();
  await add();
  await expect(button("이미지 2 메뉴")).toBeVisible();
  await button("저장").click();
  await expect(button("저장")).toHaveCount(0);
  await page.reload();
  await button("스티커 메모 열기").click();
  for (const tag of ["b", "i", "u", "strike", "ul li"]) await expect(editor.locator(tag)).toHaveText("회의 자료");
  await button("이미지 1 메뉴").click({button:"right"});
  await button("이미지 보기").click();
  const viewer = page.getByRole("dialog", { name:"이미지 보기" });
  await expect(viewer.getByRole("img")).toBeVisible();
  await viewer.getByRole("button", {name:"닫기"}).click();
  await button("이미지 2 메뉴").click();
  const download = page.waitForEvent("download");
  await sticker.getByRole("link", { name: "장치에 저장" }).click();
  expect((await download).suggestedFilename()).toBe("메모-2.png");
  await button("이미지 1 메뉴").click();
  await button("이미지 삭제").click();
  await button("저장").click();
  await expect(button("저장")).toHaveCount(0);
  await page.reload();
  await button("스티커 메모 열기").click();
  await expect(button("이미지 1 메뉴")).toBeVisible();
  await expect(button("이미지 2 메뉴")).toHaveCount(0);
  await expect(editor).toHaveText("회의 자료");
});

test("calendar note list pins multiple tasks, opens their details and clears only the selected memo", async ({ page }) => {
  const today = seoulToday();
  const base: SharedDuty = {
    id: taskId, title: "합성 교구 점검", assigneeId: ids.staff, assigneeName: staffName, assignedByName: managerName,
    assignedAt: now, dueOn: today, visibility: "private", completedAt: null, completedByName: null, structure: null, revision: 1,
    calendar: { ...defaultSharedDutyCalendar, importance: "high" },
    metadata: { leadTeam: "교육팀", expenditure: null, amount: null, paymentMethod: null, budgetSource: null, memo: "재고 확인" },
  };
  const fixture = sharedDutiesFixture([base, { ...base, id: "98000000-0000-4000-8000-000000000002",
    title: "합성 수업 준비", calendar: { ...defaultSharedDutyCalendar, importance: "low" },
    metadata: { ...base.metadata!, memo: "수업자료 출력" } }]);
  await rolePageRouteService().attach(page);
  await fixture.attach(page, false);
  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  const open = page.getByRole("button", { name: /메모 목록/ });
  await open.click();
  const list = page.getByRole("dialog", { name: "메모 목록" });
  const band = list.getByRole("article", { name: base.title });
  const dot = list.getByRole("article", { name: "합성 수업 준비" });
  await expect(band).toContainText("띠 업무");
  await expect(dot).toContainText("점 업무");
  for (const row of [band, dot]) await row.getByRole("button", { name: /사이드바에 고정/ }).click();
  await dot.getByText("수업자료 출력").click();
  const drawer = page.getByRole("dialog", { name: "합성 수업 준비", exact: true });
  await expect(drawer.getByText("수업자료 출력")).toBeVisible();
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  await page.reload();
  const pinned = page.getByRole("region", { name: "고정한 메모" });
  await expect(pinned.getByRole("article")).toHaveCount(2);
  await pinned.getByRole("button", { name: "사이드바 고정 해제 · 합성 수업 준비" }).click();
  await expect(pinned.getByRole("article")).toHaveCount(1);
  await open.click();
  const more = band.getByRole("button", { name: "메모 더보기" });
  await more.hover();
  await expect(more.locator("svg")).toBeVisible();
  await more.click();
  await band.getByRole("button", { name: "메모 삭제" }).click();
  await list.getByRole("button", { name: "삭제 확인" }).click();
  await expect.poll(() => fixture.commands.length).toBe(1);
  expect(fixture.commands[0]).toMatchObject({ op: "editDetails", id: taskId, metadata: { memo: "", leadTeam: "교육팀" } });
  await open.click();
  await expect(band).toHaveCount(0);
  await expect(dot).toContainText("수업자료 출력");
});

test("calendar day memos persist across browsers and are visible only to their author", async ({ browser, page }) => {
  const fixture = sharedDutiesFixture();
  const today = seoulToday();
  const note = "합성 날짜 메모\n교육 교구 수량 재확인";
  const route = `/?view=${staffDutyView}`;
  const secondDevice = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const managerDevice = await browser.newContext();
  try {
    const mobile = await secondDevice.newPage(), manager = await managerDevice.newPage();
    async function openAs(target: Page, actor: "staff" | "operator") {
      const isManager = actor === "operator";
      await rolePageRouteService().attach(target);
      await fixture.attach(target, isManager);
      await loginAccessActor(target, actor);
      const loaded = target.waitForResponse(response => response.url() === dutiesUrl + "memo_read_v1" && response.ok());
      await Promise.all([loaded, target.goto(route)]);
    }
    const marker = (target: Page) => target.locator(`[data-calendar-memo-date="${today}"]`);
    await openAs(page, "staff");
    const workCalendar = calendar(page.locator(".common-duty-shared"));
    const day = workCalendar.locator(`[data-shared-calendar-date="${today}"]`);
    await day.click();
    const sidebar = workCalendar.getByRole("complementary", { name: "캘린더 사이드바", exact: true });
    const sidebarMemo = sidebar.getByRole("region", { name: "스티커 메모", exact: true });
    const settings = sidebar.locator(".shared-calendar-sidebar-settings");
    const widgetOrder = () => sidebar.locator("[data-calendar-sidebar-widget]:visible").evaluateAll(widgets =>
      widgets.map(widget => widget.getAttribute("data-calendar-sidebar-widget")));
    await workCalendar.getByRole("button", { name: /메모하기/ }).click();
    const editor = page.getByRole("dialog", { name: "날짜 메모", exact: true });
    await editor.getByRole("textbox", { name: "메모", exact: true }).fill(note);
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    await expect(editor).toBeHidden();
    const sticky = sidebarMemo.getByRole("textbox");
    await sidebarMemo.getByRole("button", { name: "새 스티커 메모" }).click();
    await expect(sticky).toHaveText("");
    await expect(sidebarMemo).toHaveAttribute("data-paper", "yellow");
    await sticky.fill("교구 발주");
    await sidebarMemo.getByRole("button", { name: "메모 색상 및 삭제" }).click();
    await expect(sidebarMemo.getByRole("group", { name: "메모 색상" }).getByRole("button")).toHaveCount(4);
    await sidebarMemo.getByRole("button", { name: "초록" }).click();
    await sidebarMemo.getByRole("button", { name: "저장", exact: true }).click();
    await sidebarMemo.getByRole("button", { name: "새 스티커 메모" }).click();
    await sticky.fill("전화 회신");
    await sidebarMemo.getByRole("button", { name: /메모 목록/ }).click();
    const list = page.getByRole("dialog", { name: "메모 목록" });
    await expect(list.getByText("합성 날짜 메모", { exact: false })).toBeVisible();

    await list.getByRole("searchbox").fill("발주");
    await expect(list.getByText("전화 회신")).toHaveCount(0);
    await list.getByText("교구 발주", { exact: true }).click();
    await expect(sticky).toHaveText("교구 발주");
    await expect(sidebarMemo).toHaveAttribute("data-paper", "green");

    await sidebarMemo.getByRole("button", { name: /메모 목록/ }).click();
    await list.getByText("합성 날짜 메모", { exact: false }).click();
    await expect(editor).toBeVisible();
    await editor.getByRole("button", { name: "취소" }).click();
    await expect(sticky).toHaveText("교구 발주");
    await expect(day).toHaveAccessibleName(/메모 있음/);
    await marker(page).hover();
    await expect(page.getByRole("tooltip")).toContainText("교육 교구 수량 재확인");
    await marker(page).focus();
    await expect(page.getByRole("tooltip")).toContainText("합성 날짜 메모");
    await settings.locator("summary").click();
    await settings.getByRole("checkbox", { name: "공유 업무", exact: true }).uncheck();
    const mailbox = sidebar.getByRole("group", { name: "협조함", exact: true });
    await expect(mailbox).toBeVisible();
    await settings.getByRole("checkbox", { name: "협조함", exact: true }).uncheck();
    await expect(mailbox).toBeHidden();
    await settings.getByRole("button", { name: "반복 업무 위로 이동", exact: true }).click();
    await settings.getByRole("button", { name: "반복 업무 위로 이동", exact: true }).click();
    await expect.poll(widgetOrder).toEqual(["recurring", "memo"]);
    await expect(sidebar.getByRole("region", { name: "선택일 공유 업무", exact: true })).toBeHidden();

    await Promise.all([openAs(mobile, "staff"), openAs(manager, "operator")]);
    await expect(marker(mobile)).toBeVisible();
    await mobile.getByRole("button", {name: "스티커 메모 열기"}).tap();
    await manager.getByRole("button", {name: "스티커 메모 열기"}).click();
    await expect(mobile.getByRole("textbox", { name: "스티커 메모 내용" })).toHaveText("교구 발주");
    await expect(manager.getByRole("textbox", { name: "스티커 메모 내용" })).toHaveText("");
    await expect(marker(manager)).toHaveCount(0);
    await marker(mobile).tap();
    const mobileEditor = mobile.getByRole("dialog", { name: "날짜 메모", exact: true });
    await expect(mobileEditor.getByRole("textbox", { name: "메모", exact: true })).toHaveValue(note);
    await mobileEditor.getByRole("button", { name: "메모 삭제", exact: true }).tap();
    await mobileEditor.getByRole("button", { name: "삭제 확인", exact: true }).tap();
    await expect(marker(mobile)).toHaveCount(0);
    const memoReload = page.waitForResponse(response => response.url() === dutiesUrl + "memo_read_v1" && response.ok());
    await Promise.all([memoReload, page.reload()]);
    await expect(day).toBeVisible();
    await expect(marker(page)).toHaveCount(0);
    await sidebarMemo.getByRole("button", {name: "스티커 메모 열기"}).click();
    await expect(sticky).toHaveText("교구 발주");
    await sidebarMemo.getByRole("button", { name: "메모 색상 및 삭제" }).click();
    await sidebarMemo.getByRole("button", { name: "메모 삭제" }).click();
    await sidebarMemo.getByRole("button", { name: "삭제 확인" }).click();
    await expect(sticky).toHaveText("전화 회신");
    await expect.poll(widgetOrder).toEqual(["recurring", "memo"]);
    await settings.locator("summary").click();
    await settings.getByRole("button", { name: "사이드바 기본값 복원", exact: true }).click();
    await expect.poll(widgetOrder).toEqual(["cooperation", "shared", "memo", "recurring"]);
    await expect(mailbox).toBeVisible();
    expect(fixture.commands).toHaveLength(0);
  } finally {
    await Promise.all([secondDevice.close(), managerDevice.close()]);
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
    await selectSidebarTab(staffBoardButton);
    const published = boardPanel(staff);
    await expect(published).toContainText("아직 기관에 게시된 업무분장표가 없습니다.");
    await expect(published).not.toContainText(emptySection.title);
    const closePublished = calendarTab(staffPanel);
    await selectSidebarTab(closePublished);
    expect(fixture.publishedBoard).toBeNull();

    await board.locator("#dp-save").click();
    await board.locator("#dp-save-confirm").click();
    await expect.poll(() => fixture.publishedBoard?.plan.tasks.map(task => task.title)).toContain(title);
    await expect(board.locator("#dp-save")).toBeDisabled();
    await expect.poll(() => manager.evaluate(key => JSON.parse(localStorage.getItem(key)!).revision, savedDraft.key)).not.toBe("synthetic-before");
    const publishedLocal = await manager.evaluate(key => localStorage.getItem(key), savedDraft.key);
    await staff.reload();
    await selectSidebarTab(staffBoardButton);
    await expect(published).toContainText(title);
    await expect(published).toContainText(emptySection.title);
    await expect(published.locator("#dp-save")).toHaveCount(0);
    await selectSidebarTab(closePublished);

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
    const registration = manager.getByRole("dialog", { name: "새 업무", exact: true });
    await enterSetting(registration,"classification");
    await expect(registration.getByRole("combobox", { name: "대분류(선택)", exact: true }).locator("option:checked")).toHaveText(emptySection.title);
    await applySetting(registration);
    await enterSetting(registration,"schedule");
    await expect(registration.getByLabel("마감일", { exact: true })).toHaveValue(today);
    await applySetting(registration);
    await registration.getByRole("button", { name: "닫기", exact: true }).click();
    expect(fixture.commands).toEqual([]);
    await sectionFilter.selectOption("");
    await openWorkList(adminPanel);
    await openWorkList(staffPanel);
    await expect(staffPanel.locator(".shared-duty-groups").getByText(title, { exact: true })).toHaveCount(0);
    await expect(staffPanel.getByRole("button", { name: "전체 업무", exact: true })).toHaveCount(0);
    await adminPanel.getByRole("button", { name: "업무 배정", exact: true }).click();
    await enterSetting(registration,"classification");
    await registration.getByRole("combobox", { name: "대분류(선택)", exact: true }).selectOption({ label: section.title });
    const templates = registration.getByRole("combobox", { name: "중분류 선택하기", exact: true });
    const option = templates.locator("option").filter({ hasText: title });
    await expect(option).toHaveCount(1);
    await templates.selectOption(await option.getAttribute("value") as string);
    await expect(templates.locator("option:checked")).toContainText(title);
    await applySetting(registration);
    const storedTitle = checklist[0].title;
    await expect(registration.getByRole("textbox", { name: "업무 명", exact: true })).toHaveValue("");
    await enterSetting(registration,"stages");
    await registration.getByRole("button", { name: "분장표 하위업무 불러오기", exact: true }).click();
    await applySetting(registration);
    await expect(registration.getByRole("textbox", { name: "업무 명", exact: true })).toHaveValue(storedTitle);
    await enterSetting(registration,"people");
    const primary = registration.getByRole("combobox", { name: "대표 담당자", exact: true });
    await expect(primary).toBeHidden();
    await registration.locator("summary").filter({ hasText: "담당자 변경" }).click();
    await expect(primary).toHaveValue(ids.operator);
    const participants = registration.locator(".duty-registration-sharing > summary");
    await expect(participants).toHaveText("참여자1명");
    await participants.click();
    const coworkers = registration.getByRole("group", { name: "함께 수행할 직원" });
    const coworker = coworkers.getByRole("checkbox", { name: new RegExp(staffName) });
    await coworker.check();
    expect(await coworker.evaluate(input => {
      const name = input.nextElementSibling!.getBoundingClientRect();
      const box = input.getBoundingClientRect();
      return name.left >= box.right && name.top <= box.bottom && name.bottom >= box.top;
    })).toBe(true);
    await expect(participants).toHaveText("참여자2명");
    await primary.selectOption(ids.staff);
    await expect(coworkers.getByRole("checkbox", { name: new RegExp(staffName) })).toHaveCount(0);
    await expect(participants).toHaveText("참여자1명");
    const share = registration.getByRole("checkbox", { name: /같은 팀에 공유/ });
    await share.check();
    await expect(participants).toHaveText("참여자1명 · 팀 공유");
    await expect(coworkers.getByRole("checkbox", { name: new RegExp(managerName) })).not.toBeChecked();
    await share.uncheck();
    await applySetting(registration);
    await enterSetting(registration,"schedule");
    await registration.getByLabel("마감일", { exact: true }).fill(today);
    const repeat = registration.getByRole("switch", { name: "반복 업무로 표시" });
    const repeatState = registration.locator(".shared-calendar-switch-state > small").first();
    await expect(repeatState).toHaveText("OFF");
    await repeat.check();
    await expect(repeatState).toHaveText("ON");
    await registration.getByRole("combobox", { name: "반복 주기" }).selectOption("weekly");
    expect(await registration.getByLabel("마감일", { exact: true }).evaluate(input => input.getBoundingClientRect().height)).toBeLessThanOrEqual(48);
    await repeat.uncheck();
    await repeat.check();
    await expect(registration.getByRole("combobox", { name: "반복 주기" })).toHaveValue("");
    await repeat.uncheck();
    expect(fixture.commands).toEqual([]);
    await applySetting(registration);
    await registration.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => fixture.commands).toMatchObject([{
      op: "create", title: storedTitle, assigneeId: ids.staff, dueOn: today, visibility: "private",
      structure: { section: section.title, workType: "primary", checklist: checklist.map(({ title, workType }) => ({ title, workType })) },
    }]);
    expect(fixture.commands[0]).not.toHaveProperty("coAssigneeIds");
    expect(fixture.commands[0]).not.toHaveProperty("calendar.repeat");
    await expect(adminPanel.getByRole("list", { name: `${storedTitle} 하위업무` }).getByRole("listitem")).toHaveText(checklist.map(item => new RegExp(item.title)));
    await expect(adminList.getByRole("heading", { name: section.title, exact: true })).toBeVisible();
    await adminPanel.getByRole("button", { name: "내 업무", exact: true }).click();
    await expect(adminList.locator(".shared-duty-task-title").getByText(storedTitle, { exact: true })).toHaveCount(0);
    await adminPanel.getByRole("button", { name: "전체 업무", exact: true }).click();
    await expect(adminList.locator(".shared-duty-task-title").getByText(storedTitle, { exact: true })).toBeVisible();
    await expect(adminPanel.locator(".shared-duty-task-line").getByRole("button", { name: `완료 · ${storedTitle}`, exact: true })).toHaveCount(0);

    await staffPanel.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect(staffPanel.getByRole("region", { name: "오늘", exact: true }).getByRole("heading", { name: section.title, exact: true })).toBeVisible();
    await expect(staffPanel.getByRole("list", { name: `${storedTitle} 하위업무` }).getByRole("listitem")).toHaveText(checklist.map(item => new RegExp(item.title)));
    expect(await staff.evaluate(key => localStorage.getItem(key), savedDraft.key)).toBeNull();
    await expect(staffPanel.locator(".shared-duty-task-line").getByRole("button", { name: `완료 · ${storedTitle}`, exact: true })).toHaveCount(0);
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
    await adminPanel.getByLabel(`완료 기록 · ${storedTitle}`, { exact: true }).click();
    await expect(adminPanel.getByText(staffName, { exact: false }).last()).toBeVisible();
    await expect(adminPanel.getByRole("list", { name: `${storedTitle} 하위업무` })).toBeVisible();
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
