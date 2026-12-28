import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import type { WorkflowMapDotReference } from "../../src/staff-workflow-map";
import { openCalendarRecord, openCalendarRelations, scenario } from "./staff-workflow-fixture";
import { names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("calendar relationship drawer links the chosen DOT and stage, then unlinks on a narrow screen without changing its original", async ({ page }) => {
  test.setTimeout(95_000);
  page.setDefaultTimeout(12_000);
  try {
    const { daily, extra, file } = await seedMap();
    await scenario(page, "staff", []);
    const service = workflowSqlService();
    await service.attachRpcs(page, ids.staff, [
      "portal_staff_duty_list_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
      "portal_staff_workflow_map_v2", "portal_staff_workflow_flow_v1", "portal_staff_workflow_file_list_v1",
      "portal_staff_workflow_dot_references_v1", "portal_staff_workflow_dot_reference_save_v1",
    ]);
    let writes = 0;
    page.on("request", request => {
      if (request.url().endsWith("/portal_staff_workflow_dot_reference_save_v1")) writes++;
    });
    const references = () => service.run<{ items: WorkflowMapDotReference[] }>(ids.staff,
      "select public.portal_staff_workflow_dot_references_v1($1, $2, $3) result", [ids.project, ids.staff, extra]);
    await page.setViewportSize({ width: 1109, height: 901 });
    await page.reload();
    let detail = await openCalendarRecord(page, names.extra);
    await expect(detail.getByRole("complementary", { name: "진행 요약도" })).toBeVisible();
    const detailBody = detail.locator(":scope > .shared-duty-calendar-drawer-body");
    const editedStage = detail.locator('[data-workflow-step="run"]');
    await editedStage.getByRole("button", { name: "점 업무 추가" }).click();
    await editedStage.getByRole("button", { name: "원본 연결", exact: true }).click();
    let panel = page.getByRole("dialog", { name: "단계 연결", exact: true });
    await expect(panel).toBeVisible();
    const mapBox = await panel.boundingBox();
    const detailBox = await detailBody.boundingBox();
    expect(mapBox!.x + mapBox!.width).toBeLessThanOrEqual(detailBox!.x + 1);
    const dot = daily + "/stage:" + step + "/dot:served";
    const stage = extra + "/stage:run";
    const quick = panel.getByRole("region", { name: "점 업무 원본 연결" });
    await expect(quick.getByText("연결할 단계 · 진행", { exact: true })).toBeVisible();
    const search = quick.getByRole("searchbox", { name: "원본 검색" });
    await search.fill("해당없음");
    await expect(quick.getByText("조건에 맞는 점 업무가 없습니다.")).toBeVisible();
    await search.fill("수령");
    await quick.getByRole("button", { name: new RegExp(names.dot) }).press("Enter");
    await expect(quick.getByRole("button", { name: "이 단계에 원본 연결" })).toBeEnabled();
    await expect(quick).toContainText("새 할 일은 생기지 않고");
    await quick.getByRole("button", { name: "다른 원본 선택" }).click();
    await expect(search).toHaveValue("수령");
    await expect(search).toBeFocused();
    expect(writes).toBe(0);
    await panel.getByRole("button", { name: "캘린더 점 업무 연결", exact: true }).click();
    await expect(panel.locator(".calendar-link-target")).toContainText(names.extra+" › 진행");
    await expect(panel.getByRole("combobox", { name: "연결할 단계" })).toHaveCount(0);
    await panel.getByRole("button", { name: "취소", exact: true }).click();
    await panel.getByRole("button", { name: "전체 업무지도 보기" }).click();
    let chart = panel.getByRole("region", { name: "업무지도 조직도" });
    await expect(node(chart, stage)).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "캘린더 점 업무 연결", exact: true }).click();
    await expect(panel.locator(".calendar-link-target")).toContainText(names.extra+" › 진행");
    await expect(panel.getByRole("combobox", { name: "연결할 단계" })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: /인계/ })).toHaveCount(0);
    const date = panel.getByLabel("점 업무 날짜 · 반복 회차", { exact: true });
    await date.fill("2026-12-15");
    await panel.getByText("다음 작업 초안", { exact: true }).click();
    await panel.getByRole("button", { name: "해당 단계 보기", exact: true }).click();
    const leave = panel.getByRole("alertdialog", { name: "작성 중인 변경" });
    await leave.getByRole("button", { name: "계속 작성" }).click();
    await expect(date).toHaveValue("2026-12-15");
    await panel.press("Escape");
    await leave.getByRole("button", { name: "계속 작성" }).click();
    await expect(date).toHaveValue("2026-12-15");
    await panel.getByText("다음 작업 초안", { exact: true }).click();
    await panel.getByRole("button", { name: "취소", exact: true }).click();
    await chart.getByRole("button", { name: names.daily + " 하위 항목", exact: true }).click();
    const chooseTwo = chart.getByRole("button", { name: "두 항목 선택", exact: true });
    if (await chooseTwo.getAttribute("aria-pressed") === "true") await chooseTwo.click();
    await node(chart, dot).press("Enter");
    await node(chart, stage).click({ modifiers: ["Control"] });
    await expect(node(chart, dot)).toHaveAttribute("aria-pressed", "true");
    await expect(node(chart, stage)).toHaveAttribute("aria-pressed", "true");
    const connect = panel.getByRole("button", { name: "이 단계에 원본 연결", exact: true });
    await expect(connect).toBeEnabled();
    if (process.env.STAFF_WORKFLOW_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.STAFF_WORKFLOW_SCREENSHOTS, "relations-desktop.png") });
    }
    expect(writes).toBe(0);
    await connect.press("Enter");
    await expect.poll(async () => (await references()).items).toEqual([
      expect.objectContaining({ sourceCaseId: daily, sourceStepKey: step, sourceDotKey: "served", targetCaseId: extra, targetStepKey: "run" }),
    ]);
    await panel.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(editedStage.locator(".workflow-stage-toggle")).toBeFocused();
    await expect(detail.getByRole("button", { name: "업무 도구", exact: true })).toHaveAttribute("aria-expanded", "false");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    detail = await openCalendarRecord(page, names.extra);
    panel = await openCalendarRelations(page, detail);
    const width = await panel.evaluate(element => ({ content: element.scrollWidth, viewport: element.clientWidth }));
    expect(width.content).toBeLessThanOrEqual(width.viewport + 1);
    await panel.getByRole("button",{name:"업무지도에서 편집"}).click();
    chart = panel.getByRole("region", { name: "업무지도 조직도" });
    await chart.getByRole("button", { name: names.daily + " 하위 항목", exact: true }).click();
    await chart.getByRole("button", { name: "두 항목 선택", exact: true }).click();
    await node(chart, stage).click();
    await node(chart, dot).click();
    const remove = panel.getByRole("button", { name: "원본 연결 해제", exact: true });
    await expect(panel).toContainText("원본 점 업무와 제출 자료는 유지됩니다");
    await expect(remove).toBeEnabled();
    expect(writes).toBe(1);
    await remove.click();
    await expect.poll(async () => (await references()).items).toEqual([]);
    expect(writes).toBe(2);
    await panel.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(detail.getByRole("button", { name: "단계 연결", exact: true })).toBeFocused();
    expect((await db.query("select case_id, step_key, dot_key from portal_private.staff_workflow_files where id=$1", [file])).rows)
      .toEqual([{ case_id: daily, step_key: step, dot_key: "served" }]);
  } finally {
    await db.close();
  }
});
