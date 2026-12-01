import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { borrower, libraryFixture } from "./library-fixture";

async function openDesk(page: Page, actor: "operator" | "staff") {
  await loginAccessActor(page, actor);
  await page.goto("/?view=operations-library");
  await page.getByRole("button", { name: "대여·반납", exact: true }).click();
  return page.getByRole("region", { name: "도서 대여·반납" });
}

async function checkCounts(section: Locator, total: number, returned: number, current: number) {
  const counts = section.locator("dl").filter({ has: section.page().getByText("누적 대여", { exact: true }) });
  await expect(counts.locator("dd")).toHaveText([total, returned, current].map(count => `${count}권`));
}

test("choosing a borrower by name or institution number prints the current loans in both copies", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { window.print = () => { document.documentElement.dataset.groupPrinted = "yes"; }; });
  const fixture = await libraryFixture(page);
  const namesake = { ...borrower, id: ids.otherLearner, institutionNumber: "합성-28" };
  fixture.roster.push(namesake);
  const loans = [
    { title: "합성 빗방울 지도", number: "11", borrowerId: borrower.id, dueDate: "2026-12-06", returnedAt: null },
    { title: "합성 겨울 텃밭", number: "11-2", borrowerId: borrower.id, dueDate: "2026-12-09", returnedAt: null },
    { title: "합성 별자리 산책", number: "23", borrowerId: borrower.id, dueDate: null, returnedAt: null },
    { title: "합성 반납한 책", number: "24", borrowerId: borrower.id, dueDate: "2026-11-26", returnedAt: "2026-11-25T01:00:00Z" },
    { title: "합성 동명이인의 책", number: "25", borrowerId: namesake.id, dueDate: "2026-12-08", returnedAt: null },
  ];
  const template = fixture.books[0];
  fixture.books.length = 0;
  for (const [i, loan] of loans.entries()) {
    const bookId = randomUUID(), loanId = randomUUID();
    fixture.books.push({ ...template, id: bookId, serial: i + 1, bookNumber: loan.number,
      title: loan.title, loaned: !loan.returnedAt });
    fixture.loanBorrowers.set(loanId, loan.borrowerId);
    fixture.history.set(bookId, [{ id: loanId, borrowerName: borrower.name, bookSelection: "ledger",
      loanedAt: "2026-11-22T16:00:00Z", dueDate: loan.dueDate, returnedAt: loan.returnedAt }]);
  }
  const desk = await openDesk(page, "operator");
  const disclosure = desk.getByText("대여자별 대여 현황", { exact: true });
  await disclosure.click();
  const lookup = desk.getByRole("region", { name: "대여자별 대여 현황", exact: true });
  const search = lookup.getByRole("searchbox", { name: "이름·기관번호 검색" });
  await search.fill(borrower.name);
  await expect(lookup.getByRole("radio")).toHaveCount(2);
  await lookup.getByRole("radio", { name: new RegExp(namesake.institutionNumber) }).check();
  const selected = lookup.getByRole("region", { name: "선택한 대여자 대여 현황" });
  await expect(selected.getByText(loans[4].title, { exact: true })).toBeVisible();
  await checkCounts(selected, 1, 0, 1);
  await search.fill(borrower.institutionNumber);
  await expect(selected).toHaveCount(0);
  await expect(lookup.getByRole("radio")).toHaveCount(1);
  await lookup.getByRole("radio", { name: new RegExp(borrower.institutionNumber) }).check();
  await checkCounts(selected, 4, 1, 3);
  const active = loans.slice(0, 3);
  const currentBooks = selected.getByRole("list", { name: "현재 대여 중인 도서" });
  await expect(currentBooks.getByRole("listitem")).toHaveCount(3);
  for (const { title } of active) await expect(currentBooks.getByText(title, { exact: true })).toBeVisible();
  expect(fixture.borrowerLookups).toEqual([
    { borrowerId: namesake.id, loanId: null }, { borrowerId: borrower.id, loanId: null },
  ]);

  await selected.getByRole("button", { name: "A4 대여 안내서 인쇄" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-group-printed", "yes");
  const output = page.locator("body > .lib-rental-receipt");
  await page.emulateMedia({ media: "print" });
  for (const holder of ["대여 담당자 보관용", "대여자 보관용"]) {
    const copy = output.getByRole("region", { name: holder, exact: true });
    await checkCounts(copy, 4, 1, 3);
    await expect(copy.getByText(borrower.name, { exact: true })).toBeVisible();
    const cards = copy.getByRole("list", { name: "현재 대여 도서" }).getByRole("listitem");
    await expect(cards).toHaveCount(3);
    for (const { title, number, dueDate } of active) {
      const card = cards.filter({ has: page.getByRole("heading", { name: title, exact: true }) });
      await expect(card.getByText(number, { exact: true })).toBeVisible();
      // A legacy loan from November 23 in Seoul gets the seven-day due date.
      await expect(card.locator(`time[datetime="${dueDate ?? "2026-11-30"}"]`)).toBeVisible();
    }
    for (const { title } of loans.slice(3)) await expect(copy.getByText(title, { exact: true })).toHaveCount(0);
  }
  const pdf = await PDFDocument.load(await page.pdf({ preferCSSPageSize: true }));
  expect(pdf.getPageCount()).toBe(1);
  const { width, height } = pdf.getPage(0).getSize();
  expect(Math.abs(width - 210 * 72 / 25.4)).toBeLessThan(1);
  expect(Math.abs(height - 297 * 72 / 25.4)).toBeLessThan(1);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(output).toHaveCount(0);

  await disclosure.click();
  await desk.getByRole("searchbox", { name: "도서 찾기", exact: true }).fill(loans[1].number);
  await desk.getByRole("button", { name: "도서 조회" }).click();
  const fromBook = desk.getByRole("region", { name: "저장된 대여 확인증" });
  await checkCounts(fromBook, 4, 1, 3);
  for (const { title } of active) await expect(fromBook.getByText(title, { exact: true })).toBeVisible();
  expect(fixture.borrowerLookups.at(-1)).toEqual({ borrowerId: null, loanId: fixture.history.get(fixture.books[1].id)![0].id });
  expect(fixture.commands).toHaveLength(0);
});

test("staff without borrower permission can read a book without opening a borrower summary", async ({ page }) => {
  const fixture = await libraryFixture(page, "staff");
  fixture.staff.permissions.inventory.write = true;
  fixture.books[0].loaned = true;
  fixture.history.set(fixture.books[0].id, [{ id: randomUUID(), borrowerName: null, loanedAt: "2026-11-30T01:00:00Z",
    bookSelection: null, dueDate: "2026-12-07", returnedAt: null }]);
  const desk = await openDesk(page, "staff");
  await desk.getByRole("searchbox", { name: "도서 찾기", exact: true }).fill("1");
  await desk.getByRole("button", { name: "도서 조회" }).click();
  await expect(desk.getByRole("heading", { name: fixture.books[0].title, exact: true })).toBeVisible();
  await expect(desk.getByText("대여자별 대여 현황", { exact: true })).toHaveCount(0);
  await expect(desk.getByRole("region", { name: "저장된 대여 확인증" })).toHaveCount(0);
  await expect(desk.getByRole("button", { name: "A4 대여 안내서 인쇄" })).toHaveCount(0);
  expect(fixture.borrowerLookups).toEqual([]);
});
