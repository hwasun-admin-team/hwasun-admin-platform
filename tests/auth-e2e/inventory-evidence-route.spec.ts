import { expect, test } from "@playwright/test";
import type { OpsSnapshot } from "../../src/operations-types";
import { inventoryFieldFixtureProjection, blockInventoryFixtureRealtime } from "../inventory-fixture-projection";
import { syntheticStatementXlsx } from "../document-support/inventory-evidence-fixtures";
import { goToReceiptConfirmation, openEvidenceFileManager } from "../document-support/open-inventory-evidence";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

for (const mobile of [false, true]) {
  test(`authenticated inventory wires worksheet chooser and dropped CSV to editable local proposals (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    const docs = await mockDocuments(page, "coordinator");
    await blockInventoryFixtureRealtime(page);
    const reads: string[] = [], writes: unknown[] = [], errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route(`${educationOrigin}/rest/v1/rpc/portal_account_entry`, route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ contractVersion: "account-access-1", actorId: actors.a, institutions: [], projects: [], requests: [] }) }));
    await page.route(`${educationOrigin}/rest/v1/rpc/portal_inventory_*`, route => {
      const body = route.request().postDataJSON();
      expect(body.p_expected_actor_id).toBe(actors.a); expect(body.p_project_id).toBe(projects.first);
      if (route.request().url().endsWith("portal_inventory_field_read_v1")) {
        reads.push(body.p_project_id);
        const itemId = "81000000-0000-4000-8000-000000000066";
        const ledger: OpsSnapshot = { contractVersion: "operations-ledger-1", projectId: projects.first, role: "operator", programs: [], learners: [], enrollments: [], purchases: [], movements: [], items: [{
          id: itemId, revision: 1, updatedBy: actors.a, updatedAt: "2026-11-23T00:00:00Z",
          data: { name: "합성 노트", spec: "A4", unit: "권", kind: "consumable", minimumQuantity: 1, location: "합성 선반", notes: "", active: true },
        }] };
        ledger.purchases.push({
          id: "81000000-0000-4000-8000-000000000067", revision: 1, updatedBy: actors.a, updatedAt: "2026-11-22T00:00:00Z",
          data: { date: "2026-11-22", vendor: "합성문구", documentType: "statement", evidenceId: null, reference: "", notes: "",
            lines: [{ itemId, quantity: 3, unitPrice: 2500 }] },
        });
        const snapshot = inventoryFieldFixtureProjection(ledger, actors.a, { write: true, recipients: false });
        snapshot.itemMetadata = [{ itemId, category: "사무용품" }];
        snapshot.reorderIntents = [];
        snapshot.itemNumbers = [{ itemId, serial: 11, productCode: "26110011" }];
        return route.fulfill({ contentType: "application/json", body: JSON.stringify(snapshot) });
      }
      writes.push(body); return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "22023", message: "No synthetic stock command should be sent before review" }) });
    });
    await page.goto("/?view=operations-inventory");
    expect(reads).toEqual([]);
    await revealAccount(page);
    await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
    await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-document-fixture-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await chooseProject(page, projects.first);
    // A full reload clears this synthetic session's current project. Navigate
    // through its authorized shell once the account check finishes.
    await expect(page.locator(".admin-shell")).toBeVisible({ timeout: 15000 });
    if (mobile) {
      const menu = page.locator("#workspace-route");
      await expect(menu).toBeVisible();
      await menu.selectOption("구매·물품");
      await page.locator("#workspace-go").click();
    } else await goTo(page, "구매·물품");
    await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab").first()).toHaveAttribute("id", "si-tab-home");
    await page.locator("#si-tab-receive").click();
    const intake = page.locator("#si-panel-receive");
    const stage = intake.locator(".si-receive");
    const itemName = intake.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true });
    await expect(stage).toHaveAttribute("data-intake-stage", "upload");
    await expect(intake.locator('ol[aria-label="물품 등록 흐름"] li')).toHaveCount(3);
    await expect(intake.getByRole("button", { name: "간편 물품 등록", exact: true })).toBeVisible();
    await expect(intake.locator("#si-evidence-dropzone")).toBeVisible();
    await expect(intake.locator("#oi-purchase-form")).not.toBeVisible();
    await expect(intake.locator("#si-open-cell-regions")).not.toBeVisible();
    await expect(intake.locator("#oi-purchase-confirm")).not.toBeVisible();
    const fileInput = intake.locator("#oi-receipt-file");
    const trusted = [
      "거래처,합성문구", "거래일,2026-11-23", "상품코드,상품명,규격,단위,수량,단가,금액",
      "P-1,합성 노트,A4,권,3,2500,7500", "총결제금액,7500",
    ].join("\n");
    await fileInput.setInputFiles({ name: "copied.csv", mimeType: "text/csv", buffer: Buffer.from(trusted.replace("2026-11-23", "2026-11-22")) });
    await expect(page.getByText(/같은 증빙번호 또는 품목·수량·단가로 등록된 입고 이력이/).first()).toBeVisible();
    await expect(stage).toHaveAttribute("data-intake-stage", "review");
    await expect(intake.locator("#oi-purchase-confirm")).not.toBeVisible();
    expect(writes).toEqual([]);
    await openEvidenceFileManager(page);
    page.once("dialog", dialog => dialog.accept());
    await intake.getByRole("button", { name: "copied.csv 파일 목록에서 제거" }).click();
    await expect(stage).toHaveAttribute("data-intake-stage", "upload");
    await fileInput.setInputFiles({ name: "matched-synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(trusted) });
    await expect(stage).toHaveAttribute("data-intake-stage", "review");
    await expect(intake.locator('.si-receipt-line [data-field="name"] .si-sheet-linked-name')).toHaveText("합성 노트");
    await expect(intake.locator("#oi-purchase-confirm")).toHaveCount(0);
    expect(writes).toEqual([]);
    await goToReceiptConfirmation(page);
    await expect(stage).toHaveAttribute("data-intake-stage", "confirm");
    const proposed = intake.getByRole("region", { name: "입고 확정 요약" });
    await expect(proposed.getByRole("row", { name: /합성 노트/ })).toContainText("3 권");
    await expect(proposed).toContainText("확인된 입고 금액 7,500원");
    await expect(intake.locator("#oi-purchase-confirm")).not.toBeChecked();
    await expect(intake.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true })).toBeDisabled();
    expect(writes).toEqual([]);
    await openEvidenceFileManager(page);
    await fileInput.setInputFiles({ name: "renamed-synthetic.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(syntheticStatementXlsx()) });
    await intake.getByRole("button", { name: "renamed-synthetic.xlsx 문서 선택" }).click();
    await expect(itemName).toHaveValue("SYNTHETIC_XLSX_ITEM");
    await expect(stage).toHaveAttribute("data-intake-stage", "review");
    await expect(intake.getByRole("dialog")).toHaveCount(0);
    await expect(intake.locator("#oi-purchase-confirm")).not.toBeVisible();
    await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-09");
    await expect(page.locator("#oi-purchase-vendor")).toHaveValue("SYNTHETIC_VENDOR");
    expect(reads.length).toBeGreaterThan(0); expect(writes).toEqual([]);
    await openEvidenceFileManager(page);
    const prevented = await page.evaluate(() => {
      const transfer = new DataTransfer(); transfer.items.add(new File(["분류,물품명,규격,단위,수량,단가,취득일,거래처\n사무용품,SYNTHETIC_DROPPED_CSV,A4,개,2,500,2031-04-09,SYNTHETIC_VENDOR\n"], "dropped-synthetic.csv", { type: "text/csv" }));
      const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }); document.querySelector("#si-evidence-dropzone")!.dispatchEvent(event); return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
    await page.getByRole("button", { name: "dropped-synthetic.csv 문서 선택", exact: true }).click();
    await expect(itemName).toHaveValue("SYNTHETIC_DROPPED_CSV");
    await itemName.fill("SYNTHETIC_EDITED_AFTER_DROP");
    await goToReceiptConfirmation(page);
    await expect(stage).toHaveAttribute("data-intake-stage", "confirm");
    await expect(intake.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true })).toBeDisabled();
    await expect(itemName).not.toBeVisible();
    await intake.getByRole("button", { name: "검수표 수정", exact: true }).click();
    await expect(itemName).toHaveValue("SYNTHETIC_EDITED_AFTER_DROP");
    expect(writes).toEqual([]); expect(docs.unexpected).toEqual([]); expect(docs.portal.unexpected).toEqual([]); expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}
