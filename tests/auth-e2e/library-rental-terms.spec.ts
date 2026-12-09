import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { loginAccessActor } from "../account-access-route-fixture";
import { borrower, bookTitle, copyIds, libraryFixture } from "./library-fixture";

test("manual rental records an approver, prints both copies, and extends the saved due date once", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { commands, history } = await libraryFixture(page);
  await page.addInitScript(() => {
    window.print = () => { document.documentElement.dataset.rentalPrinted = "yes"; };
  });
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  const open = async () => {
    await page.getByRole("button", { name: "대여·반납", exact: true }).click();
    const desk = page.getByRole("region", { name: "도서 대여·반납" });
    await desk.getByLabel("도서 번호·도서명·초성", { exact: true }).fill("1");
    await desk.getByRole("button", { name: "도서 조회" }).click();
    return desk;
  };
  let desk = await open();
  await desk.getByRole("radio", { name: new RegExp(borrower.name) }).check();
  const confirm = desk.getByRole("button", { name: "대여 확정", exact: true });
  await expect(confirm).toBeDisabled();
  const print = desk.getByRole("button", { name: "A4 대여 안내서 인쇄" });
  await expect(print).toHaveCount(0);
  await desk.getByLabel("승인자 이름", { exact: true }).fill("  가상 승인자  ");
  await confirm.click();
  await expect(desk.locator(".lib-circ-success")).toContainText("임의대여를 기록했습니다");
  await expect(print).toBeVisible();
  const saved = history.get(copyIds[0])![0];
  expect(commands).toEqual([{ op: "loan", id: copyIds[0], revision: 1, bookSelection: "serial",
    borrowerId: borrower.id, approverName: "가상 승인자" }]);
  const initial = saved.dueDate!;
  const printCopies = page.locator(".lib-rental-receipt-copy");
  await print.click();
  await expect(page.locator("html")).toHaveAttribute("data-rental-printed", "yes");
  await expect(printCopies).toHaveCount(2);
  await expect(printCopies.nth(0)).toContainText("대여 담당자 보관용");
  await expect(printCopies.nth(1)).toContainText("대여자 보관용");
  for (const copy of await printCopies.all()) {
    await expect(copy).toContainText(bookTitle);
    await expect(copy).toContainText(borrower.name);
    await expect(copy.locator("dd time").last()).toHaveAttribute("datetime", initial);
  }
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(printCopies).toHaveCount(0);
  await desk.getByRole("button", { name: "반납 기한 7일 연장" }).click();
  await expect(desk.locator(".lib-circ-success")).toHaveText("반납 기한을 7일 연장했습니다.");
  await expect(desk.getByText("7일 연장 완료", { exact: true })).toBeVisible();
  const extended = saved.dueDate!;
  expect(Date.parse(extended) - Date.parse(initial)).toBe(7 * 86400000);
  expect(commands[1]).toMatchObject({ op: "renew", id: copyIds[0], loanId: saved.id, revision: 2 });

  await page.reload();
  desk = await open();
  await expect(desk.getByText("임의대여", { exact: true }).first()).toBeVisible();
  await expect(desk.getByText("가상 승인자", { exact: true })).toBeVisible();
  await expect(desk.getByRole("button", { name: "반납 기한 7일 연장" })).toHaveCount(0);
  await desk.getByRole("button", { name: "A4 대여 안내서 인쇄" }).click();
  await expect(printCopies.nth(1).locator("time").nth(1)).toHaveAttribute("datetime", extended);
  expect(commands).toHaveLength(2);

  saved.dueDate = seoulToday();
  await page.reload();
  desk = await open();
  await expect(desk.getByText("오늘 반납", { exact: true })).toBeVisible();

  saved.dueDate = seoulToday(new Date(Date.now() - 86_400_000));
  await page.reload();
  desk = await open();
  await expect(desk.getByText("반납 기한 경과", { exact: true })).toBeVisible();
  expect(commands).toHaveLength(2);
});
