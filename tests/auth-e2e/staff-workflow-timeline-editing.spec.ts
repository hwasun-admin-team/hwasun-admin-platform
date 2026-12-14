import { openDotMaterials } from "./staff-workflow-fixture";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import { connect, createCase, names, seedMap, seedOriginal, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("moving a completed DOT carrying evidence between stages preserves the original through a reload and a keyboard move", async ({page}) => {
  test.setTimeout(120_000);
  try {
    await seedMap();
    const title = "취합할 제출 자료";
    const id = await createCase(title, true);
    await seedOriginal(id, names.file, "served");
    const service = workflowSqlService();
    await connect(page, "staff", service);
    const open = () => page.goto("/?view=common-staff-duties&dutyCase=" + id + "&dutyStep=" + step);
    await open();
    const [from, to] = workflowProcedures.general.steps;
    const source = page.locator('[data-workflow-step="' + from.key + '"]');
    const target = page.locator('[data-workflow-step="' + to.key + '"]');
    const row = '[data-workflow-subtask="served"]';
    const dot = source.locator(row);
    await dot.getByRole("button",{name:"점 업무 완료 · " + names.dot,exact:true}).click();
    await expect(dot.getByRole("button",{name:"점 업무 완료 취소 · " + names.dot,exact:true})).toBeEnabled();
    const handle = dot.locator(".workflow-timeline-branch-label");
    const destination = target.getByRole("heading",{name:to.title,exact:true});
    // Keep both stages on screen before pressing the handle so that scrolling
    // past the stage references does not interrupt the native drag gesture.
    await destination.scrollIntoViewIfNeeded();
    await expect(handle).toBeInViewport();
    await expect(destination).toBeInViewport();
    await handle.dragTo(destination);
    const moved = target.locator(row);
    await expect(moved.getByRole("button",{name:"점 업무 완료 취소 · " + names.dot,exact:true})).toBeEnabled();
    await expect(dot).toHaveCount(0);
    await open();
    await openDotMaterials(moved);
    await expect(moved.getByRole("button",{name:names.file + " 다운로드",exact:true})).toBeVisible();
    const more = moved.getByRole("button",{name:"점 업무 더보기 · " + names.dot,exact:true});
    await more.press("Enter");
    const menu = page.getByRole("menu",{name:"점 업무 도구 · " + names.dot,exact:true});
    await menu.getByRole("menuitem",{name:"점 업무 이동 · " + names.dot,exact:true}).press("Enter");
    await moved.getByRole("combobox",{name:"이동할 단계",exact:true}).selectOption(from.key);
    await moved.getByRole("button",{name:"이동 적용",exact:true}).click();
    await expect(dot.getByRole("button",{name:"점 업무 완료 취소 · " + names.dot,exact:true})).toBeEnabled();
    await expect(dot.getByRole("button",{name:"점 업무 더보기 · " + names.dot,exact:true})).toBeFocused();
    await openDotMaterials(dot);
    const download = page.waitForEvent("download");
    await dot.getByRole("button",{name:names.file + " 다운로드",exact:true}).click();
    expect(await readFile((await (await download).path())!,"utf8")).toBe("123");
  } finally { await db.close(); }
});
