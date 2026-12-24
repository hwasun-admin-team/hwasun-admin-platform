import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { db } from "../staff-workflow-db-fixture";
import { connect, seedMap } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

for (const viewport of [{width:1109,height:901},{width:390,height:844}]) {
  test("opens the chart by default and edits in a viewport-sized map at " + viewport.width + "px", async ({page}) => {
    test.setTimeout(90_000);
    try {
      await page.setViewportSize(viewport);
      await seedMap();
      const map = await connect(page,"staff",workflowSqlService());
      await expect(map.getByRole("tab",{name:"조직도"})).toHaveAttribute("aria-selected","true");
      await map.getByRole("button",{name:"전체보기",exact:true}).click();
      const dialog = page.getByRole("dialog",{name:"공유 업무 지도"});
      await expect(dialog).toBeVisible();
      expect(await dialog.boundingBox()).toEqual({x:0,y:0,...viewport});
      await expect(dialog).toHaveAttribute("aria-modal","true");
      await expect(page.getByRole("button",{name:"업무 생성",exact:true})).toHaveCount(0);
      // The staff member's personal action stays in the toolbar behind the full-screen map.
      await expect(dialog.getByRole("button",{name:"내 업무 등록",exact:true})).toHaveCount(0);
      const canvas = dialog.locator(".work-map-scroll");
      const bounds = await canvas.boundingBox();
      expect(bounds?.height).toBeGreaterThan(viewport.height * .56);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 1);
      if (process.env.STAFF_WORKFLOW_SCREENSHOTS) {
        await mkdir(process.env.STAFF_WORKFLOW_SCREENSHOTS,{recursive:true});
        await page.screenshot({path:join(process.env.STAFF_WORKFLOW_SCREENSHOTS,"map-full-" + viewport.width + ".png")});
      }
      const tools = dialog.getByRole("region",{name:"업무지도 편집"});
      await tools.getByRole("button",{name:"띠 업무 추가",exact:true}).click();
      const form = tools.getByRole("form",{name:"띠 업무 추가"});
      await expect(form.getByLabel("띠 업무 이름")).toBeEditable();
      await form.getByRole("button",{name:"취소"}).click();
      await dialog.getByRole("tab",{name:"화이트보드"}).click();
      await expect(dialog.getByRole("tab",{name:"화이트보드"})).toHaveAttribute("aria-selected","true");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(map.getByRole("button",{name:"전체보기",exact:true})).toBeFocused();
      await page.reload();
      await expect(map.getByRole("tab",{name:"화이트보드"})).toHaveAttribute("aria-selected","true");
    } finally { await db.close(); }
  });
}
