import { createCanvas } from "@napi-rs/canvas";
import { expect, test } from "@playwright/test";
import JsBarcode from "jsbarcode";
import { loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { installCameraFrames } from "./library-camera-fixture";
import { bookQR, bookTitle, copyIds, libraryFixture } from "./library-fixture";

test("an existing book can rescan its barcode without discarding unsaved edits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  const isbn = "9780306406157", replacement = "BOOK-0042";
  service.books[0].barcode = isbn;
  Object.assign(service.books[1], { barcode: replacement, verified: true });
  await page.route("**/rpc/portal_library_command_v1", async route => {
    const { p_command: edit } = route.request().postDataJSON();
    expect(edit).toMatchObject({ op: "edit", id: copyIds[0], revision: 1, barcode: replacement,
      allowShared: true, isbn, author: "수정한 저자" });
    service.commands.push(edit);
    Object.assign(service.books[0], { barcode: edit.barcode, isbn: edit.isbn, author: edit.author, revision: 2 });
    await route.fulfill({ json: { id: copyIds[0] } });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const book = page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true });
  const detail = page.getByRole("dialog", { name: "도서 확인" });
  await book.click();
  await detail.getByRole("button", { name: "도서 정보 수정" }).click();
  const barcodeSection = detail.getByRole("region", { name: "실물 바코드 관리" });
  await expect(barcodeSection.getByText(isbn, { exact: true })).toBeVisible();
  await expect(detail.getByRole("textbox", { name: "ISBN", exact: true })).toHaveValue(isbn);
  const classification = await detail.getByRole("combobox", { name: "도서 분류번호" }).boundingBox();
  const barcode = await barcodeSection.boundingBox();
  expect(barcode!.y).toBeGreaterThan(classification!.y + classification!.height);

  await detail.getByRole("textbox", { name: "저자" }).fill("수정한 저자");
  const manual = barcodeSection.getByRole("textbox", { name: "새 실물 바코드" });
  await manual.fill(bookQR(copyIds[0]));
  await manual.press("Enter");
  await expect(detail.getByRole("alert")).toContainText("책에 인쇄된");
  await barcodeSection.getByRole("button", { name: "바코드 변경 취소" }).click();

  const symbol = createCanvas(1, 1);
  JsBarcode(symbol as unknown as HTMLCanvasElement, replacement, { format: "CODE128", displayValue: false, width: 3, height: 140 });
  const frame = createCanvas(640, 480), ctx = frame.getContext("2d");
  ctx.fillStyle = "white"; ctx.fillRect(0, 0, 640, 480);
  ctx.drawImage(symbol, (640 - symbol.width) / 2, (480 - symbol.height) / 2);
  await installCameraFrames(page, [frame.toDataURL("image/png")]);
  await barcodeSection.getByRole("button", { name: "바코드 다시 찍기" }).click();
  await expect(barcodeSection.getByRole("status")).toContainText(replacement);
  await expect(barcodeSection.getByText(isbn, { exact: true })).toBeVisible();
  await expect(detail.getByRole("textbox", { name: "ISBN", exact: true })).toHaveValue(isbn);
  await expect(detail.getByRole("textbox", { name: "저자" })).toHaveValue("수정한 저자");
  const save = detail.getByRole("button", { name: "변경 저장" });
  await expect(save).toBeDisabled();
  expect(service.commands).toHaveLength(0);
  await detail.getByRole("checkbox", { name: /같은 바코드를 사용하는 다른 실물/ }).check();
  await save.click();
  await expect(detail).toBeHidden();
  expect(service.commands).toHaveLength(1);
  await book.click();
  await expect(detail.getByText(replacement, { exact: true })).toBeVisible();
  await expect(detail.getByText(isbn, { exact: true })).toBeVisible();
});
