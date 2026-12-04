import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { db } from "../staff-workflow-db-fixture";
import { connect, names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("both maps group cards by calendar classifications and keep cross-category links on the whole map", async ({
  page,
}) => {
  test.setTimeout(90_000);
  try {
    const { expense, ledger, extra } = await seedMap();
    await db.query("update portal_private.staff_duty_tasks set board_source=$2 where id=$1", [
      expense,
      { taskId: "finance-default", itemId: null },
    ]);
    await db.query(
      "update portal_private.staff_duty_tasks set structure=jsonb_set(structure,'{section}',to_jsonb($2::text)),board_source=$3 where id=$1",
      [ledger, "직원 인사", { taskId: "personnel-default", itemId: null }],
    );
    const map = await connect(page, "staff", workflowSqlService());
    const section = map.getByRole("combobox", { name: "대분류", exact: true }),
      middle = map.getByRole("combobox", { name: "중분류", exact: true });
    const target = node(map, ledger + "/stage:" + step);
    for (const mode of ["화이트보드", "조직도"]) {
      await map.getByRole("tab", { name: mode, exact: true }).click();
      await expect(middle).toBeDisabled();
      const regions = map.locator(".work-map-category-area");
      await expect(regions).toHaveCount(2);
      expect(
        await regions.evaluateAll((nodes) => {
          const colors = nodes.map((n) => getComputedStyle(n).backgroundColor);
          const boxes = nodes.map((n) => n.getBoundingClientRect()).sort((a, b) => a.y - b.y);
          return new Set(colors).size === 2 && boxes[0].bottom <= boxes[1].top + 1;
        }),
      ).toBe(true);
      await expect(
        map.locator('[data-link-kind="recorded"][data-parent-id="duty:' + expense + "/stage:" + step + '"]'),
      ).toHaveCount(1);
      if (process.env.STAFF_WORKFLOW_SCREENSHOTS) {
        const viewport = map.locator(".work-map-scroll");
        if (mode === "조직도") await map.getByRole("button", { name: "전체 맞춤", exact: true }).click();
        else
          await viewport.evaluate((view) => {
            const second = view.querySelectorAll<HTMLElement>(".work-map-category-area")[1];
            view.scrollTop = second.offsetTop - view.clientHeight / 2;
            view.scrollLeft = 0;
          });
        await viewport.evaluate((view) => view.closest(".work-map-constellation")?.scrollIntoView({ block: "start" }));
        await page.screenshot({
          path: join(
            process.env.STAFF_WORKFLOW_SCREENSHOTS,
            mode === "조직도" ? "category-chart.png" : "category-board.png",
          ),
        });
      }
      await section.selectOption({ label: "예산·회계" });
      await expect(middle).toBeEnabled();
      await expect(middle.locator("option")).toContainText(["전체 중분류", names.expense, "중분류 미지정"]);
      await middle.selectOption({ label: names.expense });
      await expect(node(map, expense)).toBeVisible();
      await expect(node(map, extra)).toHaveCount(0);
      await expect(target).toHaveCount(0);
      await expect(regions).toHaveCount(1);
      await section.selectOption({ label: "직원 인사" });
      await expect(middle).toHaveValue("");
      await middle.selectOption({ label: names.ledger });
      await expect(target).toBeVisible();
      await expect(node(map, expense)).toHaveCount(0);
      await section.selectOption({ label: "전체 대분류" });
      await expect(node(map, expense)).toBeVisible();
    }
  } finally {
    await db.close();
  }
});
