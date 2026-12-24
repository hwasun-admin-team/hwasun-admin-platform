import { expect, test, type Page } from "@playwright/test";
import { decodePrintedLabel, installCameraFrames } from "./library-camera-fixture";
import { accessFixtureIds as ids, accessFixturePermissions, loginAccessActor } from "../account-access-route-fixture";
import { rolePageFixtureSnapshot } from "../role-page-fixture";
import { inventoryFieldFixtureProjection } from "../inventory-fixture-projection";
import { goTo } from "../ui-navigation";
import { bookQR, bookTitle, libraryFixture } from "./library-fixture";

async function checkReferenceCatalog(page: Page, service: Awaited<ReturnType<typeof libraryFixture>>) {
  await expect(page.getByText("검색 결과 506권", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "운영 도서대장", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /새 도서 간단 등록|^QR 라벨$|^대여·반납$/ })).toHaveCount(0);
  await expect(page.getByText(bookTitle)).toHaveCount(0);
  const listQuery = { kind: "list", search: "", status: "all", offset: 0, limit: 20, sort: "serial", needsInfo: false };
  expect(service.reference.queries).toContainEqual(listQuery);

  const pager = page.getByRole("navigation", { name: "도서 목록 페이지" });
  await pager.getByRole("button", { name: "2쪽", exact: true }).click();
  await expect(page.getByRole("button", { name: "도서 번호 21 합성 운영 도서 21", exact: true })).toBeVisible();
  expect(service.reference.queries).toContainEqual({ ...listQuery, offset: 20 });

  const title = "합성 운영 도서 506";
  const search = page.getByRole("searchbox", { name: "도서 찾기" });
  await search.fill(title);
  await search.press("Enter");
  await expect(page.getByText("검색 결과 1권", { exact: true })).toBeVisible();
  expect(service.reference.queries).toContainEqual({ ...listQuery, search: title });
  await page.getByRole("button", { name: `도서 번호 506 ${title}`, exact: true }).click();
  const detail = page.getByRole("dialog", { name: "도서 확인" });
  await expect(detail.getByRole("heading", { name: title })).toBeVisible();
  await expect(detail.getByText("합성 출판사", { exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: /도서 정보 수정|실물 확인 취소|도서 삭제|대여|반납/ })).toHaveCount(0);
  await expect(detail.getByRole("textbox")).toHaveCount(0);
  expect(service.reference.queries).toContainEqual({ kind: "book", id: "78000000-0000-4000-8000-000000000506" });
  const download = page.waitForEvent("download");
  await detail.getByRole("button", { name: "검수용 QR 라벨 받기" }).click();
  const printed = await decodePrintedLabel(await download);
  await detail.getByRole("button", { name: "닫기" }).click();
  expect(service.reads).toEqual([]);
  expect(service.commands).toEqual([]);
  expect(service.walks).toEqual([]);
  return printed;
}

async function checkQrInspection(page: Page, service: Awaited<ReturnType<typeof libraryFixture>>, printed: Awaited<ReturnType<typeof decodePrintedLabel>>) {
  const book = service.reference.books[505];
  const code = bookQR(book.id, ids.otherProject);
  expect(printed.value).toBe(code);
  const row = page.getByRole("button", { name: `도서 번호 ${book.serial} ${book.title}`, exact: true });
  await expect(row).toContainText("실물 미확인");
  const open = page.getByRole("button", { name: "QR 실물 검수", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "QR 실물 검수" });
  const input = dialog.getByRole("textbox", { name: "도서 QR", exact: true });

  // The practice project and operating project have different labels, even for the same book ID.
  await input.fill(bookQR(book.id, ids.project));
  await input.press("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(service.reference.scans).toEqual([]);

  await installCameraFrames(page, [printed.png]);
  await dialog.getByRole("button", { name: "카메라로 스캔" }).click();
  await expect(dialog).toContainText(book.title);
  await expect(dialog).toContainText("실물 확인");
  expect(service.reference.scans).toEqual([code]);
  expect(book.verified).toBe(true);
  const revision = book.revision;
  await input.fill(code);
  await input.press("Enter");
  await expect(dialog).toContainText("이미");
  expect(service.reference.scans).toEqual([code, code]);
  expect(book.revision).toBe(revision);
  await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(row).toContainText("실물 확인");
  await page.reload();
  const search = page.getByRole("searchbox", { name: "도서 찾기" });
  await search.fill(book.title);
  await search.press("Enter");
  await expect(row).toContainText("실물 확인");
  expect(service.commands).toEqual([]);
  expect(service.walks).toEqual([]);
  expect(service.reads).toEqual([]);

  // Read-only grantees can still browse, but do not see the scanner after reloading permissions.
  service.reference.canInspect = false;
  await page.reload();
  await expect(page.getByText("검색 결과 506권", { exact: true })).toBeVisible();
  await expect(open).toHaveCount(0);
}

for (const [actor, width, scenario] of [
  ["staff", 1440, "can inspect real books by QR in the operating catalog"],
  ["applicant", 390, "can use the practice catalog without reading the operating catalog"],
] as const) {
  test(`library and inventory tester ${scenario}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900});
    const recipients = ["77000000-0000-4000-8000-000000000041", "77000000-0000-4000-8000-000000000042"].map((id, i) => ({
      id, name: `연습 수령인 ${i + 1}`, institutionNumber: `TEST-${i + 1}`,
    }));
    const service = await libraryFixture(page, actor, recipients);
    service.reference.enabled = actor === "staff";
    service.reference.canInspect = actor === "staff";
    service.accounts.accounts.delete(ids[actor]);
    const permissions = accessFixturePermissions();
    permissions.inventory = { read: true, write: true, delete: false };
    const project = {
      id: ids.project, label: "합성 테스터 기관", code: "", mode: "staff", canManage: false,
      accountRevision: 1, instructorId: null, permissions, workScope: "library-inventory",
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
    // The desktop account center links to the scoped home through the institution logo.
    if (width === 1440) await page.getByRole("link", { name: "화순장애인평생교육원 행정망 시작 화면" }).click();
    else await goTo(page, "안내");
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
    await page.goto("/?view=operations-library");
    const operatingCatalog = page.getByRole("heading", { name: "운영 도서대장", exact: true });
    await expect(page.getByRole("button", { name: "연습 도서대장", exact: true })).toHaveCount(0);
    if (service.reference.enabled) {
      const printed = await checkReferenceCatalog(page, service);
      await checkQrInspection(page, service, printed);
      await expect(page.getByRole("button", { name: "연습 도서대장", exact: true })).toHaveCount(0);
      const beforeRevoke = service.reference.queries.length;
      const beforePractice = service.reads.length;
      service.reference.enabled = false;
      await page.getByRole("button", { name: "새로고침", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("권한이 변경");
      await expect(operatingCatalog).toHaveCount(0);
      await expect(page.getByRole("button", { name: /합성 운영 도서/ })).toHaveCount(0);
      expect(service.reference.queries).toHaveLength(beforeRevoke);
      expect(service.reads).toHaveLength(beforePractice);
      await page.getByRole("button", { name: "도서대장 권한 다시 확인", exact: true }).click();
      await expect(page.getByText("검색 결과 2권", { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText("검색 결과 2권", { exact: true })).toBeVisible();
      await expect(operatingCatalog).toHaveCount(0);
      await expect(page.getByRole("button", { name: "QR 실물 검수" })).toHaveCount(0);
      await page.getByRole("button", { name: "새 도서 간단 등록", exact: true }).click();
      const add = page.getByRole("dialog", { name: "새 도서 간단 등록" });
      const barcode = add.getByRole("textbox", { name: "실물 바코드", exact: true });
      await barcode.fill("9788977777771");
      await barcode.press("Enter");
      await add.getByLabel("도서명", { exact: true }).fill("합성 권한 시험 도서");
      await add.getByRole("button", { name: "도서 등록", exact: true }).click();
      await expect(page.getByRole("button", { name: "도서 번호 3 합성 권한 시험 도서", exact: true })).toBeVisible();
      expect(service.commands).toHaveLength(1);
      await page.reload();
      await expect(page.getByRole("button", { name: "도서 번호 3 합성 권한 시험 도서", exact: true })).toBeVisible();

      await page.getByRole("button", { name: "대여·반납", exact: true }).click();
      const book = service.books[2];
      const bookCode = page.getByRole("textbox", { name: "도서 QR", exact: true });
      await bookCode.fill(bookQR(book.id));
      await bookCode.press("Enter");
      await page.getByRole("button", { name: "명부에서 선택" }).click();
      await page.getByLabel("이름·기관번호 검색").fill("연습");
      await expect(page.getByRole("radio")).toHaveCount(2);
      await page.getByRole("radio", { name: new RegExp(recipients[0].name) }).check();
      await page.getByLabel("승인자 이름", { exact: true }).fill("가상 승인자");
      await page.getByRole("button", { name: "대여 확정" }).click();
      await expect.poll(() => book.loaned).toBe(true);
      expect(service.commands[1]).toMatchObject({ op: "loan", id: book.id, borrowerId: recipients[0].id, approverName: "가상 승인자" });
      await bookCode.fill(bookQR(book.id));
      await bookCode.press("Enter");
      await page.getByRole("button", { name: "반납 확정" }).click();
      await expect.poll(() => book.loaned).toBe(false);
      expect(service.history.get(book.id)?.[0].returnedAt).toBeTruthy();

      expect(service.reference.queries).toEqual([]);
      expect(service.reference.scans).toEqual([]);
    }
    expect(service.reference.discoveries).toBeGreaterThan(0);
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
    const beforeDiscovery = service.reference.discoveries;
    const beforeReference = service.reference.queries.length;
    await page.goto("/?view=operations-library");
    await expect(page.locator("#role-page-access-gate")).toBeVisible();
    await expect(page.getByRole("button", { name: "새 도서 간단 등록", exact: true })).toHaveCount(0);
    expect(service.reads).toHaveLength(before);
    expect(service.reference.discoveries).toBe(beforeDiscovery);
    expect(service.reference.queries).toHaveLength(beforeReference);
  });
}
