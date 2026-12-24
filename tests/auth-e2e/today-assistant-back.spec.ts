import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase } from "./staff-workflow-fixture";
import { openTodaySection } from "./today-menu.fixture";

const depth = (page: Page) => page.evaluate(() => history.state?.portalMobile?.depth ?? 0);

for (const [width, height, touch] of [
  [1149, 909, false],
  [320, 640, true],
  [1024, 768, true],
] as const) test.describe("업무 도우미 뒤로가기 · " + width, () => {
  test.use({ viewport: { width, height }, hasTouch: touch });

  test("목록과 초점을 복원하고 다시 열어도 입력과 초안을 유지한다", async ({ page }, info) => {
    const task = { ...seedCase(false), title: "출석부 대조", dueOn: seoulToday() };
    const tasks = [task, ...Array.from({ length: 12 }, (_, i) => {
      const id = "98000000-0000-4000-8000-0000000000" + (70 + i);
      return { ...task, id, dutyId: id, title: "교육 자료 확인 " + (i + 1) };
    })];
    const { commands } = await scenario(page, "staff", tasks, {
      calendarOverrides: new Map(tasks.map(row => [row.dutyId, { visibility: "private" as const }])),
    });
    await page.goto("/?view=common-staff-duties&dutyWindow=today&calendarDate=" + task.dueOn + "&calendarMode=month&calendarRange=mine");
    const launcher = page.getByRole("button", { name: "업무 도우미", exact: true });
    const list = page.getByRole("region", { name: "업무 목록", exact: true });
    const input = page.getByRole("textbox", { name: "도우미에게 입력" });
    const back = page.getByRole("button", { name: "뒤로가기", exact: true });
    const draft = page.locator(".ta-preview");
    await expect(launcher).toBeEnabled();
    await expect(list).toContainText(task.title);
    const scrollTop = await list.evaluate(el => { el.scrollTop = 160; return el.scrollTop; });
    expect(scrollTop).toBeGreaterThan(0);
    const url = page.url();
    const initialDepth = await depth(page);
    const open = async () => {
      if (touch) await launcher.tap();
      else await launcher.press("Enter");
      await expect(input).toBeFocused();
      await expect(list).toBeHidden();
      await expect.poll(() => depth(page)).toBe(initialDepth + Number(touch));
    };
    const returned = async () => {
      await expect(list).toBeVisible();
      await expect(launcher).toBeFocused();
      await expect(back).toBeHidden();
      await expect.poll(() => depth(page)).toBe(initialDepth);
      await expect(page).toHaveURL(url);
      await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(scrollTop);
    };

    await open();
    await expect(back).toContainText("뒤로가기");
    await expect(back).toBeInViewport();
    const box = await back.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(await page.locator(".ta-header").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath("assistant-back-" + width + ".png") });
    await input.fill("내일 오후 2시 서류 확인 점 업무 등록");
    await input.press("Enter");
    await expect(draft).toContainText("서류 확인");
    await input.fill("아직 보내지 않은 문장");
    if (touch) await page.goBack();
    else await back.press("Enter");
    await returned();

    await open();
    await expect(input).toHaveValue("아직 보내지 않은 문장");
    await expect(draft).toContainText("서류 확인");
    if (touch) await back.tap();
    else await back.click();
    await returned();

    const settings = page.getByRole("button", { name: "오늘의 업무 설정", exact: true });
    const menu = page.getByRole("button", { name: "메뉴 열기", exact: true });
    for (const entry of [settings, menu]) {
      if (entry === settings) await settings.click();
      else await openTodaySection(page, "내가 맡은 일");
      await expect(back).toHaveCount(1);
      await expect(back).toBeInViewport();
      await expect(page.locator("#tt-title")).toBeFocused();
      expect(await back.boundingBox()).toEqual(box);
      expect(await page.locator(".tt-heading").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await expect.poll(() => depth(page)).toBe(initialDepth + Number(touch));
      if (touch) await page.goBack();
      else await back.press("Enter");
      await expect(entry).toBeFocused();
      await expect(list).toBeVisible();
      await expect.poll(() => depth(page)).toBe(initialDepth);
      await expect(page).toHaveURL(url);
    }
    expect(commands).toEqual([]);
  });
});
