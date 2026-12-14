import { expect, test, type Page } from "@playwright/test";
import type { InventoryCommand, InventoryReceipt, InventorySnapshot } from "../../src/smart-inventory-types";
import { goToReceiptConfirmation, pasteInventoryEvidence } from "../document-support/open-inventory-evidence";
import { chooseProject, goTo } from "../ui-navigation";
import { educationOrigin, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryWorkbench, reviewItems, reviewNames } from "./inventory-review-fixture";

const today = "2026-11-23";
const milk = "검증용 멸균우유";
const paper = "검증용 색종이";
const data = [
  "분류,물품명,규격,단위,수량,단가,취득일,거래처",
  `식료품,${milk},상자,상자,2,8000,${today},검증 납품처`,
  `문구,${paper},묶음,묶음,3,1200,${today},검증 납품처`,
].join("\n");

async function mockExpiryWrites(page: Page, state: InventorySnapshot) {
  const writes: InventoryCommand[] = [];
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_inventory_expiry_command_v1`, async route => {
    const { p_command: command, p_project_id, p_expected_actor_id, p_request_id } =
      route.request().postDataJSON() as { p_command: InventoryCommand; p_project_id: string; p_expected_actor_id: string; p_request_id: string };
    expect([p_project_id, p_expected_actor_id]).toEqual([state.projectId, state.actorId]);
    if (command.type !== "receive" && command.type !== "saveStockExpiry") throw new Error("Unexpected expiry write " + command.type);
    const tracked = state.stockExpiries!;
    const stamp = { revision: 1, updatedAt: today + "T05:00:00Z", updatedBy: state.actorId };
    const receipt: InventoryReceipt = { contractVersion: state.contractVersion, projectId: state.projectId,
      actorId: state.actorId, requestId: p_request_id, id: command.id, entity: "purchase", revision: 1, qrToken: null };
    if (command.type === "receive") {
      for (const [lineIndex, line] of command.lines.entries()) {
        if (line.item) {
          state.operations.items.push({ ...stamp, id: line.itemId, data: line.item });
          state.itemMetadata.push({ itemId: line.itemId, category: line.category });
          const serial = 100 + state.operations.items.length;
          state.itemNumbers!.push({ itemId: line.itemId, serial, productCode: "2611" + String(serial).padStart(4, "0") });
          state.itemRegistrations!.push({ itemId: line.itemId, registeredAt: stamp.updatedAt });
        }
        if (line.expiresOn) tracked.push({ itemId: line.itemId, purchaseId: command.id, lineIndex, expiresOn: line.expiresOn });
      }
      const purchase = { ...stamp, id: command.id, data: { date: command.date, vendor: command.vendor,
        documentType: command.documentType, evidenceId: command.evidenceId, reference: command.reference, notes: command.notes,
        lines: command.lines.map(line => ({ itemId: line.itemId, quantity: line.quantity, unitPrice: line.unitPrice ?? 0 })) } };
      state.operations.purchases.push(purchase);
      state.transactions.push({ entity: "purchase", record: purchase, voided: false, priceKnown: command.lines.map(line => line.unitPrice !== null) });
    } else {
      expect(command.expectedInventoryRevision).toBe(state.revision);
      state.stockExpiries = tracked.filter(entry => !(entry.itemId === command.id && entry.purchaseId === command.purchaseId && entry.lineIndex === command.lineIndex));
      if (command.expiresOn) state.stockExpiries.push({ itemId: command.id, purchaseId: command.purchaseId, lineIndex: command.lineIndex, expiresOn: command.expiresOn });
      receipt.entity = "item";
      receipt.revision = command.expectedInventoryRevision + 1;
    }
    writes.push(command);
    state.revision++;
    return route.fulfill({ json: receipt });
  });
  return writes;
}

async function showExpiryEditor(page: Page, itemId: string) {
  await page.getByRole("tab", { name: "물품 대장", exact: true }).click();
  await page.getByRole("button", { name: "정보 수정", exact: true }).click();
  await page.getByRole("button", { name: "전체 목록", exact: true }).click();
  const row = page.locator('tbody.si-stock-row[data-item-id="' + itemId + '"]');
  if (await row.locator("details").getAttribute("open") === null) await row.locator("summary").click();
  await row.getByRole("button", { name: "소비기한 관리", exact: true }).click();
  return page.getByRole("dialog", { name: "소비기한 관리", exact: true });
}

for (const [name, width] of [["desktop", 1440], ["mobile", 390]] as const) test.describe(`stock expiry · ${name}`, () => {
  test.use({ viewport: { width, height: 900 } });
  test("publishes only dated receipt lines to the workbench and persists edits and removal on the correct receipt", async ({ page }) => {
    await page.clock.setFixedTime(new Date(today + "T03:00:00Z"));
    const api = await mockInventoryReview(page);
    const state = api.data.get(projects.first)!;
    const oldReceipt = state.operations.purchases[0].id;
    state.stockExpiries = [{ itemId: reviewItems[0], purchaseId: oldReceipt, lineIndex: 0, expiresOn: "2026-11-22" }];
    const writes = await mockExpiryWrites(page, state);
    await openInventoryWorkbench(page);
    const reminders = page.getByRole("region", { name: "소비기한 임박", exact: true });
    await expect(reminders.locator("time")).toHaveText(["2026-11-22"]);
    await page.getByRole("tab", { name: "물품 등록", exact: true }).click();
    await pasteInventoryEvidence(page, data);
    await page.getByRole("button", { name: "1행 상세 보기" }).click();
    await page.getByLabel("소비기한(선택)", { exact: true }).fill("2026-11-29");
    await goToReceiptConfirmation(page);
    await page.locator("#oi-purchase-confirm").check();
    await page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true }).click();
    await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
    const saved = writes[0];
    if (saved?.type !== "receive") throw new Error("Expected one confirmed receipt");
    expect(saved.lines[0].expiresOn).toBe("2026-11-29");
    expect(saved.lines[1]).not.toHaveProperty("expiresOn");
    const itemId = saved.lines[0].itemId;

    await page.getByRole("tab", { name: "작업 홈", exact: true }).click();
    await expect(reminders.locator("time")).toHaveText(["2026-11-22", "2026-11-29"]);
    await expect(reminders).toContainText(milk);
    await expect(reminders).not.toContainText(paper);

    const dialog = await showExpiryEditor(page, itemId);
    await dialog.getByLabel("입고 내역").selectOption(saved.id + "/0");
    const date = dialog.getByLabel("소비기한", { exact: true });
    await expect(date).toHaveValue("2026-11-29");
    await date.fill("2026-12-02");
    await dialog.getByRole("button", { name: "소비기한 저장" }).click();
    await expect(dialog).toHaveCount(0);
    expect(writes.at(-1)).toMatchObject({ type: "saveStockExpiry", id: itemId, purchaseId: saved.id, lineIndex: 0, expiresOn: "2026-12-02" });
    // A full reload restores the account and requires selecting its project again.
    await page.goto("/?view=account");
    await chooseProject(page, projects.first);
    await goTo(page, "구매·물품");
    await expect(reminders.locator("time")).toHaveText(["2026-11-22", "2026-12-02"]);

    await showExpiryEditor(page, itemId);
    await dialog.getByLabel("입고 내역").selectOption(saved.id + "/0");
    await dialog.getByRole("button", { name: "날짜 지우기" }).click();
    await dialog.getByRole("button", { name: "소비기한 저장" }).click();
    await expect(dialog).toHaveCount(0);
    expect(writes.at(-1)).toMatchObject({ type: "saveStockExpiry", id: itemId, purchaseId: saved.id, lineIndex: 0, expiresOn: null });
    await page.getByRole("tab", { name: "작업 홈", exact: true }).click();
    await expect(reminders.locator("time")).toHaveText(["2026-11-22"]);
    await expect(reminders).toContainText(reviewNames[0]);
    expect(api.unexpected()).toEqual([]);
  });
});

test("an older inventory read can still register ordinary receipts without showing unsupported expiry controls", async ({ page }) => {
  const api = await mockInventoryReview(page);
  expect(api.data.get(projects.first)?.stockExpiries).toBeUndefined();
  await openInventoryWorkbench(page);
  await expect(page.getByRole("region", { name: "소비기한 임박", exact: true })).toContainText("소비기한 정보를 확인할 수 없습니다.");
  await page.getByRole("tab", { name: "물품 등록", exact: true }).click();
  await pasteInventoryEvidence(page, data);
  await page.getByRole("button", { name: "1행 상세 보기" }).click();
  await expect(page.getByLabel("소비기한(선택)", { exact: true })).toHaveCount(0);
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  await expect(page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true })).toBeEnabled();
  expect(api.unexpected()).toEqual([]);
});
