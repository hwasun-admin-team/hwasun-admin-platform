import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import {
  call,
  connect,
  focusPanel,
  names,
  node,
  seedMap,
  step,
} from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

async function capture(page: Page, name: string) {
  if (process.env.STAFF_WORKFLOW_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.STAFF_WORKFLOW_SCREENSHOTS, name),
    });
}

async function dragBox(
  page: Page,
  map: Locator,
  first: Locator,
  last: Locator,
  cancel = false,
) {
  await first.scrollIntoViewIfNeeded();
  const target = await last.getAttribute("data-node-id");
  const { from, to } = await first.evaluate((button, id) => {
    const frame = button.closest<HTMLElement>(".work-map-scroll")!;
    const a = button.closest<HTMLElement>(".work-map-position")!;
    const other = frame.querySelector(
      'button[data-node-id="' + CSS.escape(id!) + '"]',
    )!;
    const b = other.closest<HTMLElement>(".work-map-position")!;
    frame.scrollIntoView({ block: "center" });
    const first = a.getBoundingClientRect(),
      last = b.getBoundingClientRect(),
      viewport = frame.getBoundingClientRect();
    if (
      frame.closest<HTMLElement>(".work-map-constellation")?.dataset.mode ===
      "board"
    ) {
      frame.scrollLeft +=
        (first.left + last.right - viewport.left - viewport.right) / 2;
      frame.scrollTop +=
        (first.top + last.bottom - viewport.top - viewport.bottom) / 2;
    }
    const start = a.getBoundingClientRect(),
      end = b.getBoundingClientRect();
    const y = start.top + start.height * 0.45;
    const left = Math.min(start.left, end.left),
      right = Math.max(start.right, end.right);
    for (const point of [
      { x: left - 5, y },
      { x: left + 5, y: start.top - 6 },
      { x: left - 5, y: start.top + 4 },
    ]) {
      const el = document.elementFromPoint(point.x, point.y);
      if (
        el &&
        frame.contains(el) &&
        !el.closest("button,form,input,[role=button]")
      ) {
        return { from: point, to: { x: right - 9, y: y + 2 } };
      }
    }
    throw new Error("No empty canvas point beside the target cards");
  }, target);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await expect(map.locator(".work-map-marquee")).toBeVisible();
    if (cancel) {
      await page.keyboard.press("Escape");
      await expect(map.locator(".work-map-marquee")).toBeHidden();
    }
  } finally {
    await page.mouse.up();
  }
}

test("drag-selects an ordered work set, saves it privately, and reloads it on the hierarchy chart", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  try {
    const { extra } = await seedMap(),
      map = await connect(page, "staff", workflowSqlService());
    const board = map.getByRole("tab", { name: "화이트보드", exact: true });
    const chart = map.getByRole("tab", { name: "조직도", exact: true });
    await expect(chart).toHaveAttribute("aria-selected", "true");
    await board.click();
    await expect(page).toHaveURL(/dutyMapView=board/);
    await map.getByRole("searchbox", { name: "지도 검색" }).fill(names.extra);
    const prep = node(map, extra + "/stage:" + step),
      run = node(map, extra + "/stage:run");
    await expect(run).toBeVisible();
    await dragBox(page, map, prep, run);
    await expect(prep).toHaveAttribute("data-checked", "true");
    await expect(run).toHaveAttribute("data-checked", "true");
    const actual = await map
      .locator("button[data-node-id][data-checked]")
      .evaluateAll((buttons) =>
        buttons.map((b) => b.getAttribute("data-node-id")).sort(),
      );
    expect(actual).toEqual(
      [
        await prep.getAttribute("data-node-id"),
        await run.getAttribute("data-node-id"),
      ].sort(),
    );
    await capture(page, "map-board-desktop.png");
    await map.locator(".work-map-presets > summary").click();
    const picker = map.getByRole("region", { name: "개인 업무 프리셋" });
    await picker
      .getByRole("button", { name: "선택한 업무로 새 프리셋" })
      .click();
    await picker.getByLabel("프리셋 이름").fill("정산 전 확인");
    await picker.getByRole("button", { name: "프리셋 저장" }).click();
    await expect(
      picker.getByLabel("프리셋 선택").locator("option"),
    ).toContainText(["프리셋 선택", "정산 전 확인"]);
    await page.reload();
    await board.focus();
    await expect(board).toHaveAttribute("aria-selected", "true");
    await board.press("ArrowLeft");
    await expect(chart).toHaveAttribute("aria-selected", "true");
    await expect(chart).toBeFocused();
    await expect(page).toHaveURL(/dutyMapView=chart/);
    await map.locator(".work-map-presets > summary").click();
    await picker
      .getByLabel("프리셋 선택")
      .selectOption({ label: "정산 전 확인" });
    await picker.getByRole("button", { name: "프리셋 불러오기" }).click();
    await expect(prep).toHaveAttribute("data-checked", "true");
    await expect(run).toHaveAttribute("data-checked", "true");
    await map.getByRole("button", { name: "선택 맞춤" }).click();
    await capture(page, "chart-desktop-preset.png");
  } finally {
    await db.close();
  }
});

async function worldAt(frame: Locator, point: { x: number; y: number }) {
  return frame.evaluate((view, p) => {
    const sheet = view.querySelector<HTMLElement>(".work-map-sheet")!,
      matrix = new DOMMatrix(getComputedStyle(sheet).transform);
    const rect = sheet.getBoundingClientRect();
    return {
      x: (p.x - rect.left) / matrix.a,
      y: (p.y - rect.top) / matrix.a,
      zoom: matrix.a,
    };
  }, point);
}

test("zooms around the wheel pointer, fits the hierarchy chart, selects cards by dragging and persistently traces stages and DOTs", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  try {
    const { extra, daily, expense } = await seedMap(),
      map = await connect(page, "staff", workflowSqlService());
    const writes: string[] = [];
    page.on("request", request => { if (request.url().endsWith("/portal_staff_workflow_whiteboard_save_v2")) writes.push(request.url()); });
    await map.getByRole("tab", { name: "조직도" }).click();
    const frame = map.locator('[data-mode="chart"] .work-map-scroll');
    await frame.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    const box = (await frame.boundingBox())!,
      focal = { x: Math.round(box.x + box.width * 0.41), y: Math.round(box.y + box.height * 0.56) };
    await map.getByRole("button", { name: "전체 맞춤" }).click();
    const before = await worldAt(frame, focal);
    await page.mouse.move(focal.x, focal.y);
    await page.mouse.wheel(0, -180);
    await expect
      .poll(async () => (await worldAt(frame, focal)).zoom)
      .toBeGreaterThan(before.zoom * 1.1);
    const after = await worldAt(frame, focal);
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
    await map.getByRole("button", { name: "전체 맞춤" }).click();
    await expect
      .poll(async () => (await worldAt(frame, focal)).zoom)
      .toBeCloseTo(before.zoom, 2);
    await frame.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    await capture(page, "chart-desktop.png");
    const item = node(map, extra);
    await expect(map.getByRole("button", { name: "영역 선택", exact: true })).toHaveCount(0);
    for (const button of ["middle", "right"] as const) {
      const rect = (await item.boundingBox())!;
      const from = {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
      const start = await worldAt(frame, from);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down({button});
      try {
        await page.mouse.move(from.x + 24, from.y + 12, {steps: 4});
        await expect(frame).toHaveAttribute("data-panning", "");
        await expect(map.locator(".work-map-marquee")).toBeHidden();
      } finally {
        await page.mouse.up({button});
      }
      const moved = await worldAt(frame, {x: from.x + 24, y: from.y + 12});
      expect(moved.x).toBeCloseTo(start.x, 0);
      expect(moved.y).toBeCloseTo(start.y, 0);
      expect(moved.zoom).toBe(start.zoom);
      await expect(item).not.toHaveAttribute("data-checked", "true");
      await expect(focusPanel(map)).toHaveCount(0);
    }
    await dragBox(page, map, item, item, true);
    await expect(item).not.toHaveAttribute("data-checked", "true");
    await dragBox(page, map, item, item);
    await expect(item).toHaveAttribute("data-checked", "true");
    await map
      .getByRole("button", { name: "여러 개 선택", exact: true })
      .click();
    const dailyDot = node(map, daily + "/stage:" + step + "/dot:served");
    await dailyDot.focus();
    await dailyDot.press("Enter");
    await expect(dailyDot).toHaveAttribute("data-relation", "self");
    const dailyStage = node(map, daily + "/stage:" + step);
    await expect(dailyStage).toHaveAttribute("data-relation", "upstream");
    await expect(dailyDot).not.toHaveAttribute("data-impact", /.+/);
    await expect(dailyStage).toHaveAttribute("data-relation", "upstream");
    const link = map.locator(
      'path.work-map-line[data-child-id="duty:' +
        daily +
        "/stage:" +
        step +
        '/dot:served"]',
    );
    await expect(link).toHaveAttribute("data-relation", "upstream");
    await expect(link).toHaveAttribute("d", /^M/);
    await expect(link).not.toHaveAttribute("d", /[CQ]/);
    await expect(node(map,expense).locator('.work-map-mark[data-kind="expense"]')).toBeVisible();
    await expect(node(map,expense + "/stage:" + step).locator('.work-map-mark[data-kind="stage"]')).toBeVisible();
    await expect(dailyDot.locator('.work-map-mark[data-kind="dot"]')).toBeVisible();
    await expect(focusPanel(map)).toBeVisible();
    await focusPanel(map)
      .getByRole("button", { name: "선택 닫기" })
      .press("Escape");
    await expect(focusPanel(map)).toHaveCount(0);
    const band = node(map, expense);
    const getPosition = () => band.evaluate(card => card.closest<HTMLElement>(".work-map-position")!.style.left);
    const beforeNudge = await getPosition();
    await band.press("Alt+ArrowRight");
    expect(await getPosition()).toBe(beforeNudge);
    expect(writes).toEqual([]);
    await band.focus();
    await band.press("Enter");
    await expect(band).toHaveAttribute("data-relation", "self");
    await expect(node(map, expense + "/stage:" + step)).toHaveAttribute(
      "data-relation",
      "downstream",
    );
  } finally {
    await db.close();
  }
});

test("double-click renames each editable work kind and the mobile inspector edits a band title in place", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  const device = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const { extra } = await seedMap(),
      service = workflowSqlService();
    await call("portal_staff_workflow_command_v1", randomUUID(), {
      op: "editTimeline",
      action: "update",
      id: extra,
      expectedRevision: 1,
      stepKey: step,
      title: workflowProcedures.general.steps[0].title,
      estimatedMinutes: null,
      subtasks: [
        {
          key: "checked",
          title: "대장 원본 확인",
          done: false,
          important: true,
          evidenceHint: "서명부",
        },
      ],
    });
    const map = await connect(page, "staff", service);
    await map.getByRole("tab", {name:"화이트보드", exact:true}).click();
    const renames = [
      [extra, "월말 집행 자료"],
      [extra + "/stage:" + step, "자료 모으기"],
      [extra + "/stage:" + step + "/dot:checked", "서명부 당사자 확인"],
    ];
    for (const [id, title] of renames) {
      const card = node(map, id);
      await card.dblclick();
      const input = map.getByRole("textbox", { name: "새 업무 이름" });
      await expect(input).toBeFocused();
      await input.fill(title);
      await input.press("Enter");
      await expect(card).toHaveAttribute("data-title", title);
    }
    await page.reload();
    for (const [id, title] of renames)
      await expect(node(map, id)).toHaveAttribute("data-title", title);
    const desktopBand = node(map, extra);
    await desktopBand.focus();
    await desktopBand.press("F2");
    const desktopInput = map.getByRole("textbox", { name: "새 업무 이름" });
    await desktopInput.fill("저장 전 취소");
    await desktopInput.press("Escape");
    await expect(desktopBand).toHaveAttribute("data-title", renames[0][1]);

    const mobile = await device.newPage(),
      mobileMap = await connect(mobile, "staff", service);
    await mobileMap.getByRole("tab", { name: "조직도" }).tap();
    await mobileMap.getByRole("navigation", {name:"띠 업무 바로가기"})
      .getByRole("button", {name:renames[0][1] + " 위치로 이동", exact:true}).tap();
    const frame = mobileMap.locator('[data-mode="chart"] .work-map-scroll');
    await frame.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    await capture(mobile, "chart-mobile.png");
    const band = node(mobileMap, extra);
    await band.tap();
    const inspector = focusPanel(mobileMap);
    await expect(inspector).toBeVisible();
    const mobileInput = inspector.getByLabel("업무 이름", {exact:true});
    await expect(mobileInput).toHaveValue(renames[0][1]);
    expect(
      await mobile.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await mobileInput.fill("월말 증빙 모음");
    await inspector.getByRole("button", { name: "변경 저장" }).tap();
    await expect(band).toHaveAttribute("data-title", "월말 증빙 모음");
  } finally {
    await device.close();
    await db.close();
  }
});
