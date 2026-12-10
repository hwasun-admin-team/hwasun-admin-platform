import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { bookTitle, copyIds, isbn, libraryFixture } from "./library-fixture";

test("reviews both books before swapping their numbers and retries the same edit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  service.books[0].publisher = "합성 출판사";
  service.books[1].title = "합성 두 번째 도서";
  const requests: string[] = [];
  await page.route("**/rpc/portal_library_command_v1", async route => {
    const body = route.request().postDataJSON();
    if (body.p_command.numberChange) {
      requests.push(body.p_request_id);
      if (requests.length === 1) return route.fulfill({ status: 503, json: { code: "XX000", message: "Synthetic response failure" } });
    }
    return route.fallback();
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "도서 확인" });
  const titleRow = dialog.locator(".lb-detail-title");
  await expect(titleRow.getByRole("heading", { name: bookTitle, exact: true })).toBeVisible();
  await expect(titleRow.getByText("합성 출판사", { exact: true })).toBeVisible();
  await expect(dialog.getByText("복본 여러 권 추가", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("spinbutton", { name: "복본 수량" })).toBeHidden();
  await dialog.getByRole("button", { name: "도서 정보 수정", exact: true }).click();
  await expect(dialog.getByText("복본 여러 권 추가", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("실물 상태 변경", { exact: true })).toHaveCount(0);
  const numberField = dialog.getByLabel("도서 번호", { exact: true });
  const numberAction = dialog.getByRole("button", { name: "번호 수정", exact: true });
  await expect(numberField).toHaveCount(0);
  await numberAction.click();
  await expect(numberAction).toHaveAttribute("aria-expanded", "true");
  await expect(numberField).toBeFocused();
  const save = dialog.getByRole("button", { name: "변경 저장" });
  await numberField.fill("2147483647");
  await dialog.getByRole("button", { name: "번호 확인" }).click();
  await expect(dialog.getByRole("alert")).toContainText("999,999,999");
  await expect(save).toBeDisabled();
  await numberField.fill("2");
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "번호 확인" }).click();
  await expect(dialog.getByText(/‘합성 두 번째 도서’의 2번과 이 책의 1번을 교환/)).toBeVisible();
  await save.click();
  await dialog.getByRole("button", { name: "번호 변경 결과 확인" }).click();
  await expect(dialog).toBeHidden();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBe(requests[1]);
  expect(service.commands).toEqual([expect.objectContaining({ op: "edit", id: copyIds[0], numberChange: {
    bookNumber: "2", expectedOccupant: { id: copyIds[1], revision: 1 },
  } })]);
  expect(service.books[0]).toMatchObject({ id: copyIds[0], serial: 1, bookNumber: "2", barcode: isbn });
  expect(service.books[1]).toMatchObject({ id: copyIds[1], serial: 2, bookNumber: "1", barcode: null });
  await expect(page.getByRole("button", { name: "도서 번호 1 합성 두 번째 도서", exact: true })).toBeVisible();
});

test("a changed exchange target cannot receive the source number without a new review", async ({ page }) => {
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "도서 확인" });
  await dialog.getByRole("button", { name: "번호 수정", exact: true }).click();
  await dialog.getByLabel("도서 번호", { exact: true }).fill("2");
  await dialog.getByRole("button", { name: "번호 확인" }).click();
  await expect(dialog.getByText(/2번과 이 책의 1번을 교환/)).toBeVisible();
  service.books[1].revision++;
  const save = dialog.getByRole("button", { name: "변경 저장" });
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("번호의 사용 상태가 바뀌었습니다");
  await expect(save).toBeDisabled();
  expect(service.books[0].bookNumber).toBeUndefined();
  expect(service.books[1].bookNumber).toBeUndefined();
});

test("deleting a book exposes its vacant number for an explicit move", async ({ page }) => {
  const service = await libraryFixture(page);
  service.addedIds.add(copyIds[0]);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const dialog = page.getByRole("dialog", { name: "도서 확인" });
  await page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true }).click();
  await dialog.getByRole("button", { name: "도서 정보 수정" }).click();
  await dialog.getByRole("button", { name: "도서 삭제", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "O 삭제 확정" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: `도서 번호 2 ${bookTitle}`, exact: true }).click();
  await dialog.getByRole("button", { name: "번호 수정", exact: true }).click();
  await dialog.getByRole("button", { name: "빈 자리 보기" }).click();
  await dialog.getByRole("button", { name: "빈 자리 1번 선택" }).click();
  await expect(dialog.getByText(/1번으로 이동하고 2번은 빈 자리/)).toBeVisible();
  await dialog.getByRole("button", { name: "변경 저장" }).click();
  await expect(dialog).toBeHidden();
  expect(service.commands.at(-1)).toMatchObject({ op: "edit", id: copyIds[1], numberChange: { bookNumber: "1", expectedOccupant: null } });
  expect(service.books).toHaveLength(1);
  expect(service.books[0]).toMatchObject({ id: copyIds[1], bookNumber: "1", serial: 2 });
});

test("requires physical confirmation of the selected book before recording it without a barcode", async ({ page }) => {
  const service = await libraryFixture(page);
  const requests: string[] = [];
  await page.route("**/rpc/portal_library_command_v1", async route => {
    const body = route.request().postDataJSON();
    if (body.p_command.op === "verify_manually") {
      requests.push(body.p_request_id);
      if (requests.length === 1) return route.fulfill({ status: 503, json: { code: "XX000", message: "Synthetic response failure" } });
    }
    return route.fallback();
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `도서 번호 2 ${bookTitle}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "도서 확인" });
  const start = dialog.getByRole("button", { name: "바코드 없이 실물 확인" });
  await start.click();
  const confirm = dialog.getByRole("region", { name: "바코드 없이 실물 확인" });
  await expect(confirm).toContainText(`도서 번호 2 · ${bookTitle}`);
  await confirm.getByRole("button", { name: "취소", exact: true }).click();
  expect(service.commands).toHaveLength(0);
  await start.click();
  await confirm.getByRole("button", { name: "실물 확인 확정" }).click();
  await confirm.getByRole("button", { name: "같은 요청 다시 보내기" }).click();
  await expect(dialog).toContainText("도서 번호 2의 실물을 바코드 없이 확인했습니다.");
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBe(requests[1]);
  expect(service.commands).toEqual([{ op: "verify_manually", id: copyIds[1], revision: 1 }]);
  expect(service.books[1]).toMatchObject({ verified: true, barcode: null });
});

test("dismisses quick registration explicitly or when saving a classification", async ({ page }) => {
  const service = await libraryFixture(page);
  copyIds.forEach(id => service.addedIds.add(id));
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const dialog = page.getByRole("dialog", { name: "도서 확인" });
  for (const number of [1, 2]) {
    const row = page.getByRole("button", { name: `도서 번호 ${number} ${bookTitle}`, exact: true });
    await expect(row.getByText("간단", { exact: true })).toBeVisible();
    await row.click();
    await dialog.getByRole("button", { name: "도서 정보 수정" }).click();
    const dismiss = dialog.locator(".lb-detail-title").getByRole("button", { name: "간단 등록 표시 해제" });
    if (number === 1) {
      await expect(dismiss).toHaveAttribute("aria-pressed", "false");
      await dismiss.click();
      await expect(dismiss).toHaveAttribute("aria-pressed", "true");
      await expect(dismiss).toHaveText("해제 취소");
      expect(service.commands).toHaveLength(0);
      await dismiss.click();
      await expect(dismiss).toHaveText("간단 ×");
      await dismiss.click();
    } else {
      await dialog.getByLabel("도서 분류번호", { exact: true }).selectOption("100");
      await expect(dismiss).toHaveCount(0);
      await expect(dialog.locator(".lb-detail-title")).toContainText("분류번호 저장 시 간단 표시 해제");
    }
    await dialog.getByRole("button", { name: "변경 저장" }).click();
    await expect(dialog).toBeHidden();
    await expect(row.getByText("간단", { exact: true })).toHaveCount(0);
  }
  expect(service.commands[0]).toMatchObject({ op: "edit", id: copyIds[0], dismissQuick: true });
  expect(service.commands[1]).toMatchObject({ op: "edit", id: copyIds[1], classificationCode: 100 });
});
