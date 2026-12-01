import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { borrower, bookTitle, copyIds, isbn, libraryFixture } from "./library-fixture";

test("reviews a selected QR and handles an unreadable label by exact copy number without a false save", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "QR 라벨", exact: true }).click();
  await page.getByRole("checkbox", { name: `도서 번호 1 ${bookTitle} 라벨 선택` }).check();
  const review = page.getByRole("region", { name: "실제 도서 인쇄 대조" });
  await expect(review).toContainText(`도서 번호 1 · ${bookTitle}`);
  await review.getByRole("button", { name: "연결 QR 확인" }).click();
  await expect(review.getByRole("img", { name: "도서 번호 1에 연결된 실제 도서 QR" })).toHaveAttribute("src", /^data:image\/png/);
  await expect(review).not.toContainText("도서 번호 2");
  expect(service.commands).toHaveLength(0);

  await page.getByRole("button", { name: "대여·반납", exact: true }).click();
  const search = page.getByRole("textbox", { name: "도서 번호로 찾기" });
  const lookup = page.getByRole("button", { name: "도서 번호 조회" });
  await search.fill("0001");
  await lookup.click();
  await expect(page.getByRole("heading", { name: bookTitle })).toBeVisible();
  await page.getByRole("radio", { name: new RegExp(borrower.name) }).check();
  await page.getByLabel("승인자 이름", { exact: true }).fill("가상 승인자");
  let offline = true;
  await page.route("**/rpc/portal_library_command_v1", route => offline ? route.abort("internetdisconnected") : route.fallback());
  const checkout = page.getByRole("button", { name: "대여 확정", exact: true });
  await checkout.click();
  await expect(page.getByRole("alert")).toContainText("서버 응답을 확인하지 못했습니다.");
  await expect(page.locator(".lib-circ-success")).toHaveCount(0);
  expect(service.commands).toHaveLength(0);
  offline = false;
  await checkout.click();
  await expect(page.locator(".lib-circ-success")).toContainText("대여를 기록했습니다.");
  expect(service.commands).toEqual([expect.objectContaining({op:"loan",id:copyIds[0],bookSelection:"serial",approverName:"가상 승인자"})]);
  expect(service.books[1].loaned).toBe(false);

  await page.reload();
  await page.getByRole("button", { name: "대여·반납", exact: true }).click();
  await search.fill("1");
  await lookup.click();
  await page.getByRole("button", { name: "반납 확정", exact: true }).click();
  await expect(page.locator(".lib-circ-success")).toContainText("반납을 기록했습니다.");
  expect(service.commands.at(-1)).toMatchObject({op:"return",id:copyIds[0],bookSelection:"serial"});
  expect(service.history.get(copyIds[0])).toHaveLength(1);
  expect(service.history.get(copyIds[0])?.[0].returnedAt).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("registers a numbered extra copy and changes only that copy's rental", async ({ page }) => {
  const service = await libraryFixture(page);
  const source = service.books[0];
  Object.assign(source, { serial: 139, publisher: "합성 출판사", isbn });
  const copyRequests: string[] = [];
  let returnConflict = true;
  await page.route("**/rpc/portal_library_command_v1", async route => {
    const { p_command: command, p_request_id: request } = route.request().postDataJSON();
    if (command.op === "copy") {
      copyRequests.push(request);
      if (copyRequests.length === 1) {
        return route.fulfill({ status: 503, json: { code: "XX000", message: "Synthetic response failure" } });
      }
    }
    if (command.op === "return" && returnConflict) {
      returnConflict = false;
      return route.fulfill({ status: 409, json: { code: "40001", message: "library_revision_conflict" } });
    }
    return route.fallback();
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `도서 번호 139 ${bookTitle}`, exact: true }).click();
  const detail = page.getByRole("dialog", { name: "도서 확인", exact: true });
  const addCopy = detail.getByRole("button", { name: "복본 1권 추가", exact: true });
  await addCopy.click();
  await expect(detail.getByRole("alert")).toContainText("복본 등록 결과를 받지 못했습니다.");
  await addCopy.click();
  await expect(detail).toContainText("도서 번호 139-1");
  await expect(detail).toContainText("실물 미확인");
  expect(copyRequests).toHaveLength(2);
  expect(copyRequests[0]).toBe(copyRequests[1]);
  const added = service.books.at(-1)!;
  expect(added).toMatchObject({ bookNumber: "139-1", title: source.title, author: source.author, publisher: source.publisher,
    isbn, barcode: null, verified: false });
  expect(added.id).not.toBe(source.id);

  const barcode = detail.getByRole("textbox", { name: "실물 바코드", exact: true });
  await barcode.fill(isbn);
  await barcode.press("Enter");
  const shared = page.getByRole("alertdialog", { name: "같은 바코드가 읽혔습니다" });
  await expect(shared).toContainText("도서 번호 139-1");
  await shared.getByRole("checkbox", { name: /같은 바코드.*실물 도서/ }).check();
  await shared.getByRole("button", { name: "실물 확인 저장" }).click();
  await expect.poll(() => added.verified).toBe(true);
  expect(service.commands.at(-1)).toMatchObject({ op: "verify", id: added.id, barcode: isbn, allowShared: true });
  await detail.getByRole("button", { name: "닫기", exact: true }).click();

  const find = page.getByRole("searchbox", { name: "도서 찾기" });
  await find.fill("139-1");
  await find.press("Enter");
  await expect(page.getByRole("button", { name: `도서 번호 139-1 ${bookTitle}`, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: `도서 번호 139 ${bookTitle}`, exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "대여·반납", exact: true }).click();
  const lookup = page.getByRole("textbox", { name: "도서 번호로 찾기" });
  const lookupButton = page.getByRole("button", { name: "도서 번호 조회" });
  await lookup.fill("139-1");
  await lookupButton.click();
  await page.getByRole("radio", { name: new RegExp(borrower.name) }).check();
  await page.getByLabel("승인자 이름", { exact: true }).fill("가상 승인자");
  await page.getByRole("button", { name: "대여 확정", exact: true }).click();
  await expect.poll(() => added.loaned).toBe(true);
  expect(source.loaned).toBe(false);

  await lookup.fill("139-1");
  await lookupButton.click();
  const returnBook = page.getByRole("button", { name: "반납 확정", exact: true });
  await returnBook.click();
  await page.getByRole("button", { name: "현재 상태 다시 확인" }).click();
  await expect(page.getByText("도서 번호 139-1", { exact: true })).toBeVisible();
  await returnBook.click();
  await expect.poll(() => added.loaned).toBe(false);
  expect(service.commands.map(command => [command.op, command.id])).toEqual([
    ["copy", source.id], ["verify", added.id], ["loan", added.id], ["return", added.id],
  ]);
  expect(service.history.has(source.id)).toBe(false);
});

test("lists bulk-registered copies between their original and the next book number", async ({ page }) => {
  const service = await libraryFixture(page);
  const [source, following] = service.books;
  Object.assign(source, { serial: 139, title: "합성 원본 도서" });
  Object.assign(following, { serial: 140, title: "합성 다음 번호 도서" });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await expect(page.getByRole("combobox", { name: "도서 정렬" })).toHaveValue("serial");
  await page.getByRole("button", { name: `도서 번호 139 ${source.title}`, exact: true }).click();
  const detail = page.getByRole("dialog", { name: "도서 확인", exact: true });
  await detail.getByText("복본 등록 및 실물 상태", { exact: true }).click();
  await detail.getByRole("spinbutton", { name: "복본 수량", exact: true }).fill("2");
  await detail.getByRole("button", { name: "복본 등록", exact: true }).click();
  await expect(detail).toBeHidden();

  expect(service.commands).toEqual([expect.objectContaining({ op: "copy", id: source.id, count: 2 })]);
  expect(service.books.slice(2).map(copy => copy.serial)).toEqual([141, 142]);
  await expect(page.getByRole("region", { name: /검색 결과/ }).locator(".lb-book-row .lb-serial"))
    .toHaveText(["도서 번호 139", "도서 번호 139-1", "도서 번호 139-2", "도서 번호 140"]);
});
