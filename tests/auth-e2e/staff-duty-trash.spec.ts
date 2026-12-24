import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor, db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { expandCalendarStage, openCalendarRecord, scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const trashList = "portal_staff_duty_trash_v1";
const trashRestore = "portal_staff_duty_restore_v1";
const bandTitle = "합성 회계 결재 업무";
const parentTitle = "합성 행사 준비 업무";
const stageTitle = "합성 대관 확인 단계";
const dotTitle = "합성 증빙 목록 확인";

function newDuty(title: string) {
  return {
    op: "create", title, assigneeId: ids.staff, dueOn: seoulToday(), visibility: "private",
    calendar: { startOn: seoulToday(), importance: "high", recurring: false, color: null },
  };
}

function createDuty(rpc: string, command: object) {
  return asActor<{ id: string }>(
    ids.staff, `select public.${rpc}($1,$2,$3,$4) result`, [ids.project, ids.staff, randomUUID(), command],
  );
}

async function setup() {
  await setupDotPlanDatabase();
  await db.exec(await readFile("supabase/migrations/20261208061000_staff_duty_trash.sql", "utf8"));
  await db.exec(await readFile("supabase/migrations/20261210103000_staff_duty_personal_trash.sql", "utf8"));
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1),($2)", [ids.staff, ids.applicant]);
  await db.query("insert into public.portal_access_accounts values ($1,$2,'담당자 A','staff','active',false),($1,$3,'담당자 B','staff','active',false)",
    [ids.project, ids.staff, ids.applicant]);
  const baseline = workflowProcedures.general;
  const parent = await createDuty("portal_staff_workflow_command_v1", {
    op: "create", task: newDuty(parentTitle), category: "general", mode: "new", year: Number(seoulToday().slice(0, 4)),
    sourceCaseId: null, basisVersion: baseline.version,
    steps: [
      ...baseline.steps.map(step => step.key === "prepare" ? { ...step, subtasks: [
        { key: "review-synthetic", title: dotTitle, important: false, done: false },
      ] } : step),
      { key: "venue-synthetic", title: stageTitle, requirement: "optional" },
    ],
  });
  const band = await createDuty("portal_staff_duty_command_v1", newDuty(bandTitle));
  return { parent, band };
}

async function openCalendar(page: Page, actor: "staff" | "applicant", service: ReturnType<typeof workflowSqlService>) {
  await scenario(page, actor, []);
  await service.attachRpcs(page, ids[actor], [
    "portal_staff_duty_list_v1", "portal_staff_duty_command_v1", "portal_staff_workflow_list_v1",
    "portal_staff_workflow_get_v1", "portal_staff_workflow_command_v1", "portal_staff_workflow_flow_v1",
    "portal_staff_workflow_file_list_v1", trashList, trashRestore,
  ]);
  await page.reload();
}

async function openTrash(page: Page) {
  await page.getByRole("button", { name: "업무 휴지통", exact: true }).click();
  return page.getByRole("dialog", { name: "업무 휴지통", exact: true });
}

const confirmation = "휴지통으로 이동";
const agenda = (page: Page, title: string) => page.locator(".shared-duty-calendar-agenda")
  .getByRole("button", { name: "업무 상세 보기 · " + title, exact: true });

test("a deleted band, stage and DOT stay in the owner's trash for three days and restore at their original addresses", async ({ page, browser }) => {
  const other = await browser.newContext();
  try {
    const { parent, band } = await setup();
    const service = workflowSqlService();
    await page.setViewportSize({ width: 390, height: 750 });
    await openCalendar(page, "staff", service);
    const workflow = await openCalendarRecord(page, parentTitle);
    const prepare = workflow.locator('[data-workflow-step="prepare"]');
    if (!(await prepare.locator('[data-workflow-subtask="review-synthetic"]').isVisible())) {
      await expandCalendarStage(workflow, "prepare");
    }
    const dot = prepare.locator('[data-workflow-subtask="review-synthetic"]');
    await dot.getByRole("button", { name: "점 업무 더보기 · " + dotTitle, exact: true }).click();
    await page.getByRole("menuitem", { name: "점 업무 삭제 · " + dotTitle, exact: true }).click();
    const dotConfirm = page.getByRole("dialog", { name: "점 업무 삭제 확인", exact: true });
    await expect(dotConfirm).toContainText("3일");
    await expect(dotConfirm).toContainText("단계와 나머지 점 업무는 유지됩니다.");
    await dotConfirm.getByRole("button", { name: "취소", exact: true }).click();
    await expect(dot).toBeVisible();
    await dot.getByRole("button", { name: "점 업무 더보기 · " + dotTitle, exact: true }).click();
    await page.getByRole("menuitem", { name: "점 업무 삭제 · " + dotTitle, exact: true }).click();
    await dotConfirm.getByRole("button", { name: confirmation, exact: true }).click();
    await expect(dot).toHaveCount(0);

    const stage = workflow.locator('[data-workflow-step="venue-synthetic"]');
    await expect(stage.getByRole("button", { name: stageTitle + " 단계 상태 · 진행 전", exact: true })).toBeVisible();
    await stage.getByRole("button", { name: stageTitle + " 단계 더보기", exact: true }).click();
    await stage.getByRole("button", { name: stageTitle + " 단계 삭제", exact: true }).click();
    const stageConfirm = page.getByRole("dialog", { name: "단계 삭제 확인", exact: true });
    await expect(stageConfirm).toContainText("3일");
    await stageConfirm.getByRole("button", { name: confirmation, exact: true }).click();
    await expect(stage).toHaveCount(0);
    await workflow.getByRole("button", { name: "닫기", exact: true }).click();

    const bandDrawer = await openCalendarRecord(page, bandTitle);
    await bandDrawer.getByRole("button", { name: "업무 전체 삭제", exact: true }).click();
    await expect(bandDrawer.locator(".duty-delete-scope")).toContainText(bandTitle);
    await expect(bandDrawer).toContainText("3일");
    await bandDrawer.getByRole("button", { name: confirmation, exact: true }).click();
    await expect(bandDrawer).toHaveCount(0);
    await expect(agenda(page, bandTitle)).toHaveCount(0);

    const trash = await openTrash(page);
    await expect(trash).toContainText("내가 삭제한 업무만 표시됩니다.");
    const filter = trash.getByRole("group", { name: "삭제한 업무 종류", exact: true });
    for (const [kind, title] of [["띠 업무", bandTitle], ["진행 단계", stageTitle], ["점 업무", dotTitle]]) {
      await filter.getByRole("button", { name: kind, exact: true }).click();
      const row = trash.getByRole("listitem").filter({ hasText: title });
      await expect(row).toBeVisible();
      await expect(trash.getByRole("listitem")).toHaveCount(1);
      const [deletedAt, expiresAt] = await row.locator("time").evaluateAll(elements =>
        elements.map(element => Date.parse((element as HTMLTimeElement).dateTime)));
      expect(expiresAt - deletedAt).toBe(72 * 60 * 60 * 1000);
    }

    const reader = await other.newPage();
    await openCalendar(reader, "applicant", service);
    const readerTrash = await openTrash(reader);
    await expect(readerTrash).toContainText("없습니다");
    await expect(readerTrash.getByRole("button", { name: /복원$/ })).toHaveCount(0);

    await filter.getByRole("button", { name: "전체", exact: true }).click();
    const capture = process.env.STAFF_WORKFLOW_SCREENSHOTS;
    if (capture) {
      await mkdir(capture, { recursive: true });
      await page.screenshot({ path: join(capture, "duty-trash-390.png") });
    }
    for (const title of [stageTitle, dotTitle, bandTitle]) {
      await trash.getByRole("button", { name: title + " 복원", exact: true }).click();
      await expect(trash.getByRole("status").filter({ hasText: title + "’ 업무를 복원했습니다." })).toBeVisible();
      await expect(trash.getByRole("button", { name: title + " 복원", exact: true })).toHaveCount(0);
    }
    await trash.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(agenda(page, bandTitle)).toBeVisible();
    await openCalendarRecord(page, parentTitle);
    await expect(stage.getByRole("heading", { name: stageTitle, exact: true })).toBeVisible();
    if (!(await dot.isVisible())) await expandCalendarStage(workflow, "prepare");
    await expect(dot).toContainText(dotTitle);
    const { rows } = await db.query(
      "select id, deleted_at from portal_private.staff_duty_tasks where project_id=$1 and id in ($2,$3)",
      [ids.project, band.id, parent.id],
    );
    expect(rows).toEqual(expect.arrayContaining([{ id: band.id, deleted_at: null }, { id: parent.id, deleted_at: null }]));
  } finally {
    await other.close();
    await db?.close();
  }
});
