import { expect, test, type Page } from "@playwright/test";
import type { InventoryCommand } from "../../src/smart-inventory-types";
import { actors, educationOrigin, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryWorkbench, reviewItems, reviewNames, reviewStock } from "./inventory-review-fixture";

const stamp = "2026-11-19T03:15:00.000Z";
const recipients = ["86000000-0000-4000-8000-000000000001", "86000000-0000-4000-8000-000000000002"];
const movementId = "85000000-0000-4000-8000-000000000001";
type Correction = Extract<InventoryCommand, { type: "correctTransactionLine" }>;

async function openJournal(page: Page, options: { recipients?: boolean; write?: boolean } = {}) {
  const writable = options.write !== false;
  const mock = await mockInventoryReview(page, writable);
  const state = mock.data.get(projects.first)!;
  state.lineCorrections = true;
  state.permissions.recipients = !!options.recipients;
  if (options.recipients) {
    state.recipients = recipients.map((id, index) => ({ id, name: "합성 수령 " + (index + 1), institutionNumber: "TEST-" + index, qrToken: null, qrRevision: 0 }));
    state.operations.learners = state.recipients.map(row => ({ id: row.id, revision: 1, updatedAt: stamp, updatedBy: actors.a,
      data: { institutionNumber: row.institutionNumber, name: row.name, phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" } }));
  } else {
    state.operations.learners = [{ id: recipients[0], revision: 1, updatedAt: stamp, updatedBy: actors.a, data: {
      name: "수령인", institutionNumber: "", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" } }];
  }
  const movement = { id: movementId, revision: 1, updatedAt: stamp, updatedBy: actors.a,
    data: { itemId: reviewItems[0], date: "2026-11-19", kind: "issue" as const, quantity: 2, learnerId: recipients[0], reason: "합성 배부" } };
  state.operations.movements.push(structuredClone(movement));
  state.transactions.push({ entity: "movement", record: movement, voided: false });
  const commands: Correction[] = [];
  await page.route(educationOrigin + "/rest/v1/rpc/portal_inventory_command_v1", async route => {
    const body = route.request().postDataJSON(), cmd = body.p_command as Correction;
    expect(body.p_project_id).toBe(projects.first);
    expect(body.p_expected_actor_id).toBe(actors.a);
    expect(cmd.type).toBe("correctTransactionLine");
    expect(writable).toBe(true);
    commands.push(structuredClone(cmd));
    const tx = state.transactions.find(row => row.entity === cmd.entity && row.record.id === cmd.id)!;
    if (cmd.expectedRevision !== tx.record.revision || tx.voided) {
      return route.fulfill({ status: 409, json: { code: "40001", message: "Synthetic revision conflict" } });
    }
    if (tx.entity === "purchase" && cmd.entity === "purchase") {
      tx.record.data.lines[cmd.lineIndex] = { itemId: cmd.itemId, quantity: cmd.quantity, unitPrice: cmd.unitPrice ?? 0 };
      tx.priceKnown[cmd.lineIndex] = cmd.unitPrice !== null;
      tx.record.revision++;
      state.operations.purchases = [structuredClone(tx.record)];
    } else if (tx.entity === "movement" && cmd.entity === "movement") {
      Object.assign(tx.record.data, { itemId: cmd.itemId, quantity: cmd.quantity, learnerId: cmd.learnerId });
      tx.record.revision++;
      state.operations.movements = [structuredClone(tx.record)];
    } else throw new Error("Synthetic journal entry mismatch");
    state.events.push({ requestId: body.p_request_id, id: cmd.id, action: cmd.type, entity: cmd.entity, actorId: actors.a, at: stamp, revision: tx.record.revision, reason: cmd.reason });
    state.revision++;
    return route.fulfill({ json: { contractVersion: state.contractVersion, projectId: state.projectId, actorId: actors.a,
      requestId: body.p_request_id, entity: cmd.entity, id: cmd.id, revision: tx.record.revision, qrToken: null } });
  });
  await openInventoryWorkbench(page);
  await page.getByRole("tab", { name: "최근 입출고" }).click();
  const shortcuts = page.getByRole("group", { name: "전표 빠른 조회" });
  await expect(shortcuts).toBeVisible();
  return { state, commands, shortcuts };
}

test("a receipt correction selects the exact line, previews both item balances and leaves a searchable audit", async ({ page }) => {
  const { state, commands, shortcuts } = await openJournal(page);
  await shortcuts.getByRole("button", { name: /원본 미연결 입고.*1건/ }).click();
  await page.getByRole("button", { name: "전표 보기" }).click();
  const detail = page.getByRole("dialog", { name: "입출고 전표 상세" });
  await detail.getByRole("listitem").filter({ hasText: reviewNames[1] }).getByRole("button", { name: "내용 정정" }).click();
  const edit = page.getByRole("dialog", { name: "전표 내용 정정" });
  await expect(edit).toContainText("입고 2행");
  await edit.getByLabel("정정할 물품").selectOption(reviewItems[2]);
  await edit.getByLabel("수정 수량").fill("4");
  await edit.getByLabel("수정 단가(원)").fill("");
  const impact = edit.getByRole("region", { name: "정정 후 보유 수량" });
  await expect(impact).toContainText("8 → 0 개");
  await expect(impact).toContainText("0 → 4 개");
  await expect(edit.getByRole("button", { name: "정정 저장" })).toBeDisabled();
  const reason = "합성 검수표 두 번째 품목 대조";
  await edit.getByLabel("정정 사유").fill(reason);
  await edit.getByRole("button", { name: "정정 저장" }).click();
  await expect(edit).toHaveCount(0);
  await expect(shortcuts.getByRole("button", { name: /정정 이력 있는 전표/ })).toContainText("1건");
  expect(commands).toEqual([{ type: "correctTransactionLine", id: state.operations.purchases[0].id, entity: "purchase", expectedRevision: 1, lineIndex: 1, itemId: reviewItems[2], quantity: 4, unitPrice: null, reason }]);
  expect(reviewItems.map(id => reviewStock(state, id))).toEqual([3, 0, 4]);
  await shortcuts.getByRole("button", { name: /정정 이력 있는 전표/ }).click();
  await page.getByLabel("입출고 전표 찾기").fill(reason);
  await page.getByRole("button", { name: "전표 보기" }).click();
  await expect(detail.getByRole("region", { name: "이 전표의 처리 이력" })).toContainText(reason);
  await expect(detail).toContainText("버전 2");
  await expect(detail.getByRole("listitem").filter({ hasText: reviewNames[2] })).toContainText("단가 미기재");
});

test("an issue correction changes the recipient and item while guarding the destination stock", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { state, commands, shortcuts } = await openJournal(page, { recipients: true });
  await shortcuts.getByRole("button", { name: /출고 전표/ }).click();
  await page.getByRole("button", { name: "전표 보기" }).click();
  await page.getByRole("button", { name: "내용 정정" }).click();
  const edit = page.getByRole("dialog", { name: "전표 내용 정정" });
  await expect(edit.getByLabel("정정할 수령인")).toHaveValue(recipients[0]);
  await edit.getByLabel("정정할 수령인").selectOption(recipients[1]);
  await edit.getByLabel("정정할 물품").selectOption(reviewItems[2]);
  await edit.getByLabel("정정 사유").fill("합성 배부 대조");
  await expect(edit.getByRole("alert")).toContainText("보유 수량이 음수");
  await expect(edit.getByRole("button", { name: "정정 저장" })).toBeDisabled();
  await edit.getByLabel("정정할 물품").selectOption(reviewItems[1]);
  await expect(edit.getByRole("region", { name: "정정 후 보유 수량" })).toContainText("3 → 5 개");
  await expect(edit.getByRole("region", { name: "정정 후 보유 수량" })).toContainText("8 → 6 개");
  await edit.getByRole("button", { name: "정정 저장" }).click();
  await expect(page.getByRole("row").filter({ hasText: "합성 수령 2" })).toContainText(reviewNames[1]);
  expect(commands).toEqual([{ type: "correctTransactionLine", entity: "movement", id: movementId, expectedRevision: 1, lineIndex: null, itemId: reviewItems[1], learnerId: recipients[1], quantity: 2, reason: "합성 배부 대조" }]);
  expect(reviewItems.map(id => reviewStock(state, id))).toEqual([5, 6, 0]);
});

test("a stale receipt revision cannot overwrite the current transaction", async ({ page }) => {
  const { state, commands, shortcuts } = await openJournal(page);
  await shortcuts.getByRole("button", { name: /입고 전표/ }).click();
  await page.getByRole("button", { name: "전표 보기" }).click();
  await page.getByRole("button", { name: "내용 정정" }).first().click();
  const edit = page.getByRole("dialog", { name: "전표 내용 정정" });
  await edit.getByLabel("수정 수량").fill("4");
  await edit.getByLabel("정정 사유").fill("합성 동시 정정");
  const tx = state.transactions.find(v => v.entity === "purchase")!;
  tx.record.revision++;
  state.operations.purchases[0].revision = tx.record.revision;
  state.revision++;
  await edit.getByRole("button", { name: "정정 저장" }).click();
  await expect.poll(() => commands.length).toBe(1);
  await expect(edit.getByRole("alert").first()).toBeVisible();
  expect(reviewStock(state, reviewItems[0])).toBe(3);
  expect(state.events).toHaveLength(0);
});

test("recipient-limited writers cannot amend protected journal entries", async ({ page }) => {
  const { commands, shortcuts } = await openJournal(page);
  await shortcuts.getByRole("button", { name: /출고 전표/ }).click();
  await page.getByRole("button", { name: "전표 보기" }).click();
  await expect(page.getByRole("button", { name: "내용 정정" })).toBeDisabled();
  expect(commands).toHaveLength(0);
});

test("read-only users cannot amend receipts", async ({ page: reader }) => {
  const readonly = await openJournal(reader, { write: false });
  await readonly.shortcuts.getByRole("button", { name: /입고 전표/ }).click();
  await reader.getByRole("button", { name: "전표 보기" }).click();
  await expect(reader.getByRole("button", { name: "내용 정정" }).first()).toBeDisabled();
  expect(readonly.commands).toHaveLength(0);
});
