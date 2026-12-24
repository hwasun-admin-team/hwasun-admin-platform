import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { workflowProcedures, type WorkflowDetails } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { applySetting } from "./staff-duty-editor-helper";
import { openAdditionalTools, openCalendarTools, scenario } from "./staff-workflow-fixture";
import { seedMap } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("a legacy calendar band edits its original color and expense without losing stages or evidence", async ({ page }) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 598, height: 681 });
  const title = "합성 이전 강사비 관리";
  const file = { id: randomUUID(), name: "합성 기존 증빙.txt", mime: "text/plain", size: 4,
    sha256: createHash("sha256").update("1234").digest("hex") };
  const boardSource = { taskId: "site-fin-05", itemId: null };
  const sql = workflowSqlService();
  const call = <T,>(rpc: string, ...args: unknown[]) => sql.run<T>(ids.staff,
    "select public." + rpc + "(" + ["$1", "$2", ...args.map((_, i) => "$" + (i + 3))].join(",") + ") result",
    [ids.project, ids.staff, ...args]);
  try {
    await seedMap();
    for (const name of ["20261204025721_staff_workflow_map_defaults", "20261204025747_staff_workflow_map_reference_files",
      "20261204030731_staff_workflow_map_source_procedure", "20261207092100_staff_duty_create_link",
      "20261207092200_staff_duty_add_reference_files", "20261207110000_staff_duty_reopen"]) {
      await db.exec(await readFile("supabase/migrations/" + name + ".sql", "utf8"));
    }
    const procedure = workflowProcedures.general;
    const { id } = await call<{ id: string }>("portal_staff_workflow_command_v1", randomUUID(), {
      op: "create", task: { op: "create", title, assigneeId: ids.staff, dueOn: seoulToday(), visibility: "private" },
      category: "general", mode: "new", basisVersion: procedure.version, year: Number(seoulToday().slice(0, 4)),
      sourceCaseId: null, steps: procedure.steps,
    });
    await call("portal_staff_workflow_command_v1", randomUUID(), {
      op: "step", id, expectedRevision: 1, stepKey: procedure.steps[0].key, status: "done", note: "합성 준비 기록", followUpOn: null,
    });
    await db.query("update portal_private.staff_duty_tasks set board_source=$2 where id=$1", [id, boardSource]);
    const original = await call<WorkflowDetails>("portal_staff_workflow_get_v1", id);
    for (const name of ["20261207111000_staff_duty_metadata", "20261207111900_staff_duty_original_attachments"]) {
      await db.exec(await readFile("supabase/migrations/" + name + ".sql", "utf8"));
    }
    const { path } = await call<{ path: string }>("portal_staff_duty_originals_v1", id, "prepare", file);
    await sql.run(ids.staff, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-duty',$1,$2,$3) returning true result",
      [path, ids.staff, { size: file.size, mimetype: file.mime }]);
    await call("portal_staff_duty_originals_v1", id, "commit", { id: file.id });

    await scenario(page, "staff", []);
    await sql.attachRpcs(page, ids.staff, ["portal_staff_duty_list_v1", "portal_staff_duty_command_v1", "portal_staff_duty_originals_v1",
      "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1", "portal_staff_workflow_dot_references_v1"]);
    await page.reload();
    const band = page.locator(".shared-duty-calendar-segment").getByRole("button", { name: "업무 상세 보기 · " + title, exact: true });
    await expect(band).toBeVisible();
    await band.click();
    const detail = page.getByRole("dialog", { name: title, exact: true });
    const editor = page.getByRole("dialog", { name: "업무 수정", exact: true });
    const color = detail.getByRole("button", { name: "색상 변경", exact: true });
    const budget = detail.getByRole("button", { name: "지출·예산 변경", exact: true });
    await openCalendarTools(detail);
    await openAdditionalTools(detail);
    await color.click();
    await editor.getByLabel("색상 코드").fill("#526f86");
    await applySetting(editor);
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    await expect(color).toBeFocused();

    await budget.click();
    await expect(editor.getByLabel("지출 여부")).toHaveValue("");
    await editor.getByLabel("지출 여부").selectOption("true");
    await editor.getByLabel("예산 출처").selectOption("지자체");
    await editor.getByLabel("결제 방식").selectOption("계좌이체");
    await editor.getByLabel("금액(원, 선택)", { exact: true }).fill("120400");
    await applySetting(editor);
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    await expect(budget).toBeFocused();
    await detail.screenshot({ path: test.info().outputPath("이전-띠-업무-상세.png") });
    await detail.getByRole("button", { name: "닫기", exact: true }).click();
    await page.reload();
    await expect(band.locator("..")).toHaveAttribute("data-color", /^#526f86$/i);
    await band.click();
    await openCalendarTools(detail);
    await openAdditionalTools(detail);
    await color.click();
    await expect(editor.getByLabel("색상 코드")).toHaveValue("#526f86");
    await editor.getByRole("button", { name: "닫기", exact: true }).click();
    await budget.click();
    await expect(editor.getByLabel("지출 여부")).toHaveValue("true");
    await expect(editor.getByLabel("예산 출처")).toHaveValue("지자체");
    await expect(editor.getByLabel("결제 방식")).toHaveValue("계좌이체");
    await expect(editor.getByLabel("금액(원, 선택)", { exact: true })).toHaveValue("120,400");
    await expect(editor.getByText("금십이만사백원", { exact: true })).toBeVisible();
    const amount = editor.getByLabel("금액(원, 선택)", { exact: true });
    await amount.fill("금액 오류");
    await applySetting(editor);
    await expect(amount).toBeVisible();
    await editor.getByRole("button", {name: "닫기", exact: true}).click();
    const prompt = editor.getByRole("alertdialog", { name:"작성 중인 변경" });
    await expect(prompt.getByRole("button", {name:"저장하고 닫기"})).toBeDisabled();
    await expect(prompt.getByRole("button", {name:"저장 없이 닫기"})).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(amount).toHaveValue("금액 오류");
    await editor.getByLabel("결제 방식").selectOption("카드");
    await editor.getByRole("button", {name: "뒤로가기"}).click();
    const budgetRow = editor.getByRole("button", {name: "지출·예산", exact: true});
    await expect(budgetRow).toBeFocused();
    await budgetRow.click();
    await expect(editor.getByLabel("결제 방식")).toHaveValue("계좌이체");
    await expect(amount).toHaveValue("120,400");

    await editor.getByRole("button", { name: "닫기", exact: true }).click();
    await db.query("insert into portal_private.staff_purchase_executions(project_id,case_id,state) values($1,$2,'requested')", [ids.project, id]);
    await page.reload();
    await band.click();
    await openCalendarTools(detail);
    await budget.click();
    await expect(editor.getByLabel("지출 여부")).toBeDisabled();
    await expect(editor.getByLabel("지출 여부")).toHaveValue("true");
    await editor.getByLabel("결제 방식").selectOption("카드");
    await applySetting(editor);
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    await budget.click();
    await expect(editor.getByLabel("결제 방식")).toHaveValue("카드");

    const updated = await call<WorkflowDetails>("portal_staff_workflow_get_v1", id);
    expect(updated.case).toMatchObject({ id, expenditure: true, steps: original.case.steps });
    expect(await call("portal_staff_duty_originals_v1", id, "list", {})).toMatchObject([file]);
    const saved = await db.query("select id,board_source from portal_private.staff_duty_tasks where project_id=$1 and title=$2", [ids.project, title]);
    expect(saved.rows).toEqual([{ id, board_source: boardSource }]);
    expect((await db.query("select state from portal_private.staff_purchase_executions where project_id=$1 and case_id=$2", [ids.project, id])).rows)
      .toEqual([{ state: "requested" }]);
  } finally {
    await db.close();
  }
});
