import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { expect, test, type Locator } from "@playwright/test";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, createCase, day, focusPanel, names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

async function inFrame(card: Locator) {
  return card.evaluate(el => {
    const box = el.getBoundingClientRect();
    const frame = el.closest(".work-map-scroll")!.getBoundingClientRect();
    return box.left >= frame.left - 1 && box.right <= frame.right + 1 && box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
  });
}

test("the map distinguishes direct links, all descendants, dated executions and visible originals", async ({page}) => {
  test.setTimeout(90_000);
  try {
    const { extra, ledger, daily } = await seedMap();
    await call("portal_staff_workflow_command_v1", randomUUID(), {op:"editTimeline", action:"update", id:extra,
      expectedRevision:1, stepKey:step, estimatedMinutes:null, title:workflowProcedures.general.steps[0].title,
      subtasks:[{key:"review", title:names.dot, important:true, done:false}]});
    const map = await connect(page, "staff", workflowSqlService());
    const panel = focusPanel(map), summary = panel.locator(".work-map-links");
    const direct = summary.locator("summary");
    await node(map, extra).press("Enter");
    await expect(direct).toHaveText("직접 연결 3건");
    await expect(summary).toContainText("하위 카드 전체 4개");
    await expect(summary).toContainText("증빙 원본 0건");
    await expect(map.locator(".work-map-impact-status")).toContainText(/직접 연결 3건.*하위 카드 전체 4개/);
    const stage = node(map, extra + "/stage:" + step);
    await direct.press("Enter");
    await summary.getByRole("button", {name:/하위.*준비/}).press("Enter");
    await expect(stage).toHaveAttribute("aria-pressed", "true");
    const dots = map.locator('[data-node-kind="dot"][data-title="' + names.dot + '"]');
    await expect(dots).toHaveCount(2);
    expect(new Set(await dots.evaluateAll(rows => rows.map(row => row.getAttribute("aria-label")))).size).toBe(2);
    await direct.press("Enter");
    await summary.getByRole("button", {name:/하위.*같은 이름.*신청자/}).press("Enter");
    await expect(node(map, extra + "/stage:" + step + "/dot:review")).toHaveAttribute("aria-pressed","true");
    await direct.press("Enter");
    await summary.getByRole("button", {name:/상위.*준비/}).press("Enter");
    await expect(stage).toHaveAttribute("aria-pressed", "true");
    await node(map, ledger + "/stage:" + step).press("Enter");
    await expect(summary).toContainText("하위 카드 전체 1개 (날짜별 실행 1개 포함)");
    await direct.press("Enter");
    await summary.getByRole("button", {name:/하위.*날짜별 업무/}).press("Enter");
    await expect(node(map, daily + "/date:" + day)).toHaveAttribute("aria-pressed","true");
    await expect(summary).toContainText("연결된 증빙 원본 1건");
    await direct.press("Enter");
    await summary.getByRole("button", {name:/상위.*월별 급간식 관리대장/}).press("Enter");
    await expect(node(map, ledger + "/stage:" + step)).toHaveAttribute("aria-pressed", "true");
  } finally { await db.close(); }
});

test("both map indexes reach bands omitted by pagination and disambiguate equal titles", async ({page}) => {
  test.setTimeout(90_000);
  try {
    await seedMap();
    const ids: string[] = [];
    const title = "회의 자료 준비 및 예산 계획 운영 관리 보고서 제출";
    for (let i = 0; i < 8; i++) ids.push(await createCase(title));
    const map = await connect(page, "staff", workflowSqlService());
    await map.getByRole("tab", {name:"화이트보드", exact:true}).click();
    const index = map.getByRole("navigation", {name:"띠 업무 바로가기"});
    const buttons = index.getByRole("button", {name:/회의 자료 준비/});
    await expect(buttons).toHaveCount(8);
    const labels = await buttons.evaluateAll(elements => elements.map(el => el.getAttribute("aria-label")));
    expect(new Set(labels).size).toBe(8);
    await expect(buttons.first()).toHaveText(title);
    await expect.poll(() => index.evaluate(nav =>
      nav.querySelector("ul")!.clientWidth >= nav.clientWidth * .9)).toBe(true);
    const sizes = await index.getByRole("button").evaluateAll(elements =>
      elements.map(el => ({width:el.clientWidth, height:el.clientHeight})));
    expect(Math.max(...sizes.map(size => size.width)) - Math.min(...sizes.map(size => size.width))).toBeLessThanOrEqual(1);
    expect(new Set(sizes.map(size => size.height)).size).toBe(1);
    await expect.poll(() => buttons.first().evaluate(el =>
      el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis")).toBe(true);
    await buttons.first().hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toContainText(title);
    await expect(tip).toContainText("예산·회계");
    await expect(tip).toContainText(day);
    await expect(tip.locator("dd").nth(1)).not.toBeEmpty();
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await buttons.nth(1).focus();
    await expect(tip).toContainText(title);
    const missing = [];
    for (const id of ids) if (!await node(map,id).count()) missing.push(id);
    expect(missing.length).toBeGreaterThan(0);
    const target = missing[0], card = node(map,target);
    for (const mode of ["화이트보드", "조직도"]) {
      await map.getByRole("tab", {name:mode, exact:true}).click();
      await index.locator('[data-band-id="duty:' + target + '"]').click();
      await expect(card).toBeFocused();
      await expect(card.locator('.work-map-mark[data-kind="band"]')).toBeVisible();
      await expect(tip).toHaveCount(0);
      await expect.poll(() => inFrame(card)).toBe(true);
      await expect(focusPanel(map)).toHaveCount(0);
    }
    await map.getByRole("searchbox", {name:"지도 검색"}).fill(names.extra);
    await expect(buttons).toHaveCount(0);
    await expect(index.getByRole("button")).toHaveCount(1);
  } finally { await db.close(); }
});

test("inspector saves the stage plan and DOT evidence hint in place while preserving other fields", async ({page}) => {
  test.setTimeout(90_000);
  try {
    const { extra } = await seedMap();
    for (const migration of ["20261204025721_staff_workflow_map_defaults", "20261207030500_staff_workflow_dot_settings"]) {
      await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    }
    const initial = workflowProcedures.general.steps[0];
    await call("portal_staff_workflow_command_v1", randomUUID(), { op:"editTimeline", action:"update", id:extra,
      expectedRevision:1, stepKey:step, title:initial.title, estimatedMinutes:20,
      subtasks:[{key:"verify", title:"확인", done:true, important:false, evidenceHint:"서명부"}] });
    const map = await connect(page, "staff", workflowSqlService()), inspector = focusPanel(map);
    const stage = node(map, extra + "/stage:" + step), dot = node(map, extra + "/stage:" + step + "/dot:verify");
    await stage.press("Enter");
    await inspector.getByLabel("업무 이름", {exact:true}).fill("취소할 단계 이름");
    await inspector.getByLabel("업무 이름", {exact:true}).press("Escape");
    await expect(inspector.getByLabel("업무 이름", {exact:true})).toHaveValue(initial.title);
    await inspector.getByLabel("업무 이름", {exact:true}).fill("서류 준비");
    await inspector.getByLabel("필수 여부").selectOption("optional");
    await inspector.getByLabel("소요 시간(분)").fill("35");
    await inspector.getByRole("button", {name:"변경 저장"}).click();
    await expect(stage).toHaveAttribute("data-title","서류 준비");
    await dot.press("Enter");
    await inspector.getByLabel("필요한 증빙").fill("서명한 지급 명세서");
    await inspector.getByLabel("중요 점 업무").check();
    await inspector.getByLabel("점 업무 구분").selectOption("repeat");
    await inspector.getByLabel("점 업무 표시 색상").fill("#3f67ab");
    await inspector.getByRole("button", {name:"변경 저장"}).click();
    await expect(inspector.getByRole("button", {name:"변경 저장"})).toHaveCount(0);
    await page.reload();
    await expect(inspector.getByLabel("필요한 증빙")).toHaveValue("서명한 지급 명세서");
    await expect(inspector.getByLabel("중요 점 업무")).toBeChecked();
    await expect(inspector.getByLabel("점 업무 구분")).toHaveValue("repeat");
    await expect(inspector.getByLabel("점 업무 표시 색상")).toHaveValue("#3f67ab");
    await expect(dot.locator(".work-map-mark")).toHaveCSS("background-color","rgb(63, 103, 171)");
    await expect(dot).toHaveAttribute("data-done","true");
    await inspector.getByRole("button",{name:"선택 닫기"}).click();
    await stage.press("Enter");
    await expect(inspector.getByLabel("소요 시간(분)")).toHaveValue("35");
    await expect(inspector.getByLabel("필수 여부")).toHaveValue("optional");
    const band = node(map, extra);
    await band.press("Enter");
    await inspector.getByLabel("지출 구분", {exact:true}).selectOption("true");
    await expect(band).toHaveAttribute("data-node-kind","expense");
  } finally { await db.close(); }
});

test.describe("touch band shortcuts", () => {
  test.use({hasTouch:true, viewport:{width:390, height:844}, isMobile:true});

  test("a long press reads details and a tap jumps to the band", async ({page}) => {
    test.setTimeout(90_000);
    try {
      const {extra} = await seedMap();
      const map = await connect(page, "staff", workflowSqlService());
      const index = map.getByRole("navigation", {name:"띠 업무 바로가기"});
      const shortcut = index.locator('[data-band-id="duty:' + extra + '"]');
      await shortcut.scrollIntoViewIfNeeded();
      const box = (await shortcut.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[{x:box.x + box.width / 2, y:box.y + box.height / 2}]});
      await expect(page.getByRole("tooltip")).toContainText(names.extra);
      await touch.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
      await expect(shortcut).not.toHaveAttribute("aria-current", "location");
      await expect(page.getByRole("tooltip")).toContainText(day);
      await shortcut.tap();
      await expect(node(map,extra)).toBeFocused();
      await expect(page.getByRole("tooltip")).toHaveCount(0);
    } finally { await db.close(); }
  });
});
