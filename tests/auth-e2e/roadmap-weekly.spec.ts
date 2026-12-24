import { expect, test, type Page } from "@playwright/test";
import { initialSheet, type SheetDoc } from "../../src/roadmap-sheet-model";
import type { WorkflowCreate } from "../../src/staff-workflow-model";
import { replyRolePageRead } from "../role-page-fixture";
import { chooseProject, goTo } from "../ui-navigation";
import { actors, educationOrigin, mockSharedEducation, projects } from "./education-shared-fixture";

const rpc = educationOrigin + "/rest/v1/rpc/";
const params = { p_project_id: projects.first, p_expected_actor_id: actors.a };
const date = "2027-01-29";
const dutyId = "40000000-0000-4000-8000-000000000013";
const title = "교실별 보조기기 점검 결과와 수리 요청 내역 대조하기";
const goal = "확인한 기기의 수와 수리를 요청한 기기의 수를 분리해 기록한다.";
const weeks = ["교실별 목록 정리", "작동 확인", "수리 요청 내역 대조", "결과표 작성"];
type Creation = { p_item_id: string; p_sheet_revision: number; p_request_id: string; p_command: WorkflowCreate };

async function openSheet(page: Page, canEdit: boolean) {
  await page.clock.setFixedTime(new Date("2026-12-21T01:00:00Z"));
  const api = await mockSharedEducation(page, canEdit ? "coordinator" : "reviewer");
  // Legacy staff need verified business membership for their private calendar link.
  if (!canEdit) await page.route(educationOrigin + "/auth/v1/user", route =>
    route.fulfill({ json: { id: actors.a, aud: "authenticated", role: "authenticated", email: "a@example.invalid",
      app_metadata: { hwasun_admin_roles: { [projects.first]: { role: "staff" } } }, user_metadata: {} } }));
  if (!canEdit) await page.route(rpc + "portal_role_page_read_v5", route =>
    replyRolePageRead(route, { actorId: actors.a, projectId: projects.first, role: "staff",
      allowedPages: ["tasks", "feedback", "roadmap"] }));
  const people = [{ id: actors.a, name: "담당 가", team: "교육팀" }, { id: actors.b, name: "담당 나", team: "행정팀" }];
  const original = initialSheet();
  // The thirteenth entry has the same title as an unrelated, privately registered task.
  const peer = original.items[0];
  Object.assign(peer, { title, assigneeId: actors.b });
  const extra = { ...peer, id: "30000000-0000-4000-8000-000000000013", assigneeId: "", idea: "등록한 기기 목록과 대조" };
  original.items.push(extra);
  const writes: SheetDoc[] = [];
  const attempts: Creation[] = [];
  const state = { document: structuredClone(original), revision: 14, done: 0, reject: false, itemId: "" };
  await page.route(rpc + "portal_account_entry", route =>
    route.fulfill({ json: { contractVersion: "account-access-1", actorId: actors.a, projects: [], requests: [], institutions: [] } }));
  await page.route(rpc + "portal_attendance_today_count", route => route.fulfill({ json: 0 }));
  await page.route(rpc + "portal_institution_calendar_read_v1", route =>
    route.fulfill({ json: { projectId: projects.first, actorId: actors.a, canManage: false, events: [] } }));
  await page.route(rpc + "portal_leave_read_v4", route => route.fulfill({ status: 403, json: { code: "42501" } }));
  await page.route(rpc + "portal_roadmap_sheet_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject(params);
    if (body.p_document) {
      expect(body.p_revision).toBe(state.revision);
      writes.push(body.p_document);
      state.document = body.p_document;
      state.revision++;
    }
    return route.fulfill({ json: { document: state.document, revision: state.revision, canEdit, people } });
  });
  await page.route(rpc + "portal_roadmap_progress_v1", route => {
    expect(route.request().postDataJSON()).toEqual(params);
    const base = { startOn: "2027-01-04", dueOn: date, total: 4 };
    return route.fulfill({ json: { canRegister: true, rows: [
      { ...base, itemId: peer.id, assigneeId: actors.b, done: 2, dutyId: null },
      ...(state.itemId ? [{ ...base, itemId: state.itemId, assigneeId: actors.a, done: state.done, dutyId }] : []),
    ] } });
  });
  await page.route(rpc + "portal_roadmap_plan_create_v1", route => {
    const body: Creation = route.request().postDataJSON();
    expect(body).toMatchObject({ ...params, p_sheet_revision: state.revision });
    expect(state.document.items.find(i => i.id === body.p_item_id)?.assigneeId).toBe(actors.a);
    attempts.push(body);
    if (state.reject) return route.fulfill({ status: 500, json: { code: "XX000", message: "Simulated save failure" } });
    expect(state.itemId).toBe("");
    state.itemId = body.p_item_id;
    return route.fulfill({ json: { id: dutyId, revision: 1 } });
  });
  await page.goto("/?view=account");
  await page.locator("#login-form [name=email]").fill("a@example.invalid");
  await page.locator("#auth-password").fill("synthetic-document-fixture-password");
  await page.locator("#login-form button[type=submit]").click();
  await chooseProject(page, projects.first);
  await goTo(page, "로드맵");
  const board = page.locator("#roadmap-sheet-root");
  const button = (name: string) => board.getByRole("button", { name, exact: true });
  await button("A4 업무 배분표 열기").click();
  const items = board.locator(".rs-groups button");
  await expect(items).toHaveCount(13);
  const editor = board.locator(".rs-editor");
  const form = board.getByRole("form", { name: "주차별 계획 작성" });
  const register = form.getByRole("button", { name: "내 캘린더에 등록", exact: true });
  const open = editor.getByRole("link", { name: /내 캘린더에서 열기/ });
  const fill = async (taskTitle: string) => {
    await expect(form).toContainText(taskTitle);
    await form.getByRole("textbox", { name: "완료 기준" }).fill(goal);
    for (const [i, text] of weeks.entries()) await form.getByLabel((i+1) + "주차 할 일", { exact: true }).fill(text);
  };
  return { original, extra, state, writes, attempts, board, button, items, editor, form, register, fill, open, unexpected: api.unexpected };
}

test("직원의 배정·등록은 과제 ID로 연결하고 점 완료와 취소를 배분표 저장 없이 반영한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { items, button, original, extra, writes, state, form, register, attempts, fill, open, editor, unexpected } = await openSheet(page, false);
  const sameTitle = items.filter({ hasText: title });
  await expect(sameTitle).toHaveCount(2);
  await expect(sameTitle.first()).toContainText("50%");
  await expect(open).toHaveCount(0);
  await expect(button("주차별 계획 작성")).toHaveCount(0);
  await sameTitle.last().click();
  await button("내가 맡기 · 즉시 저장").press("Enter");
  await button("주차별 계획 작성").click();
  expect(writes).toEqual([{ ...original, items: original.items.map(i => i.id === extra.id ? { ...i, assigneeId: actors.a } : i) }]);
  expect(attempts).toHaveLength(0);
  await fill(title);
  await expect(form.getByLabel("1주차 시작일")).toHaveValue("2027-01-04");
  await expect(form.getByLabel("4주차 마감일")).toHaveValue(date);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await form.screenshot({ path: info.outputPath("weekly-320.png") });
  state.reject = true;
  await register.click();
  await expect.poll(() => attempts.length).toBe(1);
  await expect(form.getByRole("alert")).toContainText("입력을 유지했습니다");
  await expect(register).toBeEnabled();
  await expect(form.getByRole("textbox", { name: "완료 기준" })).toHaveValue(goal);
  await button("과제로 돌아가기").click();
  await button("주차별 계획 작성").click();
  await expect(form.getByLabel("2주차 할 일")).toHaveValue(weeks[1]);
  state.reject = false;
  await register.click();
  await expect(open).toHaveAttribute("href", new RegExp(dutyId));
  expect(attempts).toHaveLength(2);
  expect(attempts[1].p_request_id).toBe(attempts[0].p_request_id);
  expect(attempts[1].p_item_id).toBe(extra.id);
  const command = attempts[1].p_command;
  expect(command.task).toMatchObject({ title, assigneeId: actors.a, visibility: "private", dueOn: date,
    metadata: { memo: expect.stringContaining(goal) }, calendar: { startOn: "2027-01-04", recurring: false } });
  expect(command.dotPlans?.map(d => d.dueOn)).toEqual(["2027-01-08", "2027-01-15", "2027-01-22", date]);
  expect(command.steps.flatMap(s => s.subtasks?.map(d => d.title) ?? [])).toEqual(weeks);
  for (const done of [1, 4, 3]) {
    state.done = done;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(editor).toContainText("점 업무 " + done + "/4 · " + done * 25 + "%");
    await expect(sameTitle.first()).toContainText("50%");
  }
  await page.goto("/?view=account");
  await chooseProject(page, projects.first);
  await goTo(page, "로드맵");
  await button("A4 업무 배분표 열기").click();
  await sameTitle.last().click();
  await expect(open).toBeVisible();
  await expect(button("주차별 계획 작성")).toHaveCount(0);
  await sameTitle.first().click();
  await expect(open).toHaveCount(0);
  expect(attempts).toHaveLength(2);
  expect(writes).toHaveLength(1);
  expect(unexpected).toEqual([]);
});

test("편집자는 새 과제를 공용 저장한 뒤에도 기존 배분표와 별도로 내 계획을 등록한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const { board, items, button, fill, register, writes, attempts, open, form, unexpected } = await openSheet(page, true);
  const added = "새로 추가한 과제";
  await button("같은 분야에 과제 추가").click();
  await board.getByLabel("과제명", { exact: true }).fill(added);
  await button("내가 맡기").click();
  await expect(button("공용 저장 후 주차별 계획 작성")).toBeVisible();
  expect(writes).toHaveLength(0);
  await button("공용 저장").click();
  await button("주차별 계획 작성").click();
  expect(writes[0].items).toHaveLength(14);
  const item = writes[0].items.find(i => i.title === added)!;
  expect(item.assigneeId).toBe(actors.a);
  await fill(added);
  await form.getByLabel("1주차 마감일").fill("2027-01-07");
  await board.screenshot({ path: info.outputPath("weekly-desktop.png") });
  await register.press("Enter");
  await expect(open).toBeVisible();
  await expect(items.filter({ hasText: added })).toContainText("0%");
  expect(attempts).toHaveLength(1);
  expect(attempts[0].p_item_id).toBe(item.id);
  expect(attempts[0].p_command.dotPlans?.[0].dueOn).toBe("2027-01-07");
  expect(writes).toHaveLength(1);
  expect(unexpected).toEqual([]);
});
