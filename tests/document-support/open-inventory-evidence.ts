import { expect, type Page } from "@playwright/test";

export async function openInventoryEvidence(page: Page) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.route("**/inventory-evidence-harness", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><html lang='ko'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>합성 입고 증빙 검사</title></head><body style='margin:12px'></body></html>" }));
  await page.goto("/inventory-evidence-harness");
  await page.evaluate(async () => {
    const path = "/tests/document-support/inventory-evidence-harness.ts";
    const { mountInventoryEvidenceHarness } = await import(/* @vite-ignore */ path);
    mountInventoryEvidenceHarness();
  });
  await expect(page.locator("#si-tab-stock")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab").first()).toHaveAttribute("id", "si-tab-stock");
  await page.locator("#si-tab-receive").click();
  await expect(page.locator("#si-evidence-dropzone")).toBeVisible();
  await expect(page.locator("#oi-purchase-form")).toBeVisible();
  await expect(page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true })).toBeDisabled();
}

export async function useEntireReceiptPage(page: Page) {
  const table = page.getByRole("region", { name: "표 범위 지정", exact: true });
  await table.getByRole("button", { name: "현재 쪽 전체를 품목표로 사용", exact: true }).click();
}
