import { expect, test } from "@playwright/test";
import { createCanvas } from "@napi-rs/canvas";
import JsBarcode from "jsbarcode";
import { loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { installCameraFrames } from "./library-camera-fixture";
import { bookTitle, copyIds, libraryFixture } from "./library-fixture";

const sharedBarcode = "9780306406157";
const nextBarcode = "9780140328721";

function publisherBarcodeFrame(code: string) {
  const barcode = createCanvas(1, 1);
  JsBarcode(barcode as unknown as HTMLCanvasElement, code, { format: "EAN13", displayValue: false, width: 3, height: 140 });
  const frame = createCanvas(640, 480);
  const image = frame.getContext("2d");
  image.fillStyle = "white";
  image.fillRect(0, 0, frame.width, frame.height);
  image.drawImage(barcode, (frame.width - barcode.width) / 2, (frame.height - barcode.height) / 2);
  return frame.toDataURL("image/png");
}

test("a shared barcode can confirm a distinct copy and resetting a held barcode protects the next copy", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  Object.assign(service.books[0], { isbn: sharedBarcode, barcode: sharedBarcode });
  service.books[1].isbn = sharedBarcode;
  const first = { ...service.books[0] };
  const third = {
    ...service.books[1], id: "77000000-0000-4000-8000-000000000003", serial: 3, title: "합성 도서 바다",
    barcode: null, isbn: nextBarcode,
  };
  service.books.push(third);

  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `연번 2 ${bookTitle}`, exact: true }).click();
  await installCameraFrames(page, [publisherBarcodeFrame(sharedBarcode), publisherBarcodeFrame(nextBarcode)]);
  const shelf = page.getByRole("dialog", { name: "도서 확인", exact: true });
  await shelf.getByRole("button", { name: "카메라로 스캔", exact: true }).click();

  const warning = page.getByRole("alertdialog", { name: "같은 바코드가 읽혔습니다", exact: true });
  await expect(warning).toContainText(/(?:연번|소장번호)\s*2\b/);
  const approve = warning.getByRole("button", { name: "실물 확인 저장", exact: true });
  await expect(approve).toBeDisabled();
  expect(service.walks).toMatchObject([{ after: 2, command: { id: copyIds[1], barcode: sharedBarcode, allowShared: false } }]);
  expect(service.commands).toHaveLength(0);

  await warning.getByRole("checkbox", { name: "같은 바코드를 사용하는 다른 실물 도서임을 확인했습니다.", exact: true }).check();
  await approve.click();
  await expect(warning).toContainText(/(?:연번|소장번호)\s*3\b/);
  await expect(approve).toBeDisabled();
  expect(service.walks).toHaveLength(2);
  expect(service.walks[1].request).not.toBe(service.walks[0].request);
  expect(service.commands).toMatchObject([{ op: "verify", id: copyIds[1], barcode: sharedBarcode, allowShared: true }]);
  expect(service.books[1]).toMatchObject({ barcode: sharedBarcode, verified: true, revision: 2 });
  const second = { ...service.books[1] };
  expect(third).toMatchObject({ barcode: null, verified: false, revision: 1 });

  await warning.getByRole("button", { name: "초기화하고 다시 스캔", exact: true }).click();
  await expect(warning).toBeHidden();
  await expect.poll(() => page.evaluate(() => [window.shelfCameraProbe.starts, window.shelfCameraProbe.stops])).toEqual([2, 1]);
  const paintsAfterRestart = await page.evaluate(() => window.shelfCameraProbe.paints);
  // Keep the already accepted label in view longer than the held-code warning threshold.
  await expect.poll(() => page.evaluate(() => window.shelfCameraProbe.paints)).toBeGreaterThan(paintsAfterRestart + 26);
  await expect(warning).toBeHidden();
  expect(service.walks).toHaveLength(2);
  expect(service.commands).toHaveLength(1);
  expect(service.books[1]).toEqual(second);

  await page.evaluate(() => { window.shelfCameraProbe.frame = 1; });
  await expect(shelf).toContainText("이후 미확인 도서가 없습니다.");
  expect(service.walks).toHaveLength(3);
  expect(service.commands).toMatchObject([
    { op: "verify", id: copyIds[1], barcode: sharedBarcode, allowShared: true },
    { op: "verify", id: third.id, barcode: nextBarcode, allowShared: false },
  ]);
  expect(third).toMatchObject({ barcode: nextBarcode, verified: true, revision: 2 });
  expect(service.books[0]).toEqual(first);
  expect(service.books[1]).toEqual(second);
  await expect.poll(() => page.evaluate(() => [window.shelfCameraProbe.starts, window.shelfCameraProbe.stops])).toEqual([2, 2]);
});
