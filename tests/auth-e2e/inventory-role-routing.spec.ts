import { errors, expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

const inventoryView = "operations-inventory";
const stockItem = "SYNTHETIC_LOAN_ITEM";
const fieldRead = "portal_inventory_field_read_v1";
const supportRead = "portal_inventory_item_support_read_v1";
const liveInventory = (page: Page) => page.locator("#operations-inventory .si-app");

type PageGrant = "role" | "personal" | "blocked";
type LedgerAccess = "none" | "read" | "write";

async function educationInventory(page: Page, grant: PageGrant, access: LedgerAccess) {
  const service = rolePageRouteService("education");
  if (grant === "role") service.roleExceptions.set("education", [inventoryView]);
  else service.extras.set(ids.staff, [inventoryView]);
  if (grant === "blocked") service.blockedPages.set("education", [inventoryView]);

  const accounts = await service.attach(page);
  accounts.accounts.get(ids.staff)!.permissions.inventory = {
    read: access !== "none",
    write: access === "write",
    delete: false,
  };
  const inventoryRequests: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/rest/v1/rpc/portal_inventory_")) inventoryRequests.push(path.split("/").at(-1)!);
  });
  return { accounts, inventoryRequests };
}

for (const grant of ["role", "personal"] as const) {
  test(`education inventory ${grant} page grant without a ledger shows only the access notice`, async ({ page }) => {
    const { accounts, inventoryRequests } = await educationInventory(page, grant, "none");
    await loginAccessActor(page, "staff");
    if (grant === "role") await goTo(page, "구매·물품");
    else await page.goto("/?view=inventory&inventory=history");

    const gate = page.locator("#inventory-ledger-access-gate");
    await expect(gate.getByRole("heading", { name: "물품관리 원장 조회 권한이 필요합니다", exact: true })).toBeVisible();
    await expect(page).toHaveURL(/view=operations-inventory/);
    if (grant === "personal") expect(new URL(page.url()).searchParams.get("inventory")).toBe("history");
    await expect(page.locator('[data-admin-screen="OPS-03"], #operations-inventory, #role-page-access-gate')).toHaveCount(0);
    await expect(page.locator("[data-inventory-quick-scan], #smart-inventory-camera")).toHaveCount(0);
    expect(inventoryRequests).toEqual([]);
    expect(accounts.unexpected).toEqual([]);
  });
}

test("education inventory access check recognizes a newly granted ledger read", async ({ page }) => {
  const { accounts, inventoryRequests } = await educationInventory(page, "role", "none");
  await loginAccessActor(page, "staff");
  await page.goto("/?view=operations-inventory&inventory=stock");
  const gate = page.locator("#inventory-ledger-access-gate");
  await expect(gate).toBeVisible();
  expect(inventoryRequests).toEqual([]);

  const staff = accounts.accounts.get(ids.staff)!;
  staff.permissions.inventory.read = true;
  staff.revision++;
  const recheck = gate.getByRole("button", { name: "물품관리 권한 다시 확인", exact: true });
  const stock = liveInventory(page).getByRole("tabpanel", { name: "재고대장(현황)", exact: true });
  // An active-account refresh may already have replaced the retry button with the ledger.
  await expect(recheck.or(stock).first()).toBeVisible();
  if (await recheck.isVisible()) {
    try {
      await recheck.click({ timeout: 2_000 });
    } catch (error) {
      if (!(error instanceof errors.TimeoutError)) throw error;
      await expect(stock).toBeVisible();
    }
  }
  await expect(gate).toHaveCount(0);
  await expect(stock).toContainText(stockItem);
  expect(inventoryRequests).toContain(fieldRead);
  expect(accounts.unexpected).toEqual([]);
});

test("education inventory read-only bookmark survives login and opens the current stock workspace", async ({ page }) => {
  const { accounts, inventoryRequests } = await educationInventory(page, "personal", "read");
  await page.goto("/?view=inventory&inventory=stock");
  await expect(page).toHaveURL(url => url.searchParams.get("view") === "account" && url.searchParams.get("inventory") === "stock");
  await expect(page.getByRole("button", { name: "로그인", exact: true })).toBeVisible();
  expect(inventoryRequests).toEqual([]);
  await page.getByLabel("이메일", { exact: true }).fill("staff@example.invalid");
  await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-only-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();

  const inventory = liveInventory(page);
  await expect(inventory.getByRole("tab", { name: "재고대장(현황)", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(url => url.searchParams.get("view") === inventoryView && url.searchParams.get("inventory") === "stock");
  await expect(inventory.getByRole("tabpanel", { name: "재고대장(현황)", exact: true })).toContainText(stockItem);
  await expect(inventory.locator("#si-stock-lookup-open")).toBeEnabled();

  await inventory.getByRole("tab", { name: "재고 인쇄(라벨링)", exact: true }).click();
  await expect(inventory.getByRole("button", { name: "물품 등록", exact: true })).toBeDisabled();
  await expect(inventory.getByRole("button", { name: "간편 실물 확인", exact: true })).toBeDisabled();
  await inventory.getByRole("tab", { name: "QR 배부", exact: true }).click();
  await expect(inventory.getByText("물품 수정과 수령인 확인 권한이 있어야 QR 배부를 진행할 수 있습니다.")).toBeVisible();
  await expect(inventory.getByRole("button", { name: "카메라 열기", exact: true })).toHaveCount(0);
  await expect(page.locator("[data-inventory-quick-scan], #inventory-ledger-access-gate")).toHaveCount(0);
  expect(inventoryRequests).toContain(fieldRead);
  expect(inventoryRequests.filter(request => request !== fieldRead && request !== supportRead)).toEqual([]);
  expect(accounts.unexpected).toEqual([]);
});

test("education inventory read and write open the same current tools from the work menu", async ({ page }) => {
  const { accounts, inventoryRequests } = await educationInventory(page, "role", "write");
  await loginAccessActor(page, "staff");
  await goTo(page, "구매·물품");

  const inventory = liveInventory(page);
  await expect(inventory.getByRole("tab", { name: "작업 홈", exact: true })).toHaveAttribute("aria-selected", "true");
  await inventory.getByRole("tab", { name: "재고 인쇄(라벨링)", exact: true }).click();
  await expect(inventory.getByRole("button", { name: "간편 실물 확인", exact: true })).toBeEnabled();
  await inventory.getByRole("button", { name: "물품 등록", exact: true }).click();
  const editor = inventory.getByRole("dialog", { name: "새 물품 등록", exact: true });
  await expect(editor.getByRole("textbox", { name: "물품명", exact: true })).toBeEnabled();
  await editor.getByRole("button", { name: "작성 닫기", exact: true }).click();
  await expect(editor).toHaveCount(0);

  await page.goto("/?view=inventory");
  await expect(page).toHaveURL(url => url.searchParams.get("view") === inventoryView && !url.searchParams.has("inventory"));
  await expect(inventory.getByRole("tab", { name: "작업 홈", exact: true })).toHaveAttribute("aria-selected", "true");
  expect(inventoryRequests).toContain(fieldRead);
  expect(inventoryRequests.filter(request => request !== fieldRead && request !== supportRead)).toEqual([]);
  expect(accounts.unexpected).toEqual([]);
});

test("education inventory role block overrides a prior personal grant and ledger access", async ({ page }) => {
  const { accounts, inventoryRequests } = await educationInventory(page, "blocked", "write");
  await loginAccessActor(page, "staff");
  await expect(page.locator('#admin-sidebar [data-go="구매·물품"], #workspace-route option[value="구매·물품"]')).toHaveCount(0);
  await page.goto("/?view=inventory&inventory=scan");
  await expect(page).toHaveURL(url => url.searchParams.get("view") === inventoryView && url.searchParams.get("inventory") === "scan");
  await expect(page.locator("#role-page-access-gate")).toBeVisible();
  await expect(page.locator("#inventory-ledger-access-gate, #operations-inventory, #smart-inventory-camera")).toHaveCount(0);
  expect(inventoryRequests).toEqual([]);
  expect(accounts.unexpected).toEqual([]);
});
