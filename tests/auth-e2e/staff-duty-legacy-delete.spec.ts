import { expect, test, type Page } from "@playwright/test";
import { staffDutyView } from "../../src/staff-duty-access";
import { dutyStorageKey } from "../../src/staff-duty-storage";
import { defaultSharedDutyCalendar, type SharedDuty, type SharedDutyCommand } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { openCalendarRecord, openCalendarTool, scenario } from "./staff-workflow-fixture";

const clickedDate = "2026-12-02";
const secondDate = "2026-12-04";
const taskId = "98000000-0000-4000-8000-000000000061";
const trashId = "98000000-0000-4000-8000-000000000062";
const title = "합성 이전 닷 업무";
const originalTitle = "합성 이전 닷 업무의 옛 이름";
const agendaRecord = (page: Page) => page.locator(".shared-duty-calendar-agenda")
  .getByRole("button", { name: "업무 상세 보기 · " + title, exact: true });

async function openLegacyDot(page: Page, deleteBehavior: "ordinary" | "protected" | "collaboration", checkAvailable = true, bar = false) {
  const task: SharedDuty = {
    id: taskId, title, assigneeId: ids.staff, assigneeName: "합성 담당자", assignedByName: "합성 담당자",
    assignedAt: "2026-11-30T02:00:00Z", completedAt: null, completedByName: null, dueOn: secondDate,
    visibility: "private", structure: null, revision: 2,
    calendar: { ...defaultSharedDutyCalendar, startOn: clickedDate, importance: bar ? "high" : "low" },
  };
  let deleted = false;
  const commands: SharedDutyCommand[] = [];
  const requestIds: string[] = [];
  let confirmedRequest: string | undefined;

  await scenario(page, "staff", []);
  const rpc = (name: string) => "**/rest/v1/rpc/portal_staff_duty_" + name;
  await page.route(rpc("list_v1"), route => {
    expect(route.request().postDataJSON()).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.staff });
    return route.fulfill({ json: { canManage: false, actorName: task.assigneeName, actorTeam: "교육팀",
      assignees: [], trashAvailable: true, tasks: deleted ? [] : [task] } });
  });
  await page.route(rpc("delete_check_v1"), route => {
    expect(route.request().postDataJSON()).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids.staff,
      p_duty_id: taskId, p_expected_revision: task.revision });
    return checkAvailable ? route.fulfill({ json: { hasCollaboration: deleteBehavior === "collaboration" } })
      : route.fulfill({ status: 404, json: { code: "PGRST202", message: "합성 이전 서버" } });
  });
  await page.route(rpc("command_v1"), route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.staff,
      p_command: { id: taskId } });
    const command = body.p_command as SharedDutyCommand;
    commands.push(command);
    requestIds.push(body.p_request_id);
    if (confirmedRequest && confirmedRequest === body.p_request_id) {
      expect(command).toEqual({ ...deleteCommand, unlinkCollaboration: true });
      return route.fulfill({ json: { id: task.id, revision: task.revision } });
    }
    expect(command).toHaveProperty("expectedRevision", task.revision);
    if (command.op === "delete") {
      if (deleteBehavior === "protected") return route.fulfill({ status: 400, json: {
        code: "22023", message: "staff_duty_flow_record_in_use",
      } });
      if (deleteBehavior === "collaboration" && !command.unlinkCollaboration) return route.fulfill({ status: 400, json: {
        code: "22023", message: "staff_duty_flow_record_in_use", hint: "staff_duty_collaboration_confirmation_required",
      } });
      deleted = true;
    } else {
      if (command.op !== "setDatePresence") throw new Error("Unexpected duty write: " + command.op);
      task.datePresence = [{ date: command.date, childIndex: command.childIndex, visible: command.visible }];
    }
    task.revision = task.revision! + 1;
    if (command.op === "delete" && command.unlinkCollaboration) {
      confirmedRequest = body.p_request_id;
      return route.fulfill({ status: 503, json: { code: "XX000", message: "합성 응답 손실" } });
    }
    return route.fulfill({ json: { id: task.id, revision: task.revision } });
  });
  await page.route(rpc("details_history_v1"), route => {
    expect(route.request().postDataJSON()).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids.staff, p_duty_id: taskId });
    return route.fulfill({ json: { entries: [{
      actorName: task.assigneeName, recordedAt: "2026-12-01T02:00:00Z", revision: 2,
      before: { childIndex: null, title: originalTitle }, after: { childIndex: null, title },
    }] } });
  });
  await page.route(rpc("trash_v1"), route => route.fulfill({ json: { items: deleted ? [{
    id: trashId, kind: "dot", title, context: null, deletedAt: "2026-12-10T02:00:00Z", expiresAt: "2026-12-13T02:00:00Z",
  }] : [] } }));
  await page.goto("/?view=" + staffDutyView + "&calendarDate=" + clickedDate);
  await expect(page.locator(`[data-shared-calendar-date="${clickedDate}"]`)).toHaveAttribute("aria-pressed", "true");
  return { commands, requestIds };
}

const deleteCommand = { op: "delete", id: taskId, childIndex: null, expectedRevision: 2 };
const hideLabel = "이 날짜에서만 숨기기";

for (const shape of ["bar", "dot"] as const) test(`removing a legacy ${shape} from favorites cannot delete its calendar record`, async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const checked: string[] = [];
  page.on("request", request => { if (request.url().includes("portal_staff_duty_delete_check_v1")) checked.push(request.url()); });
  const { commands } = await openLegacyDot(page, shape === "bar" ? "ordinary" : "protected", true, shape === "bar");
  const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const item = rail.locator(`.shared-calendar-quick-item[data-shape="${shape}"]`).filter({ hasText: title });
  const bin = rail.getByRole("button", { name: "자주 쓰는 업무 임시 휴지통" });
  await expect(item).toBeVisible();
  if (shape === "bar") await item.dragTo(bin);
  else {
    // A DOT already hidden by the previous version must have the same removal controls.
    const key = dutyStorageKey({ userId: ids.staff, projectId: ids.project }) + ":calendar-isolated-history";
    await page.evaluate(({ key, taskId }) => localStorage.setItem(key, JSON.stringify(["task:" + taskId])), { key, taskId });
    await page.reload();
  }
  await expect(bin).toHaveAttribute("title", /1건$/);
  await bin.click();
  const remove = rail.getByRole("button", { name: "목록 삭제 · " + title, exact: true });
  await remove.press("Enter");
  await expect(bin).toBeFocused();
  await expect(bin).toHaveAttribute("title", /0건$/);
  await expect(rail.getByRole("status").filter({ hasText: "캘린더 원본" })).toBeVisible();
  await expect(agendaRecord(page)).toBeVisible();
  await rail.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(rail.getByRole("button", { name: "복원 · " + title })).toBeVisible();
  await remove.click();
  await expect(page.getByRole("dialog").filter({ hasText: title })).toHaveCount(0);
  await page.reload();
  await expect(bin).toHaveAttribute("title", /0건$/);
  await expect(item).toHaveCount(0);
  await expect(agendaRecord(page)).toBeVisible();
  await page.locator(`[data-shared-calendar-date="${secondDate}"]`).click();
  await expect(agendaRecord(page)).toBeVisible();
  expect(checked).toEqual([]);
  expect(commands).toEqual([]);
});

test("a protected legacy DOT only leaves the clicked date after an explicit hide", async ({ page }) => {
  const { commands } = await openLegacyDot(page, "protected");
  const drawer = await openCalendarRecord(page, title);
  await drawer.getByRole("button", { name: "업무 전체 삭제", exact: true }).click();
  await drawer.getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  await expect(drawer.getByRole("alert")).toContainText(/연결 기록.*업무 전체를 삭제할 수 없습니다/);
  expect(commands).toEqual([deleteCommand]);
  await expect(drawer).toBeVisible();

  await drawer.getByRole("button", { name: hideLabel, exact: true }).click();
  await expect(agendaRecord(page)).toHaveCount(0);
  expect(commands).toEqual([deleteCommand, {
    op: "setDatePresence", id: taskId, childIndex: null, date: clickedDate, visible: false, expectedRevision: 2,
  }]);
  await expect(drawer).toHaveCount(0);

  await page.locator(`[data-shared-calendar-date="${secondDate}"]`).click();
  await expect(agendaRecord(page)).toBeVisible();
  await page.getByRole("button", { name: "목록·완료 체크", exact: true }).click();
  await page.locator(`[data-duty-list-record="${taskId}"]`).click();
  await expect(drawer).toBeVisible();
  await openCalendarTool(drawer, "변경 이력");
  await expect(drawer.getByText(originalTitle + " → " + title, { exact: true })).toBeVisible();
  expect(commands).toHaveLength(2);

  await drawer.getByRole("button", { name: "업무 전체 삭제", exact: true }).click();
  await drawer.getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  await expect(drawer.getByRole("alert")).toContainText(/연결 기록.*업무 전체를 삭제할 수 없습니다/);
  await expect(drawer.getByRole("button", { name: hideLabel, exact: true })).toHaveCount(0);
  expect(commands).toHaveLength(3);
  expect(commands.at(-1)).toEqual({ ...deleteCommand, expectedRevision: 3 });
});

test("an unlinked legacy DOT can still move to the trash", async ({ page }) => {
  const { commands } = await openLegacyDot(page, "ordinary");
  const drawer = await openCalendarRecord(page, title);
  await drawer.getByRole("button", { name: "업무 전체 삭제", exact: true }).click();
  await expect(drawer.locator(".duty-delete-scope")).toContainText("모든 날짜에서 이 업무가 사라집니다.");
  await drawer.getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(agendaRecord(page)).toHaveCount(0);
  await page.getByRole("button", { name: "업무 휴지통", exact: true }).click();
  const trash = page.getByRole("dialog", { name: "업무 휴지통", exact: true });
  await trash.getByRole("button", { name: "점 업무", exact: true }).click();
  await expect(trash.getByRole("button", { name: title + " 복원", exact: true })).toBeVisible();
  expect(commands).toEqual([deleteCommand]);
});

test("the calendar menu requires explicit collaboration confirmation and retries only the acknowledged delete", async ({ page }) => {
  const { commands, requestIds } = await openLegacyDot(page, "collaboration");
  const menuButton = page.locator(".shared-duty-calendar-agenda")
    .getByRole("button", { name: "업무 메뉴 · " + title, exact: true });
  const drawer = page.getByRole("dialog", { name: title, exact: true });
  const confirm = drawer.getByRole("button", { name: "협조 연결 해제 후 삭제", exact: true });
  const cancel = drawer.getByRole("button", { name: "X 취소", exact: true });
  async function openDelete() {
    await menuButton.click();
    await page.getByRole("group", { name: "업무 작업 선택", exact: true })
      .getByRole("button", { name: "삭제", exact: true }).click();
    await expect(drawer.getByRole("alert")).toHaveText("이 업무에 협조 이력이 있습니다. 협조 연결을 해제하고 업무를 삭제하시겠습니까?");
    await expect(cancel).toBeFocused();
  }

  await openDelete();
  expect(commands).toEqual([]);
  await cancel.click();
  await expect(drawer).toHaveCount(0);
  await expect(menuButton).toBeFocused();
  await expect(agendaRecord(page)).toBeVisible();

  await openDelete();
  await confirm.click();
  const retry = drawer.getByRole("button", { name: "같은 요청 다시 보내기", exact: true });
  await expect(retry).toBeVisible();
  await expect(confirm).toBeDisabled();
  const confirmedCommand = { ...deleteCommand, unlinkCollaboration: true };
  expect(commands).toEqual([confirmedCommand]);

  await retry.click();
  await expect(drawer).toHaveCount(0);
  await expect(agendaRecord(page)).toHaveCount(0);
  expect(commands).toEqual([confirmedCommand, confirmedCommand]);
  expect(requestIds[1]).toBe(requestIds[0]);
});

test("an older server's delete-time collaboration guard still requires an explicit second confirmation", async ({ page }) => {
  const { commands, requestIds } = await openLegacyDot(page, "collaboration", false);
  const drawer = await openCalendarRecord(page, title);
  await drawer.getByRole("button", { name: "업무 전체 삭제", exact: true }).click();
  await drawer.getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  const confirm = drawer.getByRole("button", { name: "협조 연결 해제 후 삭제", exact: true });
  await expect(confirm).toBeVisible();
  expect(commands).toEqual([deleteCommand]);

  await confirm.click();
  await expect(drawer.getByRole("button", { name: "같은 요청 다시 보내기", exact: true })).toBeVisible();
  expect(commands).toEqual([deleteCommand, { ...deleteCommand, unlinkCollaboration: true }]);
  expect(requestIds[1]).not.toBe(requestIds[0]);
});
