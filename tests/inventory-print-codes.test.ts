import { describe, expect, it } from "vitest";
import type { InventoryItemLabel } from "../src/inventory-field-types";
import { inventoryPrintCodes, manualCodeError } from "../src/inventory-print-codes";

function qr(value: string, changes: Partial<InventoryItemLabel> = {}): InventoryItemLabel {
  return { id: value, itemId: "a", value, kind: "qr", revision: 1, active: true, updatedAt: "2026-12-01T00:00:00Z", ...changes };
}
describe("quick intake and reprint code binding", () => {
  it("preserves leading zeros, internal spaces, case and automatic labels", () => {
    for (const code of ["000-01 Ab", "가".repeat(40), "MANUAL-9a487f91-33b2-44aa-8d92-743b0db11f45"]) {
      expect(manualCodeError(code, [{ code }, { code: code.toUpperCase() + "X" }], [])).toBeUndefined();
      expect(inventoryPrintCodes([qr(code)]).forPrint("a")).toBe(code);
    }
  });
  it("rejects duplicate rows, claimed barcodes, reserved codes and retired labels", () => {
    expect(manualCodeError("09", [{ code: "09" }, { code: "09" }])).toContain("같은 코드");
    expect(manualCodeError("09", [], [qr("09", { kind: "barcode" })])).toContain("이미 등록");
    expect(manualCodeError("09", [], [qr("09", { active: false })])).toContain("사용 중지");
    for (const code of ["HWI1-ABC", "hwasun:item:012", "가".repeat(41), "a\nb"]) expect(manualCodeError(code, [])).toBeTruthy();
  });
  it("uses the selected active code, then the newest printable QR for the same item only", () => {
    const older = qr("prior"), current = qr("001-가", { updatedAt: "2026-12-02T00:00:00Z" });
    const old = qr("retired", { active: false }), barcode = qr("00123", { kind: "barcode" });
    const codes = inventoryPrintCodes([current, qr("long".repeat(50)), old, barcode, older]);
    expect(codes.forPrint("a")).toBe(current.value);
    expect(codes.forPrint("a", older)).toBe(older.value);
    expect(codes.forPrint("a", old)).toBe(current.value);
    expect(codes.forPrint("a", old, "detail")).toBeUndefined();
    expect(codes.forPrint("a", barcode)).toBeUndefined();
    expect(codes.forPrint("b", current)).toBeUndefined();
    expect(inventoryPrintCodes([old, barcode]).forPrint("a")).toBeUndefined();
  });
});
