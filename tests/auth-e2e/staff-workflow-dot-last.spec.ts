import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { workflowProcedures, type WorkflowDetails } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { expandCalendarStage, openCalendarRecord, openDotMaterials } from "./staff-workflow-fixture";
import { call, connect, createCase, seedMap, seedOriginal, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("캘린더 진행 단계에서 별표 점을 마지막 점 아래로 끌면 새로고침 뒤에도 순서와 첨부가 유지된다", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1050 });
  try {
    await seedMap();
    const title = "합성 정산 제출 준비";
    const id = await createCase(title);
    const dots = ["목록 확인", "수량 대조", "단가 확인", "서명 확인", "증빙 제출", "마감 보고"]
      .map((title, index) => ({ key: "check-" + (index + 1), title, done: false, important: index === 4 }));
    const [star, last] = dots.slice(-2);
    const reordered = [...dots.slice(0, -2), last, star];
    await call("portal_staff_workflow_command_v1", randomUUID(), {
      op: "editTimeline", action: "update", id, stepKey: step, expectedRevision: 1,
      title: workflowProcedures.general.steps[0].title, estimatedMinutes: null, subtasks: dots,
    });
    const filename = "합성 제출 확인서.txt";
    const fileId = await seedOriginal(id, filename, star.key);
    const service = workflowSqlService();
    await connect(page, "staff", service);
    await page.goto("/?view=common-staff-duties");
    const open = async () => expandCalendarStage(await openCalendarRecord(page, title), step);
    const row = (stage: Locator, key: string) => stage.locator('[data-workflow-subtask="' + key + '"]');
    async function checkOrder(stage: Locator, expected: typeof dots) {
      const rows = stage.locator("[data-workflow-subtask]");
      await expect(rows.locator(".workflow-timeline-branch-text")).toHaveText(expected.map(dot => dot.title));
      expect(await rows.evaluateAll(items => items.map(item => item.getAttribute("data-workflow-subtask"))))
        .toEqual(expected.map(dot => dot.key));
      await expect(stage.getByRole("img", { name: "중요 점 업무" })).toHaveCount(1);
      await expect(row(stage, star.key).getByRole("img", { name: "중요 점 업무" })).toBeVisible();
    }

    const stage = await open();
    await checkOrder(stage, dots);
    const handle = row(stage, star.key).locator(".workflow-timeline-branch-label");
    const target = row(stage, last.key);
    await target.scrollIntoViewIfNeeded();
    await expect(handle).toHaveAttribute("draggable", "true");
    await expect(handle).toBeInViewport();
    await expect(target).toBeInViewport();
    const box = (await target.boundingBox())!;
    await handle.dragTo(target, { targetPosition: { x: box.width * 0.25, y: box.height * 0.8 } });
    await checkOrder(stage, reordered);

    const args = [ids.project, ids.staff, id];
    const saved = await service.run<WorkflowDetails>(ids.staff, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", args);
    expect(saved.case.steps.find(item => item.key === step)?.subtasks).toMatchObject(reordered);
    const files = await service.run<{ id: string; stepKey: string; dotKey: string }[]>(ids.staff,
      "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result", args);
    expect(files).toMatchObject([{ id: fileId, stepKey: step, dotKey: star.key }]);

    await page.reload();
    const restored = await open();
    await checkOrder(restored, reordered);
    const moved = row(restored, star.key);
    await openDotMaterials(moved);
    const download = page.waitForEvent("download");
    await moved.getByRole("button", { name: filename + " 다운로드", exact: true }).click();
    expect(await readFile((await (await download).path())!, "utf8")).toBe("123");
  } finally { await db.close(); }
});

async function openDots(page: Page, count: number) {
  await seedMap();
  const title = "합성 진행 업무 순서";
  const run = workflowProcedures.general.steps[1];
  const id = await createCase(title);
  const dots = Array.from({length:count}, (_, i) => ({
    key: "task-" + (i+1), title: "확인 " + (i+1), important: i === 0, done: false,
    evidenceHint: i % 2 ? "확인 자료" : "",
  }));
  await call("portal_staff_workflow_command_v1", randomUUID(), {
    op:"editTimeline", action:"update", id, stepKey:run.key, expectedRevision:1,
    title:run.title, estimatedMinutes:null, subtasks:dots,
  });
  await connect(page, "staff", workflowSqlService());
  await page.goto("/?view=common-staff-duties");
  const drawer = await openCalendarRecord(page, title);
  const stage = await expandCalendarStage(drawer, run.key);
  const rows = stage.locator("[data-workflow-subtask]");
  await expect(rows).toHaveCount(count);
  const writes: number[] = [];
  page.on("request", req => {
    if (req.url().endsWith("/rpc/portal_staff_workflow_command_v1") && req.method() === "POST") {
      const cmd = req.postDataJSON().p_command;
      if (cmd.action === "moveDot") writes.push(cmd.position);
    }
  });
  const handle = rows.first().locator(".workflow-timeline-branch-label");
  await handle.evaluate(el => el.scrollIntoView({block:"center"}));
  return {drawer,stage,rows,writes,handle};
}

test("마우스로 행 사이, 위쪽과 마지막 아래쪽을 구분하고 제자리는 저장하지 않는다", async ({page}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({width:1280,height:1050});
  try {
    const {stage,rows,writes,handle} = await openDots(page,4);
    const box = (await handle.boundingBox())!;
    const second = (await rows.nth(1).boundingBox())!;
    const third = (await rows.nth(2).boundingBox())!;
    const last = (await rows.last().boundingBox())!;
    const x = box.x + 15;
    await page.mouse.move(x,box.y + box.height / 2);
    await page.mouse.down();
    const move = async (y:number) => {
      await page.mouse.move(x,y,{steps:5});
      await page.mouse.move(x+1,y);
    };
    await move(second.y + 3);
    await expect(stage.locator("[data-dot-insert]")).toHaveCount(0);
    const gap = (second.y + second.height + third.y)/2;
    await move(gap);
    await expect(rows.nth(2)).toHaveAttribute("data-dot-insert","before");
    await move(last.y + 4);
    await expect(rows.last()).toHaveAttribute("data-dot-insert","before");
    await move(last.y + last.height - 4);
    await expect(rows.last()).toHaveAttribute("data-dot-insert","after");
    await stage.screenshot({path:test.info().outputPath("mouse-end.png")});
    await move(gap);
    await page.mouse.up();
    await expect(rows.nth(1)).toHaveAttribute("data-workflow-subtask","task-1");
    await expect(stage.locator("[data-dot-insert]")).toHaveCount(0);
    expect(writes).toEqual([2]);
    const star = rows.nth(1).locator(".workflow-timeline-branch-label");
    await star.dragTo(rows.nth(2),{targetPosition:{x:30,y:4}});
    await expect(stage.locator("[data-dot-insert]")).toHaveCount(0);
    expect(writes).toEqual([2]);
    // The narrow strip below the last row, before the stage buttons, also appends.
    const lastBox = (await rows.last().boundingBox())!;
    const starBox = (await star.boundingBox())!;
    await page.mouse.move(starBox.x + 15, starBox.y + 15);
    await page.mouse.down();
    await move(lastBox.y + lastBox.height + 3);
    await expect(rows.last()).toHaveAttribute("data-dot-insert","after");
    await page.mouse.up();
    await expect(rows.last()).toHaveAttribute("data-workflow-subtask","task-1");
    expect(writes).toEqual([2,4]);
  } finally { await db.close(); }
});

test.describe("터치로 긴 목록의 마지막 위치에 놓기", () => {
  test.use({hasTouch:true,isMobile:true,viewport:{width:360,height:740}});
  test("가장자리에서 자동 스크롤하고 손을 떼면 20번째에 한 번만 저장한다", async ({page}) => {
    test.setTimeout(100_000);
    try {
      const {drawer,rows,writes,handle} = await openDots(page,20);
      const body = drawer.locator(".shared-duty-calendar-drawer-body").first();
      const view = (await body.boundingBox())!;
      const start = (await handle.boundingBox())!;
      const p = {x:start.x + 20, y:start.y + start.height/2};
      const bottom = view.y + view.height;
      expect((await rows.last().boundingBox())!.y).toBeGreaterThan(bottom);
      const screen = await page.context().newCDPSession(page);
      const touch = (type:"touchStart"|"touchMove"|"touchCancel"|"touchEnd",y?:number) =>
        screen.send("Input.dispatchTouchEvent",{type,touchPoints:y === undefined ? [] : [{x:p.x,y}]});
      await touch("touchStart",p.y);
      await touch("touchMove",p.y+95);
      await expect(drawer.locator("[data-dot-insert]")).toHaveCount(1);
      await touch("touchCancel");
      await expect(drawer.locator("[data-dot-insert]")).toHaveCount(0);
      expect(writes).toEqual([]);
      await touch("touchStart",p.y);
      await touch("touchMove",p.y+40);
      await touch("touchMove",bottom-9);
      await expect.poll(async () => {
        const rect = (await rows.last().boundingBox())!;
        return rect.y+rect.height;
      }, {intervals:[40,50,60]}).toBeLessThan(bottom-70);
      const last = (await rows.last().boundingBox())!;
      await touch("touchMove",last.y + last.height * .82);
      await expect(rows.last()).toHaveAttribute("data-dot-insert","after");
      await page.screenshot({path:test.info().outputPath("touch-end.png")});
      await touch("touchEnd");
      await expect(rows.last()).toHaveAttribute("data-workflow-subtask","task-1");
      await expect(drawer.locator("[data-dot-insert]")).toHaveCount(0);
      expect(writes).toEqual([20]);
      await screen.detach();
    } finally { await db.close(); }
  });
});
