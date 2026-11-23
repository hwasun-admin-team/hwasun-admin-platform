import { expect, test, type Page } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence as setup, pasteInventoryEvidence as pasteText, goToReceiptConfirmation, openEvidenceFileManager } from "../document-support/open-inventory-evidence";

const tableText = "취득일\t구분\t물품명\t규격\t수량\t단위\t단가\n2031-04-09\t사무용품\tSYNTHETIC_PASTED_ITEM\tA4\t2\t권\t500";

const commands = (page: Page) => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls);
const itemName = (page: Page) => page.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true });
test("clipboard table and receipt images prepare editable rows without writes and malformed paste preserves the previous draft", async ({ page }) => {
  await setup(page); await pasteText(page, tableText);
  await expect(itemName(page)).toHaveValue("SYNTHETIC_PASTED_ITEM");
  expect(await commands(page)).toEqual([]); expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.snapshot.operations.purchases)).toEqual([]);
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  await expect(page.locator("#oi-purchase-confirm")).toBeChecked();
  await page.getByRole("button", { name: "검수표 수정", exact: true }).click();
  await pasteText(page, "물품명\t수량\nSYNTHETIC_BROKEN\t1\textra");
  await expect(page.locator("#si-notice")).toContainText(/열|형식|표|확인/);
  await expect(itemName(page)).toHaveValue("SYNTHETIC_PASTED_ITEM");
  await expect(page.locator("#oi-purchase-confirm")).toHaveCount(0);
  expect(await commands(page)).toEqual([]);
  await page.locator("#si-panel-receive").evaluate(element => {
    const clipboard = new DataTransfer(); clipboard.items.add(new File([new Uint8Array([137, 80, 78, 71])], "SYNTHETIC_CLIPBOARD.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.reads)).toEqual(["SYNTHETIC_CLIPBOARD.png"]);
  await expect(itemName(page)).toHaveValue("SYNTHETIC_IMAGE_ITEM");
  expect(await commands(page)).toEqual([]);
});

test("system clipboard accepts Excel cells by keyboard and a copied PNG by keyboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await setup(page);
  const workroom = page.locator("#si-tab-receive");
  await workroom.click();
  await page.evaluate(value => navigator.clipboard.writeText(value), tableText);
  await workroom.focus();
  await page.keyboard.press("Control+v");
  await expect(itemName(page)).toHaveValue("SYNTHETIC_PASTED_ITEM");
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 48; canvas.height = 48;
    canvas.getContext("2d")!.fillRect(4, 4, 40, 40);
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG export failed")), "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  });
  await workroom.focus();
  await page.keyboard.press("Control+v");
  await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.reads)).toEqual([expect.stringMatching(/\.png$/)]);
  await expect(itemName(page)).toHaveValue("SYNTHETIC_IMAGE_ITEM");
  await openEvidenceFileManager(page);
  await page.getByRole("button", { name: "수기 입력 초안", exact: true }).click();
  await expect(itemName(page)).toHaveValue("SYNTHETIC_PASTED_ITEM");
  expect(await commands(page)).toEqual([]);
});

test("pasting a real file preserves the existing draft and leaves ordinary text fields editable", async ({ page }) => {
  await setup(page); await pasteText(page, tableText);
  const vendor = page.locator("#oi-purchase-vendor");
  await vendor.fill("SYNTHETIC_EDIT");
  // Dispatching a constructed event has no native default paste. Its return value
  // verifies that a real paste is left to the browser's text editing behavior.
  expect(await vendor.evaluate((field, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    return field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, tableText)).toBe(true);
  await page.locator("#si-panel-receive").evaluate(panel => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(["%PDF"], "SYNTHETIC_PASTED.pdf", { type: "application/pdf" }));
    panel.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.reads)).toEqual(["SYNTHETIC_PASTED.pdf"]);
  await openEvidenceFileManager(page);
  await page.getByRole("button", { name: "수기 입력 초안", exact: true }).click();
  await expect(vendor).toHaveValue("SYNTHETIC_EDIT");
  await expect(itemName(page)).toHaveValue("SYNTHETIC_PASTED_ITEM");
  expect(await commands(page)).toEqual([]);
});

test("pasted HTML table keeps cell columns ahead of its image representation without making remote requests", async ({ page }) => {
  await setup(page);
  const requests: string[] = [];
  await page.route("**/clipboard-source-image", route => {
    requests.push(route.request().url()); return route.abort();
  });
  await page.locator("#si-evidence-dropzone").evaluate(element => {
    const clipboard = new DataTransfer();
    clipboard.items.add(new File(["png"], "SYNTHETIC_TABLE_PICTURE.png", { type: "image/png" }));
    clipboard.setData("text/plain", "복사한 표");
    clipboard.setData("text/html", '<table><tr><th>물품명</th><th>수량</th></tr><tr><td><img src="/clipboard-source-image">SYNTHETIC_HTML_ITEM</td><td>7</td></tr></table>');
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
  });
  await expect(itemName(page)).toHaveValue("SYNTHETIC_HTML_ITEM");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.reads)).toEqual([]);
  expect(requests).toEqual([]);
  expect(await commands(page)).toEqual([]);
});

test("an inventory tab outside intake ignores pasted receipts", async ({ page }) => {
  await setup(page);
  const stock = page.getByRole("tab", { name: "재고대장(현황)", exact: true });
  await stock.click();
  const accepted = await stock.evaluate(tab => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(["png"], "OTHER_TAB.png", { type: "image/png" }));
    return tab.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  });
  expect(accepted).toBe(true);
  await page.getByRole("tab", { name: "재고 등록", exact: true }).click();
  await expect(page.getByRole("button", { name: "문서 파일 선택", exact: true })).toBeVisible();
  await expect(page.locator(".si-evidence-select")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.reads)).toEqual([]);
  expect(await commands(page)).toEqual([]);
});
