import { enterSetting, applySetting } from "./staff-duty-editor-helper";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, focusPanel, names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("a stage file archive can be retried and immediately clears an original after access is revoked", async ({ page }) => {
  test.setTimeout(90_000);
  const data = await seedMap();
  try {
    const files = await call<StaffWorkflowFile[]>("portal_staff_workflow_file_list_v1", data.daily);
    const file = files.find(row => row.id === data.file)!;
    const map = await connect(page, "staff", workflowSqlService());
    let reads = 0;
    const checkedContexts: unknown[] = [];
    await page.route("**/rest/v1/rpc/portal_staff_workflow_map_files_v1", async route => {
      checkedContexts.push(route.request().postDataJSON().p_context);
      reads++;
      if (reads !== 2) return route.fulfill({ status: 403, json: { code: "42501", message: "access revoked" } });
      await route.fulfill({ json: { hasMore: false, items: [{ file, caseTitle: names.daily, sourceTitle: names.daily,
        stepTitle: "기준 확인", dotTitle: names.dot, usedAt: file.uploadedAt, isDefault: true, canSetDefault: false }] } });
    });
    await map.locator('button[data-node-kind="dot"][data-title="' + names.dot + '"]').click();
    const panel = focusPanel(map);
    const archive = panel.locator("details").filter({ has: page.locator("summary", { hasText: /^파일 보관함$/ }) });
    await archive.locator("summary").click();
    await expect(archive.getByRole("alert")).toBeVisible();
    await archive.getByRole("button", { name: "다시 조회" }).click();
    await expect(archive).toContainText([names.daily, "기준 확인", names.dot].join(" › "));
    await expect(archive.getByRole("button", { name: "기본 양식 해제" })).toHaveCount(0);
    await archive.getByRole("button", { name: names.file + " 원본 받기" }).click();
    await expect(archive.getByRole("alert")).toBeVisible();
    await expect(archive).not.toContainText(names.file);
    expect(checkedContexts).toEqual(Array(3).fill({ caseId: data.daily, stepKey: step, dotKey: "served" }));
  } finally { await db.close(); }
});

test("calendar file choices cover all pages, follow updated defaults, and let a worker recover a revoked selection", async ({ page }) => {
  test.setTimeout(90_000);
  const data = await seedMap("교육운영");
  try {
    const [file] = await call<StaffWorkflowFile[]>("portal_staff_workflow_file_list_v1", data.daily);
    const map = await connect(page, "staff", workflowSqlService());
    const rows = Array.from({ length: 35 }, (_, i) => ({
      file: { ...file, id: randomUUID(), name: "참고자료-" + (i + 1) + ".txt" },
      caseTitle: names.daily, sourceTitle: names.daily, stepTitle: null, dotTitle: null,
      usedAt: file.uploadedAt, isDefault: i < 32, canSetDefault: false,
    }));
    await page.route("**/rest/v1/rpc/portal_staff_workflow_map_files_v1", route => {
      const { p_offset: offset } = route.request().postDataJSON();
      return route.fulfill({ json: { items: rows.slice(offset, offset + 30), hasMore: offset + 30 < rows.length } });
    });
    // This account can read assigned finance tasks, but cannot register new ones there.
    await node(map, data.expense).click();
    await focusPanel(map).getByRole("button", { name: "이 분류에 업무 등록" }).click();
    await expect(page.getByText(/이 분류에는 새 업무를 등록할 수 없습니다/)).toBeVisible();
    await expect(page.getByRole("dialog", {name:"새 업무"})).toHaveCount(0);
    await map.getByRole("button",{name:names.ledger+" 위치로 이동",exact:true}).click();
    await expect(node(map,data.ledger)).toHaveAttribute("aria-pressed","true");
    await node(map,data.ledger).click();
    await focusPanel(map).getByRole("button", { name: "이 분류에 업무 등록" }).click();
    const drawer = page.getByRole("dialog", { name: "새 업무" });
    await enterSetting(drawer,"notes");
    const panel = drawer.locator("details.workflow-reference-files");
    await panel.locator("summary").click();
    await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
    // Someone else removes one designation while this form is open.
    rows[31].isDefault = false;
    await panel.getByRole("button", { name: "기본 양식만 선택" }).click();
    await expect(panel.locator("summary")).toContainText("31개 선택");
    await panel.getByRole("button", { name: "전체 선택", exact: true }).click();
    await expect(panel.locator("summary")).toContainText("35개 선택");
    await panel.getByRole("button", { name: "선택 해제" }).click();
    await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await panel.getByRole("button", { name: "파일 더 보기" }).click();
    const lastFile = rows.at(-1)!.file;
    await panel.getByRole("checkbox", { name: lastFile.name, exact: true }).check();
    await expect(panel.locator("summary")).toContainText("1개 선택");
    await page.route(/\/rpc\/portal_staff_(?:duty|workflow)_command_v1$/, route => {
      const { p_command: command } = route.request().postDataJSON();
      expect((command.task ?? command).referenceFiles).toEqual([{sourceCaseId: lastFile.caseId, fileId: lastFile.id}]);
      rows.pop();
      return route.fulfill({ status: 400, json: { code: "22023", message: "staff_duty_reference_selection_changed" } });
    });
    await applySetting(drawer);
    const title = drawer.getByRole("textbox", { name: "업무 명", exact: true });
    await title.fill("주간 참고용 업무");
    await drawer.getByRole("button",{name:"저장",exact:true}).click();
    await expect(drawer.getByRole("alert")).toContainText("선택한 참고 자료");
    await expect(title).toHaveValue("주간 참고용 업무");
    await enterSetting(drawer,"notes");
    await panel.locator("summary").click();
    await expect(panel.locator("summary")).not.toContainText("개 선택");
    await expect(panel.getByRole("checkbox", { name: lastFile.name, exact: true })).toHaveCount(0);
  } finally { await db.close(); }
});
