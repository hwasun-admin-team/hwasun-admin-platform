import { createCanvas } from "@napi-rs/canvas";
import { expect, test } from "@playwright/test";
import JsBarcode from "jsbarcode";
import { loginAccessActor } from "../account-access-route-fixture";
import { installInventoryVoiceProbe, speechCuePitches } from "../inventory-voice-fixture";
import { goTo } from "../ui-navigation";
import { installCameraFrames } from "./library-camera-fixture";
import { bookQR, bookTitle, copyIds, libraryFixture } from "./library-fixture";

function barcodeFrame(value?: string, format: "CODE128" | "EAN13" = "CODE128") {
  const frame = createCanvas(640, 480), ctx = frame.getContext("2d");
  ctx.fillStyle = "white"; ctx.fillRect(0, 0, 640, 480);
  if (value) {
    const symbol = createCanvas(1, 1);
    JsBarcode(symbol as unknown as HTMLCanvasElement, value, { format, displayValue: false, width: 3, height: 140 });
    ctx.drawImage(symbol, (640 - symbol.width) / 2, (480 - symbol.height) / 2);
  }
  return frame.toDataURL("image/png");
}

test("an existing book can rescan its barcode without discarding unsaved edits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  const isbn = "9780306406157", replacement = "BOOK-0042";
  Object.assign(service.books[0], { barcode: isbn, isbn });
  Object.assign(service.books[1], { barcode: replacement, verified: true });
  await page.route("**/rpc/portal_library_command_v1", async route => {
    const { p_command: edit } = route.request().postDataJSON();
    expect(edit).toMatchObject({ op: "edit", id: copyIds[0], revision: 1, barcode: replacement,
      allowShared: true, author: "수정한 저자" });
    expect(edit).not.toHaveProperty("isbn");
    service.commands.push(edit);
    Object.assign(service.books[0], { barcode: edit.barcode, author: edit.author, revision: 2 });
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
  await expect(detail.getByRole("textbox", { name: "국제표준도서번호(ISBN)", exact: true })).toHaveValue(isbn);
  const classification = await detail.getByRole("textbox", { name: "한국십진분류번호(KDC)" }).boundingBox();
  const barcode = await barcodeSection.boundingBox();
  expect(barcode!.y).toBeGreaterThan(classification!.y + classification!.height);

  await detail.getByRole("textbox", { name: "지은이", exact: true }).fill("수정한 저자");
  const manual = barcodeSection.getByRole("textbox", { name: "새 실물 바코드" });
  await manual.fill(bookQR(copyIds[0]));
  await manual.press("Enter");
  await expect(detail.getByRole("alert")).toContainText("책에 인쇄된");
  await barcodeSection.getByRole("button", { name: "바코드 변경 취소" }).click();

  await installCameraFrames(page, [barcodeFrame(replacement)]);
  await barcodeSection.getByRole("button", { name: "바코드 다시 찍기" }).click();
  await expect(barcodeSection.getByRole("status")).toContainText(replacement);
  await expect(barcodeSection.getByText(isbn, { exact: true })).toBeVisible();
  await expect(detail.getByRole("textbox", { name: "국제표준도서번호(ISBN)", exact: true })).toHaveValue(isbn);
  await expect(detail.getByRole("textbox", { name: "지은이", exact: true })).toHaveValue("수정한 저자");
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

test("an ISBN camera rescan updates the edition number and respects the camera sound setting", async ({ page }) => {
  await installInventoryVoiceProbe(page);
  const service = await libraryFixture(page);
  Object.assign(service.books[0], { barcode: "BOOK-0042", isbn: null, storageLocation: "별관 책장" });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true }).click();
  const detail = page.getByRole("dialog", { name: "도서 확인", exact: true });
  await detail.getByRole("button", { name: "도서 정보 수정" }).click();
  const edition = detail.getByRole("textbox", { name: "국제표준도서번호(ISBN)", exact: true });
  await expect(edition).toHaveValue("");
  const locations = detail.getByRole("group", { name: "보관 위치" });
  const other = locations.getByRole("button", { name: "기타", exact: true });
  const customLocation = locations.getByRole("textbox", { name: "기타 보관 위치", exact: true });
  await expect(other).toHaveAttribute("aria-pressed", "true");
  await expect(customLocation).toHaveValue("별관 책장");
  await locations.getByRole("button", { name: "사무실", exact: true }).click();
  await expect(customLocation).toHaveCount(0);
  await other.click();
  await expect(customLocation).toHaveValue("별관 책장");
  await customLocation.fill("별관 자료실");

  const first = "9780306406157", second = "9780140328721";
  await installCameraFrames(page, [barcodeFrame(), barcodeFrame(first, "EAN13"), barcodeFrame(second, "EAN13")]);
  const camera = detail.getByRole("button", { name: "바코드 다시 찍기", exact: true });
  const sound = detail.getByRole("switch", { name: "스캔 완료음", exact: true });
  await expect(sound).toHaveCount(0);
  await camera.click();
  await expect(sound).toBeChecked();
  await sound.click();
  await expect(sound).not.toBeChecked();
  await page.evaluate(() => { window.shelfCameraProbe.frame = 1; });
  await expect(edition).toHaveValue(first);
  await expect(sound).toHaveCount(0);
  expect(await speechCuePitches(page)).toEqual([]);

  await page.evaluate(() => { window.shelfCameraProbe.frame = 0; });
  await camera.click();
  await expect(sound).toBeVisible();
  await expect(sound).not.toBeChecked();
  await sound.click();
  await expect(sound).toBeChecked();
  await page.evaluate(() => { window.shelfCameraProbe.frame = 2; });
  await expect(edition).toHaveValue(second);
  await expect.poll(async () => (await speechCuePitches(page)).length).toBe(1);
  expect(await speechCuePitches(page)).toEqual([[expect.any(Number)]]);
  await detail.getByRole("button", { name: "변경 저장", exact: true }).click();
  await expect(detail).toBeHidden();
  expect(service.books[0]).toMatchObject({ barcode: second, isbn: second, storageLocation: "별관 자료실" });
});

test("a barcode photo fills the scanner after camera denial and waits for confirmation without a tone", async ({ page }) => {
  await installInventoryVoiceProbe(page);
  const service = await libraryFixture(page);
  const savedBarcode = "SYNTHETIC-OLD-1", editionCode = "9780306406157";
  const original = service.books[0];
  Object.assign(original, { barcode: savedBarcode, isbn: null });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      throw new DOMException("Synthetic camera denial", "NotAllowedError");
    } });
  });

  await page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true }).click();
  const detail = page.getByRole("dialog", { name: "도서 확인", exact: true });
  await detail.getByRole("button", { name: "도서 정보 수정" }).click();
  const scanner = detail.getByRole("region", { name: "실물 바코드 관리" });
  await scanner.getByRole("button", { name: "바코드 다시 찍기", exact: true }).click();
  await expect(scanner.getByRole("alert")).toContainText("카메라 사용을 허용해 주세요");
  await expect(scanner.getByRole("alert")).toContainText("사진으로 스캔");
  await expect(scanner.getByRole("switch", { name: "스캔 완료음", exact: true })).toHaveCount(0);

  const photo = scanner.getByRole("button", { name: "사진으로 스캔", exact: true });
  const code = scanner.getByRole("textbox", { name: "새 실물 바코드", exact: true });
  async function takePhoto(image: string) {
    const picker = page.waitForEvent("filechooser");
    await photo.click();
    await (await picker).setFiles({ name: "synthetic-photo.png", mimeType: "image/png",
      buffer: Buffer.from(image.split(",")[1], "base64") });
  }
  const reads = service.reads.slice();
  await takePhoto(barcodeFrame());
  await expect(scanner.getByRole("alert")).toContainText("사진에서 코드를 읽지 못했습니다");
  await expect(code).toHaveValue("");
  expect(original.barcode).toBe(savedBarcode);
  expect(service.reads).toEqual(reads);
  expect(service.commands).toHaveLength(0);

  await takePhoto(barcodeFrame(editionCode, "EAN13"));
  await expect(code).toHaveValue(editionCode);
  await expect(scanner.getByText("사진에서 읽은 코드를 확인한 뒤 확인 버튼을 눌러 주세요.")).toBeVisible();
  const save = detail.getByRole("button", { name: "변경 저장", exact: true });
  await expect(save).toBeDisabled();
  const isbnField = detail.getByRole("textbox", { name: "국제표준도서번호(ISBN)", exact: true });
  await expect(isbnField).toHaveValue("");
  expect(service.reads).toEqual(reads);
  expect(service.commands).toHaveLength(0);
  expect(await speechCuePitches(page)).toEqual([]);

  await scanner.getByRole("button", { name: "새 실물 바코드 확인", exact: true }).click();
  await expect(isbnField).toHaveValue(editionCode);
  expect(service.reads.slice(reads.length)).toEqual(["barcode"]);
  expect(service.commands).toHaveLength(0);
  expect(original.barcode).toBe(savedBarcode);
  expect(await speechCuePitches(page)).toEqual([]);

  await save.click();
  await expect(detail).toBeHidden();
  expect(service.commands).toEqual([expect.objectContaining({ op: "edit", id: original.id, barcode: editionCode, isbn: editionCode })]);
  expect(original).toMatchObject({ barcode: editionCode, isbn: editionCode });
});
