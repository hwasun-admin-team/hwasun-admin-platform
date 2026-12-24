import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDutyCommand } from "../../src/shared-staff-duty-api";
import { workflowProcedures } from "../../src/staff-workflow-model";
import type { StageHelpRequest } from "../../src/staff-workflow-stage-help-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { dutyFixture } from "../staff-duty-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { asActor, db } from "../staff-workflow-db-fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const sharedTitle = "합성 이름이 같은 공유 업무";
const sourceTitle = "합성 분장표 원본";
const templateTitle = "합성 독립 즐겨찾기";

async function createSharedCase(dueOn: string) {
  const procedure = workflowProcedures.general;
  return (await asActor<{ id: string }>(ids.staff,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [ids.project, ids.staff, randomUUID(), {
      op: "create",
      task: { op: "create", title: sharedTitle, assigneeId: ids.staff, visibility: "team", dueOn,
        calendar: { startOn: dueOn, importance: "low", recurring: false, color: null } },
      category: "general", mode: "new", sourceCaseId: null, basisVersion: procedure.version,
      year: Number(dueOn.slice(0, 4)), steps: procedure.steps,
    }])).id;
}

async function pin(rail: Locator, key: string) {
  const row = rail.locator(`[data-calendar-quick-task="${key}"]`).locator("..");
  await row.getByRole("button", { name: /^업무 도구 ·/ }).click();
  await row.locator(`[data-calendar-pin="${key}"]`).click();
  await expect(rail.locator(`[data-calendar-pinned] [data-calendar-quick-task="${key}"]`)).toBeVisible();
}

test("confirmed collaboration deletion removes one shared duty from listings and its inbox until restore", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const today = seoulToday();
  const board = dutyFixture(
    { title: sourceTitle, roleId: "educator", domainId: "education", workType: "primary" },
    { title: templateTitle, roleId: "educator", domainId: "education", workType: "primary" },
  );
  const sourceKey = "board:" + board.tasks[0].id;
  const templateKey = "board:" + board.tasks[1].id;
  try {
    await setupDotPlanDatabase();
    for (const migration of [
      "20261207092000_staff_duty_relation_history",
      "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
      "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
      "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
      "20261208040000_staff_workflow_reuse_dot", "20261208050000_staff_stage_help_messages",
      "20261208060000_staff_stage_help_alerts",
    ]) await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values ($1),($2)", [ids.staff, ids.applicant]);
    await db.query("insert into public.portal_access_accounts values ($1,$2,'합성 교육 담당자','staff','active',false),($1,$3,'합성 동료','staff','active',false)",
      [ids.project, ids.staff, ids.applicant]);
    const target = await createSharedCase(today);
    const survivor = await createSharedCase(today);
    await db.query("update portal_private.staff_duty_tasks set board_source=$2 where id=$1",
      [target, { taskId: board.tasks[0].id, itemId: null, quickPlacement: true }]);
    const { id: helpId } = await asActor<{ id: string }>(ids.staff,
      "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
      [ids.project, ids.staff, randomUUID(), { op: "request", caseId: target,
        stepKey: workflowProcedures.general.steps[0].key, recipientId: ids.applicant, note: "합성 자료 확인 요청" }]);
    for (const migration of ["20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links"]) {
      await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    }

    await scenario(page, "staff", []);
    const sql = workflowSqlService();
    const peerCases = async () => (await sql.run<{ cases: { id: string }[] }>(ids.applicant,
      "select public.portal_staff_workflow_list_v1($1,$2) result", [ids.project, ids.applicant])).cases.map(row => row.id);
    const peerInbox = () => sql.run<StageHelpRequest[]>(ids.applicant,
      "select public.portal_staff_workflow_help_v1($1,$2,null,null) result", [ids.project, ids.applicant]);
    await sql.attachRpcs(page, ids.staff, [
      "portal_staff_duty_list_v1", "portal_staff_duty_command_v1", "portal_staff_workflow_list_v1",
      "portal_staff_workflow_get_v1", "portal_staff_workflow_flow_v1", "portal_staff_workflow_file_list_v1",
      "portal_staff_duty_delete_check_v1", "portal_staff_duty_trash_v1", "portal_staff_duty_restore_v1",
    ]);
    const commands: SharedDutyCommand[] = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname.endsWith("/portal_staff_duty_command_v1")) {
        commands.push(request.postDataJSON().p_command);
      }
    });
    const savedBoard = { plan: board, revision: randomUUID(), updatedAt: new Date().toISOString() };
    await page.route("**/rest/v1/rpc/portal_staff_duty_board_get_v1", route =>
      route.fulfill({ json: { board: savedBoard } }));
    await page.route("**/rest/v1/rpc/portal_staff_duty_defaults_get_v1", route =>
      route.fulfill({ json: { role: "education", boardRoleId: "educator", overrides: [] } }));
    await page.reload();

    const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
    await rail.getByRole("button", { name: "나의 업무 설정", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "나의 업무 설정", exact: true });
    await settings.getByRole("checkbox", { name: "분장표의 직급 배정 업무도 보기" }).check();
    await settings.getByRole("button", { name: "저장", exact: true }).click();
    await expect(settings).toBeHidden();
    const source = rail.locator(`[data-calendar-quick-task="${sourceKey}"]`);
    const survivorKey = "task:" + survivor;
    await expect(source).toContainText(sharedTitle);
    await pin(rail, survivorKey);
    await pin(rail, templateKey);

    const archive = page.locator(".workflow-archive");
    const openArchive = () => page.getByRole("tab", { name: "공유 업무 보관함", exact: true }).click();
    await openArchive();
    await expect(archive.locator(`[data-archive-case="${target}"]`)).toBeVisible();
    await expect(archive.locator(`[data-archive-case="${survivor}"]`)).toBeVisible();
    expect(await peerCases()).toEqual(expect.arrayContaining([target, survivor]));
    const originalHelp = await peerInbox();
    expect(originalHelp).toMatchObject([{ id: helpId, caseId: target, state: "requested" }]);
    await page.getByRole("tab", { name: "내 캘린더", exact: true }).click();
    await page.getByRole("group", { name: "업무 범위", exact: true })
      .getByRole("button", { name: "공유 업무", exact: true }).click();

    const agenda = page.locator(".shared-duty-calendar-agenda");
    const calendarDuty = (id: string) => agenda.locator(`[data-inbox-identity="duty:${id}"]`);
    await expect(agenda).toContainText("진행 2건 · 완료 0건");
    await calendarDuty(target).click();
    const drawer = page.getByRole("dialog", { name: sharedTitle, exact: true });
    await drawer.getByRole("button", { name: "업무 전체 삭제", exact: true }).click();
    await expect(drawer.locator(".duty-delete-scope")).toContainText(sharedTitle);
    await expect(drawer.getByRole("alert")).toHaveText("이 업무에 협조 이력이 있습니다. 협조 연결을 해제하고 업무를 삭제하시겠습니까?");
    expect(commands).toEqual([]);
    expect(await peerInbox()).toEqual(originalHelp);
    await drawer.getByRole("button", { name: "협조 연결 해제 후 삭제", exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expect(calendarDuty(target)).toHaveCount(0);
    await expect(calendarDuty(survivor)).toBeVisible();
    await expect(agenda).toContainText("진행 1건 · 완료 0건");
    await expect(source).toContainText(sourceTitle);
    await expect(rail.locator(`[data-calendar-pinned] [data-calendar-quick-task="${survivorKey}"]`)).toBeVisible();
    await expect(rail.locator(`[data-calendar-pinned] [data-calendar-quick-task="${templateKey}"]`)).toBeVisible();

    await page.getByRole("button", { name: "목록·완료 체크", exact: true }).click();
    await expect(page.locator(`[data-duty-list-record="${target}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-duty-list-record="${survivor}"]`)).toBeVisible();
    await openArchive();
    await expect(archive.locator(`[data-archive-case="${target}"]`)).toHaveCount(0);
    await expect(archive.locator(`[data-archive-case="${survivor}"]`)).toBeVisible();
    await expect(archive.getByRole("status").filter({ hasText: "업무 1건" })).toBeVisible();
    expect(await peerCases()).toEqual([survivor]);
    expect(await peerInbox()).toEqual([]);
    expect(commands).toEqual([{
      op: "delete", id: target, childIndex: null, expectedRevision: 1, unlinkCollaboration: true,
    }]);

    await page.getByRole("button", { name: "업무 휴지통", exact: true }).click();
    const trash = page.getByRole("dialog", { name: "업무 휴지통", exact: true });
    await trash.getByRole("button", { name: sharedTitle + " 복원", exact: true }).click();
    await expect(trash.getByRole("status").filter({ hasText: "복원했습니다." })).toBeVisible();
    await trash.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(archive.locator(`[data-archive-case="${target}"]`)).toBeVisible();
    expect(await peerCases()).toEqual(expect.arrayContaining([target, survivor]));
    expect(await peerInbox()).toEqual(originalHelp);
    await page.getByRole("tab", { name: "내 캘린더", exact: true }).click();
    await expect(calendarDuty(target)).toBeVisible();
    await expect(calendarDuty(survivor)).toBeVisible();
    await expect(agenda).toContainText("진행 2건 · 완료 0건");
    await expect(source).toContainText(sharedTitle);
  } finally {
    await db?.close();
  }
});
