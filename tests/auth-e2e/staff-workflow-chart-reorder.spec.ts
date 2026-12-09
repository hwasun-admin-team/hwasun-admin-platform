import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const coord = (card: Locator, axis: "top" | "left" = "top") =>
  card.evaluate((el, field) => parseFloat(el.closest<HTMLElement>(".work-map-position")!.style[field]), axis);

async function dropOn(page: Page, source: Locator, target: Locator, valid: boolean) {
  const frame = source.locator("xpath=ancestor::*[contains(@class,'work-map-scroll')]");
  await frame.evaluate(view => view.scrollIntoView({block:"center"}));
  const center = async (card: Locator) => {
    const bounds = (await card.boundingBox())!;
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  };
  const from = await center(source), to = await center(target);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await expect(frame.locator(".work-map-chart-transfer")).toBeVisible();
    const slot = target.locator("..");
    if (valid) await expect(slot).toHaveAttribute("data-drop-target", "true");
    else await expect(slot).not.toHaveAttribute("data-drop-target", "true");
  } finally {
    await page.mouse.up();
  }
}

test("reorders chart siblings and their DOTs as a personal layout, preserving workflow and whiteboard positions", async ({page}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({width:1109,height:901});
  try {
    const { extra } = await seedMap();
    await call("portal_staff_workflow_command_v1", randomUUID(), {
      op:"editTimeline", action:"update", id:extra, expectedRevision:1, stepKey:step,
      title:workflowProcedures.general.steps[0].title, estimatedMinutes:null,
      subtasks:["one","two"].map(key => ({key, title:key, done:false, important:false})),
    });
    const map = await connect(page, "staff", workflowSqlService());
    await map.getByRole("tab", {name:"화이트보드", exact:true}).click();
    const writes: string[] = [];
    page.on("request", request => {
      if (/portal_staff_workflow_(?:command_v1|whiteboard_save_v[12]|map_move_v1)$/.test(request.url())) writes.push(request.url());
    });
    const prep = node(map, extra + "/stage:" + step), run = node(map, extra + "/stage:run");
    const dot1 = node(map, extra + "/stage:" + step + "/dot:one"), dot2 = node(map, extra + "/stage:" + step + "/dot:two");
    const search = map.getByRole("searchbox", {name:"지도 검색"});
    const reset = map.getByRole("button", {name:"내 배치 초기화"});
    await search.fill(names.extra);
    const originalBoard = await coord(prep);
    await map.getByRole("tab", {name:"조직도"}).click();
    await map.getByRole("button", {name:"전체 맞춤"}).click();
    const initial = await coord(prep);
    expect(initial).toBeLessThan(await coord(run));
    expect(await coord(dot1)).toBeLessThan(await coord(dot2));
    await dropOn(page, prep, dot2, false);
    expect(await coord(prep)).toBe(initial);
    await expect(reset).toHaveCount(0);

    const oldDot = await coord(dot1);
    await dropOn(page, prep, run, true);
    await expect.poll(() => coord(prep)).toBeGreaterThan(await coord(run));
    expect(await coord(dot1)).toBeGreaterThan(oldDot);
    await expect(reset).toBeVisible();
    await map.getByLabel("배치 방향").selectOption("vertical");
    await dot1.press("Alt+ArrowRight");
    await expect.poll(() => coord(dot1, "left")).toBeGreaterThan(await coord(dot2, "left"));
    await page.reload();
    await search.fill(names.extra);
    await expect(map.getByLabel("배치 방향")).toHaveValue("vertical");
    expect(await coord(prep, "left")).toBeGreaterThan(await coord(run, "left"));
    expect(await coord(dot1, "left")).toBeGreaterThan(await coord(dot2, "left"));

    await map.getByRole("tab", {name:"화이트보드"}).click();
    expect(await coord(prep)).toBe(originalBoard);
    await map.getByRole("tab", {name:"조직도"}).click();
    await reset.click();
    await expect(reset).toHaveCount(0);
    expect(await coord(prep, "left")).toBeLessThan(await coord(run, "left"));
    expect(await coord(dot1, "left")).toBeLessThan(await coord(dot2, "left"));
    const tray = map.locator("[data-map-register-drop]");
    const summary = tray.locator("summary").first();
    await prep.evaluate(el => el.scrollIntoView({ block: "center" }));
    const origin = (await prep.boundingBox())!;
    const sourceX = origin.x + origin.width / 2, sourceY = origin.y + origin.height / 2;
    await page.mouse.move(sourceX, sourceY);
    await page.mouse.down();
    try {
      await page.mouse.move(sourceX, sourceY - 8);
      await expect(map.locator(".work-map-chart-transfer")).toBeVisible();
      // Scroll during the active drag so the pinned header leaves the drop target visible.
      await summary.evaluate(el => el.scrollIntoView({ block: "center" }));
      const drop = (await summary.boundingBox())!;
      await page.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, { steps: 12 });
    } finally { await page.mouse.up(); }
    await expect(tray).toHaveAttribute("open", "");
    await expect(prep).toHaveAttribute("data-checked", "true");
    await expect(reset).toHaveCount(0);
    expect(writes).toEqual([]);
  } finally { await db.close(); }
});
