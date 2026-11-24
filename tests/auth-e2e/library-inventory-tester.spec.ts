import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, accessFixturePermissions, loginAccessActor } from "../account-access-route-fixture";
import { rolePageFixtureSnapshot } from "../role-page-fixture";
import { inventoryFieldFixtureProjection } from "../inventory-fixture-projection";
import { goTo } from "../ui-navigation";
import { bookQR, libraryFixture } from "./library-fixture";

for (const [actor, width] of [["staff", 1440], ["applicant", 390]] as const) {
  test(`library and inventory tester ${actor} can save books and cannot open other business routes`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900});
    const recipients = ["77000000-0000-4000-8000-000000000041", "77000000-0000-4000-8000-000000000042"].map((id, i) => ({
      id, name: `연습 수령인 ${i + 1}`, institutionNumber: `TEST-${i + 1}`,
    }));
    const service = await libraryFixture(page, actor, recipients);
    const account = { ...service.staff, userId: ids[actor], permissions: accessFixturePermissions() };
    account.permissions.inventory = { read: true, write: true, delete: false };
    service.accounts.accounts.set(ids[actor], account);
    const project = {
      id: ids.project, label: "합성 테스터 기관", code: "stock-tester", mode: "staff", canManage: false,
      accountRevision: 1, instructorId: null, permissions: account.permissions, workScope: "library-inventory",
    };
    let readProject = ids.project;
    let policyReads = 0;
    await page.route("**/rest/v1/rpc/portal_account_entry", route => {
      expect(route.request().postDataJSON().p_expected_actor_id).toBe(ids[actor]);
      return route.fulfill({ json: { contractVersion: "account-access-1", actorId: ids[actor], institutions: [], projects: [project], requests: [] } });
    });
    await page.route("**/rest/v1/rpc/portal_role_page_read_v5", route => {
      expect(route.request().postDataJSON()).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids[actor] });
      policyReads++;
      return route.fulfill({ json: { ...rolePageFixtureSnapshot({ actorId: ids[actor], projectId: readProject,
        allowedPages: ["operations-inventory"] }), workScope: "library-inventory" } });
    });
    let inventoryReads = 0;
    await page.route("**/rest/v1/rpc/portal_inventory_field_read_v1", route => {
      expect(route.request().postDataJSON()).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids[actor] });
      const fixture = service.accounts.operations;
      const source = { ...fixture, movements: [], learners: recipients.map(person => ({
        ...fixture.learners[0], id: person.id, data: { ...fixture.learners[0].data, name: person.name,
          institutionNumber: person.institutionNumber, status: "active" as const },
      })) };
      inventoryReads++;
      return route.fulfill({ json: inventoryFieldFixtureProjection(source, ids[actor], { write: true, recipients: true }) });
    });
    await loginAccessActor(page, actor);
    await goTo(page, "안내");
    await expect(page.getByRole("heading", { name: "내 업무 공간" })).toBeVisible();
    await expect(page.locator("main [data-go]")).toHaveText(["물품관리", "도서관리", "내 계정"]);
    await goTo(page, "구매·물품");
    await expect(page.locator("#si-tab-home")).toBeVisible();
    await expect.poll(() => inventoryReads).toBeGreaterThan(0);
    await page.locator("#si-tab-scan").click();
    await page.getByRole("button", { name: "수령인 QR 발급·인쇄", exact: true }).click();
    const recipientPicker = page.getByRole("dialog", { name: "수령인 QR 발급·인쇄" });
    await expect(recipientPicker.locator("li strong")).toHaveText(recipients.map(person => person.name));
    await recipientPicker.press("Escape");
    await goTo(page, "도서관리");
    await page.getByRole("button", { name: "새 도서 간단 등록", exact: true }).click();
    const add = page.getByRole("dialog", { name: "새 도서 간단 등록" });
    const barcode = add.getByRole("textbox", { name: "실물 바코드", exact: true });
    await barcode.fill("9788977777771");
    await barcode.press("Enter");
    await add.getByLabel("도서명", { exact: true }).fill("합성 권한 시험 도서");
    await add.getByRole("button", { name: "도서 등록", exact: true }).click();
    await expect(page.getByRole("button", { name: "연번 3 합성 권한 시험 도서", exact: true })).toBeVisible();
    expect(service.commands).toHaveLength(1);
    await page.reload();
    await expect(page.getByRole("button", { name: "연번 3 합성 권한 시험 도서", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "대출·반납", exact: true }).click();
    const book = service.books[2];
    const bookCode = page.getByRole("textbox", { name: "도서 QR", exact: true });
    await bookCode.fill(bookQR(book.id));
    await bookCode.press("Enter");
    await page.getByRole("button", { name: "명부에서 선택" }).click();
    await page.getByLabel("이름·기관번호 검색").fill("연습");
    await expect(page.getByRole("radio")).toHaveCount(2);
    await page.getByRole("radio", { name: new RegExp(recipients[0].name) }).check();
    await page.getByRole("button", { name: "대출 확정" }).click();
    await expect.poll(() => book.loaned).toBe(true);
    expect(service.commands[1]).toMatchObject({ op: "loan", id: book.id, borrowerId: recipients[0].id });
    await bookCode.fill(bookQR(book.id));
    await bookCode.press("Enter");
    await page.getByRole("button", { name: "반납 확정" }).click();
    await expect.poll(() => book.loaned).toBe(false);
    expect(service.history.get(book.id)?.[0].returnedAt).toBeTruthy();

    for (const view of ["common-staff-duties", "people-leave", "education-students", "settings-access"]) {
      const before = policyReads;
      await page.goto(`/?view=${view}`);
      await expect.poll(() => policyReads).toBeGreaterThan(before);
      await expect(page.locator("main .access-gate"), view).toBeVisible();
      await expect(page.locator("#staff-duty-workspace,#leave-workspace,#people-workspace,#page-settings-workspace")).toHaveCount(0);
    }
    expect(service.accounts.calls.filter(call => ["admin", "peopleRead", "teacher"].includes(call.kind))).toEqual([]);

    // A policy for another institution cannot reopen either stock workspace, even after a previously valid read.
    readProject = ids.otherProject;
    const before = service.reads.length;
    await page.goto("/?view=operations-library");
    await expect(page.locator("#role-page-access-gate")).toBeVisible();
    await expect(page.getByRole("button", { name: "새 도서 간단 등록", exact: true })).toHaveCount(0);
    expect(service.reads).toHaveLength(before);
  });
}
