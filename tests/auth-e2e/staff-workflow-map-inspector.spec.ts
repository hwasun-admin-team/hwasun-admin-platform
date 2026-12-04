import { randomUUID } from "node:crypto";
import { expect, test, type Locator } from "@playwright/test";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, createCase, focusPanel, names, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

async function inFrame(card: Locator) {
  return card.evaluate(el => {
    const box = el.getBoundingClientRect();
    const frame = el.closest(".work-map-scroll")!.getBoundingClientRect();
    return box.left >= frame.left - 1 && box.right <= frame.right + 1 && box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
  });
}

test("both map indexes reach bands omitted by pagination and disambiguate equal titles", async ({page}) => {
  test.setTimeout(90_000);
  try {
    await seedMap();
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) ids.push(await createCase("회의 자료 준비"));
    const map = await connect(page, "staff", workflowSqlService());
    const index = map.getByRole("navigation", {name:"띠업무 바로가기"});
    const buttons = index.getByRole("button", {name:/회의 자료 준비/});
    await expect(buttons).toHaveCount(8);
    const labels = await buttons.evaluateAll(elements => elements.map(el => el.getAttribute("aria-label")));
    expect(new Set(labels).size).toBe(8);
    const missing = [];
    for (const id of ids) if (!await node(map,id).count()) missing.push(id);
    expect(missing.length).toBeGreaterThan(0);
    const target = missing[0], card = node(map,target);
    for (const mode of ["화이트보드", "조직도"]) {
      await map.getByRole("tab", {name:mode, exact:true}).click();
      await index.locator('[data-band-id="duty:' + target + '"]').click();
      await expect(card).toBeFocused();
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
    await inspector.getByLabel("중요 DOT").check();
    await inspector.getByRole("button", {name:"변경 저장"}).click();
    await expect(inspector.getByRole("button", {name:"변경 저장"})).toHaveCount(0);
    await page.reload();
    await expect(inspector.getByLabel("필요한 증빙")).toHaveValue("서명한 지급 명세서");
    await expect(inspector.getByLabel("중요 DOT")).toBeChecked();
    await expect(dot).toHaveAttribute("data-done","true");
    await stage.press("Enter");
    await expect(inspector.getByLabel("소요 시간(분)")).toHaveValue("35");
    await expect(inspector.getByLabel("필수 여부")).toHaveValue("optional");
    const band = node(map, extra);
    await band.press("Enter");
    await inspector.getByLabel("지출 구분", {exact:true}).selectOption("true");
    await expect(band).toHaveAttribute("data-node-kind","expense");
  } finally { await db.close(); }
});
