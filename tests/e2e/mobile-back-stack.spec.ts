import { test, expect, type Page } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { goToReceiptConfirmation, pasteInventoryEvidence } from "../document-support/open-inventory-evidence";
import { goTo } from "../ui-navigation";

test.skip(({ viewport }) => !viewport || viewport.width > 900, "Mobile-only navigation");

async function inventory(page: Page) {
  await page.goto("/?view=operations-inventory");
  await expect(page.locator("#operations-inventory")).toBeVisible();
  await page.evaluate(async () => {
    const fixturePath = "/tests/document-support/inventory-evidence-harness.ts";
    const { mountInventoryEvidenceHarness } = await import(/* @vite-ignore */ fixturePath);
    mountInventoryEvidenceHarness();
  });
  await page.locator("#si-tab-receive").click();
  await expect(page).toHaveURL(/inventory=receive/);
}

const receipt = "분류,물품명,규격,수량,취득일,단위,단가\n사무용품,합성 가위,20cm,3,2026-11-12,개,500";
const posts = (page: Page) => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls.length);

test("mobile back steps through confirmation, review, evidence and the workbench without losing edits", async ({ page }) => {
  await inventory(page);
  await page.locator("#oi-receipt-file").setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(receipt) });
  const vendor = page.locator("#oi-purchase-vendor");
  await vendor.fill("합성 거래처");
  const details = page.locator(".si-receipt-toggle").first();
  await details.click();
  await expect(details).toHaveAttribute("aria-expanded", "true");
  await page.goBack();
  await expect(details).toHaveAttribute("aria-expanded", "false");
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain("합성");
  await page.goBack();
  await expect(vendor).toHaveValue("합성 거래처");
  await page.goBack();
  await expect(page.locator("#si-intake-step-upload")).toHaveAttribute("aria-current", "step");
  await expect(page.getByRole("button", { name: "synthetic.csv 문서 선택" })).toBeVisible();
  await page.goForward();
  await expect(vendor).toHaveValue("합성 거래처");
  await page.goForward();
  await expect(page.locator("#oi-purchase-confirm")).not.toBeChecked();
  await page.locator("#si-intake-step-review").click();
  await page.goBack();
  await expect(page.locator("#si-intake-step-upload")).toHaveAttribute("aria-current", "step");
  await page.goBack();
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  await expect(page).not.toHaveURL(/inventory=receive/);
  expect(await posts(page)).toBe(0);
});

test("mobile back closes quick entry and dialogs first, and never revives a submitted receipt", async ({ page }) => {
  await inventory(page);
  await page.locator("#si-quick-open").click();
  await expect(page.locator("#si-quick-open")).toBeHidden();
  await page.goBack();
  await expect(page.locator("#si-quick-open")).toBeVisible();
  await page.locator("#si-tab-items").click();
  await page.locator("#oi-new-item").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page.locator("#si-quick-open")).toBeVisible();
  await pasteInventoryEvidence(page, receipt);
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  await page.getByRole("button", { name: "라벨 없이 입고 확정" }).click();
  await expect(page.locator("#si-quick-open")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(page.locator("#si-quick-open")).toBeVisible();
  await expect(page.locator("#oi-purchase-confirm")).toHaveCount(0);
  await page.locator("#si-tab-quarterly").click();
  await page.getByRole("button", { name: "용도·위치 지정" }).click();
  const picker = page.locator(".si-place-picker select");
  await picker.selectOption({ index: 1 });
  await expect(page.locator(".si-place-current")).toContainText("합성 가위");
  await page.goBack();
  await expect(picker).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("button", { name: "실물·수량 검수" })).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page.locator("#si-quick-open")).toBeVisible();
  expect(await posts(page)).toBe(1);
});

test("mobile finance tabs preserve search then release Back to the workspace router", async ({ page }) => {
  await page.goto("/");
  await goTo(page, "품의·지출");
  const tabs = page.locator(".admin-status-tabs [role=tab]");
  await tabs.nth(1).click();
  await page.locator("[data-admin-search]").fill("합성 검색");
  const menu = page.locator("#admin-menu-toggle");
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await page.goBack();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-admin-search]")).toHaveValue("합성 검색");
  await page.goBack();
  await expect(page.locator(".admin-dashboard")).toBeVisible();
});
