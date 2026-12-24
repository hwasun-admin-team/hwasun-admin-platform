import { expect, test, type Page } from "@playwright/test";
import type { OpsSnapshot } from "../../src/operations-types";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { openReceiptSourceTools, showOriginalComparison } from "../document-support/open-inventory-evidence";
import { goTo } from "../ui-navigation";
import { office, thermalPhoto } from "../document-support/receipt-pos-photo";
import { fadingTitles, multipageTitles, scanBounds, scanPanels, statementItems, syntheticNumberedPages,
  syntheticReleaseCardSlip, syntheticReleaseStatement, syntheticReleaseTwoPanelScan, syntheticThermalTable, wrappedTitles } from "../document-support/receiving-release-fixtures";
import { inventoryFieldFixtureProjection } from "../inventory-fixture-projection";
import { rolePageRouteService } from "../role-page-route-fixture";

const supabaseOrigin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const localOrigin = "http://127.0.0.1:4183";

async function openReceiving(page: Page, throughMenu = false) {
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
  if (throughMenu) {
    await goTo(page, "구매·물품");
    const tab = page.locator("#si-tab-receive");
    await expect(tab).toBeVisible();
    if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
  } else await page.goto("/?view=operations-inventory&inventory=receive");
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
  await page.locator("#si-read-table").click();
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

test("an attached PDF accepts a GPT table and opens the same original without starting OCR or posting", async ({ page }) => {
  const receipt = await openReceiving(page);
  const file = await syntheticReleaseStatement();
  await page.locator("#si-gpt-file").setInputFiles(file);
  await page.locator("#si-gpt-open").click();
  await expect(page.locator("#si-gpt-source")).toContainText(file.name);
  await page.locator("#si-gpt-result").fill([
    "|물품명|규격|수량|단위|단가|금액|", "|---|---|---|---|---|---|",
    "|검정 볼펜|12개입|2|세트|1000|2000|", "|색연필|12색||세트|1100|3300|",
  ].join("\n"));
  await page.locator("#si-gpt-apply").click();
  await expect(receipt.names).toHaveCount(2);
  await expect(receipt.names.first()).toHaveValue("검정 볼펜");
  await expect(page.locator(".si-receipt-line").first().getByRole("textbox", { name: "규격(선택)", exact: true })).toHaveValue("12개입");
  const second = page.locator(".si-receipt-line").last();
  await expect(second.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("");
  await expect(second.locator(".si-row-warning")).toBeVisible();
  await page.locator(".si-gpt-source-tools summary").click();
  const original = page.locator(".si-gpt-source-tools");
  await expect(original.locator("figcaption")).toContainText(file.name);
  await expect(original.locator("canvas")).toBeVisible({ timeout: 15000 });
  await original.locator("summary").click();
  await second.getByRole("spinbutton", { name: "수량", exact: true }).fill("3");
  await expect(receipt.status).toContainText("GPT 판독 결과");
  expect(receipt.assets.size).toBe(0);
  expect(receipt.writeAttempts).toEqual([]);
});

test("only the unprinted unit price can be derived on the built Site", async ({ page }) => {
  const receipt = await openReceiving(page);
  const file = await syntheticReleaseStatement();
  await page.locator("#si-gpt-file").setInputFiles(file);
  await page.locator("#si-gpt-open").click();
  await expect(page.locator("#si-gpt-source")).toContainText(file.name);
  await page.locator("#si-gpt-result").fill([
    "물품명\t규격\t수량\t단위\t단가\t금액",
    "공책\tA5\t2\t개\t미기재\t6000", "연필\tHB\t2\t개\t미확인\t6000",
    "#대조 원본=2 상품합계=12000 결제=12000 운임포함=아니오",
  ].join("\n"));
  await page.locator("#si-gpt-apply").click();
  await expect(receipt.names).toHaveCount(2);
  const rows = page.locator(".si-receipt-line");
  const price = rows.getByRole("spinbutton", { name: "단가(선택)", exact: true });
  await expect(price.first()).toHaveValue("3000");
  await expect(rows.first().getByText("계산 단가")).toBeVisible();
  await expect(price.last()).toHaveValue("");
  await expect(rows.last().locator(".si-row-warning")).toBeVisible();
  await expect(page.locator(".si-gpt-notices")).toContainText("미확인");
  await expect(price.last()).toHaveAccessibleDescription("GPT 단가 확인 필요");
  await expect(page.locator("#si-gpt-reviewed")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeEnabled();
  await openReceiptSourceTools(page);
  await page.getByRole("button", { name: "검수표 미리보기", exact: true }).click();
  const preview = page.locator(".receipt-review-preview");
  await expect(preview.locator('td[data-field="단가"]')).toHaveText(["3,000 (계산)", "확인 필요"]);
  await expect(preview.locator('td[data-field="수량×단가"]')).toHaveText(["6,000", "확인 전"]);
  expect(receipt.assets.size).toBe(0);
  expect(receipt.writeAttempts).toEqual([]);
});

for (const source of ["PDF", "scan"] as const) {
  test(`GPT review matches the ${source} reader on every name, quantity, unit price and total without posting`, async ({ page }) => {
    test.setTimeout(90_000);
    const receipt = await openReceiving(page);
    const statement = source === "PDF";
    const file = statement ? await syntheticReleaseStatement() : await syntheticThermalTable(page, "wrapped");
    const expected = statement ? statementItems : wrappedTitles.map(name => ({ name, quantity: 2, unitPrice: 500 }));
    const total = expected.reduce((n, item) => n + item.quantity * item.unitPrice, 0);
    await receipt.input.setInputFiles(file);
    await expect(receipt.status).toContainText("검수표 " + expected.length + "품목", { timeout: 45_000 });
    const rows = page.locator(".si-receipt-line");
    const values = async () => Promise.all((await rows.all()).map(async row => ({
      name: await row.getByRole("textbox", { name: "물품명", exact: true }).inputValue(),
      quantity: Number(await row.getByRole("spinbutton", { name: "수량", exact: true }).inputValue()),
      unitPrice: Number(await row.getByRole("spinbutton", { name: "단가(선택)", exact: true }).inputValue()),
    })));
    const automatic = await values();
    expect(automatic).toEqual(expected);
    const reviewTotal = page.locator("#si-gpt-totals .si-amount-grid > div").nth(1);
    await expect(reviewTotal).toContainText(total.toLocaleString("ko-KR") + "원");
    const response = [
      ...(statement ? ["#증빙 거래일=2031-04-09 공급처=합성공급상점"] : []),
      "물품명\t규격\t수량\t단위\t단가\t금액",
      ...expected.map(item => [item.name, "미확인", item.quantity, statement ? "미확인" : "개",
        statement ? "미기재" : item.unitPrice, item.quantity * item.unitPrice].join("\t")),
      `#대조 원본=${expected.length} 미판독=0 상품합계=${total} 결제=${total} 운임포함=아니오`,
    ].join("\n");
    await page.evaluate(text => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      readText: async () => text,
    } }) && undefined, response);
    await page.locator("#si-gpt-open").click();
    page.once("dialog", async dialog => {
      expect(dialog.message()).toContain("기존 품목과 영역 표시를 GPT 표");
      await dialog.accept();
    });
    await page.locator("#si-gpt-fetch").click();
    await expect(receipt.status).toContainText("GPT 판독 결과");
    expect(await values()).toEqual(automatic);
    await expect(reviewTotal).toContainText(total.toLocaleString("ko-KR") + "원");
    await expect(page.locator("#si-gpt-totals .si-amount-grid > div").first()).toContainText(total.toLocaleString("ko-KR") + "원");
    if (statement) await expect(page.locator("#si-gpt-totals")).toContainText("단가 자동 계산 13행");
    expect(receipt.writeAttempts).toEqual([]);
  });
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
  // These rows genuinely omit units. No per-row keystrokes or auto-approval.
  await expect(rows.getByLabel("단위", { exact: true })).toHaveCount(13);
  expect(await rows.getByLabel("단위", { exact: true }).evaluateAll(inputs =>
    inputs.map(field => (field as HTMLInputElement).value))).toEqual(Array(13).fill("개"));
  await expect(rows.getByText("기본값 · 수정 가능", { exact: true })).toHaveCount(13);
  const noSpec = page.getByRole("checkbox", { name: /원본에 규격 열 없음/u });
  await expect(page.getByRole("group", { name: "이 증빙의 공통 확인" })).toContainText("빈 규격 13행 일괄 확인");
  await noSpec.check();
  await page.getByRole("button", { name: "입고 확정 단계로", exact: true }).click();
  const ownConfirmation = page.locator("#oi-purchase-confirm");
  await expect(ownConfirmation).toBeEnabled();
  await expect(ownConfirmation).not.toBeChecked();
  await expect(page.getByRole("button", { name: "입고 확정", exact: true })).toBeDisabled();
  await expect(page.locator("#si-actual-unit-all")).toHaveCount(0);
  expect(receipt.writeAttempts).toEqual([]);
  // A person can still clear these defaults and explicitly choose a shared actual unit.
  await page.getByRole("button", { name: "검수표 수정", exact: true }).click();
  for (const unit of await rows.getByLabel("단위", { exact: true }).all()) await unit.fill("");
  await page.getByRole("button", { name: "입고 확정 단계로", exact: true }).click();
  await expect(ownConfirmation).toBeDisabled();
  const common = page.locator("#si-actual-unit-all");
  await expect(common.getByRole("button", { name: /실수령 단위/u })).toBeDisabled();
  await common.getByRole("button", { name: "개", exact: true }).click();
  await expect(ownConfirmation).not.toBeChecked();
  await common.getByRole("button", { name: /13행 실수령 단위/u }).click();
  await expect(ownConfirmation).toBeEnabled();
  await expect(ownConfirmation).not.toBeChecked();
  await expect(page.getByRole("button", { name: "입고 확정", exact: true })).toBeDisabled();
  expect(receipt.writeAttempts).toEqual([]);
});

test("mobile compares both panels in one selection and keeps a hidden quantity on hold, without typing or posting", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 780 });
  const receipt = await openReceiving(page);
  await page.evaluate(() => {
    document.addEventListener("beforeinput", () => document.body.setAttribute("data-typed", "yes"), true);
  });
  await receipt.input.setInputFiles(await syntheticReleaseTwoPanelScan(page));
  const guide = page.getByRole("region", { name: "원본 판독과 품목 검수" });
  await expect(receipt.status).toContainText("검수표 23품목", { timeout: 45000 });
  const names = () => receipt.names.evaluateAll(fields => fields.map(f => (f as HTMLInputElement).value));
  expect(await names()).toEqual(scanPanels.flat());
  await expect(guide).toHaveAttribute("data-pending", "1");
  await page.locator("#si-stash").click();
  await page.locator("#si-read-table").click();
  const editor = page.getByRole("region", { name: "품목 영역 선택", exact: true });
  await expect(editor.locator("canvas")).toBeVisible();
  await editor.getByRole("button", { name: "전체 영역 선택", exact: true }).click();
  await editor.getByRole("button", { name: "선택 영역 다시 읽기", exact: true }).click();
  const comparison = page.locator("#si-region-result");
  await expect(comparison.getByRole("heading").first()).toContainText("23행", { timeout: 45000 });
  await expect(comparison).toContainText("겹침 가능 23행 · 새 위치 0행");
  await expect(page.locator("#si-region-append")).toHaveCount(0);
  await page.locator("#si-region-merge").click();
  await showOriginalComparison(page);
  await expect(guide).toContainText("13행 수량");
  await expect(guide.getByRole("figure")).toBeVisible();
  await expect(guide).toContainText("판독 불가", { timeout: 25000 });
  await expect(guide.locator(".si-ocr-choice button strong")).toHaveCount(0);
  await guide.getByRole("button", { name: "후보 제외 · 보류" }).click();
  await expect(page.locator("#si-intake-step-confirm")).toHaveAttribute("aria-disabled", "true");
  await expect(guide).toHaveAttribute("data-held", "1");
  await openReceiptSourceTools(page);
  await page.getByRole("button", { name: "검수표 미리보기", exact: true }).click();
  const sheet = page.locator(".receipt-review-preview");
  await expect(sheet).toContainText("보류 1행 포함");
  await expect(sheet.locator("tbody tr")).toHaveCount(23);
  const held = sheet.locator("tbody tr").nth(12);
  await expect(held.locator("th")).toContainText("수량 보류");
  await expect(held.locator("td").nth(1)).toHaveText(scanPanels.flat()[12]);
  await expect(held.locator("td").nth(3)).toHaveText("미기재");
  await expect(held.locator("td").nth(5)).toHaveText("확인 전");
  await expect(page.locator("#si-intake-step-confirm")).toHaveAttribute("aria-disabled", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "미리보기 접기", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#si-restore").click();
  await expect(guide).toHaveAttribute("data-held", "0");
  expect(await names()).toEqual(scanPanels.flat());
  await expect(page.locator(".si-receipt-line").nth(12).getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("");
  await expect(page.locator("body")).not.toHaveAttribute("data-typed", "yes");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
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
  // The name is selected even if its quantity cannot be read. The only
  // application button sends the selected rows to the editable draft.
  const original = right.getByRole("region", { name: "선택 영역 원문 셀", exact: true });
  const originalRow = original.getByRole("row", { name: /PAINT/u });
  await expect(originalRow.getByRole("checkbox")).toBeChecked({ timeout: 30000 });
  await right.getByRole("button", { name: "선택한 11행 임시 품목표에 적용", exact: true }).click();
  await expect(right).toHaveCount(0);
  await expect(receipt.status).toContainText("검수표 23품목");
  expect(await receipt.names.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))).toEqual(scanPanels.flat());
  const unclear = page.locator(".si-receipt-line").nth(12);
  await expect(unclear.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("");
  await unclear.getByRole("button", { name: "13행 원본 확인", exact: true }).click();
  await expect(unclear).toContainText("수량 원본 대조");
  await expect(unclear).toContainText("실제로 받은 수량을 입력해 주세요.");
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
  await expect(page.locator(".si-ocr-guide")).toHaveAttribute("data-needs-table", "true");
  await expect(page.locator("#si-stash")).toBeDisabled();
  await expect(receipt.status).toContainText("주문 상세");
  expect(await receipt.names.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value).filter(Boolean))).toEqual([]);
  expect(receipt.assets.size).toBe(0);
  expect(receipt.writeAttempts).toEqual([]);
});

// Use the entry staff open in the application. No direct route, injected OCR or stock write.
test.describe("receiving from the purchasing menu", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
  test.beforeEach(async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      document.addEventListener("beforeinput", e => {
        if ((e.target as HTMLElement)?.closest(".si-receive")) document.body.dataset.typed = "yes";
      }, true);
    });
  });

  test("one touch-drawn table and a pictured candidate recover a faded last title", async ({ page }) => {
    const receipt = await openReceiving(page, true);
    await receipt.input.setInputFiles(await syntheticThermalTable(page, "fading"));
    const guide = page.locator(".si-ocr-guide");
    await expect(receipt.status).toContainText("1차 판독 완료", { timeout: 45000 });
    await expect(receipt.names).toHaveCount(6);
    const first = await receipt.names.evaluateAll(inputs => inputs.map(i => (i as HTMLInputElement).value));
    expect(first.slice(0, 5)).toEqual(fadingTitles.slice(0, 5));
    expect(["", fadingTitles[5]]).toContain(first[5]);
    await page.locator("#si-read-table").click();
    const editor = page.getByRole("region", { name: "품목 영역 선택", exact: true });
    const surface = editor.locator(".rre-surface");
    await expect(surface).toBeVisible();
    await surface.evaluate(el => el.scrollIntoView({ block: "center" }));
    const box = (await surface.boundingBox())!;
    const point = (x: number, y: number) => ({ x: box.x + x * box.width, y: box.y + y * box.height });
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point(.02, .19)] });
      for (let i = 1; i <= 8; i++) {
        await session.send("Input.dispatchTouchEvent", { type: "touchMove",
          touchPoints: [point(.02 + .965 * i / 8, .19 + .664 * i / 8)] });
      }
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally { await session.detach(); }
    const area = editor.locator(".rre-selection");
    await expect(area).toBeVisible();
    expect(await area.evaluate(el => parseFloat(el.style.top))).toBeCloseTo(19, 0);
    await editor.getByRole("button", { name: "원본 확대", exact: true }).click();
    await expect(editor.locator(".rre-view")).toHaveAttribute("data-enlarged", "true");
    await editor.getByRole("button", { name: "선택 영역 다시 읽기", exact: true }).click();
    await expect(page.locator("#si-region-result")).toContainText("겹침 가능 6행 · 새 위치 0행", { timeout: 45000 });
    await page.locator("#si-region-merge").click();
    await expect(guide).toBeVisible();
    await showOriginalComparison(page);
    // Depending on rasterization the last title may already be correct,
    // with a weak printed heading left to check. Compare each actual prompt
    // with the fixture; a heading must never stand in for a name or amount.
    const checked = new Set<string>();
    while (await guide.getAttribute("data-pending") !== "0") {
      const pair = guide.locator(".si-ocr-pair");
      await expect(pair.getByRole("figure")).toBeVisible();
      const label = (await pair.locator(":scope > div > strong").first().innerText()).trim();
      expect(checked.has(label), label).toBe(false);
      checked.add(label);
      const header = /^1쪽 · (물품명|수량|단위|단가|금액) 열$/u.exec(label);
      if (header) {
        await expect(pair).toContainText("6행에 해당하는 제목");
        await expect(pair.locator(".si-ocr-choice button strong")).toHaveCount(0);
        await pair.getByRole("button", {
          name: "원문에서 ‘" + header[1] + "’ 열 제목 확인", exact: true,
        }).click({ timeout: 25000 });
      } else {
        expect(label).toMatch(/^6행 물품명 · 원문 6번$/u);
        await pair.getByRole("button", { name: /^크레파스 확인/u }).click({ timeout: 25000 });
      }
    }
    await expect(guide).toHaveAttribute("data-held", "0");
    for (const row of await page.locator(".si-receipt-line").all()) {
      await expect(row.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("2");
      await expect(row.getByRole("spinbutton", { name: "단가(선택)", exact: true })).toHaveValue("500");
    }
    await expect(guide).toHaveAttribute("data-pending", "0");
    expect(await receipt.names.evaluateAll(inputs => inputs.map(i => (i as HTMLInputElement).value))).toEqual(fadingTitles);
    await expect(page.locator("body")).not.toHaveAttribute("data-typed", "yes");
    await expect(page.locator("#si-stash")).toBeEnabled();
    expect(receipt.writeAttempts).toEqual([]);
  });

  test("a wrapped description on tilted paper stays one row with its own numbers", async ({ page }) => {
    const receipt = await openReceiving(page, true);
    await receipt.input.setInputFiles(await syntheticThermalTable(page, "wrapped"));
    await expect(receipt.status).toContainText("검수표 6품목", { timeout: 45000 });
    expect(await receipt.names.evaluateAll(inputs => inputs.map(i => (i as HTMLInputElement).value))).toEqual(wrappedTitles);
    for (const row of await page.locator(".si-receipt-line").all()) {
      await expect(row.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("2");
      await expect(row.getByRole("spinbutton", { name: "단가(선택)", exact: true })).toHaveValue("500");
    }
    await expect(page.locator("body")).not.toHaveAttribute("data-typed", "yes");
    expect(receipt.writeAttempts).toEqual([]);
  });

  async function openNumberedPhoto(page: Page, moveAway = false) {
    const receipt = await openReceiving(page, true);
    const { file } = await thermalPhoto(page, office);
    const workers: string[] = [];
    page.on("worker", worker => {
      if (worker.url().includes("receipt-glyph")) workers.push(worker.url());
    });
    const choose = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "문서 파일 선택", exact: true }).tap();
    await (await choose).setFiles(file);
    const context = page.locator("#si-intake-step-upload");
    if (moveAway) {
      await expect(page.locator("#si-reader-status")).toBeFocused();
      await context.focus();
      await expect(context).toBeFocused();
      await context.evaluate(element => element.scrollIntoView({ block: "center" }));
    }
    await expect(receipt.status).toContainText("1차 판독 완료", { timeout: 60000 });
    await expect(receipt.names).toHaveCount(office.products.length);
    const names = () => receipt.names.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value));
    const numbers = () => page.locator(".si-receipt-line").evaluateAll(rows => rows.map(row =>
      Array.from(row.querySelectorAll<HTMLInputElement>('input[type="number"]'), input => input.value)));
    const printed = office.products.map(p => p.name);
    const before = await numbers();
    expect(before.every(line => line.length >= 2)).toBe(true);
    expect(await names()).toEqual(printed.map((name, i) => i === 12 ? "" : name));
    const guide = page.locator("#si-receipt-probes");
    const pair = guide.locator(".si-ocr-pair");
    const confirm = page.getByRole("button", { name: "입고 확정 단계로", exact: true });
    await expect(confirm).toBeDisabled();
    await expect(guide.getByRole("region", { name: "3차 원본 대조" })).toHaveAttribute("aria-busy", "false", { timeout: 25000 });
    return { receipt, workers, names, numbers, printed, before, guide, pair, confirm, context };
  }

  test("the visible missing title comes first without an extra jump or a stock write", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { receipt, workers, names, numbers, printed, before, guide, pair, confirm } = await openNumberedPhoto(page);
    const option = pair.getByRole("button", { name: /붓 확인.*글자 모양 후보/u });
    await expect(pair).toBeFocused();
    await expect(pair).toContainText("13행 물품명 · 원문 13번");
    await expect(option).toBeEnabled();
    const pending = Number(await guide.getAttribute("data-pending"));
    await expect(pair).toContainText("남은 " + pending + "칸");
    await expect(receipt.names.nth(12)).toHaveValue("");
    await expect(confirm).toBeDisabled();
    const visible = guide.locator(".si-ocr-jump :is(button,select),.si-ocr-pair :is(canvas,button)");
    await expect(visible).toHaveCount(7);
    await expect.poll(() => visible.evaluateAll(elements => elements.every(element => {
      const box = element.getBoundingClientRect();
      return [box.top + 2, box.bottom - 2].every(y => element.contains(document.elementFromPoint(box.left + box.width / 2, y)));
    }))).toBe(true);
    await option.tap();
    await expect(pair).toBeFocused();
    await expect(pair).toContainText("13행 금액");
    await expect(guide).toHaveAttribute("data-pending", String(pending - 1));
    await expect(confirm).toBeDisabled();
    expect(workers).toHaveLength(1);
    expect(await names()).toEqual(printed);
    expect(await numbers()).toEqual(before);
    await expect(page.locator("body")).not.toHaveAttribute("data-typed", "yes");
    expect(receipt.writeAttempts).toEqual([]);
  });

  test("a blank numbered POS name gets an individual pictured choice without changing the next row", async ({ page }) => {
    const { receipt, workers, names, numbers, printed, before, guide, pair, confirm, context } = await openNumberedPhoto(page, true);
    await expect(context).toBeFocused();
    await expect(pair.locator("canvas")).not.toBeInViewport();
    expect(workers).toHaveLength(0);
    const pending = Number(await guide.getAttribute("data-pending"));
    await page.getByRole("button", { name: "확인할 칸으로", exact: true }).tap();
    await expect(pair).toBeFocused();
    await expect(pair).toContainText("13행 물품명 · 원문 13번");
    await expect(pair.locator("canvas")).toBeVisible();
    const option = pair.getByRole("button", { name: /붓 확인.*글자 모양 후보/u });
    await expect(option).toBeEnabled();
    await expect(receipt.names.nth(12)).toHaveValue("");
    await expect(guide.locator(".si-ocr-batch li").filter({ hasText: "13행 물품명" })).toHaveCount(0);
    await expect(confirm).toBeDisabled();
    await pair.getByRole("button", { name: "후보 제외 · 보류" }).tap();
    await expect(guide).toHaveAttribute("data-held", "1");
    await expect(pair).toContainText("13행 금액");
    await pair.getByRole("button").filter({ has: page.getByText("4800", { exact: true }) }).tap();
    await expect(pair).toContainText("5행 금액");
    await expect(pair).toBeFocused();
    await expect(receipt.names.nth(12)).toHaveValue("");
    await expect(confirm).toBeDisabled();
    await guide.getByRole("combobox", { name: "확인할 원문 칸" }).selectOption({ label: "13행 물품명 · 보류" });
    await pair.getByRole("button", { name: "보류 해제 후 다시 확인" }).tap();
    await expect(guide).toHaveAttribute("data-held", "0");
    await expect(pair).toContainText("13행 물품명");
    await expect(receipt.names.nth(12)).toHaveValue("");
    await option.tap();
    expect(workers).toHaveLength(1);
    await expect(guide).toHaveAttribute("data-pending", String(pending - 2));
    expect(await names()).toEqual(printed);
    expect(await numbers()).toEqual(before);
    await expect(page.locator("body")).not.toHaveAttribute("data-typed", "yes");
    expect(receipt.writeAttempts).toEqual([]);
  });

  test("two pages preserve a gap and allow only original-title choices", async ({ page }) => {
    const receipt = await openReceiving(page, true);
    await page.setViewportSize({ width: 320, height: 568 });
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "문서 파일 선택", exact: true }).click();
    await (await chooser).setFiles(await syntheticNumberedPages());
    await expect(receipt.status).toContainText("1차 판독 완료", { timeout: 45000 });
    const guide = page.locator(".si-ocr-guide");
    await expect(guide).toContainText("원문 연번 3 누락 가능");
    await expect(receipt.names).toHaveCount(6);
    const ordinals = page.locator(".si-receipt-line .si-sheet-source-number");
    const positions = page.locator(".si-receipt-line .si-sheet-source-location");
    const pageRows = ["1쪽 3행", "1쪽 4행", "1쪽 5행", "2쪽 3행", "2쪽 4행", "2쪽 5행"];
    const printed = [1, 2, 4, 5, 6, 7].map(n => "원문 연번 " + n);
    await expect(ordinals).toHaveText(printed);
    await expect(positions).toHaveText(pageRows);
    const pair = guide.locator(".si-ocr-pair");
    await expect(guide).toHaveAttribute("data-pending", "5");
    await expect(pair).toBeFocused();
    const batch = guide.locator("details").filter({ hasText: /일치한 글자 \d+칸 함께 확인/u });
    await expect(batch).toBeVisible();
    await expect(batch).toHaveAttribute("open", "");
    await expect(batch).toHaveAttribute("data-brief", "true");
    const entries = batch.locator("li > span");
    await expect(entries.first()).toBeVisible();
    const labels = await entries.allTextContents();
    expect(labels).toEqual([4, 5, 6].map(n => n + "행 물품명 · " + multipageTitles[n - 1]));
    expect(new Set(labels).size).toBe(labels.length);
    for (const text of labels) {
      const match = text.match(/^(\d+)행 물품명 · (.+)$/u);
      expect(match, text).not.toBeNull();
      expect(match![2]).toBe(multipageTitles[Number(match![1]) - 1]);
    }
    await expect(batch.locator("canvas")).toHaveCount(labels.length);
    // The fixed menu can cover the bottom of a control even when it is visible to Playwright.
    const unobscured = async (selector: string) => {
      await expect.poll(() => guide.locator(selector).evaluateAll(nodes => nodes.length > 0 && nodes.every(node => {
        const r = node.getBoundingClientRect();
        return r.height > 0 && [.08, .5, .92].every(t =>
          node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + t * r.height)));
      }))).toBe(true);
    };
    for (const n of [1, 2]) {
      await expect(pair).toBeFocused();
      await expect(pair).toContainText(n + "행 물품명");
      await expect(pair.getByRole("figure")).toBeVisible();
      const option = pair.getByRole("button").filter({ has: page.getByText(multipageTitles[n - 1], { exact: true }) });
      await expect(option).toBeEnabled({ timeout: 25000 });
      await unobscured(".si-ocr-pair :is(canvas,button)");
      await option.tap();
    }
    await expect(guide).toHaveAttribute("data-pending", "3");
    await expect(pair).toHaveCount(0);
    await expect(batch).toBeFocused();
    const confirm = batch.getByRole("button", { name: "일치한 글자 3칸 함께 확인" });
    await expect(confirm).toBeEnabled();
    await unobscured(".si-ocr-batch :is(canvas,button,summary)");
    const zoom = batch.getByRole("button", { name: "원본 확대 · 4행 물품명" });
    await zoom.tap();
    await expect(zoom).toHaveAttribute("aria-pressed", "true");
    await zoom.tap();
    await expect(zoom).toHaveAttribute("aria-pressed", "false");
    const summary = batch.locator("summary");
    await summary.press("Enter");
    await expect(pair).toBeFocused();
    await expect(pair).toContainText("4행 물품명");
    await expect(pair.locator("canvas")).toBeVisible();
    await unobscured(".si-ocr-pair :is(canvas,button)");
    await pair.getByRole("button", { name: "후보 제외 · 보류" }).tap();
    await expect(guide).toHaveAttribute("data-held", "1");
    await expect(guide).toHaveAttribute("data-pending", "2");
    await expect(guide.locator(".si-ocr-batch")).not.toContainText(multipageTitles[3]);
    await expect(page.getByRole("button", { name: "입고 확정 단계로", exact: true })).toBeDisabled();
    await guide.getByRole("combobox", { name: "확인할 원문 칸" }).selectOption({ label: "4행 물품명 · 보류" });
    await guide.getByRole("button", { name: "보류 해제 후 다시 확인" }).tap();
    await expect(guide).toHaveAttribute("data-held", "0");
    await expect(guide).toHaveAttribute("data-pending", "3");
    if (!await batch.evaluate(e => (e as HTMLDetailsElement).open)) await summary.tap();
    await expect(entries).toHaveText(labels);
    await expect(batch.locator("canvas")).toHaveCount(3);
    await confirm.tap();
    await expect(page.locator("#si-receipt-heading")).toBeFocused();
    await expect(guide).toHaveAttribute("data-pending", "0");
    await expect(ordinals).toHaveText(printed);
    await expect(positions).toHaveText(pageRows);
    expect(await receipt.names.evaluateAll(inputs => inputs.map(i => (i as HTMLInputElement).value))).toEqual(multipageTitles);
    await expect(guide).toContainText("원문 연번 3 누락 가능");
    await expect(page.locator("body")).not.toHaveAttribute("data-typed", "yes");
    expect(receipt.writeAttempts).toEqual([]);
  });

  test("a different PDF type size preserves every word as an individual, pictured choice", async ({ page }) => {
    const receipt = await openReceiving(page, true);
    await receipt.input.setInputFiles(await syntheticNumberedPages(13.5));
    await expect(receipt.status).toContainText("1차 판독 완료", { timeout: 45000 });
    const guide = page.locator(".si-ocr-guide");
    await expect(guide).toContainText("원문 연번 3 누락 가능");
    await expect(receipt.names).toHaveCount(6);
    const before = await receipt.names.evaluateAll(inputs => inputs.map(i => (i as HTMLInputElement).value));
    await showOriginalComparison(page);
    const checked = new Set<number>();
    for (let i = 0; i < 6 && await guide.getAttribute("data-pending") !== "0"; i++) {
      const pair = guide.locator(".si-ocr-pair");
      if (!await pair.isVisible()) await guide.locator(".si-ocr-batch[open] summary").click();
      await expect(pair.getByRole("figure")).toBeVisible();
      const index = Number((await pair.innerText()).match(/^(\d+)행 물품명/u)![1]) - 1;
      expect(checked.has(index)).toBe(false);
      checked.add(index);
      const title = multipageTitles[index];
      const option = pair.getByRole("button").filter({ has: page.getByText(title, { exact: true }) });
      await expect(option, "original words for row " + (index + 1)).toBeEnabled({ timeout: 25000 });
      if (i === 0) {
        for (const width of [320, 390, 360]) {
          await page.setViewportSize({ width, height: 780 });
          await expect(option).toBeVisible();
          const layout = await option.evaluate(button => {
            const name = button.querySelector("strong")!, method = button.querySelector("small")!;
            const tap = button.getBoundingClientRect();
            return {
              oneLine: name.getClientRects().length === 1,
              separate: name.getBoundingClientRect().bottom <= method.getBoundingClientRect().top,
              fits: button.scrollWidth <= button.clientWidth + 1 && tap.width >= 44 && tap.height >= 44,
            };
          });
          expect(layout).toEqual({ oneLine: true, separate: true, fits: true });
        }
      }
      if ((await option.innerText()).includes("개별 확인")) {
        expect(before[index]).not.toBe(title);
        await expect(guide.locator(".si-ocr-batch li").filter({ hasText: (index + 1) + "행 물품명" })).toHaveCount(0);
      }
      await option.click();
    }
    await expect(guide).toHaveAttribute("data-pending", "0");
    await expect(guide).toHaveAttribute("data-held", "0");
    await expect(page.locator(".si-receipt-line .si-sheet-source-number")).toHaveText(
      [1, 2, 4, 5, 6, 7].map(n => "원문 연번 " + n));
    expect(await receipt.names.evaluateAll(inputs => inputs.map(i => (i as HTMLInputElement).value))).toEqual(multipageTitles);
    await expect(page.locator("body")).not.toHaveAttribute("data-typed", "yes");
    expect(receipt.writeAttempts).toEqual([]);
  });
});
