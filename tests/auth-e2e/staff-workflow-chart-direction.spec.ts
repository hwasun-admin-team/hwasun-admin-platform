import { randomUUID } from "node:crypto";
import { expect, test, type Locator } from "@playwright/test";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

function position(card: Locator) {
  return card.evaluate(button => {
    const wrapper = button.closest<HTMLElement>(".work-map-position")!;
    return { x: wrapper.offsetLeft, y: wrapper.offsetTop };
  });
}

test("reads a workflow in both directions and retains its chart preference after reopening", async ({ page }) => {
  test.setTimeout(90_000);
  try {
    const { extra } = await seedMap();
    await call("portal_staff_workflow_command_v1", randomUUID(), {
      op: "editTimeline", action: "update", id: extra, expectedRevision: 1, stepKey: step,
      title: workflowProcedures.general.steps[0].title, estimatedMinutes: null,
      subtasks: [
        { key: "review", title: "증빙 검토", done: false, important: false },
        { key: "report", title: "결과 기록", done: false, important: false },
      ],
    });
    const map = await connect(page, "staff", workflowSqlService());
    await map.getByRole("searchbox", {name: "지도 검색"}).fill(names.extra);
    const tabs = {chart: map.getByRole("tab", {name: "조직도"}), board: map.getByRole("tab", {name:"화이트보드"})};
    await tabs.chart.click();
    const direction = map.getByRole("combobox", {name: "배치 방향"});
    const stageId = extra + "/stage:" + step;
    const band = node(map, extra), stage = node(map, stageId);
    const review = node(map, stageId + "/dot:review"), report = node(map, stageId + "/dot:report");
    await expect(direction).toHaveValue("horizontal");
    await expect(report).toBeAttached();
    const horizontal = await Promise.all([band, stage, review, report].map(position));
    expect(horizontal[0].x).toBeLessThan(horizontal[1].x);
    expect(horizontal[1].x).toBeLessThan(horizontal[2].x);
    expect(horizontal[2].x).toBe(horizontal[3].x);
    expect(horizontal[2].y).toBeLessThan(horizontal[3].y);

    await direction.selectOption("vertical");
    const vertical = await Promise.all([band, stage, review, report].map(position));
    expect(vertical[0].y).toBeLessThan(vertical[1].y);
    expect(vertical[1].y).toBeLessThan(vertical[2].y);
    expect(vertical[2].y).toBe(vertical[3].y);
    expect(vertical[2].x).toBeLessThan(vertical[3].x);
    await tabs.board.click();
    await expect(direction).toHaveCount(0);
    await tabs.chart.click();
    await expect(direction).toHaveValue("vertical");
    await page.reload();
    await expect(direction).toHaveValue("vertical");
    await expect(tabs.chart).toHaveAttribute("aria-selected", "true");
    await direction.selectOption("horizontal");
    await expect(direction).toHaveValue("horizontal");
  } finally {
    await db.close();
  }
});
