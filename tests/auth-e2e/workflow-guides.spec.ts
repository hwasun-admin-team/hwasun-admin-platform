import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { workflowFixture } from "../workflow-fixture";
import { goTo, revealAccount } from "../ui-navigation";

test("공문수발에서 키보드로 필요한 원본을 찾고 빈 양식만 인쇄한 뒤 같은 단계로 돌아온다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const fixture = await workflowFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "공문수발");
  const form = page.locator(".workflow-entry");
  await expect(form.getByRole("heading", { name: "공문수발" })).toBeVisible();
  await expect(form.getByRole("tabpanel")).toContainText("실제 도착 시각");
  await form.getByRole("tab", { name: "수신문서" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(form.getByRole("tab", { name: "발신문서" })).toBeFocused();
  await expect(form.getByRole("tabpanel")).toContainText("실제 발송");
  const open = form.getByRole("button", { name: "빈 양식 보기" });
  await open.press("Enter");
  const dialog = page.getByRole("dialog", { name: "빈 양식 미리보기" });
  await expect(dialog).toBeVisible();
  const print = dialog.getByRole("button", { name: "빈 양식 인쇄" });
  await expect(print).toBeEnabled();
  const preview = dialog.frameLocator("iframe");
  await expect(preview.getByRole("heading", { name: "공문 수발신·회신 관리대장" })).toBeVisible();
  await expect(preview.locator("tbody tr")).toHaveCount(6);
  await expect(preview.locator("input,button,a,img,script,form")).toHaveCount(0);
  await expect(preview.locator("body")).not.toContainText(/로그아웃|SYNTHETIC|example.invalid|업무 메뉴|최근 검색/);
  await dialog.locator("iframe").evaluate(frame => {
    const doc = (frame as HTMLIFrameElement).contentWindow!;
    frame.setAttribute("data-test-count", "0");
    doc.print = () => frame.setAttribute("data-test-count", String(Number(frame.getAttribute("data-test-count")) + 1));
  });
  await print.click();
  await expect(dialog.locator("iframe")).toHaveAttribute("data-test-count", "1");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(form.getByRole("tab", { name: "발신문서" })).toHaveAttribute("aria-selected", "true");
  await form.getByRole("button", { name: "문서 원장 기준" }).click();
  await expect(page.getByRole("heading", { name: "문서기록", level: 1 })).toBeVisible();
  expect([fixture.mutations, fixture.files, fixture.policy.commands]).toEqual([[], [], []]);
});

test.describe("휴대폰 터치", () => {
  test.use({ hasTouch: true });
  test("직원에게 허용된 시설 점검 안내만 연다. 휴대폰에서 미리보기와 닫기 동작은 하단 메뉴에 가리지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const fixture = await workflowFixture(page);
    fixture.policy.policies.set("education", ["dashboard-staff", "operations-safety"]);
    await loginAccessActor(page, "staff");
    await goTo(page, "시설·안전");
    const screen = page.locator(".workflow-entry");
    await expect(screen.getByRole("tab", { name: "정기 점검" })).toBeVisible();
    await expect(page.locator("main [data-go='결재·문서정책']")).toHaveCount(0);
    await screen.getByRole("tab", { name: "정기 점검" }).click();
    await expect(screen.getByRole("tabpanel")).toContainText("미점검");
    await screen.getByRole("button", { name: "빈 양식 보기" }).tap();
    const dialog = page.getByRole("dialog");
    const close = dialog.getByRole("button", { name: "닫기" });
    await expect(dialog.getByRole("button", { name: "빈 양식 인쇄" })).toBeEnabled();
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 700 });
      const preview = dialog.frameLocator("iframe");
      await expect(preview.getByRole("heading", { name: "시설 점검·조치대장" })).toBeVisible();
      expect(await preview.locator("html").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await close.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.height >= 44 && el.contains(document.elementFromPoint(rect.left + 10, rect.top + 10));
      })).toBe(true);
    }
    await close.tap();
    await expect(screen.getByRole("tab", { name: "정기 점검" })).toHaveAttribute("aria-selected", "true");
    await revealAccount(page);
    await page.locator("#logout").click();
    await expect(page.getByLabel("이메일", { exact: true })).toBeEditable();
    await expect(page.locator("[data-workflow-form], .workflow-preview, [data-guide-page]")).toHaveCount(0);
    expect(fixture.policy.commands).toEqual([]);
  });
});
