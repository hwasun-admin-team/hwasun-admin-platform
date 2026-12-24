import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds, loginAccessActor, mockAccountAccessRoutes } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";

const title = "개인정보 처리 안내";
const href = "/privacy.html";

async function expectCommonFooter(page: Page) {
  const footer = page.locator("footer.portal-public-footer");
  await expect(footer.getByRole("link", { name: title, exact: true })).toHaveAttribute("href", href);
  await expect(footer.getByRole("link", { name: title, exact: true })).toHaveAttribute("aria-haspopup", "dialog");
  await expect(footer.getByText("오늘의 배움이 내일의 일상으로", { exact: true })).toBeVisible();
  await expect(footer.locator('a[href$="#rights"]')).toHaveCount(0);
  await expect(footer.getByRole("link", { name: "기관 문의 061-372-8396", exact: true })).toBeVisible();
  await expect(footer).not.toContainText("HEDU");
  await expect(footer.locator(".release-inspector")).toHaveCount(0);
  await expect(footer).not.toContainText("게시본 확인");
  const top = footer.getByRole("button", { name: "페이지 상단으로 이동" });
  await expect(top).toHaveText("");
  await expect(top.locator("svg")).toBeVisible();
  await expect(top).toHaveCSS("border-radius", "50%");
  await expect(top).toHaveCSS("width", "44px");
  await expect(top).toHaveCSS("height", "44px");
  expect(await top.getAttribute("title")).toBeNull();
  expect(await footer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

test("the public privacy information loads without authentication or protected data requests", async ({ page, context }) => {
  const protectedRequests: string[] = [];
  await context.route("https://*.supabase.co/**", route => {
    protectedRequests.push(route.request().url());
    return route.abort();
  });
  await page.goto(href);
  await expect(page.getByRole("main").getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole("heading", { name: "권리 행사와 문의", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "061-372-8396", exact: true })).toHaveAttribute("href", "tel:0613728396");
  await expect(page.locator(".privacy-summary time")).toBeVisible();
  await expect(page.locator(".privacy-summary")).toContainText("이름, 전화번호, 가입 구분, 이메일, 비밀번호");
  await expect(page.locator("#collected")).toContainText("교육생 명부");
  await expect(page.locator("#access")).toContainText("저장한 이메일 지우기");
  const toc = page.getByRole("navigation", { name: "개인정보 처리 안내 목차" });
  await expect(toc.locator("[aria-current]")).toHaveText("처리 항목");
  await toc.getByText("접근·저장").press("Enter");
  await expect(toc.locator("[aria-current]")).toHaveText("접근·저장");
  await expect(page.locator("#access")).toBeInViewport();
  await expect(page.getByRole("region", { name: "보관과 외부 서비스 이용" })).toContainText("입출고 기록");
  await page.goto(href + "#rights");
  await expect(page.locator("#rights")).toBeInViewport();
  await page.reload();
  await expect(page.locator("#rights")).toBeInViewport();
  await expect(toc.locator("[aria-current]")).toHaveText("권리·문의");
  await page.setViewportSize({ width: 1100, height: 1000 });
  await toc.getByText("보관·공유").click();
  await expect(toc.locator("[aria-current]")).toHaveText("보관·공유");
  await page.emulateMedia({ media: "print" });
  await expect(toc).toBeHidden();
  await expect(page.locator(".privacy-notice section:visible")).toHaveCount(4);
  expect(protectedRequests).toEqual([]);
});

test("signup keeps the privacy notice in the footer and preserves the draft when it closes", async ({ page }) => {
  await page.route("https://*.supabase.co/**", route => route.abort());
  await page.goto("/?view=account");
  await expectCommonFooter(page);
  await page.getByRole("button", { name: "계정 만들기", exact: true }).click();
  const email = page.locator("#signup-form").getByLabel("이메일", { exact: true });
  await email.fill("privacy-draft@example.invalid");
  await expect(page.locator(".signup-privacy-information, #signup-form a[href^='/privacy.html']")).toHaveCount(0);
  await expect(page.getByRole("link", { name: title, exact: true })).toHaveCount(1);
  const trigger = page.locator(".admin-footer").getByRole("link", { name: title, exact: true });
  await expect(trigger).toHaveAttribute("href", href);
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  const before = page.url();
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await expect(dialog.getByRole("heading", { name: title })).toBeVisible();
  await expect(dialog.getByRole("button", { name: title + " 닫기" })).toBeFocused();
  const summary = dialog.locator(".privacy-summary");
  await expect(summary).toContainText("필수 5개");
  await expect(summary).not.toContainText(/생년월일|성별|장애 유형/);
  const categories = await page.locator("#signup-form .signup-kind-choices label").allTextContents();
  expect(categories).toHaveLength(3);
  await expect(dialog.locator("#collected")).toContainText(categories.join("·"));
  await expect(dialog.locator("#collected")).toContainText("비밀번호 확인");
  await expect(dialog.locator("#access .privacy-tag")).toHaveText("선택");
  await expect(dialog).not.toContainText("privacy-draft@example.invalid");
  await dialog.locator(".privacy-summary a").click();
  await expect(dialog.locator("#rights")).toBeFocused();
  await dialog.getByRole("link", { name: "보관·공유" }).click();
  await expect(dialog.locator("#retention")).toBeFocused();
  await dialog.getByRole("link", { name: "접근·저장" }).click();
  await expect(dialog.locator("nav [aria-current]")).toHaveText("접근·저장");
  await expect(dialog.getByRole("region", { name: "접근권한과 브라우저 저장" })).toBeFocused();
  await expect(page).toHaveURL(before);
  expect(page.context().pages()).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(email).toHaveValue("privacy-draft@example.invalid");
});

test("mobile rights, contact and copy actions never include the private page route", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.route("https://*.supabase.co/**", route => route.abort());
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text: string) => { document.body.dataset.copied = text; } },
  }));
  await page.goto("/?view=account&draft=synthetic-private-data");
  const footer = page.locator("footer.portal-public-footer");
  const trigger = footer.getByRole("link", { name: title, exact: true });
  await expectCommonFooter(page);
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByRole("link", { name: "권리·문의", exact: true }).click();
  await expect(dialog.getByRole("region", { name: "권리 행사와 문의" })).toBeFocused();
  await expect(dialog.getByRole("link", { name: "061-372-8396" })).toBeInViewport();
  await expect(dialog.getByRole("link", { name: "권리·문의", exact: true })).toHaveAttribute("aria-current", "location");
  await dialog.getByRole("button", { name: "안내 주소 복사" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", new URL(href, page.url()).href);
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(trigger).toBeFocused();
  await footer.getByRole("button", { name: "페이지 상단으로 이동" }).press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
});

test("the public address remains available when clipboard access is blocked", async ({ page }) => {
  await page.route("https://*.supabase.co/**", route => route.abort());
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.goto("/?view=account");
  const trigger = page.locator("footer.portal-public-footer").getByRole("link", { name: title, exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByRole("button", { name: "안내 주소 복사" }).click();
  const address = dialog.getByRole("textbox", { name: "공개 안내 주소" });
  await expect(address).toBeVisible();
  await expect(address).toHaveValue(new URL(href, page.url()).href);
  await expect(address).not.toBeEditable();
  await dialog.getByRole("button", { name: title + " 닫기" }).click();
  await expect(trigger).toBeFocused();
});

for (const actor of ["operator", "staff"] as const) {
  test("the common privacy footer leaves the existing learner permissions intact: " + actor, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page);
    await loginAccessActor(page, actor);
    await goTo(page, "교육생");
    await expect(page.locator(`[data-pw-person="${accessFixtureIds.learner}"]`)).toBeVisible();
    if (actor === "staff") await expect(page.locator("#pw-new")).toBeDisabled();
    else await expect(page.locator("#pw-new")).toBeEnabled();
    await expectCommonFooter(page);
    const trigger = page.locator("footer.portal-public-footer").getByRole("link", { name: title, exact: true });
    const previousCalls = api.calls.length;
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText(accessFixtureIds.learner);
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(trigger).toBeFocused();
    expect(api.calls).toHaveLength(previousCalls);
    expect(api.calls.filter(call => call.command !== undefined)).toEqual([]);
  });
}

async function loginPendingApplicant(page: Page) {
  await mockAccountAccessRoutes(page, { seedRequest: true });
  await page.goto("/?view=account");
  await page.locator("#login-form [name=email]").fill("applicant@example.invalid");
  await page.locator("#auth-password").fill("synthetic-only-password");
  await page.locator("#login-form button[type=submit]").click();
  const gate = page.locator("#pending-observer-page");
  await expect(gate.locator("#request-access")).toBeVisible();
  await expect(gate.locator("#portal-logout")).toBeEnabled();
}

test("the pending account displays the common privacy footer", async ({ page }) => {
  await loginPendingApplicant(page);
  await expectCommonFooter(page);
  await page.locator("footer.portal-public-footer").getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("dialog", { name: title })).toBeVisible();
});

test("the inventory shell includes the same privacy link", async ({ page }) => {
  await mockAccountAccessRoutes(page);
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-inventory");
  await expect(page.locator("footer.inventory-privacy-footer")).toBeVisible();
  await expectCommonFooter(page);
});
