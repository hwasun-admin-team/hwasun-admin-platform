import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { bookTitle, copyIds, isbn, libraryFixture } from "./library-fixture";

test("previews a three-digit classification and saves it separately from the ISBN and existing label", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const service = await libraryFixture(page);
  Object.assign(service.books[0], { classificationCode: 201, isbn });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const book = page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true });
  const dialog = page.getByRole("dialog", { name: "도서 확인" });
  const input = dialog.getByRole("textbox", { name: "한국십진분류번호" });
  const preview = dialog.locator(".lb-classification-result");
  const save = dialog.getByRole("button", { name: "변경 저장" });
  async function openEditor() {
    await book.click();
    await dialog.getByRole("button", { name: "도서 정보 수정" }).click();
  }
  await openEditor();
  await expect(dialog.getByText("책의 판본을 식별하는 번호입니다.", { exact: false })).toHaveCount(0);
  await input.fill("00");
  await expect(preview).toHaveText("분류번호 3자리를 모두 입력해 주세요.");
  await expect(save).toBeDisabled();
  await input.fill(isbn);
  await expect(input).toHaveValue("00");
  await expect(preview).toHaveText("분류번호 숫자 3자리를 입력해 주세요.");
  await input.fill("００４");
  await expect(input).toHaveValue("004");
  await expect(preview).toHaveText("004 · 컴퓨터과학");
  await expect(dialog.getByRole("textbox", { name: "국제표준도서번호(ISBN)" })).toHaveValue(isbn);
  expect(service.commands).toHaveLength(0);
  await save.click();
  await expect(dialog).toBeHidden();
  expect(service.commands[0]).toMatchObject({ op: "edit", id: copyIds[0], kdcClassification: "004" });
  expect(service.commands[0]).not.toHaveProperty("classificationCode");
  expect(service.books[0]).toMatchObject({ isbn, classificationCode: 201, kdcClassification: "004" });

  await openEditor();
  await expect(input).toHaveValue("004");
  await dialog.getByText("번호 없이 임시 분류", { exact: true }).click();
  const literature = dialog.getByRole("group", { name: "대표 분류" }).getByRole("button", { name: "문학", exact: true });
  await literature.click();
  await expect(literature).toHaveAttribute("aria-pressed", "true");
  await expect(input).toHaveValue("");
  await expect(preview).toHaveText("임시 · 문학");
  await expect.poll(() => dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await save.click();
  await expect(dialog).toBeHidden();
  expect(service.commands[1]).toMatchObject({ op: "edit", kdcClassification: "group:8" });

  await book.click();
  await expect(dialog.getByText("임시 · 문학", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "도서 정보 수정" }).click();
  await dialog.getByRole("button", { name: "분류 지우기" }).click();
  await expect(preview).toHaveText("미지정");
  await save.click();
  await expect(dialog).toBeHidden();
  expect(service.commands[2]).toMatchObject({ op: "edit", kdcClassification: null });
});

test("sets the subject when registering a new scanned book", async ({ page }) => {
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "새 도서 간단 등록", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "새 도서 간단 등록" });
  const barcode = dialog.getByRole("textbox", { name: "실물 바코드" });
  await barcode.fill("TEST-KDC-430");
  await barcode.press("Enter");
  await dialog.getByRole("textbox", { name: "도서명", exact: true }).fill("합성 분류 검증 도서");
  await dialog.getByRole("textbox", { name: "한국십진분류번호" }).fill("430");
  await expect(dialog.locator(".lb-classification-result")).toHaveText("430 · 화학");
  await dialog.getByRole("button", { name: "도서 등록", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(service.commands).toEqual([expect.objectContaining({ op: "create", barcode: "TEST-KDC-430", kdcClassification: "430" })]);
  await page.getByRole("button", { name: "도서 번호 3 합성 분류 검증 도서", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "도서 확인" }).getByText("430 · 화학", { exact: true })).toBeVisible();
});
