import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, createCase, focusPanel, names, node, seedMap, seedOriginal, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

async function connectBoard(...args: Parameters<typeof connect>) {
  const map = await connect(...args);
  await map.getByRole("tab", { name:"화이트보드", exact:true }).click();
  return map;
}

const stageNode = (map: Locator, workId: string, key: string) => node(map, workId + "/stage:" + key);

async function coordinates(card: Locator) {
  return card.evaluate(button => {
    const box = button.closest<HTMLElement>(".work-map-position")!;
    return { x: box.offsetLeft, y: box.offsetTop };
  });
}

async function collidingPairs(card: Locator) {
  return card.evaluate(button => {
    const boxes = Array.from(button.closest(".work-map-sheet")!.querySelectorAll(".work-map-position"), box => box.getBoundingClientRect());
    return boxes.reduce((count, a, i) => count + boxes.slice(i + 1).filter(b =>
      Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 &&
      Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1).length, 0);
  });
}

async function dragOntoSibling(page: Page, source: Locator, destination: Locator, touch: boolean) {
  const targetId = (await destination.getAttribute("data-node-id"))!;
  await source.scrollIntoViewIfNeeded();
  const [from, to] = await source.evaluate((button, targetId) => {
    const sheet = button.closest<HTMLElement>(".work-map-sheet")!;
    const frame = sheet.closest<HTMLElement>(".work-map-scroll")!;
    const target = sheet.querySelector<HTMLButtonElement>('button[data-node-id="' + CSS.escape(targetId) + '"]')!;
    const middleX = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return rect.left + rect.width / 2;
    };
    frame.scrollLeft += (middleX(button) + middleX(target)) / 2 - middleX(frame);
    return [button, target].map(element => {
      const rect = element.getBoundingClientRect();
      // Aim beyond the center of the occupied slot so the closest open
      // position is on its far side, even in an already compact arrangement.
      const center = rect.left + rect.width / 2;
      const x = element === target ? Math.min(center + 26, frame.getBoundingClientRect().right - 4) : center;
      const y = rect.top + rect.height / 2;
      if (!element.contains(document.elementFromPoint(x, y))) throw new Error("Drag endpoint is outside the visible work map");
      return { x, y };
    });
  }, targetId);
  if (touch) {
    const device = await page.context().newCDPSession(page);
    try {
      await device.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
      for (let i = 1; i <= 8; i++) {
        await device.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{
          x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8,
        }] });
      }
      await device.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await device.detach();
    }
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  }
}

async function capture(page: Page, filename: string) {
  if (process.env.STAFF_WORKFLOW_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.STAFF_WORKFLOW_SCREENSHOTS, filename) });
  }
}

test("a worker can rearrange crowded stages by mouse or touch, reload the layout and restore their hierarchy", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const data = await seedMap();
    const service = workflowSqlService();
    for (const [screen, touch] of [[page, false], [await mobile.newPage(), true]] as const) {
      const map = await connectBoard(screen, "staff", service);
      await map.getByLabel("업무 범위").selectOption({ label: "지출 최종업무" });
      const goal = node(map, data.expense);
      const source = stageNode(map, data.expense, step);
      const sibling = stageNode(map, data.expense, "run");
      const arrange = map.getByRole("button", {name:"정렬",exact:true});
      await expect(arrange).toBeDisabled();
      const original = await coordinates(source);
      const writes = screen.waitForResponse(response => response.url().endsWith("/portal_staff_workflow_whiteboard_save_v2"));
      const layoutReads: string[] = [];
      const watchRead = (request: Request) => {
        if (/\/portal_staff_workflow_(?:map_positions_v1|whiteboard_v1|map_v2)$/.test(request.url())) layoutReads.push(request.url());
      };
      screen.on("request", watchRead);
      await dragOntoSibling(screen, source, sibling, touch);
      const save = await writes;
      const patch = save.request().postDataJSON().p_patch.positions;
      expect(patch).toHaveLength(1);
      expect(patch[0].nodeId).toBe("duty:" + data.expense + "/stage:" + step);
      expect(await save.json()).not.toHaveProperty("positions");
      await expect.poll(() => coordinates(source)).not.toEqual(original);
      await expect(map.locator(".portal-status-toast").filter({ hasText: "카드 위치를 저장했습니다." })).toBeVisible();
      await expect(arrange).toBeDisabled();
      screen.off("request", watchRead);
      expect(layoutReads).toEqual([]);
      const moved = await coordinates(source);
      await expect.poll(() => collidingPairs(source)).toBe(0);
      await screen.reload();
      await expect.poll(() => coordinates(source)).toEqual(moved);
      await expect.poll(() => collidingPairs(source)).toBe(0);
      await goal.click();
      const constellation = map.getByLabel("업무 묶음 이름", { exact: true });
      if (touch) {
        await expect(constellation).toHaveValue("월별 지출 준비");
        await map.getByRole("combobox", { name: "업무 묶음", exact: true }).selectOption({ label: "월별 지출 준비" });
        await expect(node(map, data.extra)).toHaveCount(0);
      } else {
        await constellation.fill("월별 지출 준비");
        await map.getByRole("button", { name: "이름 저장", exact: true }).click();
        await expect(map.getByRole("combobox", { name: "업무 묶음", exact: true }).locator("option")).toContainText(["전체 지도", "월별 지출 준비"]);
      }
      await goal.click();
      await expect(arrange).toBeEnabled();
      await arrange.click();
      await expect(map.locator(".portal-status-toast").filter({ hasText: "선택한 띠 업무를 중심으로 정렬했습니다" })).toBeVisible();
      const compact = await coordinates(source);
      await expect.poll(() => collidingPairs(source)).toBe(0);
      await arrange.click();
      await expect(map.locator(".portal-status-toast").filter({ hasText: "이미 정렬된 상태입니다." })).toBeVisible();
      expect(await coordinates(source)).toEqual(compact);
      expect((await coordinates(goal)).y).toBeLessThan((await coordinates(source)).y);
      await map.getByRole("button", { name: "여러 개 선택", exact: true }).click();
      await source.click();
      await sibling.click();
      await expect(source).toHaveAttribute("aria-pressed", "true");
      await expect(sibling).toHaveAttribute("aria-pressed", "true");
      await map.getByRole("button", { name: "여러 개 선택", exact: true }).click();
      await source.click();
      await expect(source).toHaveAttribute("data-impact", "self");
      await expect(goal).toHaveAttribute("data-impact", "upstream");
      await expect(node(map, data.ledger)).toHaveAttribute("data-impact", "downstream");
      await expect(sibling).not.toHaveAttribute("data-impact", /.+/);
      await goal.scrollIntoViewIfNeeded();
      await capture(screen, touch ? "whiteboard-mobile.png" : "whiteboard-desktop.png");
      expect(await screen.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
  } finally {
    await mobile.close();
    await db.close();
  }
});

test("a worker authors a band, a stage and a DOT, then schedules selected map work across four calendar periods", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  try {
    await seedMap();
    const service = workflowSqlService();
    const map = await connectBoard(page, "staff", service);
    const bandTitle = "자료 제출 일정", stageTitle = "자료 정리", dotTitle = "신청서 확인";
    await map.getByRole("button", { name: "띠 업무 추가", exact: true }).click();
    await map.getByLabel("띠 업무 이름", { exact: true }).fill(bandTitle);
    await map.getByRole("button", { name: "띠 업무 저장", exact: true }).click();
    const band = map.locator('button[data-title="' + bandTitle + '"]');
    await band.click();
    await map.getByRole("button", { name: "진행 단계 추가", exact: true }).click();
    await map.getByLabel("단계 제목", { exact: true }).fill(stageTitle);
    await map.getByRole("button", { name: "단계 저장", exact: true }).click();
    const newStage = map.locator('button[data-node-kind="stage"][data-title="' + stageTitle + '"]');
    await newStage.click();
    await map.getByRole("button", { name: "단계에 점 업무 추가", exact: true }).click();
    await map.getByLabel("점 업무명", { exact: true }).fill(dotTitle);
    await map.getByRole("button", { name: "점 업무 저장", exact: true }).click();
    const dot = map.locator('button[data-node-kind="dot"][data-title="' + dotTitle + '"]');
    await expect(dot).toHaveCount(1);
    await page.reload();
    const source = (await dot.getAttribute("data-node-id"))!;
    const stageSource = (await newStage.getAttribute("data-node-id"))!;
    const originalDot = map.locator('button[data-node-id="' + source + '"]');
    const originalStage = map.locator('button[data-node-id="' + stageSource + '"]');
    // A pointer drop into the registration tray uses the same selection as the keyboard controls.
    await originalDot.scrollIntoViewIfNeeded();
    const tray = map.locator("[data-map-register-drop] > summary");
    const origin = (await originalDot.boundingBox())!;
    await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2 - 8);
      // A narrow canvas with the inspector open can put the tray a full screen away.
      await tray.evaluate(element => element.scrollIntoView({ block: "center" }));
      const drop = (await tray.boundingBox())!;
      await page.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, { steps: 12 });
    } finally { await page.mouse.up(); }
    await expect(map.locator("[data-map-register-drop]")).toHaveAttribute("open", "");
    const registration = map.getByRole("form", { name: "캘린더 등록 기간", exact: true });
    const anchor = "2028-02-09"; // Includes the leap-day boundary.
    const periods = [
      ["오늘", "today", anchor, anchor],
      ["이번 주", "week", "2028-02-07", "2028-02-13"],
      ["이번 달", "month", "2028-02-01", "2028-02-29"],
      ["올해", "year", "2028-01-01", "2028-12-31"],
    ];
    for (const [label, period, startOn, dueOn] of periods) {
      if (period === "year") {
        await originalStage.click({ modifiers: ["Control"] });
        await expect(registration.getByRole("list", { name: "등록할 항목" }).getByRole("listitem")).toHaveCount(2);
      }
      await registration.getByRole("button", { name: label, exact: true }).click();
      await registration.getByLabel("기준일", { exact: true }).fill(anchor);
      const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith("/portal_staff_workflow_map_register_v1")),
        registration.getByRole("button", { name: "캘린더에 등록", exact: true }).click()]);
      const receipt = await response.json() as { created: { nodeId: string; dutyId: string }[]; startOn: string; dueOn: string };
      const registeredSource = period === "year" ? stageSource : source;
      expect(receipt).toMatchObject({ startOn, dueOn, created: [{ nodeId: registeredSource }],
        covered: period === "year" ? [{ nodeId: source, byNodeId: stageSource }] : [] });
      const list = await service.run<{ tasks: {
        id: string; title: string; calendar: { startOn: string }; dueOn: string; registrationSource?: { nodeId: string; period: string; anchorOn: string };
      }[] }>(ids.staff, "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [ids.project, ids.staff]);
      expect(list.tasks.find(task => task.id === receipt.created[0].dutyId)).toMatchObject({
        title: period === "year" ? stageTitle : dotTitle, calendar: { startOn }, dueOn, registrationSource: { nodeId: registeredSource, period, anchorOn: anchor },
      });
    }
  } finally {
    await db.close();
  }
});

test("a completed band's chosen original appears on its related band only for accounts with access to the source", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const data = await seedMap();
    const source = data.extra;
    await seedOriginal(source, names.file);
    await seedOriginal(source, "첨부하지 않은 확인서.txt");
    await call("portal_staff_duty_command_v1", randomUUID(), { op: "complete", id: source });
    await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='증빙 정리' where id=$1", [source]);
    const target = await createCase("팀 보관 확인", false, "team");
    const service = workflowSqlService();
    const map = await connectBoard(page, "staff", service);
    await node(map, source).click();
    await focusPanel(map).getByRole("button", { name: "이 카드에서 연결", exact: true }).click();
    await node(map, target).click();
    const pair = map.getByRole("form", { name: "띠 업무 연결", exact: true });
    await expect(pair.getByLabel("출발 띠 업무")).toHaveValue(source);
    await expect(pair.getByLabel("대상 띠 업무")).toHaveValue(target);
    await expect(pair.getByRole("radio", { name: "관련 업무", exact: true })).toBeChecked();
    await pair.getByRole("checkbox", { name: names.file, exact: true }).check();
    await expect(pair.getByRole("checkbox", { name: "첨부하지 않은 확인서.txt" })).not.toBeChecked();
    const [saved] = await Promise.all([page.waitForResponse(r => r.url().endsWith("/portal_staff_workflow_map_related_v1")),
      pair.getByRole("button", { name: "연결 저장", exact: true }).click()]);
    expect(await saved.json()).toMatchObject({ id: expect.any(String) });
    await page.reload();
    await node(map, target).click();
    const selected = focusPanel(map);
    await selected.locator("summary").filter({ hasText: "제출 자료 보기" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"),
      selected.getByRole("button", { name: names.file + " 원본 받기" }).click()]);
    expect(download.suggestedFilename()).toBe(names.file);
    expect(await readFile((await download.path())!, "utf8")).toBe("123");
    await expect(selected).not.toContainText("첨부하지 않은 확인서.txt");
    const colleague = await other.newPage();
    const otherMap = await connectBoard(colleague, "applicant", service);
    await node(otherMap, target).click();
    await expect(node(otherMap, source)).toHaveCount(0);
    await expect(focusPanel(otherMap)).not.toContainText(names.file);
    const visibleFiles = await service.run<{ total: number; items: unknown[] }>(ids.applicant,
      "select public.portal_staff_workflow_map_evidence_v1($1,$2,$3,0) result", [ids.project, ids.applicant, target]);
    expect(visibleFiles).toMatchObject({ total: 0, items: [] });
  } finally {
    await other.close();
    await db.close();
  }
});

test("retrying a contextual band connection keeps a single saved band", async ({ page }) => {
  test.setTimeout(90_000);
  try {
    const data = await seedMap();
    const service = workflowSqlService();
    const map = await connectBoard(page, "staff", service);
    const title = "분기별 증빙 대조";
    await stageNode(map, data.expense, step).click();
    await map.getByRole("button", { name: "이 단계에 하위 띠 업무 추가", exact: true }).click();
    await map.getByLabel("하위 띠 업무 이름", { exact: true }).fill(title);
    await page.route("**/rest/v1/rpc/portal_staff_workflow_flow_command_v1", route =>
      route.fulfill({ status: 409, json: { code: "40001", message: "staff_workflow_revision_conflict" } }), { times: 1 });
    await map.getByRole("button", { name: "하위 띠 업무 저장", exact: true }).click();
    await expect(map.getByRole("alert").filter({ hasText: "띠 업무는 저장되었습니다" })).toBeVisible();
    await expect(map.getByLabel("하위 띠 업무 이름", { exact: true })).toBeDisabled();
    await map.getByRole("button", { name: "단계 연결 다시 시도", exact: true }).click();
    await expect(map.locator(".portal-status-toast").filter({ hasText: "단계에 하위 띠 업무를 연결했습니다" })).toBeVisible();
    const persisted = await service.run<{cases: {id: string; title: string}[]; links: {caseId: string; stepKey: string; dutyId: string; wholeCase: boolean}[]}>(
      ids.staff, "select public.portal_staff_workflow_map_v1($1,$2) result", [ids.project, ids.staff]);
    const bands = persisted.cases.filter(row => row.title === title);
    expect(bands).toHaveLength(1);
    expect(persisted.links.filter(link => link.dutyId === bands[0].id)).toMatchObject([{caseId: data.expense, stepKey: step, wholeCase: true}]);
  } finally {
    await db.close();
  }
});

test("selecting the parent band and stage from the whiteboard saves the work hierarchy", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  try {
    const { extra: source } = await seedMap();
    const target = await createCase("분기 정산 취합");
    const map = await connectBoard(page, "staff", workflowSqlService());
    await node(map, source).click();
    await focusPanel(map).getByRole("button", { name: "이 카드에서 연결" }).click();
    const pair = map.getByRole("form", { name: "띠 업무 연결" });
    await pair.getByRole("combobox", { name: "대상 띠 업무" }).selectOption(target);
    await pair.getByRole("radio", { name: "상위·하위 띠 업무" }).check();
    await pair.getByRole("combobox", { name: "연결할 단계" }).selectOption(step);
    const receipt = page.waitForResponse(response => response.url().endsWith("/portal_staff_workflow_flow_command_v1"));
    await pair.getByRole("button", { name: "연결 저장" }).click();
    expect((await receipt).ok()).toBe(true);
    await page.reload();
    const snapshot = await call<{links:{dutyId:string;caseId:string;wholeCase:boolean;stepKey:string}[];relatedBands:unknown[]}>("portal_staff_workflow_map_v1");
    expect(snapshot.links).toContainEqual(expect.objectContaining({ dutyId:source, caseId:target, stepKey:step, wholeCase:true }));
    expect(snapshot.relatedBands).toHaveLength(0);
  } finally {
    await db.close();
  }
});
