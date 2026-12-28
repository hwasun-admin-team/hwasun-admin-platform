import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { setupForms } from "./work-forms-fixture";
import { findScreen } from "../../src/administration-catalog";
import { workGuides } from "../../src/work-forms-guides";
import { formRoutes, workFormsHref } from "../../src/work-forms-links";
import { scenario, seedCase } from "./staff-workflow-fixture";

const initial = workGuides.filter(g=>g.screen!=="APR-02" && g.screen!=="HR-03");
for (const [i,group] of [initial.slice(0,9),initial.slice(9)].entries()) {
  test("기존 18개 화면에서 승인된 접근 범위로 서식 찾기 "+(i+1), async ({page},info)=>{
    test.setTimeout(120000);
    expect(initial).toHaveLength(18);
    await setupForms(page);
    const registration = page.locator(".wf-app").getByRole("group", {name:"파일 등록 여부"});
    await expect(registration.getByRole("button", {name:/^전체\s*39$/})).toHaveAttribute("aria-pressed","true");
    await expect(page.locator(".wf-card").first()).toBeVisible();
    for(const guide of group) {
      if(guide.screen==="DOC-01") {
        await page.goto("/"+findScreen(guide.screen)!.route);
        await page.locator(".wf-app").getByRole("searchbox", {name:"서식 검색"}).fill(guide.title);
        await expect(page.locator(".wf-card").filter({hasText:guide.title})).toHaveCount(1);
        continue;
      }
      const screen=findScreen(guide.screen)!;
      await page.goto("/"+screen.route);
      const bridge=page.locator(".wf-context");
      await expect(bridge,screen.id).toBeVisible();
      await expect(bridge).toContainText(guide.title);
      const link=bridge.locator("a").first();
      await expect(link).toHaveAttribute("href",workFormsHref(screen.id));
      await expect(link).toHaveAttribute("target","_blank");
      await bridge.locator("summary").press("Enter");
      await expect(bridge.locator("details p")).toHaveText(guide.next);
      if(screen.id==="DOC-02"||screen.id==="OPS-04") {
        await page.screenshot({path:info.outputPath(screen.id+".png")});
        await page.goto("/"+workFormsHref(screen.id));
        await expect(page.locator(".wf-card")).toHaveCount(formRoutes[screen.id].length);
      }
    }
  });
}
test("공유 업무 보관함에서 서식으로 이동해도 원본 탭을 보존한다",async({page})=>{
  await scenario(page,"operator",[seedCase(true)]);
  await page.goto("/?view=common-staff-duties&dutyPanel=archive");
  const entry=page.locator(".work-forms-jump");
  await expect(entry).toBeVisible();
  await expect(entry).toHaveAttribute("target","_blank");
  await expect(entry).toHaveAttribute("href",workFormsHref("DUTY-01"));
});
test("폴더별 개별 한글 다운로드와 미리보기 인쇄 상태",async({page},info)=>{
  await setupForms(page);
  const app=page.locator(".wf-app");
  await expect(app.locator(".wf-bar")).toHaveCount(0);
  const card=app.locator(".wf-card").filter({hasText:"연차 사용 신청서"});
  const [hwpx]=await Promise.all([page.waitForEvent("download"),card.getByText("다운로드 받기").click()]);
  expect(hwpx.suggestedFilename()).toBe("연차 사용 신청서.hwpx");
  const files=unzipSync(await readFile(await hwpx.path()));
  expect(files["Contents/section0.xml"]).toBeDefined();
  await app.getByText("연차 사용 신청서",{exact:true}).click();
  await expect(app.locator(".wf-blank tbody tr:visible")).toHaveCount(3);
  await page.emulateMedia({media:"print"});
  await expect(app.locator(".wf-blank tbody tr:visible")).toHaveCount(6);
  await expect(app.locator(".wf-grid")).toBeHidden();
  await page.pdf({path:info.outputPath("blank.pdf"),format:"A4"});
});
