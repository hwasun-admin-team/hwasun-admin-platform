import { expect, test } from "@playwright/test";
import { openInventoryEvidence, pasteInventoryEvidence } from "../document-support/open-inventory-evidence";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { encodeInventoryOrder } from "../../src/inventory-orders";
import { at, itemRecord, itemId } from "../smart-inventory-fixtures";

test("a blurred receipt needs just a name and posts the displayed defaults without inventing a price", async ({ page }) => {
  await openInventoryEvidence(page);
  const today = await page.evaluate(async () => {
    const { parseInventoryEvidenceTables } = await import("/src/inventory-evidence-parser.ts" as string);
    const { seoulToday } = await import("/src/directory-presentation.ts" as string);
    const { workspace } = (window as unknown as EvidenceWindow).evidenceHarness;
    workspace.options.readEvidence = async () => parseInventoryEvidenceTables([{ sheet: "", rows: [
      { row: 1, cells: ["물품명", "규격", "수량", "단위", "단가", "금액"] },
      { row: 2, cells: ["합성 교구", "흐림", "?", "?", "?", "?"], uncertainCells: [1, 2, 3, 4, 5] },
    ] }], { format: "receipt" });
    return seoulToday();
  });
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "synthetic.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l3sAAAAASUVORK5CYII=", "base64"),
  });
  const row = page.locator(".si-receipt-line");
  const name = row.getByLabel("물품명", { exact: true });
  const quantity = row.getByLabel("수량", { exact: true });
  const next = page.getByRole("button", { name: "입고 확정 단계로", exact: true });
  await expect(name).toHaveValue("합성 교구");
  await expect(next).toBeEnabled();
  await name.fill("   ");
  await expect(next).toBeDisabled();
  await name.fill("새 합성 교구");
  await row.getByLabel("구분(분류)").fill("");
  for (const invalid of ["0", "-2", "1.5", "1000001"]) {
    await quantity.fill(invalid);
    await expect(next).toBeDisabled();
  }
  await quantity.fill("");
  await next.click();
  const summary = page.getByRole("region", { name: "실수령 물품 요약표" });
  await expect(summary).toContainText("1 개");
  await expect(page.locator(".si-posting-summary")).toContainText(today);
  await expect(page.locator(".si-posting-summary")).toContainText("입고 금액 미확인");
  const confirm = page.locator("#oi-purchase-confirm");
  await confirm.check();
  const finalCount = page.getByLabel("1행 실수령 수량");
  await finalCount.fill("0");
  await expect(confirm).toBeDisabled();
  await finalCount.fill("");
  await expect(confirm).not.toBeChecked();
  await confirm.check();
  await page.getByRole("button", { name: "등록 · QR 라벨 받기" }).click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  const posted = await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { calls: h.calls, labels: h.pdfs, transactions: h.snapshot.transactions };
  });
  expect(posted.calls).toMatchObject([{ command: { type: "receive", date: today, vendor: "", lines: [
    { item: { name: "새 합성 교구", spec: "", unit: "개" }, category: "기타", quantity: 1, unitPrice: null },
  ] } }]);
  expect(posted.labels).toMatchObject([[{ name: "새 합성 교구", unit: "개", quantity: 1, acquiredOn: today }]]);
  expect(posted.transactions).toMatchObject([{ priceKnown: [false] }]);
});

test("review total, labels and stock exclude parsed and manually added shipping fees", async ({ page }) => {
  await openInventoryEvidence(page);
  await pasteInventoryEvidence(page, "물품명\t수량\t단가\t금액\n합성 택배용 박스\t0\t2300\t2300\n택배비\t1\t3000\t3000\n합계\t5300");
  const rows = page.locator(".si-receipt-line");
  await expect(rows).toHaveCount(1);
  const next = page.getByRole("button", { name: "입고 확정 단계로", exact: true });
  await expect(next).toBeDisabled();
  await rows.first().getByLabel("수량", { exact: true }).fill("");
  await page.locator("#oi-purchase-lines").click();
  await rows.last().getByLabel("물품명", { exact: true }).fill("배송비");
  await rows.last().getByLabel("단가(선택)").fill("3000");
  await expect(rows.last()).toContainText("입고 및 합계 제외");
  await expect(page.locator("#si-gpt-totals")).toContainText("검수 합계2,300원");
  await next.click();
  await expect(page.locator(".si-posting-summary")).toContainText("입고할 물품 1행");
  await expect(page.locator(".si-posting-summary")).toContainText("확인된 입고 금액 2,300원");
  await page.locator("#oi-purchase-confirm").check();
  await page.getByRole("button", { name: "등록 · QR 라벨 받기" }).click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  const posted = await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { calls: h.calls, labels: h.pdfs, items: h.snapshot.operations.items };
  });
  expect(posted.calls).toMatchObject([{ command: { lines: [{ quantity: 1, unitPrice: 2300 }] } }]);
  expect(posted.labels).toMatchObject([[{ name: "합성 택배용 박스", quantity: 1 }]]);
  expect(posted.items).toHaveLength(1);
});

test("deleting the last manually pasted line blocks confirmation and undo restores its edited values", async ({ page }) => {
  await openInventoryEvidence(page);
  await pasteInventoryEvidence(page, "분류\t물품명\t규격\t단위\t수량\t단가\t취득일\t거래처\n문구\t합성 연필\tHB\t자루\t3\t500\t2031-04-09\t합성 문구점");
  const row = page.locator(".si-receipt-line");
  const name = row.getByRole("textbox", { name: "물품명", exact: true });
  const quantity = row.getByRole("spinbutton", { name: "수량", exact: true });
  await quantity.fill("5");
  await row.getByRole("button", { name: "1행 삭제", exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(page.locator("#oi-purchase-lines")).toBeFocused();
  const next = page.getByRole("button", { name: "입고 확정 단계로", exact: true });
  await expect(next).toBeDisabled();
  const undo = page.getByRole("button", { name: "삭제 취소", exact: true });
  await undo.click();
  await expect(undo).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("합성 연필");
  await expect(quantity).toHaveValue("5");
  await expect(next).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toHaveLength(0);
});

test("inline receipt stages retain the selected evidence and edited package quantity up to one confirmed receipt", async ({ page }) => {
  await openInventoryEvidence(page);
  const upload = page.locator(".si-receive[data-intake-stage=upload]");
  const steps = page.getByRole("list", { name: "물품 등록 흐름" });
  const reviewStep = steps.getByRole("button", { name: "2단계 품목 검수", exact: true });
  const confirmStep = steps.getByRole("button", { name: "3단계 입고 확정", exact: true });
  await expect(reviewStep).toBeDisabled();
  await expect(confirmStep).toBeDisabled();
  await reviewStep.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#si-notice")).toContainText("증빙에서 품목을 읽거나");
  await expect(upload).toBeVisible();
  await upload.locator("#oi-receipt-file").setInputFiles({
    name: "합성-포장.csv", mimeType: "text/csv",
    buffer: Buffer.from("분류,물품명,규격,단위,수량,단가,취득일,거래처\n사무용품,합성 커피,280개,팩,3,52600,2031-04-09,합성 공급처"),
  });
  const review = page.locator(".si-receive[data-intake-stage=review]");
  const quantity = review.getByRole("spinbutton", { name: "수량", exact: true });
  await expect(quantity).toHaveValue("3");
  await quantity.fill("1");
  await steps.getByRole("button", { name: "1단계 증빙 준비", exact: true }).click();
  await expect(upload.getByRole("list", { name: "증빙 파일 목록" })).toContainText("합성-포장.csv");
  await expect(confirmStep).toBeDisabled();
  await reviewStep.click();
  await expect(quantity).toHaveValue("1");
  await confirmStep.click();
  const confirm = page.locator(".si-receive[data-intake-stage=confirm]");
  const summary = confirm.getByRole("region", { name: "입고 확정 요약" });
  await expect(summary.getByRole("columnheader")).toHaveText(["연번", "물품명", "규격", "수량", "단가", "금액"]);
  await expect(summary).toContainText("등록 시 부여");
  await expect(summary).toContainText("합성 커피 280개입");
  await expect(summary).toContainText("1 팩");
  const totals = summary.getByRole("region", { name: "실수령 물품 요약표" });
  expect(await totals.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(summary).toContainText("확인된 입고 금액 52,600원");
  await expect(confirm.getByRole("button", { name: "등록 · QR 라벨 받기" })).toBeDisabled();
  await reviewStep.click();
  await expect(quantity).toHaveValue("1");
  await expect(review).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toHaveLength(0);
  await review.getByRole("button", { name: "입고 확정 단계로" }).click();
  await confirm.locator("#oi-purchase-confirm").check();
  await confirm.getByRole("button", { name: "등록 · QR 라벨 받기" }).click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls.map(call => call.command))).toMatchObject([{
    type: "receive", vendor: "합성 공급처", lines: [{ item: { name: "합성 커피 280개입" }, quantity: 1, unitPrice: 52600 }],
  }]);
});

test("the visible evidence remove button cancels an active read and allows the same file to be added again", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.holdReader = true; });
  const file = { name: "합성-다시첨부.csv", mimeType: "text/csv",
    buffer: Buffer.from("분류,물품명,규격,단위,수량,단가,취득일,거래처\n문구,합성 연필,B,자루,3,500,2031-04-09,합성 문구점") };
  const input = page.locator("#oi-receipt-file");
  await input.setInputFiles(file);
  await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.releases.length)).toBe(1);
  const remove = page.getByRole("button", { name: file.name + " 파일 목록에서 제거", exact: true });
  await expect(remove).toHaveText("×");
  await expect(remove).toBeEnabled();
  await remove.click();
  await expect(remove).toHaveCount(0);
  await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
  expect(await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const aborted = h.signals.at(-1)?.aborted;
    h.releases.shift()?.();
    return aborted;
  })).toBe(true);

  await input.setInputFiles(file);
  await expect(page.locator(".si-receive").getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("3");
  await expect(page.locator(".si-evidence-manager")).not.toHaveAttribute("open", "");
  await expect(remove).toBeVisible();
  page.once("dialog", dialog => dialog.dismiss());
  await remove.click();
  await expect(remove).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await remove.click();
  await expect(remove).toHaveCount(0);
  await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls.length)).toBe(0);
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
  await pasteInventoryEvidence(page, `물품명\t규격\t단위\t수량\t단가\t취득일\t거래처\n${item.data.name}\t${item.data.spec}\t${item.data.unit}\t5\t2500\t2031-04-09\t합성 문구`);
  const review = page.locator(".si-receive[data-intake-stage=review]");
  await expect(review.locator('[data-field="name"] .si-sheet-linked-name')).toHaveText(item.data.name);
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
  const reviewBalance = review.locator(".si-order-quantities dl");
  await expect(reviewBalance).toHaveText("발주 수량5 켤레누적 입고0 켤레이번 입고5 켤레입고 후 남을 수량0 켤레");
  await expect(review.getByRole("button", { name: "＋ 행 추가" })).toBeDisabled();
  await expect(review.getByRole("button", { name: "1행 삭제", exact: true })).toBeDisabled();
  const quantity = review.getByRole("spinbutton", { name: "수량", exact: true });
  await expect(quantity).toHaveValue("5");
  await quantity.fill("2");
  await expect(reviewBalance).toHaveText("발주 수량5 켤레누적 입고0 켤레이번 입고2 켤레입고 후 남을 수량3 켤레");
  await review.getByRole("button", { name: "입고 확정 단계로" }).click();
  const confirm = page.locator(".si-receive[data-intake-stage=confirm]");
  const row = confirm.getByRole("row", { name: /시험용 장갑/ });
  await expect(row.getByRole("cell", { name: "11", exact: true })).toBeVisible();
  await expect(row).toContainText("2 켤레");
  await expect(confirm.locator(".si-order-quantities dl")).toHaveText("발주 수량5 켤레누적 입고0 켤레이번 입고2 켤레입고 후 남을 수량3 켤레");
  await confirm.getByRole("button", { name: "발주 연결 해제" }).click();
  await expect(confirm.locator(".si-order-quantities dl")).toHaveCount(0);
  await expect(confirm.getByRole("button", { name: "발주 연결", exact: true })).toBeVisible();
  await confirm.getByRole("button", { name: "검수표 수정" }).click();
  await expect(review.locator('[data-field="name"] .si-sheet-linked-name')).toHaveText(item.data.name);
  await expect(quantity).toHaveValue("2");
  await expect(review.getByRole("button", { name: "＋ 행 추가" })).toBeEnabled();
  await expect(review.getByRole("button", { name: "1행 삭제", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toHaveLength(0);
});

test("save without labels preserves the receipt on retry and prints only on a later request", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.locator("#oi-receipt-file").setInputFiles({ name: "합성-인쇄선택.csv", mimeType: "text/csv",
    buffer: Buffer.from("분류,물품명,규격,단위,수량,단가,취득일,거래처\n문구,합성 연필,B,자루,3,500,2031-04-09,합성 문구점") });
  await page.getByRole("button", { name: "입고 확정 단계로" }).click();
  const save = page.getByRole("button", { name: "라벨 없이 입고 확정" });
  await expect(save).toBeDisabled();
  await page.locator("#oi-purchase-confirm").check();
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.uncertain = true; });
  await save.click();
  await page.getByRole("button", { name: "같은 요청 결과 다시 확인" }).click();
  await expect(page.locator("#si-notice")).toContainText("입고를 확정했습니다.");
  await expect(page.locator("#si-tab-receive")).toHaveAttribute("aria-selected", "true");
  const posted = await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { attempts: h.calls, purchases: h.snapshot.operations.purchases, uploads: h.uploads.length, pdfs: h.pdfs.length };
  });
  expect(posted.attempts).toHaveLength(2);
  expect(posted.attempts[0]).toEqual(posted.attempts[1]);
  expect(posted.purchases).toHaveLength(1);
  expect(posted.purchases[0].data.lines[0].quantity).toBe(3);
  expect(posted.uploads).toBe(1); expect(posted.pdfs).toBe(0);
  await page.locator("#si-tab-items").click();
  await page.locator("#si-receipt-rack-pdf").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.pdfs.length)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls.length)).toBe(2);
});

test("a gap in printed serials prompts comparison without inventing a product or losing the next name", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "합성-이름목록.csv", mimeType: "text/csv",
    buffer: Buffer.from("연번,제품명\n01,접는 자\n03,스티커"),
  });
  await expect(page.locator(".si-ordinal-review")).toContainText("01 → 03");
  await expect(page.locator(".si-receipt-line .si-receipt-unread")).toHaveCount(0);
  const names = page.getByRole("textbox", { name: "물품명", exact: true });
  await expect(names).toHaveCount(2);
  await expect(names.first()).toHaveValue("접는 자");
  await expect(names.last()).toHaveValue("스티커");
  await expect(page.getByRole("spinbutton", { name: "수량", exact: true }).first()).toHaveValue("");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);
});
