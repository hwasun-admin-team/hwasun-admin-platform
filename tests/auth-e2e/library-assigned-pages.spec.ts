import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageFixtureSnapshot } from "../role-page-fixture";
import { bookTitle, libraryFixture } from "./library-fixture";

test("an individually assigned stock worker uses the standard mobile shelf check", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page, "staff");
  service.staff.permissions.inventory = { read: true, write: true, delete: false };
  service.staff.permissions.learners.read = true;
  const next = { ...service.books[1], id: "77000000-0000-4000-8000-000000000003", serial: 3, title: "다음 미확인 도서" };
  service.books.push(next);
  await page.route("**/rpc/portal_role_page_read_v5", route => route.fulfill({ json: rolePageFixtureSnapshot({
    actorId: ids.staff, projectId: ids.project, allowedPages: ["operations-inventory"],
    personalPages: ["operations-inventory"], blockedPages: ["common-staff-duties"],
  }) }));
  await loginAccessActor(page, "staff");
  await page.goto("/?view=operations-library");
  const stages = page.getByRole("navigation", { name: "도서 업무" });
  await expect(stages.getByRole("button")).toHaveText(["도서대장", "QR 라벨", "대여·반납", "서가 점검"]);
  await page.getByRole("button", { name: `도서 번호 2 ${bookTitle}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "도서 확인" });
  for (const name of ["도서 정보 수정", "건너뛰기", "카메라로 스캔"]) {
    await expect(dialog.getByRole("button", { name, exact: true })).toBeVisible();
  }
  const code = dialog.getByRole("textbox", { name: "실물 바코드" });
  await code.fill("SHELF-MOBILE-2");
  await code.press("Enter");
  await expect(dialog.getByText(next.title, { exact: true })).toBeVisible();
  expect(service.books[1].verified).toBe(true);
  expect(service.reference.discoveries).toBe(0);
  for (const view of ["common-staff-duties","dashboard-staff","education-students"]) {
    await page.goto("/?view=" + view);
    await expect(page.locator("main .access-gate")).toBeVisible();
  }
});
