import { describe, expect, it } from "vitest";
import { categoryForSave, groupStockItems, inventoryStockRows, isWorkbenchSupplyCategory, parseInventoryCategory, sortStockItems } from "../src/inventory-stock-model";
import { categoryRowsInDisplayOrder, stockCategoryTree, stockMatchesWords, stockSearchText, stockSearchWords, stockSupportGroups } from "../src/inventory-stock-groups";
import { inventorySupportLabel } from "../src/inventory-support-source";
import { stockExportRows } from "../src/inventory-stock-export";
import { stockQuantity } from "../src/operations-model";
import type { OpsMovement, OpsRecord } from "../src/operations-types";
import type { InventorySnapshot } from "../src/smart-inventory-types";
import { actor, at, itemRecord, snapshot } from "./smart-inventory-fixtures";

function stockSnapshot(): InventorySnapshot {
  const s = snapshot();
  for (const [id, name, category] of [
    ["a", "색연필", "교육 > 미술 > 필기구"], ["b", "가위", "교육 > 미술 > 공작"],
    ["c", "종이", "문구·사무용품"], ["d", "솜", ""],
  ]) {
    const item = itemRecord();
    s.operations.items.push({ ...item, id, data: { ...item.data, name } });
    s.itemMetadata.push({ itemId: id, category });
  }
  function receive(id: string, itemId: string, date: string, quantity: number, price: number | null, voided = false) {
    const row: OpsRecord<"purchase"> = {
      id, revision: 1, updatedAt: at, updatedBy: actor,
      data: { lines: [{ itemId, quantity, unitPrice: price ?? 0 }], date, vendor: "합성 거래처", documentType: "manual", evidenceId: null, reference: "", notes: "" },
    };
    s.transactions.push({ entity: "purchase", record: row, voided, priceKnown: [price !== null] });
    if (!voided) s.operations.purchases.push(row);
  }
  function move(id: string, kind: OpsMovement["kind"], quantity: number, voided = false) {
    const row: OpsRecord<"movement"> = {
      id, revision: 1, updatedAt: at, updatedBy: actor,
      data: { itemId: "a", quantity, date: "2026-11-07", kind, learnerId: null, reason: "" },
    };
    s.transactions.push({ entity: "movement", record: row, voided });
    if (!voided) s.operations.movements.push(row);
  }
  receive("p7", "b", "2026-11-04", 1, 200);
  receive("p3", "a", "2026-11-03", 4, 85);
  receive("p5", "a", "2026-11-04", 1, 0);
  receive("p8", "b", "2026-11-06", 1, null);
  receive("p2", "c", "2026-11-01", 6, 125);
  receive("p1", "c", "2026-11-13", 9, 9900, true);
  move("m1", "issue", 3);
  move("m2", "return", 1);
  move("m3", "adjust", -1);
  move("m4", "issue", 1, true);
  return s;
}

describe("inventory stock browser", () => {
  it("groups and searches supported items by their saved source", () => {
    const s = stockSnapshot();
    expect(stockSupportGroups(inventoryStockRows(s))).toEqual([]);

    s.itemSupports = [
      { itemId: "a", support: { kind: "educationOffice" } },
      { itemId: "b", support: { kind: "other", name: "화순 복지재단" } },
      { itemId: "c", support: { kind: "educationOffice" } },
      { itemId: "missing", support: { kind: "other", name: "별도 기관" } },
    ];
    const rows = inventoryStockRows(s);
    expect(rows.map(row => row.support && inventorySupportLabel(row.support))).toEqual([
      "교육청 지원", "화순 복지재단 지원", "교육청 지원", undefined,
    ]);
    expect(stockSupportGroups(rows).map(([name, members]) => [name, members.map(row => row.item.id)])).toEqual([
      ["교육청", ["a", "c"]],
      ["화순 복지재단", ["b"]],
    ]);
    const search = (query: string) => rows.filter(row => stockMatchesWords(stockSearchText(row), stockSearchWords(query))).map(row => row.item.id);
    expect(search("교육청 색연필")).toEqual(["a"]);
    expect(search("복지재단 지원")).toEqual(["b"]);
    expect(search("지원물품")).toEqual(["a", "b", "c"]);
  });

  it("selects workbench supplies by their saved classification at any level", () => {
    for (const category of [
      "문구·사무용품", "문구/사무", "행정 > 사무 용품 > 복사용지", "소모품 › 인쇄 › 라벨",
      "공통 > 운영 > 소모성 용품", "위생소모품", "생활 > > 일회용품", "운영 > 소모용품",
    ]) {
      expect(isWorkbenchSupplyCategory(parseInventoryCategory(category)), category).toBe(true);
    }
    for (const category of ["", "기타", "도서", "도서 > 교양 > 문학", "비소모품", "비소모성 용품", "사무 > 비품 > 책상"]) {
      expect(isWorkbenchSupplyCategory(parseInventoryCategory(category)), category).toBe(false);
    }
  });

  it("keeps flat, partial and unfamiliar category values intact", () => {
    expect(parseInventoryCategory("  문구/사무  ")).toEqual({ gwan: "", hang: "", mok: "문구/사무" });
    expect(parseInventoryCategory("교육  › 미술> 필기구")).toEqual({ gwan: "교육", hang: "미술", mok: "필기구" });
    expect(parseInventoryCategory("교육>미술")).toEqual({ gwan: "교육", hang: "미술", mok: "" });
    expect(parseInventoryCategory("교육 > > 튜브")).toEqual({ gwan: "교육", hang: "", mok: "튜브" });
    expect(parseInventoryCategory(" > 미술 > 튜브")).toEqual({ gwan: "", hang: "미술", mok: "튜브" });
    expect(parseInventoryCategory("교육>수업>미술>기존값")).toEqual({ gwan: "", hang: "", mok: "교육>수업>미술>기존값" });
  });
  it("uses each current purchase and movement once and retains the latest receipt's price status", () => {
    const s = stockSnapshot(), rows = inventoryStockRows(s);
    for (const row of rows) expect(row.stock).toBe(stockQuantity(s.operations, row.item.id));
    expect(rows[0]).toMatchObject({ stock: 2, lastActivity: "2026-11-07", latestPurchase: { unitPrice: 0, date: "2026-11-04" } });
    expect(rows[1].latestPurchase?.unitPrice).toBeNull();
    expect(rows[1].latestPricedPurchase).toMatchObject({ date: "2026-11-04", unitPrice: 200 });
    expect(rows[0].latestPricedPurchase?.unitPrice).toBe(0);
    expect(rows[2].latestPricedPurchase?.unitPrice).toBe(125);
    expect(rows[3].latestPricedPurchase).toBeNull();
    expect(rows[2]).toMatchObject({ stock: 6, lastActivity: "2026-11-01", latestPurchase: { unitPrice: 125 } });
    expect(rows[3]).toMatchObject({ stock: 0, lastActivity: "", latestPurchase: null });
  });
  it("sorts dates, latest prices and stock both ways; missing dates and unpriced items stay last", () => {
    const rows = inventoryStockRows(stockSnapshot());
    const ids = (sorted: typeof rows) => sorted.map(row => row.item.id);
    expect(ids(sortStockItems(rows, "price-asc"))).toEqual(["a", "c", "b", "d"]);
    expect(ids(sortStockItems(rows, "price-desc"))).toEqual(["c", "a", "b", "d"]);
    expect(ids(sortStockItems(rows, "oldest"))).toEqual(["c", "b", "a", "d"]);
    expect(ids(sortStockItems(rows, "recent"))).toEqual(["a", "b", "c", "d"]);
    expect(ids(sortStockItems(rows, "stock-asc"))).toEqual(["d", "b", "a", "c"]);
    expect(ids(sortStockItems(rows, "stock-desc"))).toEqual(["c", "b", "a", "d"]);
  });
  it("uses permanent registration numbers for display order and only known registration dates for older ledgers", () => {
    const s = stockSnapshot();
    s.itemNumbers = [{ itemId: "c", serial: 41, productCode: "26110041" }, { itemId: "a", serial: 42, productCode: "26110042" }];
    s.itemRegistrations = [{ itemId: "d", registeredAt: "2026-11-10T01:00:00Z" }];
    const sorted = sortStockItems(inventoryStockRows(s), "registered");
    expect(sorted.map(row => row.item.id)).toEqual(["c", "a", "d", "b"]);
    expect(sorted[0]).toMatchObject({ serial: 41, productCode: "26110041" });
    expect(sorted[3].registeredAt).toBeUndefined();
  });
  it("shows the most recent actual check across QR checks and quarterly recounts", () => {
    const s = stockSnapshot();
    s.inspections = [{ itemId: "a", lastCheckedAt: "2026-10-01T00:00:00Z" }, { itemId: "b", lastCheckedAt: "2026-11-18T00:00:00Z" }];
    const quarterly = { id: "q", itemId: "a", year: 2026, quarter: 4 as const, bookQuantity: 2, countedQuantity: 2,
      location: "", previousLocation: "", reason: "", actorId: actor, at: "2026-11-01T09:30:00+09:00" };
    s.quarterlyAudits = [quarterly, { ...quarterly, id: "earlier", at: "2026-11-01T00:15:00Z" }, { ...quarterly, id: "b-check", itemId: "b" }];
    const checks = new Map(inventoryStockRows(s).map(row => [row.item.id, row.lastCheckedAt]));
    expect(checks.get("a")).toBe(quarterly.at);
    expect(checks.get("b")).toBe(s.inspections[1].lastCheckedAt);
    expect(checks.get("c")).toBeUndefined();
  });
  it("keeps category levels separate and shows unassigned categories after named groups", () => {
    const rows = inventoryStockRows(stockSnapshot());
    const groups = groupStockItems(rows, "gwan");
    expect(groups.map(([name, members]) => [name, members.length])).toEqual([["교육", 2], ["", 2]]);
    expect(groupStockItems(groups[0][1], "hang").map(([name]) => name)).toEqual(["미술"]);
    expect(groupStockItems(groups[1][1], "mok").map(([name]) => name)).toEqual(["문구·사무용품", ""]);
  });
  it("exports just the matched items in group order, including collapsed groups and permanent numbers", () => {
    const s = stockSnapshot();
    s.itemNumbers = [{ itemId: "a", serial: 11, productCode: "26110011" }];
    s.itemRegistrations = [{ itemId: "a", registeredAt: "2026-11-01T17:00:00Z" }];
    const rows = inventoryStockRows(s).filter(row => row.item.id !== "d");
    const ordered = categoryRowsInDisplayOrder(stockCategoryTree(rows, ["비어 있는 관 > 새 항"]));
    expect(ordered.map(row => row.item.id)).toEqual(["b", "a", "c"]);
    const [header, ...lines] = stockExportRows(ordered);
    const products = lines.map(line => Object.fromEntries(header.map((name, i) => [name, line[i]])));
    expect(products.map(product => product.물품명)).toEqual(["가위", "색연필", "종이"]);
    expect(products[0]["최근 입고 단가"]).toBeNull();
    expect(products[1]).toMatchObject({ 연번: 11, 고유번호: "26110011", 등록일: "2026-11-02", "최근 입고 단가": 0,
      "현재 재고": 2, "최소 재고": 3, "최소 재고 부족분": 1 });
    expect(products[2]).toMatchObject({ 관: "", 항: "", 목: "문구·사무용품" });
  });
  it("includes an archived item's balance when requested without treating it as a reorder candidate", () => {
    const row = inventoryStockRows(stockSnapshot())[0];
    row.item.data.active = false;
    row.item.data.notes = "합성 내부 메모";
    const [header, line] = stockExportRows([row]);
    expect(line[header.indexOf("사용 상태")]).toBe("보관 이력");
    expect(line[header.indexOf("최소 재고 부족분")]).toBeNull();
    expect(line).not.toContain(row.item.data.notes);
  });
});

it("round-trips each editable classification level without shifting a partial path", () => {
  for (const gwan of ["운영", ""]) {
    for (const hang of ["사무", ""]) {
      for (const mok of ["문구", ""]) {
        expect(parseInventoryCategory(categoryForSave({ gwan, hang, mok }))).toEqual({ gwan, hang, mok });
      }
    }
  }
  expect(categoryForSave({ gwan: "", hang: "", mok: " 소모품 " })).toBe("소모품");
});
