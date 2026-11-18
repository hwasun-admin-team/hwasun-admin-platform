import { expect, test } from "@playwright/test";
import type { OpsSnapshot } from "../../src/operations-types";
import { inventoryFieldFixtureProjection, blockInventoryFixtureRealtime } from "../inventory-fixture-projection";
import { syntheticStatementXlsx } from "../document-support/inventory-evidence-fixtures";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

for (const mobile of [false, true]) {
  test(`authenticated inventory wires worksheet chooser and dropped CSV to editable local proposals (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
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
        const ledger: OpsSnapshot = { contractVersion: "operations-ledger-1", projectId: projects.first, role: "operator", programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [] };
        return route.fulfill({ contentType: "application/json", body: JSON.stringify(inventoryFieldFixtureProjection(ledger, actors.a, { write: true, recipients: false })) });
      }
      writes.push(body); return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "22023", message: "No synthetic stock command should be sent before review" }) });
    });
    await page.goto("/?view=operations-inventory");
    expect(reads).toEqual([]);
    await revealAccount(page);
    await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
    await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-document-fixture-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await chooseProject(page, projects.first); await goTo(page, "구매·물품");
    await expect(page.locator("#si-tab-stock")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab").first()).toHaveAttribute("id", "si-tab-stock");
    await page.locator("#si-tab-receive").click();
    await page.locator("#oi-receipt-file").setInputFiles({ name: "renamed-synthetic.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(syntheticStatementXlsx()) });
    await expect(page.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true })).toHaveValue("SYNTHETIC_XLSX_ITEM");
    await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-09");
    await expect(page.locator("#oi-purchase-vendor")).toHaveValue("SYNTHETIC_VENDOR");
    expect(reads.length).toBeGreaterThan(0); expect(writes).toEqual([]);
    const prevented = await page.evaluate(() => {
      const transfer = new DataTransfer(); transfer.items.add(new File(["분류,물품명,규격,단위,수량,단가,취득일,거래처\n사무용품,SYNTHETIC_DROPPED_CSV,A4,개,2,500,2031-04-09,SYNTHETIC_VENDOR\n"], "dropped-synthetic.csv", { type: "text/csv" }));
      const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }); document.querySelector("#si-evidence-dropzone")!.dispatchEvent(event); return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
    await page.getByRole("button", { name: "dropped-synthetic.csv 문서 선택", exact: true }).click();
    await expect(page.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true })).toHaveValue("SYNTHETIC_DROPPED_CSV");
    await page.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true }).fill("SYNTHETIC_EDITED_AFTER_DROP");
    await expect(page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true })).toBeDisabled();
    expect(writes).toEqual([]); expect(docs.unexpected).toEqual([]); expect(docs.portal.unexpected).toEqual([]); expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}
