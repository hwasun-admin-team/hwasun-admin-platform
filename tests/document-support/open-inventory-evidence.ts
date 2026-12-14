import { expect, type Locator, type Page } from "@playwright/test";

export async function openInventoryEvidence(page: Page) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.route("**/inventory-evidence-harness", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><html lang='ko'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>합성 입고 증빙 검사</title></head><body style='margin:12px'></body></html>" }));
  await page.goto("/inventory-evidence-harness");
  await page.evaluate(async () => {
    const path = "/tests/document-support/inventory-evidence-harness.ts";
    const { mountInventoryEvidenceHarness } = await import(/* @vite-ignore */ path);
    mountInventoryEvidenceHarness();
  });
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab").first()).toHaveAttribute("id", "si-tab-home");
  await page.locator("#si-tab-receive").click();
  await expect(page.locator("#si-evidence-dropzone")).toBeVisible();
  await expect(page.getByRole("button", { name: "신규상품 간단추가", exact: true })).toBeVisible();
  await expect(page.locator("#oi-purchase-form")).not.toBeVisible();
}

export async function useEntireReceiptPage(page: Page) {
  const table = page.getByRole("region", { name: "표 범위 지정", exact: true });
  await table.getByRole("button", { name: "현재 쪽 전체를 품목표로 사용", exact: true }).click();
}

export async function openReceiptCellScan(row: Locator, label: string) {
  const button = row.getByRole("button", { name: label + " 스캔", exact: true });
  if (!await button.isVisible()) await row.getByRole("button", { name: /행 상세 보기$/u }).click();
  await button.click();
  return button;
}

export async function openReceiptWarning(page: Page, row: number) {
  const button = page.getByRole("button", { name: row + "행 원본 확인", exact: true });
  await expect(button).toBeVisible();
  if (await button.getAttribute("aria-expanded") !== "true") await button.click();
}

export async function showOriginalComparison(page: Page) {
  const button = page.getByRole("button", { name: /^원본 대조 \d+건/u });
  if (await button.isVisible()) await button.click();
}

export async function pasteInventoryEvidence(page: Page, text: string) {
  await page.locator("#si-panel-receive").evaluate((panel, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    panel.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, text);
}

export async function goToReceiptConfirmation(page: Page) {
  await page.getByRole("button", { name: "입고 확정 단계로", exact: true }).click();
  await expect(page.locator("#oi-purchase-confirm")).toBeVisible();
}

export async function openReceiptSourceTools(page: Page) {
  const summary = page.locator("summary").filter({ hasText: /^원문 표와 판독 도구$/u });
  await expect(summary).toBeVisible();
  if (!await summary.evaluate(node => (node.parentElement as HTMLDetailsElement).open)) await summary.click();
}

export async function openEvidenceFileManager(page: Page) {
  const summary = page.locator("summary").filter({ hasText: /^증빙 파일 관리(?:$| ·)/u });
  await expect(summary).toBeVisible();
  if (!await summary.evaluate(node => (node.parentElement as HTMLDetailsElement).open)) await summary.click();
}
