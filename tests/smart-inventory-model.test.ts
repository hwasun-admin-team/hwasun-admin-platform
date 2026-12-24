import { expect, it } from "vitest";
import { inventoryStockRows } from "../src/inventory-stock-model";
import { stockQuantity } from "../src/operations-model";
import { encodeInventoryItemQR, encodeInventoryRecipientQR, inventoryKnownAmount, parseInventoryCommand, parseInventoryQR, parseInventoryReceipt, parseInventoryResolve, parseInventorySnapshot } from "../src/smart-inventory-model";
import { actor, at, command, item, itemId, itemRecord, itemResolution, learnerId, movementId, projectId, purchaseId, receipt, requestId, scope, snapshot, token } from "./smart-inventory-fixtures";

it("accepts opaque project-bound QR codes and scopes old item labels without accepting bare IDs or recipient confusion", () => {
  expect(parseInventoryQR(encodeInventoryItemQR(projectId, itemId), projectId, "item")).toEqual({ kind: "item", projectId, value: itemId, legacy: false });
  expect(parseInventoryQR(encodeInventoryRecipientQR(projectId, token), projectId, "recipient")).toMatchObject({ kind: "recipient", value: token });
  expect(parseInventoryQR(`hwasun:item:${itemId}`, projectId)).toEqual({ kind: "item", projectId, value: itemId, legacy: true });
  expect(() => parseInventoryQR(encodeInventoryItemQR(actor, itemId), projectId)).toThrow("다른 프로젝트");
  expect(() => parseInventoryQR(encodeInventoryItemQR(projectId, itemId), projectId, "recipient")).toThrow("수령인 QR");
  for (const invalid of [itemId, `https://example.test/${itemId}`, `hwasun:item:${itemId}:extra`, "x".repeat(257)]) expect(() => parseInventoryQR(invalid, projectId)).toThrow();
});

it("accepts only bounded batches of distinct movements for named roster recipients", () => {
  const line = { id: movementId, itemId, expectedItemRevision: 1, recipientId: learnerId, quantity: 2 };
  const batch = { type: "dispatchBatch", id: purchaseId, date: "2026-12-14", reason: "대장 배부", lines: [line] };
  expect(parseInventoryCommand(batch)).toEqual(batch);
  for (const lines of [[], [line, line], [{...line,recipientToken:token}], [{...line,quantity:0}],
    [{...line,expectedItemRevision:0}], [{...line,recipientId:""}], Array.from({length:101}, (_,i) => ({
      ...line,id:`a8000000-0000-4000-8000-${String(i).padStart(12,"0")}`,
    }))]) expect(() => parseInventoryCommand({...batch,lines})).toThrow();
});

it("clones exact commands, rejects authority injection and unsafe quantities, and preserves unknown prices separately from zero", () => {
  const original = command(); const parsed = parseInventoryCommand(original);
  if (original.type === "saveItem") original.data.name = "mutated after click";
  expect(parsed).toMatchObject({ data: { name: "시험용 장갑" } });
  expect(() => parseInventoryCommand({ ...command(), canAdminister: true })).toThrow();
  const receive = { type: "receive", id: purchaseId, date: "2026-11-12", vendor: "", documentType: "manual", evidenceId: null, reference: "", notes: "", lines: [{ itemId, expectedItemRevision: 0, item: item(), category: "", quantity: 2, unitPrice: null }] };
  expect(parseInventoryCommand(receive)).toMatchObject({ lines: [{ unitPrice: null, category: "" }] });
  for (const quantity of [0, 1.5, 1000001, Number.MAX_SAFE_INTEGER]) expect(() => parseInventoryCommand({ ...receive, lines: [{ ...receive.lines[0], quantity }] })).toThrow();
  expect(() => parseInventoryCommand({ ...receive, lines: [{ ...receive.lines[0], quantity: 1000000, unitPrice: 10000000000 }] })).toThrow();
});

it("binds a dispatch to exactly one roster recipient or QR token", () => {
  const base = { type: "dispatch", id: movementId, date: "2026-11-24", itemId, expectedItemRevision: 1, quantity: 1, reason: "Synthetic dispatch" };
  for (const target of [{ recipientId: learnerId }, { recipientToken: token }]) {
    expect(parseInventoryCommand({ ...base, ...target })).toEqual({ ...base, ...target });
  }
  for (const target of [{}, { recipientId: "이름" }, { recipientId: learnerId, recipientToken: token }]) {
    expect(() => parseInventoryCommand({ ...base, ...target })).toThrow();
  }
});

it("binds snapshot, resolution and acknowledgement actor/project/target/revision instead of trusting lookalike replies", () => {
  expect(parseInventorySnapshot(snapshot(), scope)).toEqual(snapshot());
  expect(() => parseInventorySnapshot({ ...snapshot(), actorId: itemId }, scope)).toThrow();
  expect(() => parseInventorySnapshot({ ...snapshot(), projectId: itemId }, scope)).toThrow();
  expect(() => parseInventorySnapshot({ ...snapshot(), privateRows: [] }, scope)).toThrow();
  expect(parseInventoryReceipt(receipt(), scope, requestId, command())).toEqual(receipt());
  for (const changes of [{ revision: 99 }, { requestId: actor }, { actorId: itemId }, { id: learnerId }, { qrToken: token }]) expect(() => parseInventoryReceipt({ ...receipt(), ...changes }, scope, requestId, command())).toThrow();
  expect(parseInventoryResolve(itemResolution(), scope, { kind: "item", projectId, value: itemId, legacy: false })).toEqual(itemResolution());
  expect(() => parseInventoryResolve(itemResolution(), scope, { kind: "item", projectId, value: learnerId, legacy: false })).toThrow();
});

it("only accepts unique, timed trash entries for current shared shortage exclusions", () => {
  const source = snapshot();
  source.operations.items.push(itemRecord());
  source.itemMetadata.push({ itemId, category: "소모품" });
  const entry = { itemId, expiresAt: at };
  const result = { ...source, shortageAlertExclusions: [itemId], shortageAlertTrash: [entry] };
  expect(parseInventorySnapshot(result, scope)).toEqual(result);
  expect(() => parseInventorySnapshot({ ...source, shortageAlertTrash: [] }, scope)).toThrow();
  expect(() => parseInventorySnapshot({ ...result, shortageAlertExclusions: [] }, scope)).toThrow();
  for (const invalid of [[entry, entry], [{ ...entry, expiresAt: null }], [{ ...entry, expiresAt: "tomorrow" }],
    [{ ...entry, itemId: learnerId }], [{ ...entry, privateData: "extra" }]]) {
    expect(() => parseInventorySnapshot({ ...result, shortageAlertTrash: invalid }, scope)).toThrow();
  }
});

it("allows sanitized recipients-only data and rejects contact or unrelated program leaks", () => {
  const result = snapshot(); result.permissions.recipients = false;
  result.operations.learners.push({ id: learnerId, revision: 1, updatedAt: at, updatedBy: actor, data: { institutionNumber: "", name: "수령인", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" } });
  expect(parseInventorySnapshot(result, scope).operations.learners[0].data.institutionNumber).toBe("");
  result.operations.learners[0].data.name = "접근 불가 이름";
  expect(() => parseInventorySnapshot(result, scope)).toThrow();
  result.operations.learners[0].data.name = "수령인"; result.operations.learners[0].data.phone = "010-0000-0000";
  expect(() => parseInventorySnapshot(result, scope)).toThrow();
});

it("accepts an actor-bound receiving catalog and refuses unrelated ledger data in that response", () => {
  const result = snapshot();
  result.permissions = { read: false, write: false, recipients: false, receive: true };
  result.operations.items.push(itemRecord());
  result.itemMetadata.push({ itemId, category: "소모품" });
  result.stockExpiries = [];
  expect(parseInventorySnapshot(result, scope)).toEqual(result);
  expect(() => parseInventorySnapshot({ ...result, permissions: { ...result.permissions, receive: undefined } }, scope)).toThrow();
  expect(() => parseInventorySnapshot({ ...result, permissions: { ...result.permissions, receive: false } }, scope)).toThrow();
  const catalog = { ...result, groups: [], quarterlyAudits: [], itemRegistrations: [{ itemId, registeredAt: null }] };
  expect(parseInventorySnapshot(catalog, scope)).toEqual(catalog);
  expect(() => parseInventorySnapshot({ ...catalog, itemRegistrations: [{ itemId, registeredAt: at }] }, scope)).toThrow("입고 업무 범위");
  const independentWriter = { ...result, permissions: { read: true, write: true, recipients: false, receive: false } };
  expect(parseInventorySnapshot(independentWriter, scope).permissions).toEqual(independentWriter.permissions);
  result.operations.learners.push({ id: learnerId, revision: 1, updatedAt: at, updatedBy: actor,
    data: { institutionNumber: "", name: "수령인", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" } });
  expect(() => parseInventorySnapshot(result, scope)).toThrow("입고 업무 범위");
});

it("calculates corrected current records and excludes canceled transactions while reporting unknown-price lines", () => {
  const result = snapshot(); result.operations.items.push(itemRecord()); result.itemMetadata.push({ itemId, category: "" });
  const purchase = { id: purchaseId, revision: 2, updatedAt: at, updatedBy: actor, data: { date: "2026-11-12", vendor: "", documentType: "manual" as const, evidenceId: null, reference: "", notes: "", lines: [{ itemId, quantity: 8, unitPrice: 0 }, { itemId, quantity: 2, unitPrice: 0 }, { itemId, quantity: 3, unitPrice: 100 }] } };
  result.operations.purchases.push(purchase); result.transactions.push({ entity: "purchase", record: purchase, voided: false, priceKnown: [false, true, true] });
  const canceled = { id: movementId, revision: 2, updatedAt: at, updatedBy: actor, data: { date: "2026-11-12", itemId, learnerId: null, kind: "adjust" as const, quantity: -2, reason: "합성 시험 취소" } };
  result.transactions.push({ entity: "movement", record: canceled, voided: true });
  const parsed = parseInventorySnapshot(result, scope);
  expect(stockQuantity(parsed.operations, itemId)).toBe(13);
  expect(inventoryKnownAmount(parsed)).toEqual({ amount: 300, unknownLines: 1 });
  result.operations.movements.push(canceled); expect(() => parseInventorySnapshot(result, scope)).toThrow("취소 상태");
});

it("preserves multiple audit entries in one receipt request but rejects duplicate event identities", () => {
  const result = snapshot(); const event = { requestId, entity: "item" as const, id: itemId, revision: 1, action: "receive", actorId: actor, at, reason: "입고" };
  result.events.push(event, { ...event, entity: "purchase", id: purchaseId });
  expect(parseInventorySnapshot(result, scope).events).toHaveLength(2);
  result.events.push(event); expect(() => parseInventorySnapshot(result, scope)).toThrow("중복");
});

it("pairs active and canceled transactions by entity as well as ID and detects unmatched records", () => {
  const result = snapshot();
  result.operations.items.push(itemRecord());
  result.itemMetadata.push({ itemId, category: "" });
  const common = { id: purchaseId, revision: 1, updatedAt: at, updatedBy: actor };
  const purchase = { ...common, data: { date: "2026-11-12", vendor: "", documentType: "manual" as const, evidenceId: null,
    reference: "", notes: "", lines: [{ itemId, quantity: 2, unitPrice: 100 }] } };
  const movement = { ...common, data: { date: "2026-11-12", itemId, learnerId: null, kind: "adjust" as const, quantity: -1, reason: "합성 정정" } };
  result.operations.purchases.push(purchase);
  result.operations.movements.push(movement);
  const inbound = { entity: "purchase" as const, record: purchase, voided: false, priceKnown: [true] };
  const correction = { entity: "movement" as const, record: movement, voided: false };
  result.transactions = [correction, inbound];
  expect(parseInventorySnapshot(result, scope).transactions).toHaveLength(2);
  expect(() => parseInventorySnapshot({ ...result, transactions: [inbound] }, scope)).toThrow("배부 상태 정보");
  expect(() => parseInventorySnapshot({ ...result, transactions: [correction] }, scope)).toThrow("입고 상태 정보");
  expect(() => parseInventorySnapshot({ ...result, transactions: [inbound, inbound, correction] }, scope)).toThrow("중복");
  expect(() => parseInventorySnapshot({ ...result, transactions: [inbound, { ...correction, record: { ...movement, revision: 2 } }] }, scope)).toThrow("취소 상태");
  result.operations.movements = [];
  result.transactions = [{ ...correction, voided: true }, inbound];
  expect(parseInventorySnapshot(result, scope).transactions[0].voided).toBe(true);
});

it("validates correction fields and binds both purchase and movement acknowledgements to the original transaction",()=>{
 const movement={type:"correctTransactionLine",entity:"movement",id:movementId,expectedRevision:1,lineIndex:null,itemId,learnerId,quantity:3,reason:"  합성 증빙 확인  "};
 const purchase={type:"correctTransactionLine",entity:"purchase",id:purchaseId,expectedRevision:1,lineIndex:0,itemId,quantity:1,unitPrice:null,reason:"합성 가격 정정"};
 for(const value of [movement,purchase]){
  const checked=parseInventoryCommand(value);
  expect(checked).toMatchObject({reason:value.reason.trim()});
  const result=receipt(checked);
  expect(parseInventoryReceipt(result,scope,requestId,checked).id).toBe(value.id);
  expect(()=>parseInventoryReceipt({...result,id:learnerId},scope,requestId,checked)).toThrow();
 }
 for(const fields of [{unitPrice:-5},{lineIndex:-1},{quantity:0},{unitPrice:10000000000,quantity:1000000},{reason:"   "},{learnerId}]){
  expect(()=>parseInventoryCommand({...purchase,...fields})).toThrow();
 }
 expect(()=>parseInventoryCommand({...movement,lineIndex:0})).toThrow();
});

it("keeps expiry dates bound to the active purchase line or the specified item", () => {
  const ledger = snapshot();
  ledger.operations.items.push(itemRecord());
  const received = { id: purchaseId, revision: 1, updatedAt: at, updatedBy: actor, data: {
    date: "2026-11-12", vendor: "", documentType: "manual" as const, evidenceId: null,
    reference: "", notes: "", lines: [{ itemId, quantity: 2, unitPrice: 0 }],
  } };
  ledger.operations.purchases.push(received);
  ledger.transactions.push({ entity: "purchase", record: received, priceKnown: [false], voided: false });
  const dated = { itemId, purchaseId, lineIndex: 0, expiresOn: "2028-02-29" };
  const existing = { ...dated, purchaseId: null, lineIndex: null };
  expect(parseInventorySnapshot(ledger, scope)).not.toHaveProperty("stockExpiries");
  expect(parseInventorySnapshot({ ...ledger, stockExpiries: [dated, existing] }, scope).stockExpiries).toEqual([dated, existing]);
  for (const invalid of [{ ...dated, expiresOn: "2027-02-29" }, { ...dated, lineIndex: 1 }, { ...dated, purchaseId: null }, { ...dated, itemId: learnerId }]) {
    expect(() => parseInventorySnapshot({ ...ledger, stockExpiries: [invalid] }, scope)).toThrow();
  }
  expect(() => parseInventorySnapshot({ ...ledger, stockExpiries: [dated, dated] }, scope)).toThrow();
});

it("preserves quick origins after receipt cancellation and distinguishes formalized items from missing legacy metadata", () => {
  const base = snapshot();
  base.operations.items = [itemRecord()];
  const purchase = { id: purchaseId, revision: 1, updatedAt: at, updatedBy: actor, data: {
    date: "2026-11-12", vendor: "", documentType: "manual" as const, evidenceId: null, reference: "", notes: "",
    lines: [{ itemId, quantity: 2, unitPrice: 0 }],
  } };
  base.transactions = [{ entity: "purchase", record: purchase, voided: true, priceKnown: [false] }];
  const purpose = { id: requestId, name: "보석십자수" };
  const origin = { itemId, purposeId: purpose.id, quickPurchaseId: purchaseId, formalizedAt: null };
  const extended = { ...base, purposeGroups: [purpose], itemPurposes: [origin] };
  expect(inventoryStockRows(parseInventorySnapshot(extended, scope))[0]).toMatchObject({ purposeName: purpose.name, quick: true, stock: 0 });
  for (const input of [base, { ...extended, itemPurposes: [] },
    { ...extended, itemPurposes: [{ ...origin, purposeId: null, formalizedAt: at }] }]) {
    expect(inventoryStockRows(parseInventorySnapshot(input, scope))[0]).toMatchObject({ purposeId: null, quick: false });
  }
  for (const invalid of [
    { ...base, purposeGroups: [] }, { ...base, itemPurposes: [] },
    { ...extended, purposeGroups: [purpose, purpose] }, { ...extended, itemPurposes: [origin, origin] },
    { ...extended, itemPurposes: [{ ...origin, itemId: requestId }] },
    { ...extended, itemPurposes: [{ ...origin, purposeId: itemId }] },
    { ...extended, itemPurposes: [{ ...origin, quickPurchaseId: itemId }] },
    { ...extended, itemPurposes: [{ ...origin, quickPurchaseId: null, formalizedAt: at }] },
    { ...extended, itemPurposes: [{ ...origin, quickPurchaseId: null, purposeId: null }] },
  ]) expect(() => parseInventorySnapshot(invalid, scope)).toThrow();
});
it("normalizes purpose names and accepts bulk unassignment only for a bounded distinct selection", () => {
  const guard = { id: requestId, expectedInventoryRevision: 3 };
  const create = { type: "createPurposeGroup", ...guard, name: " 보석십자수 " };
  expect(parseInventoryCommand(create)).toEqual({ ...create, name: "보석십자수" });
  for (const name of ["", "기타 (용도 지정 없음)", "줄\n바꿈", "가".repeat(81)])
    expect(() => parseInventoryCommand({ ...create, name })).toThrow();
  const assign = { type: "assignItemPurpose", purposeId: null, itemIds: [itemId], ...guard };
  expect(parseInventoryCommand(assign)).toEqual(assign);
  for (const itemIds of [[], [itemId, itemId], [false], Array(501).fill(itemId)])
    expect(() => parseInventoryCommand({ ...assign, itemIds })).toThrow();
  expect(() => parseInventoryCommand({ type: "formalizeQuickItem", ...guard, formalizedAt: at })).toThrow();
});
