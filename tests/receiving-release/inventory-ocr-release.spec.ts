import { expect, test, type Page } from "@playwright/test";
import type { OpsSnapshot } from "../../src/operations-types";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { openReceiptSourceTools } from "../document-support/open-inventory-evidence";
import { scanBounds, scanPanels, statementItems, syntheticReleaseCardSlip, syntheticReleaseStatement, syntheticReleaseTwoPanelScan } from "../document-support/receiving-release-fixtures";
import { inventoryFieldFixtureProjection } from "../inventory-fixture-projection";
import { rolePageRouteService } from "../role-page-route-fixture";

const supabaseOrigin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const localOrigin = "http://127.0.0.1:4183";

async function openReceiving(page: Page) {
  const writeAttempts: string[] = [];
  const assets = new Map<string, number>();
  await page.route("**/*", route => {
    const request = route.request();
    return new URL(request.url()).origin === localOrigin && request.method() === "GET"
      ? route.fallback() : route.abort();
  });
  const policy = rolePageRouteService("education", false, { verifiedReceivingStaff: [ids.staff] });
  await policy.attach(page);
  await page.route(`${supabaseOrigin}/rest/v1/rpc/portal_inventory_*`, route => {
    const path = new URL(route.request().url()).pathname;
    if (!path.endsWith("/portal_inventory_field_read_v1")) {
      writeAttempts.push(path);
      return route.abort();
    }
    expect(route.request().postDataJSON()).toMatchObject({
      p_project_id: ids.project, p_expected_actor_id: ids.staff, p_include_receiving: true,
    });
    const ledger: OpsSnapshot = {
      contractVersion: "operations-ledger-1", projectId: ids.project, role: "operator",
      programs: [], learners: [], enrollments: [], purchases: [], movements: [], items: [],
    };
    const snapshot = inventoryFieldFixtureProjection(ledger, ids.staff, { write: false, recipients: false });
    snapshot.permissions = { read: false, write: false, recipients: false, receive: true };
    return route.fulfill({ json: snapshot });
  });
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.origin === localOrigin && url.pathname.startsWith("/receipt-ocr/")) assets.set(url.pathname, response.status());
  });
  await loginAccessActor(page, "staff");
  await page.goto("/?view=operations-inventory&inventory=receive");
  await expect(page.locator("#si-tab-receive")).toHaveAttribute("aria-selected", "true");
  const input = page.locator("#oi-receipt-file");
  await expect(input).toBeAttached();
  return {
    input, assets, writeAttempts,
    status: page.getByRole("status", { name: "문서 판독·검수 상태" }),
    names: page.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true }),
  };
}

async function readPanel(page: Page, bounds: readonly [number, number, number, number]) {
  await openReceiptSourceTools(page);
  await page.locator("#si-region-open").click();
  const editor = page.getByRole("region", { name: "품목 영역 선택", exact: true });
  await expect(editor.locator("canvas")).toBeVisible();
  await editor.getByRole("button", { name: "전체 영역 선택" }).click();
  await editor.getByText("선택 범위 조정 (%)", { exact: true }).click();
  for (const [index, name] of ["왼쪽", "위쪽", "오른쪽", "아래쪽"].entries()) {
    await editor.getByRole("spinbutton", { name, exact: true }).fill(String(bounds[index]));
  }
  await editor.getByRole("button", { name: "선택 영역 다시 읽기", exact: true }).click();
  return page.getByRole("region", { name: "영역 판독 결과", exact: true });
}

test("the built Site reads every item and number in a 13-row Korean PDF statement", async ({ page }) => {
  const receipt = await openReceiving(page);
  await receipt.input.setInputFiles(await syntheticReleaseStatement());
  await expect(receipt.status).toContainText("검수표 13품목", { timeout: 15000 });
  expect(await receipt.names.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))).toEqual(statementItems.map(item => item.name));
  const rows = page.locator(".si-receipt-line");
  for (const [index, item] of statementItems.entries()) {
    await expect(rows.nth(index).getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue(String(item.quantity));
    await expect(rows.nth(index).getByRole("spinbutton", { name: "단가(선택)", exact: true })).toHaveValue(String(item.unitPrice));
  }
  expect(receipt.assets.size).toBe(0);
  expect(receipt.writeAttempts).toEqual([]);
});

test("the built Site reads both raster panels and leaves the unclear quantity for review", async ({ page }) => {
  test.setTimeout(120000);
  const receipt = await openReceiving(page);
  await receipt.input.setInputFiles(await syntheticReleaseTwoPanelScan(page));
  await expect(receipt.status).toContainText(/1차 판독 (완료|실패)/u, { timeout: 45000 });
  const left = await readPanel(page, scanBounds[0]);
  await expect(left).toContainText("읽은 품목 12행", { timeout: 30000 });
  await left.getByRole("button", { name: "품목 행 교체", exact: true }).click();
  const right = await readPanel(page, scanBounds[1]);
  await expect(right).toContainText("읽은 품목 10행", { timeout: 30000 });
  // The OCR keeps the legible name in the source grid. Selecting that row
  // preserves the item without silently guessing its obscured quantity.
  const original = right.getByRole("region", { name: "선택 영역 원문 셀", exact: true });
  const originalRow = original.getByRole("row", { name: /PAINT/u });
  await expect(originalRow).toContainText("적용 제외");
  await originalRow.getByRole("checkbox").check();
  await right.getByRole("button", { name: "선택한 11행 임시 품목표에 적용", exact: true }).click();
  await expect(right).toContainText("읽은 품목 11행", { timeout: 30000 });
  await expect(right.getByRole("table", { name: "임시 품목표" }).getByRole("row", { name: /PAINT/u })).toContainText("미확인");
  await right.getByRole("button", { name: "품목 행 추가", exact: true }).click();
  await expect(receipt.status).toContainText("검수표 23품목");
  expect(await receipt.names.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))).toEqual(scanPanels.flat());
  const unclear = page.locator(".si-receipt-line").nth(12);
  await expect(unclear.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("");
  await expect(page.locator(".si-receive")).toContainText("수량을 원본에서 확인");
  expect(receipt.assets.get("/receipt-ocr/worker.min.js")).toBe(200);
  expect(receipt.assets.get("/receipt-ocr/lang/kor.traineddata.gz")).toBe(200);
  expect(receipt.assets.get("/receipt-ocr/lang/eng.traineddata.gz")).toBe(200);
  expect([...receipt.assets].some(([path, status]) => path.startsWith("/receipt-ocr/core/") && status === 200)).toBe(true);
  expect(receipt.writeAttempts).toEqual([]);
});

test("the built Site shows an itemless card slip as zero candidates with order details guidance", async ({ page }) => {
  const receipt = await openReceiving(page);
  await receipt.input.setInputFiles(await syntheticReleaseCardSlip());
  await expect(receipt.status).toContainText("1차 판독 완료", { timeout: 15000 });
  await expect(receipt.status).toContainText("품목 후보 0행");
  await expect(receipt.status).toContainText("주문 상세");
  expect(await receipt.names.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value).filter(Boolean))).toEqual([]);
  expect(receipt.assets.size).toBe(0);
  expect(receipt.writeAttempts).toEqual([]);
});
