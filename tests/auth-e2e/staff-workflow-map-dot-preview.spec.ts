import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, focusPanel, names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const longName = "교재교구비 지출 증빙 자료와 수령인의 서명을 빠짐없이 대조한 뒤 제출합니다";
const evidence = "서명된 교재 수령 확인서";

async function chart(page: Page) {
  const {extra} = await seedMap();
  await call("portal_staff_workflow_command_v1", randomUUID(), {op:"editTimeline", action:"update", id:extra,
    expectedRevision:1, stepKey:step, estimatedMinutes:null, title:workflowProcedures.general.steps[0].title,
    subtasks:[{key:"receipt", title:longName, important:true, done:false, evidenceHint:evidence}]});
  const map = await connect(page, "staff", workflowSqlService());
  await map.getByRole("tab", {name:"조직도"}).click();
  await map.getByRole("searchbox", {name:"지도 검색"}).fill(names.extra);
  await map.getByLabel("배치 방향").selectOption("vertical");
  await map.getByRole("button", {name:"전체 맞춤"}).click();
  const dot = node(map, extra + "/stage:" + step + "/dot:receipt");
  return {map, dot, preview:map.getByRole("region", {name:"점 업무 미리보기"}), selected:focusPanel(map)};
}

test("vertical DOT previews the complete calendar step without selecting it and pins the editable inspector", async ({page}) => {
  test.setTimeout(90000);
  try {
    const {map, dot, preview, selected} = await chart(page);
    await expect.poll(() => dot.locator("strong").evaluate(el => {
      const style = getComputedStyle(el);
      return el.scrollWidth > el.clientWidth && style.whiteSpace === "nowrap" && style.textOverflow === "ellipsis";
    })).toBe(true);
    await dot.scrollIntoViewIfNeeded();
    const before = await dot.boundingBox();
    await dot.hover();
    await expect(preview.getByRole("heading", {name:longName,exact:true})).toBeVisible();
    expect(await dot.boundingBox()).toEqual(before);
    await expect(preview).toContainText(evidence);
    await expect(preview).toContainText(names.extra);
    await expect(preview).toContainText(workflowProcedures.general.steps[0].title);
    await expect(preview).toContainText("진행 전");
    await expect(page).not.toHaveURL(/dutyMapNode=/);
    await expect(dot).toHaveAttribute("aria-pressed","false");
    await preview.hover();
    await expect(preview).toBeVisible();
    await preview.getByRole("button", {name:"상세 열기"}).click();
    await expect(selected.getByLabel("필요한 증빙")).toHaveValue(evidence);
    await expect(selected.getByLabel("업무 이름")).toHaveValue(longName);
    await expect(dot).toHaveAttribute("aria-pressed","true");
    await selected.getByRole("button", {name:"선택 닫기"}).press("Escape");
    await expect(selected).toHaveCount(0);
    await expect(dot).toBeFocused();
    await map.getByRole("combobox", {name:"배치 방향"}).focus();
    await dot.focus();
    await expect(preview).toContainText(longName);
    await dot.press("Escape");
    await expect(preview).toHaveCount(0);
    await expect(dot).toBeFocused();
    await map.getByRole("button", {name:"전체보기", exact:true}).click();
    const full = page.getByRole("dialog", {name:"공유 업무 지도"});
    const fullDot = full.locator('button[data-node-kind="dot"]').filter({hasText:longName});
    const shortcut = full.getByRole("navigation", {name:"띠 업무 바로가기"}).getByRole("button").first();
    await shortcut.hover();
    const tip = full.getByRole("tooltip");
    await expect(tip).toContainText(names.extra);
    await expect.poll(() => tip.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    })).toBe(true);
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await expect(full).toBeVisible();
    await fullDot.focus();
    await expect(full.getByRole("region", {name:"점 업무 미리보기"})).toContainText(longName);
    await fullDot.press("Escape");
    await expect(full.getByRole("region", {name:"점 업무 미리보기"})).toHaveCount(0);
    await expect(full).toBeVisible();
    await fullDot.press("Enter");
    const pinned = full.getByRole("region", {name:"선택한 업무"});
    await expect(pinned.getByLabel("업무 이름")).toHaveValue(longName);
    await pinned.hover();
    await shortcut.hover();
    await expect(tip).toBeVisible();
    await expect(pinned).toBeVisible();
    await full.getByRole("button", {name:"전체보기 종료",exact:true}).click();
    await dot.press("Enter");
    await expect(selected.getByLabel("업무 이름")).toHaveValue(longName);
  } finally { await db.close(); }
});

test.describe("touch DOT details", () => {
  test.use({hasTouch:true, isMobile:true, viewport:{width:390, height:844}});
  test("tap opens the same complete DOT and evidence information", async ({page}) => {
    test.setTimeout(90000);
    try {
      const {dot,selected,preview} = await chart(page);
      await dot.tap();
      await expect(selected.getByLabel("필요한 증빙")).toHaveValue(evidence);
      await expect(selected.getByLabel("업무 이름")).toHaveValue(longName);
      await expect(preview).toHaveCount(0);
    } finally { await db.close(); }
  });
});
