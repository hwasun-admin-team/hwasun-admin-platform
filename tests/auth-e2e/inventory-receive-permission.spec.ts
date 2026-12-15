import { expect, test, type Page } from "@playwright/test";
import type { FoundationMetadata } from "../../src/foundation-cloud-repository";
import type { OpsSnapshot } from "../../src/operations-types";
import type { InventoryCommand, InventoryReceipt } from "../../src/smart-inventory-types";
import { accessFixtureIds as ids, loginAccessActor, type AccessFixtureActor } from "../account-access-route-fixture";
import { goToReceiptConfirmation } from "../document-support/open-inventory-evidence";
import { inventoryFieldFixtureProjection } from "../inventory-fixture-projection";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const inventoryPath = "/?view=operations-inventory";
const stamp = "2031-04-09T01:00:00Z";

function syntheticReceipt(item: string, filename = "synthetic-receipt.csv") {
  const source = [
    "분류,물품명,규격,단위,수량,단가,취득일,거래처",
    `사무용품,${item},A4,개,2,750,2031-04-09,SYNTHETIC_VENDOR`,
  ].join("\n");
  return { name: filename, mimeType: "text/csv", buffer: Buffer.from(source) };
}

async function receiveFixture(page: Page, role: "education" | "admin" | "operator", receivingRevoked = false) {
  const manager = role === "operator";
  const writable = manager || receivingRevoked;
  const actor: AccessFixtureActor = manager ? "operator" : "staff";
  const actorId = ids[actor];
  const policy = rolePageRouteService(role, false, { verifiedReceivingStaff: manager ? [] : [ids.staff] });
  const accounts = await policy.attach(page);
  const staff = accounts.accounts.get(ids.staff)!;
  staff.permissions.inventory = receivingRevoked
    ? { read: true, write: true, delete: false, receive: false }
    : { read: false, write: false, delete: false };
  staff.permissions.learners.read = true;
  const ledger: OpsSnapshot = {
    contractVersion: "operations-ledger-1", projectId: ids.project, role: "operator",
    programs: [], learners: [], enrollments: [], purchases: [], movements: [], items: [],
  };
  const requests: { requestId: string; command: InventoryCommand }[] = [];
  const inventoryAttempts: string[] = [];
  const receipts = new Map<string, InventoryReceipt>();
  let unclearReply = role === "education";
  if (manager) {
    type Prepared = { itemId: string; filename: string; mime: string; size: number; metadata: FoundationMetadata };
    const prepared = new Map<string, Prepared>();
    await page.route(`${origin}/rest/v1/rpc/portal_foundation_command`, route => {
      const { p_request_id: requestId, p_command: command } = route.request().postDataJSON();
      if (command.type === "prepare") {
        prepared.set(requestId, command);
        const path = [ids.project, actorId, command.itemId, requestId].join("/");
        return route.fulfill({ json: { uploadId: requestId, path, committed: false } });
      }
      expect(command.type).toBe("commit");
      const pending = prepared.get(requestId)!;
      return route.fulfill({ json: {
        id: pending.itemId, projectId: ids.project, filename: pending.filename, mime: pending.mime, size: pending.size,
        revision: 1, originalVersionId: requestId, currentVersionId: requestId, metadata: pending.metadata,
        reviewState: "draft", submittedBy: null, approvedBy: null, approvedRevision: null, createdBy: actorId,
        createdAt: stamp, updatedAt: stamp,
      } });
    });
    await page.route(`${origin}/storage/v1/object/hwasun-foundation/**`, route => {
      expect(route.request().method()).toBe("POST");
      return route.fulfill({ json: { Key: new URL(route.request().url()).pathname } });
    });
  }
  await page.route(`${origin}/rest/v1/rpc/portal_inventory_*`, async route => {
    const body = route.request().postDataJSON(), path = new URL(route.request().url()).pathname;
    inventoryAttempts.push(path);
    const allowed = writable || policy.canReceive(staff);
    expect(body.p_expected_actor_id).toBe(actorId);
    expect(body.p_project_id).toBe(ids.project);
    if (!allowed) return route.fulfill({ status: 403, json: { code: "42501" } });
    if (path.endsWith("portal_inventory_field_read_v1")) {
      expect(body).toMatchObject({ p_include_receiving: true, p_include_receiving_revocations: true });
      const snapshot = inventoryFieldFixtureProjection(writable ? ledger : { ...ledger, purchases: [] }, actorId,
        { write: writable, recipients: false });
      snapshot.revision = ledger.purchases.length;
      if (receivingRevoked) snapshot.permissions.receive = false;
      else if (!manager) snapshot.permissions = { read: false, write: false, recipients: false, receive: true };
      return route.fulfill({ json: snapshot });
    }
    expect(path).toMatch(/\/portal_inventory_command_v1$/u);
    const command = body.p_command as Extract<InventoryCommand, { type: "receive" }>;
    const requestId = body.p_request_id as string;
    expect(command.type).toBe("receive");
    requests.push({ requestId, command });
    if (receivingRevoked) return route.fulfill({ status: 403, json: { code: "42501" } });
    const existing = receipts.get(requestId);
    if (existing) return route.fulfill({ json: existing });
    for (const line of command.lines) if (line.item) {
      ledger.items.push({ id: line.itemId, data: line.item, revision: 1, updatedBy: actorId, updatedAt: stamp });
    }
    const { date, vendor, documentType, evidenceId, reference, notes, id } = command;
    ledger.purchases.push({ id, revision: 1, updatedBy: actorId, updatedAt: stamp, data: {
      date, vendor, documentType, evidenceId, reference, notes,
      lines: command.lines.map(line => ({ itemId: line.itemId, quantity: line.quantity, unitPrice: line.unitPrice ?? 0 })),
    } });
    const receipt: InventoryReceipt = {
      contractVersion: "smart-inventory-1", projectId: ids.project, actorId, requestId,
      entity: "purchase", id, revision: 1, qrToken: null,
    };
    receipts.set(requestId, receipt);
    if (unclearReply) { unclearReply = false; return route.fulfill({ json: null }); }
    return route.fulfill({ json: receipt });
  });
  return { actor: actor as AccessFixtureActor, accounts, staff, ledger, requests, inventoryAttempts };
}

for (const role of ["education", "admin", "operator"] as const) {
  test(`${role} can review and confirm through the normal inventory route without an individual receiving grant`, async ({ page }) => {
    if (role === "admin") await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await receiveFixture(page, role);
    await loginAccessActor(page, fixture.actor);
    if (role === "admin") {
      await page.locator("#workspace-route").selectOption("구매·물품");
      await page.locator("#workspace-go").click();
    } else if (role === "education") {
      await goTo(page, "구매·물품");
    } else await page.goto(inventoryPath);
    const receive = page.locator("#si-tab-receive");
    if (role === "education") await page.goto(inventoryPath + "&inventory=scan");
    if (role === "operator") await receive.click();
    await expect(receive).toHaveAttribute("aria-selected", "true");
    if (role !== "operator") {
      expect(fixture.staff.permissions.inventory.receive).toBeUndefined();
      expect(fixture.accounts.entryResponses.some(entry => entry.projects.some(project => project.permissions.inventory.receive === true))).toBe(true);
      await expect(page.locator("#operations-inventory [role=tab]")).toHaveCount(1);
      await expect(page.locator("#si-tab-scan, #si-tab-stock, #si-tab-orders, #smart-inventory-camera")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "물품 정보만 등록", exact: true })).toBeVisible();
    }
    await page.locator("#oi-receipt-file").setInputFiles(syntheticReceipt("SYNTHETIC_RECEIPT_ITEM"));
    const status = page.getByRole("status", { name: "문서 판독·검수 상태" });
    await expect(status).toContainText("1차 판독 완료");
    const name = page.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true });
    await name.fill("SYNTHETIC_REVIEWED_ITEM");
    await goToReceiptConfirmation(page);
    const confirm = page.getByRole("button", {
      name: role === "operator" ? "라벨 없이 입고 확정" : "입고 확정", exact: true,
    });
    await expect(confirm).toBeDisabled();
    expect(fixture.requests).toHaveLength(0);
    expect(fixture.ledger.purchases).toHaveLength(0);
    await page.locator("#oi-purchase-confirm").check();
    await expect(status).toContainText("3차 원본 검수 완료");
    await expect(confirm).toBeEnabled();
    await confirm.click();
    if (role === "education") {
      const retry = page.getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true });
      await expect(retry).toBeVisible();
      expect(fixture.ledger.purchases).toHaveLength(1);
      await retry.click();
      await expect(receive).toHaveAttribute("aria-selected", "true");
      await expect(retry).toHaveCount(0);
      expect(fixture.requests).toHaveLength(2);
      expect(fixture.requests[1]).toEqual(fixture.requests[0]);
    }
    await expect.poll(() => fixture.ledger.purchases.flatMap(row => row.data.lines.map(line => line.quantity))).toEqual([2]);
    expect(fixture.ledger.items.map(item => item.data.name)).toEqual(["SYNTHETIC_REVIEWED_ITEM"]);
    expect(fixture.accounts.calls.filter(call => call.kind === "accountCommand")).toEqual([]);
    expect(fixture.accounts.unexpected).toEqual([]);
    if (role !== "operator") {
      await expect(page.locator("#si-saved-ledger, #si-tab-stock")).toHaveCount(0);
      const privateDraft = "SYNTHETIC_DRAFT_BEFORE_ACCESS_CHANGE";
      await expect(page.locator("#si-notice")).toContainText("입고를 확정했습니다.");
      await page.locator("#oi-receipt-file").setInputFiles(syntheticReceipt(privateDraft, "synthetic-unsaved.csv"));
      await expect(name).toHaveValue(privateDraft);
      await goToReceiptConfirmation(page);
      await page.locator("#oi-purchase-confirm").check();
      await expect(confirm).toBeEnabled();
      fixture.staff.status = role === "education" ? "revoked" : "suspended";
      fixture.staff.revision++;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.locator("#oi-receipt-file, #oi-purchase-confirm")).toHaveCount(0);
      await expect(page.locator("#main")).not.toContainText(privateDraft);
      const beforeDirectEntry = fixture.inventoryAttempts.length;
      await page.goto(inventoryPath + "&inventory=receive");
      await expect(page.getByRole("heading", { name: "업무 권한을 기다리는 동안 둘러보세요" })).toBeVisible();
      await expect(page.locator("#oi-receipt-file, #oi-purchase-confirm, #si-tab-receive")).toHaveCount(0);
      expect(fixture.inventoryAttempts).toHaveLength(beforeDirectEntry);
      expect(fixture.requests).toHaveLength(role === "education" ? 2 : 1);
      expect(fixture.ledger.purchases).toHaveLength(1);
    }
  });
}

test("a staff writer with a receipt revocation keeps unrelated inventory access", async ({ page }) => {
  const fixture = await receiveFixture(page, "admin", true);
  await loginAccessActor(page, fixture.actor);
  await page.goto(inventoryPath + "&inventory=receive");
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(url => !url.searchParams.has("inventory"));
  await expect(page.locator("#si-tab-receive, #oi-receipt-file, #oi-purchase-confirm, #si-quick-open")).toHaveCount(0);
  await page.locator("#si-tab-stock").click();
  await expect(page.locator("#si-tab-stock")).toHaveAttribute("aria-selected", "true");
  await page.locator("#si-tab-items").click();
  await expect(page.locator("#oi-new-purchase")).toBeDisabled();
  await expect(page.locator("#oi-new-item")).toBeDisabled();
  await expect(page.locator("#oi-new-movement")).toBeEnabled();
  await expect(page.locator("#si-tab-history, #si-tab-orders")).toHaveCount(2);
  expect(fixture.requests).toEqual([]);
  expect(fixture.accounts.unexpected).toEqual([]);
});

for (const actor of ["teacher", "applicant"] as const) {
  test(`${actor} cannot open receipt intake by URL`, async ({ page }) => {
    const policy = rolePageRouteService();
    const accounts = await policy.attach(page);
    const attempts: string[] = [];
    await page.route(`${origin}/rest/v1/rpc/portal_inventory_*`, route => {
      attempts.push(route.request().url());
      return route.fulfill({ status: 403, json: { code: "42501" } });
    });
    await loginAccessActor(page, actor);
    await page.goto(inventoryPath + "&inventory=receive");
    if (actor === "applicant") {
      await expect(page.getByRole("heading", { name: "업무 권한을 기다리는 동안 둘러보세요" })).toBeVisible();
    } else {
      await expect(page.locator("#role-page-access-gate, #inventory-ledger-access-gate")).toBeVisible();
    }
    await expect(page.locator("#oi-receipt-file, #oi-purchase-confirm, #si-tab-receive")).toHaveCount(0);
    expect(attempts).toEqual([]);
    expect(accounts.unexpected).toEqual([]);
  });
}
