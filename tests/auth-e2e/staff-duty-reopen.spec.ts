import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { openAdditionalTools, openCalendarTools } from "./staff-workflow-fixture";
import { call, connect, day, names, seedMap } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const workView = "/?view=common-staff-duties";
const reopenMigration = "supabase/migrations/20261207110000_staff_duty_reopen.sql";
const command = (value: Record<string, unknown>) => call<{ id: string }>("portal_staff_duty_command_v1", randomUUID(), value);
const details = (page: Page, title: string) => page.getByRole("dialog", { name: title, exact: true });
const agendaEntry = (page: Page, title: string) => page.locator(".shared-duty-calendar-agenda")
  .getByRole("button", { name: "업무 상세 보기 · " + title, exact: true });

async function selectTomorrow(page: Page) {
  await page.locator(`[data-shared-calendar-date="${day}"]`).press("ArrowRight");
  await expect(page.locator(`[data-shared-calendar-date="${dutyDateAdd(day, 1)}"]`)).toHaveAttribute("aria-pressed", "true");
}

async function expandCompletionRecord(page: Page, title: string) {
  await page.getByRole("button", { name: /^완료 기록 \d+건$/ }).click();
  const summary = page.getByLabel("완료 기록 · " + title, { exact: true });
  await summary.click();
  return page.locator("details.shared-duty-record").filter({ has: summary });
}

async function openCompleted(page: Page, title: string) {
  const record = await expandCompletionRecord(page, title);
  await record.getByRole("button", { name: "업무 열기", exact: true }).click();
  return details(page, title);
}

test("calendar completion can be cancelled and undone; a daily schedule returns and teammates can only read the state", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const reader = await browser.newContext();
  try {
    await seedMap();
    await db.exec(await readFile(reopenMigration, "utf8"));
    const title = "합성 반복 일정 확인";
    const { id } = await command({ op: "create", title, assigneeId: ids.staff, dueOn: day, visibility: "team",
      calendar: { startOn: day, importance: "low", recurring: true, repeat: "daily", color: null } });
    const schedule = async () => (await db.query("select due_on::text,calendar from portal_private.staff_duty_tasks where id=$1", [id])).rows;
    const original = await schedule();
    const service = workflowSqlService();
    await connect(page, "staff", service);
    await page.goto(workView);
    await agendaEntry(page, title).click();
    const drawer = details(page, title);
    const status = drawer.getByRole("button", { name: "업무 상태 · 진행 중", exact: true });
    const complete = drawer.getByRole("button", { name: "완료", exact: true });
    const reopen = drawer.getByRole("button", { name: "완료 되돌리기", exact: true });
    await status.click();
    await expect(drawer.getByRole("button", { name: "완료 저장", exact: true })).toBeVisible();
    await drawer.getByRole("button", { name: "취소", exact: true }).click();
    await expect(status).toBeFocused();
    await openCalendarTools(drawer);
    await complete.click();
    await drawer.getByRole("button", { name: "완료 저장", exact: true }).click();
    await expect(drawer.getByRole("button", { name: "업무 상태 · 완료", exact: true })).toBeVisible();
    await expect(reopen).toBeFocused();
    await reopen.click();
    await drawer.getByRole("button", { name: "취소", exact: true }).click();
    await expect(reopen).toBeFocused();
    await drawer.getByRole("button", { name: "닫기", exact: true }).click();
    await selectTomorrow(page);
    await expect(agendaEntry(page, title)).toHaveCount(0);

    const other = await reader.newPage();
    await connect(other, "applicant", service);
    await other.goto(workView);
    const team = other.getByRole("button", { name: "팀원 공유 업무", exact: true });
    if (await team.isVisible()) await team.click();
    await agendaEntry(other, title).click();
    const readonly = details(other, title);
    await expect(readonly.locator('[data-completed="true"]')).toHaveText("완료");
    await openCalendarTools(readonly);
    await expect(readonly.getByRole("button", { name: /^(업무 상태 · 완료|완료|완료 되돌리기)$/ })).toHaveCount(0);

    await page.goto(workView);
    await openCompleted(page, title);
    await openCalendarTools(drawer);
    await reopen.click();
    await drawer.getByRole("button", { name: "진행 중으로 되돌리기", exact: true }).click();
    await expect(status).toBeVisible();
    await expect(complete).toBeFocused();
    expect(await schedule()).toEqual(original);
    await drawer.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(page.getByRole("region", { name: "오늘", exact: true }).getByRole("button", {
      name: "업무 상세 보기 · " + title, exact: true,
    })).toBeFocused();
    await page.goto(workView);
    await selectTomorrow(page);
    await expect(agendaEntry(page, title)).toBeVisible();
  } finally {
    await reader.close();
    await page.goto("about:blank");
    await db.close();
  }
});

test("previously completed duties and individual checklist items reopen from completion records without changing evidence or siblings", async ({ page }) => {
  test.setTimeout(120_000);
  try {
    const { daily, file } = await seedMap();
    const title = "합성 주간 점검표", child = "합성 검토 항목", sibling = "합성 보관 항목";
    const parent = await command({ op: "create", title, assigneeId: ids.staff, dueOn: dutyDateAdd(day, 21), visibility: "private",
      structure: { section: "기관운영", workType: null, checklist: [{title:child,workType:null},{title:sibling,workType:null}] } });
    await command({ op: "completeSubtask", id: parent.id, childIndex: 0, expectedRevision: 1 });
    await command({ op: "completeSubtask", id: parent.id, childIndex: 1, expectedRevision: 2 });
    const evidence = async () => (await db.query(`select c.status,c.outcome,c.revision,f.id,f.sha256,s.name
      from portal_private.staff_workflow_cases c join portal_private.staff_workflow_files f on f.case_id=c.id
      join storage.objects s on s.name=f.object_path where c.id=$1 and f.id=$2`, [daily, file])).rows;
    const original = await evidence();
    expect(original).toEqual([expect.objectContaining({ status: "closed", id: file })]);
    await db.exec(await readFile(reopenMigration, "utf8"));
    await connect(page, "staff", workflowSqlService());
    await page.goto(workView);

    const drawer = await openCompleted(page, names.daily);
    await drawer.getByRole("button", { name: "업무 상태 · 완료", exact: true }).click();
    await drawer.getByRole("button", { name: "진행 중으로 되돌리기", exact: true }).click();
    await expect(drawer.getByRole("button", { name: "업무 상태 · 진행 중", exact: true })).toBeFocused();
    await openCalendarTools(drawer);
    await openAdditionalTools(drawer);
    await expect(drawer.getByRole("button", { name: "보관함·인계", exact: true })).toBeVisible();
    expect(await evidence()).toEqual(original);
    await page.goto(workView);
    const completedParent = await expandCompletionRecord(page, title);
    await completedParent.getByRole("list", { name: title + " 체크 항목", exact: true })
      .getByRole("button", { name: "업무 상세 보기 · " + child, exact: true }).click();
    const target = details(page, child);
    await openCalendarTools(target);
    await target.getByRole("button", { name: "완료 되돌리기", exact: true }).click();
    await target.getByRole("button", { name: "진행 중으로 되돌리기", exact: true }).click();
    await expect(target.getByRole("button", { name: "업무 상태 · 진행 중", exact: true })).toBeVisible();
    const saved = await db.query("select completed_at, completed_subtasks from portal_private.staff_duty_tasks where id=$1", [parent.id]);
    expect(saved.rows).toEqual([{ completed_at: null, completed_subtasks: [expect.objectContaining({ index: 1 })] }]);
    await target.getByRole("button", { name: "닫기", exact: true }).click();
    const checklist = page.getByRole("list", { name: title + " 체크 항목", exact: true });
    await expect(checklist.getByRole("button", { name: "업무 상세 보기 · " + child, exact: true })).toBeFocused();
    await expect(checklist.getByRole("button", { name: "완료 · " + child, exact: true })).toBeVisible();
    await expect(checklist.getByRole("listitem").filter({ hasText: sibling }).getByText("완료", { exact: true })).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await db.close();
  }
});
