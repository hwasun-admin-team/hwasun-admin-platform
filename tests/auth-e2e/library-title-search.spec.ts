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
  const field = page.getByRole("textbox", {name:"도서 번호·도서명·초성"});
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
