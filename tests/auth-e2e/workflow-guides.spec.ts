import { expect, test } from "@playwright/test";
import { loginAccessActor, accessFixtureIds as ids } from "../account-access-route-fixture";
import { replyRolePageRead } from "../role-page-fixture";
import { approvedSample } from "../template-scenario";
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

test("시설 양식을 한 번에 찾고, 봉사 활동에서 원본 권한을 잃으면 추가로 조회하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const fixture = await workflowFixture(page, [
    approvedSample(1, "시설 점검표"), approvedSample(2, "자원봉사 시간 확인서"), approvedSample(3, "출강 확인서"),
  ]);
  await loginAccessActor(page, "operator");
  await goTo(page, "시설·안전");
  const lookup = page.locator("#main [data-find-template]");
  await expect(lookup).toBeVisible();
  expect(fixture.reads).toHaveLength(0);
  await lookup.press("Enter");
  const shelf = page.locator("[data-template-shelf]");
  await expect(shelf.getByRole("searchbox")).toHaveValue("시설");
  await expect(shelf.locator("[data-copy-template]")).toHaveCount(1);
  await expect(shelf).toContainText("시설 점검표");
  await shelf.getByRole("searchbox").fill("");
  await expect(shelf.locator("[data-copy-template]")).toHaveCount(3);
  await page.goBack();
  await expect(lookup).toBeVisible();
  await goTo(page, "자원봉사");
  await expect(lookup).toContainText("봉사");
  fixture.policy.blockedPages.set("operator", ["foundation-data"]);
  await lookup.click();
  await expect(page.getByText("현재 업무와 승인 양식의 열람 권한을 다시 확인해 주세요.", { exact: true }).first()).toBeVisible();
  await expect(shelf).toHaveCount(0);
  expect(fixture.reads).toHaveLength(1);
  expect([fixture.mutations, fixture.files, fixture.policy.commands]).toEqual([[], [], []]);
});

test("공유자료에서 기존 증빙과 양식을 구분하고, 허용되지 않은 경로는 감춘다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const fixture = await workflowFixture(page, [approvedSample(1, "합성 대장")]);
  await loginAccessActor(page, "operator");
  await goTo(page, "공유자료");
  const panel = page.locator(".admin-document-start");
  await expect(panel.getByRole("heading", { name: "공유자료" })).toBeVisible();
  const archive = panel.getByRole("link", { name: "공유 업무 보관함" });
  await expect(archive).toHaveAttribute("href", "?view=common-staff-duties&dutyPanel=archive");
  await expect(page.locator("#main").getByRole("link", { name: "공유 업무 보관함" })).toHaveCount(1);
  await expect(panel.getByRole("searchbox")).toHaveCount(0);
  await expect(panel.locator(":disabled")).toHaveCount(0);
  const editor = panel.getByRole("button", { name: "문서 작업실 열기" });
  await expect(editor).toBeVisible();
  expect(await editor.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.height >= 44 && node.contains(document.elementFromPoint(rect.x + 5, rect.top + rect.height / 2));
  })).toBe(true);
  expect([fixture.reads, fixture.files, fixture.mutations]).toEqual([[], [], []]);
  const templates = panel.getByRole("button", { name: "승인 양식 찾기" });
  await templates.press("Enter");
  await expect(page.locator("[data-template-shelf]")).toContainText("합성 대장");
  await page.goBack();
  await expect(panel).toBeVisible();
  // The common duty restriction is part of effective access, not an editable role page.
  const route = "**/rpc/portal_role_page_read_v5";
  await page.route(route, request => replyRolePageRead(request, {
    actorId: ids.operator, projectId: ids.project, role: "operator", canManage: true,
    revision: fixture.policy.revision + 1,
    blockedPages: ["foundation-data", "common-staff-duties"]
  }));
  const policy = page.waitForResponse(route);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await policy;
  await expect(templates).toHaveCount(0);
  await expect(archive).toHaveCount(0);
  await expect(page.locator("#main")).not.toContainText("공유 업무 보관함");
  await expect(panel).not.toContainText("합성 대장");
  await expect(editor).toBeVisible();
  expect(fixture.reads).toHaveLength(1);
  expect([fixture.files, fixture.mutations, fixture.policy.commands]).toEqual([[], [], []]);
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
    await expect(screen.locator("[data-find-template]")).toHaveCount(0);
    expect(fixture.reads).toHaveLength(0);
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
