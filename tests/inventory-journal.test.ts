import { expect, it } from "vitest";
import { filterInventoryJournal, inventoryJournal, journalCsvRows, journalDates, journalKinds } from "../src/inventory-journal";
import { inventoryCsv } from "../src/inventory-csv";
import { actor, at, itemId, itemRecord, learnerId, movementId, purchaseId, snapshot } from "./smart-inventory-fixtures";

it("keeps the pack name searchable, unknown prices distinct from zero, and correction records in date order", () => {
  const s = snapshot(), item = itemRecord();
  item.data.name = "합성 커피믹스";
  item.data.spec = "280개";
  s.operations.items = [item];
  s.itemNumbers = [{ itemId, serial: 1, productCode: "26110001" }];
  s.transactions = [
    { entity: "purchase", voided: true, priceKnown: [false], record: {
      id: purchaseId, revision: 2, updatedBy: actor, updatedAt: at,
      data: { vendor: "합성 상사", date: "2026-11-11", reference: "REF-1", evidenceId: null, documentType: "manual", notes: "",
        lines: [{ itemId, quantity: 3, unitPrice: 0 }] },
    } },
    { entity: "movement", voided: false, record: {
      id: movementId, revision: 1, updatedBy: actor, updatedAt: at,
      data: { itemId, date: "2026-11-12", kind: "issue", learnerId, quantity: 1, reason: "합성 소모" },
    } },
  ];
  s.permissions.recipients = false;
  s.recipients = [{ id: learnerId, name: "합성 수령인", institutionNumber: "T-1", qrToken: null, qrRevision: 0 }];
  const [issue, purchase] = inventoryJournal(s);
  expect(issue.party).toBe("수령인 확인 범위 밖");
  expect(issue.search).not.toContain("합성 수령인");
  expect(purchase.products[0]).toMatchObject({ name: "합성 커피믹스 280개입", quantity: 3, price: null });
  expect(purchase.search).toContain("ref-1");
  expect(purchase.search).toContain("26110001");
  expect(purchase.transaction.voided).toBe(true);
  s.permissions.recipients = true;
  expect(inventoryJournal(s, false)[0].search).not.toContain("합성 수령인");
  expect(inventoryJournal(s)[0].party).toBe("합성 수령인");
  const hiddenCsv = inventoryCsv(journalCsvRows(inventoryJournal(s, false)));
  expect(hiddenCsv).toContain("수령인 확인 범위 밖");
  expect(hiddenCsv).not.toContain("합성 수령인");
});

it("shows a shared quantity adjustment in the journal and CSV without changing its stored kind", () => {
  const data = snapshot();
  data.operations.items = [itemRecord()];
  data.transactions = [{ entity: "movement", voided: false, record: {
    id: movementId, revision: 1, updatedBy: actor, updatedAt: at,
    data: { itemId, date: "2026-11-12", kind: "adjust", learnerId: null, quantity: 2, reason: "합성 실사" },
  } }];
  const [row] = inventoryJournal(data);
  expect(row).toMatchObject({ kind: "adjust", party: "공용 물품 처리" });
  expect(journalKinds.adjust).toBe("수량 정정");
  const [header, entry] = journalCsvRows([row]);
  expect(entry[header.indexOf("구분")]).toBe("수량 정정");
  expect(entry[header.indexOf("거래처·수령인")]).toBe("공용 물품 처리");
  expect(entry[header.indexOf("전표번호")]).toBe(movementId);
});

it("uses inclusive Seoul civil dates across year and leap month boundaries", () => {
  const custom = { from: "", to: "2024-02-15" };
  expect(journalDates("custom", "2024-02-05", custom)).toEqual(custom);
  expect(journalDates("all", "2024-02-05", custom)).toEqual({ from: "", to: "" });
  expect(journalDates("fortnight", "2026-01-02", custom)).toEqual({ from: "2025-12-20", to: "2026-01-02" });
  expect(journalDates("month", "2024-02-29", custom)).toEqual({ from: "2024-02-01", to: "2024-02-29" });
});

it("exports exact items from multi-line receipts, honors document filters and preserves unknown prices", () => {
  const data = snapshot(), item = itemRecord();
  const other = { ...item, id: "other", data: { ...item.data, name: "합성 연필" } };
  data.operations.items = [item, other];
  const record = {
    id: purchaseId, revision: 1, updatedBy: actor, updatedAt: at,
    data: { vendor: ' +합성,"거래처"', date: "2026-11-03", reference: "확인-11", evidenceId: null,
      documentType: "manual" as const, notes: "", lines: [
        { itemId: other.id, quantity: 1, unitPrice: 301 }, { itemId, quantity: 3, unitPrice: 0 }, { itemId, quantity: 2, unitPrice: 0 },
      ] },
  };
  data.transactions = [{ entity: "purchase", voided: false, priceKnown: [true, true, false], record },
    { entity: "purchase", voided: true, priceKnown: [true, true, false], record: { ...record, id: "voided" } }];
  const journal = inventoryJournal(data);
  const filters = { kind: "purchase", search: "확인-11", itemId, confirmedOnly: true, from: "2026-11-03", to: "2026-11-03" };
  const scoped = filterInventoryJournal(journal, filters);
  expect(scoped).toHaveLength(1);
  expect(scoped[0].products.map(line => line.itemId)).toEqual([itemId, itemId]);
  expect(journal[0].products).toHaveLength(3);
  const csv = journalCsvRows(scoped);
  expect(csv.slice(1).map(row => row.slice(10, 12))).toEqual([[0, "0"], [null, null]]);
  expect(inventoryCsv(csv)).toContain(`"' +합성,""거래처"""`);
  expect(inventoryCsv(csv)).not.toContain("합성 연필");
  expect(filterInventoryJournal(journal, { ...filters, search: "합성 연필" })).toHaveLength(0);
  expect(filterInventoryJournal(journal, { ...filters, from: "2026-11-04", to: "" })).toHaveLength(0);
  expect(filterInventoryJournal(journal, { ...filters, from: "", to: "2026-11-02" })).toHaveLength(0);
  expect(filterInventoryJournal(journal, { ...filters, kind: "issue" })).toHaveLength(0);
  const voided = filterInventoryJournal(journal, { ...filters, itemId: null, kind: "voided", confirmedOnly: false, search: "합성 연필" });
  expect(voided.map(entry => entry.transaction.record.id)).toEqual(["voided"]);
  expect(journalCsvRows(voided)).toHaveLength(4);
});

it("encodes Korean CSV with BOM and CRLF and preserves numeric outflows separately from untrusted text", () => {
  expect(inventoryCsv([["처리량", "사유"], [-3, "  =SUM(1,2)"], [-2, '\t＋SUM(2,3)'], [null, '글자\n"따옴표"']]))
    .toBe('\uFEFF"처리량","사유"\r\n"-3","\'  =SUM(1,2)"\r\n"-2","\'\t＋SUM(2,3)"\r\n"","글자\n""따옴표"""');
});
