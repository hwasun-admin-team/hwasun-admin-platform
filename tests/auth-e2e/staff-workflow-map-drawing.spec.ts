import { expect, test, type Locator, type Page } from "@playwright/test";
import { db } from "../staff-workflow-db-fixture";
import { connect, focusPanel, node, seedMap } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test.use({hasTouch: true});

async function openPalette(map: Locator) {
  const toggle = map.getByRole("button", {name: "필기 도구", exact: true});
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
}

async function drawLine(page: Page, x: number, y: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  try { await page.mouse.move(x + 24, y + 12, {steps: 8}); }
  finally { await page.mouse.up(); }
}

test("draws personal teaching ink across cards and empty space, reloads it, and undoes an erasure", async ({page}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({width: 1109, height: 901});
  try {
    const {extra} = await seedMap();
    const map = await connect(page, "staff", workflowSqlService());
    await map.getByRole("tab", {name:"화이트보드", exact:true}).click();
    const card = node(map, extra);
    const layer = map.locator(".work-map-ink-layer");
    const strokes = layer.locator("g[data-stroke-id]");
    const writes: string[] = [];
    page.on("request", request => {
      if (/portal_staff_workflow_(?:command_v1|whiteboard_save_v[12]|map_move_v1)$/.test(request.url())) writes.push(request.url());
    });

    await openPalette(map);
    await map.getByRole("button", {name:"펜", exact:true}).click();
    await map.getByRole("button", {name:"파란색 펜", exact:true}).click();
    await card.evaluate(el => el.scrollIntoView({block:"center", inline:"center"}));
    const box = (await card.boundingBox())!;
    await drawLine(page, Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2));
    await expect(strokes).toHaveCount(1);
    const line = (await strokes.first().boundingBox())!;
    expect(line.width).toBeGreaterThan(20);
    expect(line.x - box.x).toBeCloseTo(box.width / 2, -1);

    const empty = await layer.evaluate(svg => {
      const frame = svg.closest(".work-map-scroll")!.getBoundingClientRect();
      const sheet = svg.getBoundingClientRect();
      for (let y = Math.max(frame.top, sheet.top, 0) + 20; y < Math.min(frame.bottom, sheet.bottom, innerHeight) - 24; y += 24) {
        for (let x = Math.max(frame.left, sheet.left, 0) + 20; x < Math.min(frame.right, sheet.right, innerWidth) - 38; x += 32) {
          const targets = document.elementsFromPoint(x, y);
          if (svg.contains(targets[0]) && !targets.some(el => el.closest(".work-map-position"))) return {x, y};
        }
      }
      throw new Error("No visible whiteboard space beside the cards");
    });
    const touch = await page.context().newCDPSession(page);
    for (const end of ["touchCancel", "touchEnd"] as const) {
      await touch.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [empty]});
      await touch.send("Input.dispatchTouchEvent", {type: "touchMove", touchPoints: [{x: empty.x + 24, y: empty.y + 12}]});
      await touch.send("Input.dispatchTouchEvent", {type: end, touchPoints: []});
      if (end === "touchCancel") await expect(strokes).toHaveCount(1);
    }
    await touch.detach();
    await expect(strokes).toHaveCount(2);
    await expect(focusPanel(map)).toHaveCount(0);

    await page.reload();
    await expect(strokes).toHaveCount(2);
    await openPalette(map);
    await map.getByRole("button", {name:"지우개", exact:true}).click();
    await card.evaluate(el => el.scrollIntoView({block:"center", inline:"center"}));
    const restored = (await strokes.first().boundingBox())!;
    const anchor = (await card.boundingBox())!;
    expect(restored.x - anchor.x).toBeCloseTo(line.x - box.x, 0);
    expect(restored.y - anchor.y).toBeCloseTo(line.y - box.y, 0);
    const firstId = await strokes.first().getAttribute("data-stroke-id");
    await page.mouse.click(restored.x + restored.width / 2, restored.y + restored.height / 2);
    await expect(strokes).toHaveCount(1);
    await expect(strokes.first()).not.toHaveAttribute("data-stroke-id", firstId!);
    await map.getByRole("button", {name:"실행 취소", exact:true}).click();
    await expect(strokes).toHaveCount(2);

    await map.getByRole("button", {name:"카드 선택", exact:true}).click();
    await card.click();
    await expect(focusPanel(map)).toBeVisible();
    await focusPanel(map).getByRole("button", {name:"선택 닫기"}).click();
    const search = map.getByRole("searchbox", {name:"지도 검색"});
    await search.fill("합성 빈 강의판 507");
    await expect(map.locator("button[data-node-id]")).toHaveCount(0);
    await expect(strokes).toHaveCount(0);
    await map.getByRole("button", {name:"전체보기", exact:true}).click();
    const full = page.getByRole("dialog", {name:"공유 업무 지도", exact:true});
    await openPalette(full);
    await full.getByRole("button", {name:"펜", exact:true}).click();
    const frame = full.locator(".work-map-scroll");
    const viewport = (await frame.boundingBox())!;
    expect(viewport.height).toBeGreaterThan(200);
    await drawLine(page, Math.round(viewport.x + viewport.width * .7), Math.round(viewport.y + viewport.height * .7));
    await expect(full.locator("g[data-stroke-id]")).toHaveCount(1);
    await full.getByRole("button", {name:"전체보기 종료", exact:true}).click();
    await search.fill("");
    await expect(strokes).toHaveCount(2);
    expect(writes).toEqual([]);

    // Returning from the top layer must not steal a new search selection.
    await search.fill("합성 빈 강의판 507");
    await expect(strokes).toHaveCount(1); // The stroke just drawn on this filtered board.
    await map.getByRole("button", { name: "전체보기", exact: true }).click();
    await expect(full.locator("g[data-stroke-id]")).toHaveCount(1);
    await full.evaluate(root => {
      const observer = new MutationObserver(() => {
        if (root.hasAttribute("data-full-view")) return;
        observer.disconnect();
        const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
        input.focus();
        input.select();
      });
      observer.observe(root, { attributes: true, attributeFilter: ["data-full-view"] });
    });
    await full.getByRole("button", { name: "전체보기 종료", exact: true }).click();
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await expect(search).toBeFocused();
    await page.keyboard.press("Backspace");
    await expect(search).toHaveValue("");
    await expect(strokes).toHaveCount(2);
    expect(writes).toEqual([]);
  } finally { await db.close(); }
});
