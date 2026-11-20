import { expect, test } from "@playwright/test";
import { openInventoryEvidence } from "../document-support/open-inventory-evidence";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { encodeInventoryOrder } from "../../src/inventory-orders";
import { at, itemRecord, itemId } from "../smart-inventory-fixtures";

test("staged receipt dialogs retain the selected evidence and edited package quantity up to one confirmed receipt", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.getByRole("button", { name: "1단계 증빙 준비" }).click();
  const upload = page.getByRole("dialog", { name: "증빙 준비" });
  await upload.locator("#oi-receipt-file").setInputFiles({
    name: "합성-포장.csv", mimeType: "text/csv",
    buffer: Buffer.from("분류,물품명,규격,단위,수량,단가,취득일,거래처\n사무용품,합성 커피,280개,팩,3,52600,2031-04-09,합성 공급처"),
  });
  await expect(upload.getByRole("button", { name: "합성-포장.csv 문서 선택" })).toContainText("검수 초안");
  await upload.getByRole("button", { name: "품목 검수 단계로" }).click();
  const review = page.getByRole("dialog", { name: "품목 검수" });
  const quantity = review.getByRole("spinbutton", { name: "수량", exact: true });
  await expect(quantity).toHaveValue("3");
  await quantity.fill("1");
  await review.getByRole("button", { name: "입고 확정 단계로" }).click();
  const confirm = page.getByRole("dialog", { name: "입고 확정" });
  const summary = confirm.getByRole("region", { name: "입고 확정 요약" });
  await expect(summary.getByRole("columnheader")).toHaveText(["연번", "물품명", "규격", "수량", "단가", "금액"]);
  await expect(summary).toContainText("등록 시 부여");
  await expect(summary).toContainText("합성 커피 280개입");
  await expect(summary).toContainText("1 팩");
  await expect(summary).toContainText("확인된 입고 금액 52,600원");
  await expect(confirm.getByRole("button", { name: "등록 · QR 라벨 받기" })).toBeDisabled();
  await confirm.getByRole("button", { name: "검수표 수정" }).click();
  await expect(quantity).toHaveValue("1");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "2단계 품목 검수" })).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toHaveLength(0);
  await page.getByRole("button", { name: "3단계 입고 확정" }).click();
  await confirm.locator("#oi-purchase-confirm").check();
  await confirm.getByRole("button", { name: "등록 · QR 라벨 받기" }).click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls.map(call => call.command))).toMatchObject([{
    type: "receive", vendor: "합성 공급처", lines: [{ item: { name: "합성 커피 280개입" }, quantity: 1, unitPrice: 52600 }],
  }]);
});

test("an inspector can link an order inside review and keep its item when adjusting the delivered quantity", async ({ page }) => {
  await openInventoryEvidence(page);
  const item = itemRecord();
  const note = encodeInventoryOrder({ id: "1590ae55-2766-473c-b112-caf00635720c", itemId,
    orderedOn: "2031-04-09", dueOn: "", quantity: 5, vendor: "합성 문구", memo: "" });
  await page.evaluate(async ({ item, note, at }) => {
    const harness = (window as unknown as EvidenceWindow).evidenceHarness;
    harness.snapshot.operations.items = [item];
    harness.snapshot.itemNumbers = [{ itemId: item.id, serial: 11, productCode: "31040011" }];
    harness.snapshot.reorderIntents = [{ itemId: item.id, status: "ordered", revision: 1, at, actorId: harness.snapshot.actorId, note }];
    await harness.service.refresh();
  }, { item, at, note });
  await page.getByRole("button", { name: "2단계 품목 검수" }).click();
  const review = page.getByRole("dialog", { name: "품목 검수", exact: true });
  const choose = review.getByRole("button", { name: "발주 연결", exact: true });
  await choose.click();
  const orders = page.getByRole("dialog", { name: "검수표에 발주 연결" });
  await expect(orders).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(orders).toHaveCount(0);
  await expect(review).toBeVisible();
  await choose.click();
  await orders.getByRole("button", { name: /시험용 장갑/ }).click();
  await expect(review.getByRole("button", { name: "발주 연결 해제" })).toBeVisible();
  await expect(review.getByRole("button", { name: "＋ 행 추가" })).toBeDisabled();
  const quantity = review.getByRole("spinbutton", { name: "수량", exact: true });
  await expect(quantity).toHaveValue("5");
  await quantity.fill("2");
  await review.getByRole("button", { name: "입고 확정 단계로" }).click();
  const confirm = page.getByRole("dialog", { name: "입고 확정" });
  const row = confirm.getByRole("row", { name: /시험용 장갑/ });
  await expect(row.getByRole("cell", { name: "11", exact: true })).toBeVisible();
  await expect(row).toContainText("2 켤레");
  await expect(confirm.getByRole("button", { name: "발주 연결 해제" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toHaveLength(0);
});
