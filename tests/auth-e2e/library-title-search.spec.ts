import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { libraryFixture } from "./library-fixture";

test("finds a second-page copy by title and initials and rejects a swapped selection", async ({ page }) => {
  const service = await libraryFixture(page);
  service.books.push(...Array.from({ length: 13 }, (_, i) => ({
    ...service.books[0], id: randomUUID(), serial: i + 20, title: "해상왕 장보고", author: "합성 저자",
  })));
  service.books.find(book => book.serial === 20)!.condition = "damaged";
  service.books.find(book => book.serial === 21)!.condition = "missing";
  const last = service.books.at(-1)!;
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  await page.getByRole("button", {name:"대여·반납",exact:true}).click();
  const field = page.getByRole("searchbox", {name:"도서 찾기"});
  await field.fill("ㅈㅂㄱ");
  await page.getByRole("button", {name:"도서 조회"}).click();
  const results = page.getByRole("region", {name:"도서 검색 결과"});
  await expect(results).toContainText("검색 결과 13권");
  await expect(results.getByRole("button", { name: /도서 번호 20 · 해상왕 장보고/ })).toContainText("훼손 · 대여 보류");
  await expect(results.getByRole("button", { name: /도서 번호 21 · 해상왕 장보고/ })).toContainText("위치 확인 필요");
  await expect(results.getByRole("button", { name: /도서 번호 22 · 해상왕 장보고/ })).toContainText("대여 가능");
  await results.getByRole("button", {name:"다음 검색 결과"}).click();
  const select = results.getByRole("button", {name:/도서 번호 32 · 해상왕 장보고/});
  await expect(select).toBeVisible();
  // The printed number can be reassigned while a search page is on screen.
  last.bookNumber = "47";
  service.books[0].bookNumber = "32";
  await select.click();
  await expect(page.getByRole("alert")).toContainText("도서 번호가 변경되었습니다");
  await expect(page.getByRole("button", {name:"대여 확정"})).toHaveCount(0);
  await field.fill("장보고");
  await page.getByRole("button", {name:"도서 조회"}).click();
  await results.getByRole("button", {name:"다음 검색 결과"}).click();
  await results.getByRole("button", {name:/도서 번호 47 · 해상왕 장보고/}).click();
  await expect(page.locator(".lib-circ-record")).toContainText("도서 번호 47");
  await expect(page.getByRole("heading", {name:"해상왕 장보고"})).toBeVisible();
  expect(service.commands).toHaveLength(0);
});

test("ledger and circulation search the same fields and apply the same status filter", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  const title = "바다 탐험 일지";
  Object.assign(service.books[0], {
    title, author: "합성 김교사", publisher: "합성 바다출판", isbn: "9780306406157",
    barcode: "SHELF-A-139", storageLocation: "2층 자료실",
  });
  Object.assign(service.books[1], { title, publisher: "합성 바다출판", storageLocation: "2층 자료실", loaned: true, verified: true });
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  const input = page.getByRole("searchbox", { name: "도서 찾기", exact: true });
  const terms = ["ㅂㄷㅌㅎ", "합성 김교사", "978-0-306-40615-7", "shelf-a-139", "합성 바다출판", "2층 자료실"];
  for (const term of terms) {
    await input.fill(term);
    await input.press("Enter");
    await expect(page.getByRole("button", { name: `도서 번호 1 ${title}`, exact: true })).toBeVisible();
    expect(service.catalogQueries.at(-1)?.search).toBe(term);
  }
  const statusButtons = page.getByRole("group", { name: "도서 상태", exact: true });
  await statusButtons.getByRole("button", { name: /대여 가능/ }).click();
  await expect(page.getByRole("button", { name: `도서 번호 2 ${title}`, exact: true })).toHaveCount(0);
  expect(service.catalogQueries.at(-1)).toMatchObject({ search: "2층 자료실", status: "available" });

  await page.getByRole("button", { name: "대여·반납", exact: true }).click();
  const results = page.getByRole("region", { name: "도서 검색 결과" });
  for (const term of terms) {
    await input.fill(term);
    await input.press("Enter");
    await expect(results.getByRole("button", { name: /도서 번호 1 · 바다 탐험 일지/ })).toBeVisible();
    expect(service.catalogQueries.at(-1)?.search).toBe(term);
  }
  await page.getByText("상태·정렬", { exact: true }).click();
  const filters = page.getByRole("group", { name: "도서 검색 조건" });
  await filters.getByRole("combobox", { name: "도서 상태", exact: true }).selectOption("available");
  await filters.getByRole("combobox", { name: "정렬", exact: true }).selectOption("status");
  await page.getByRole("button", { name: "도서 조회", exact: true }).click();
  await expect(results).toContainText("검색 결과 1권");
  await expect(results.getByRole("button")).toContainText("2층 자료실");
  expect(service.catalogQueries.at(-1)).toMatchObject({ search: "2층 자료실", status: "available", sort: "status" });
  expect(service.commands).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("keeps the exact copy number ahead of a full page of partial barcode matches", async ({ page }) => {
  const service = await libraryFixture(page);
  const exact = service.books[0];
  Object.assign(exact, { bookNumber: "139-1", title: "번호가 정확한 합성 도서" });
  service.books.push(...Array.from({ length: 13 }, (_, index) => ({
    ...service.books[1], id: randomUUID(), serial: index + 3, title: "합성 유사 바코드",
    barcode: `RACK-${index + 3}-139-1`,
  })));
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  await page.getByRole("button", { name: "대여·반납", exact: true }).click();
  await page.getByRole("searchbox", { name: "도서 찾기" }).fill("139-1");
  await page.getByRole("button", { name: "도서 조회", exact: true }).click();
  const results = page.getByRole("region", { name: "도서 검색 결과" });
  await expect(results).toContainText("검색 결과 14권");
  await expect(results.getByRole("button").first()).toContainText("도서 번호 139-1 · 번호가 정확한 합성 도서");
  await results.getByRole("button", { name: /도서 번호 139-1 · 번호가 정확한 합성 도서/ }).click();
  await expect(page.getByRole("heading", { name: exact.title, exact: true })).toBeVisible();
  expect(service.commands).toHaveLength(0);
});
