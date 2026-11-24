import { expect, test, type Download, type Locator, type Page } from "@playwright/test";
import { createCanvas } from "@napi-rs/canvas";
import { BrowserQRCodeReader } from "@zxing/browser";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { downloadedBytes } from "../document-support/files";
import { goTo } from "../ui-navigation";
import { bookQR, bookTitle, borrower, copyIds, isbn, libraryFixture, recipientToken } from "./library-fixture";

async function decodePrintedLabel(download: Download) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(await downloadedBytes(download)), disableFontFace: true, useSystemFonts: false });
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(1);
    const page = await document.getPage(1), viewport = page.getViewport({ scale: 3 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ viewport, canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D }).promise;
    // The single cut-out is in the top left of the A4 sheet. Rasterize the actual PDF before decoding.
    const label = createCanvas(Math.ceil(canvas.width / 2), Math.ceil(canvas.height / 4));
    label.getContext("2d").drawImage(canvas, 0, 0);
    return { value: new BrowserQRCodeReader().decodeFromCanvas(label as unknown as HTMLCanvasElement).getText(), png: label.toDataURL("image/png") };
  } finally { await task.destroy(); }
}

async function scan(form: Page | Locator, label: string, value: string) {
  const input = form.getByRole("textbox", { name: label, exact: true });
  await input.fill(value);
  await input.press("Enter");
}

async function scanPrintedLabelByCamera(page: Page, png: string) {
  // Only the camera source is synthetic. Use the real page camera button and barcode decoder.
  await page.evaluate(async source => {
    const image = new Image();
    image.src = source;
    await image.decode();
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.width; canvas.height = image.height;
      const draw = () => canvas.getContext("2d")!.drawImage(image, 0, 0);
      draw();
      const stream = canvas.captureStream(12);
      const timer = window.setInterval(draw, 80);
      const track = stream.getVideoTracks()[0], stop = track.stop.bind(track);
      track.stop = () => { clearInterval(timer); stop(); };
      return stream;
    } });
  }, png);
  await page.getByRole("button", { name: "카메라로 스캔" }).click();
}

async function noHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

for (const width of [1440, 390]) {
  test(`library desk reconciles a duplicate copy, labels it, lends and returns it at ${width}px`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    const service = await libraryFixture(page);
    await loginAccessActor(page, "operator");
    await goTo(page, "도서관리");
    await expect(page).toHaveURL(/view=operations-library/);
    if (width === 390) {
      const activeTab = page.locator("#main > .admin-tabs [aria-current='page']");
      await expect(activeTab).toHaveText("도서관리");
      await expect.poll(() => activeTab.evaluate(tab => {
        const bounds = tab.getBoundingClientRect(), strip = tab.parentElement!.getBoundingClientRect();
        return bounds.left >= strip.left - 1 && bounds.right <= strip.right + 1;
      })).toBe(true);
    }
    const rowName = `연번 2 ${bookTitle}`;
    await page.getByRole("button", { name: rowName, exact: true }).click();
    const detail = page.getByRole("dialog", { name: "도서 확인" });
    await scan(detail, "실물 바코드", isbn);
    const consent = detail.getByRole("checkbox", { name: /같은 바코드.*실물 도서/ });
    await expect(consent).toBeVisible();
    const confirm = detail.getByRole("button", { name: "실물 확인 저장" });
    await expect(confirm).toBeDisabled();
    expect(service.commands).toHaveLength(0);
    await consent.check();
    await confirm.click();
    await expect.poll(() => service.books[1].verified).toBe(true);
    expect(service.commands[0]).toMatchObject({ op: "verify", id: copyIds[1], barcode: isbn, allowShared: true });
    await expect(detail).toBeHidden();
    await noHorizontalScroll(page);

    await page.getByRole("button", { name: "QR 라벨", exact: true }).click();
    await page.getByRole("checkbox", { name: rowName + " 라벨 선택" }).check();
    const startDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "QR 라벨 PDF 받기" }).click();
    const download = await startDownload;
    expect(download.suggestedFilename()).toMatch(/도서.*QR.*1권.*\.pdf$/);
    const printed = await decodePrintedLabel(download);
    expect(printed.value).toBe(bookQR(copyIds[1]));

    await page.getByRole("button", { name: "대출·반납", exact: true }).click();
    // A code from another project must not resolve a book, even for an identical copy ID.
    const reads = service.reads.length;
    await scan(page, "도서 QR", bookQR(copyIds[1], ids.otherProject));
    expect(service.reads).toHaveLength(reads);
    if (width === 390) await scanPrintedLabelByCamera(page, printed.png);
    else await scan(page, "도서 QR", printed.value);
    if (width === 1440) {
      await page.getByRole("button", { name: "명부에서 선택" }).click();
      await page.getByLabel("이름·기관번호 검색").fill(borrower.name);
      await page.getByRole("radio", { name: new RegExp(borrower.name) }).check();
    } else {
      await page.getByRole("button", { name: "수령인 QR로 선택" }).click();
      await scan(page, "수령인 QR", `hwasun:inventory:v1:recipient:${ids.project}:${recipientToken}`);
    }
    await noHorizontalScroll(page);
    expect(service.commands.map(c => c.op)).toEqual(["verify"]);
    await page.getByRole("button", { name: "대출 확정" }).click();
    await expect.poll(() => service.books[1].loaned).toBe(true);
    expect(service.commands[1]).toMatchObject(width === 1440 ? { id: copyIds[1], borrowerId: borrower.id } : { id: copyIds[1], recipientToken });
    await scan(page, "도서 QR", printed.value);
    await expect(page.getByRole("button", { name: "대출 확정" })).toHaveCount(0);
    await page.getByRole("button", { name: "반납 확정" }).click();
    await expect.poll(() => service.books[1].loaned).toBe(false);
    expect(service.history.get(copyIds[1])![0].returnedAt).toBeTruthy();
    expect(service.commands.map(c => c.op)).toEqual(["verify", "loan", "return"]);
  });
}

test("a book missing from the ledger can be registered from its barcode and completed later", async ({ page }) => {
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "새 도서 간단 등록", exact: true }).click();
  const add = page.getByRole("dialog", { name: "새 도서 간단 등록" });
  const barcode = "9788977777771", title = "합성 별빛 도서";
  await scan(add, "실물 바코드", bookQR(copyIds[0]).replace("hwasun:", "hWaSuN:"));
  await expect(add.getByRole("alert")).toContainText("실물 바코드");
  expect(service.reads).not.toContain("barcode");
  await scan(add, "실물 바코드", barcode);
  const save = add.getByRole("button", { name: "도서 등록", exact: true });
  await expect(save).toBeDisabled();
  await add.getByLabel("도서명", { exact: true }).fill(title);
  await save.click();
  await expect(add).toBeHidden();
  await page.getByRole("button", { name: `연번 3 ${title}`, exact: true }).click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "도서 정보 수정" }).click();
  await details.getByLabel("저자", { exact: true }).fill("합성 글쓴이");
  await details.getByLabel("출판사", { exact: true }).fill("합성 출판사");
  await details.getByRole("button", { name: "변경 저장" }).click();
  await expect.poll(() => service.books[2]?.author).toBe("합성 글쓴이");
  expect(service.books[2]).toMatchObject({ serial: 3, title, barcode, publisher: "합성 출판사", verified: true });
  expect(service.commands.map(c => c.op)).toEqual(["create", "edit"]);
});

test("a mistaken match can be withdrawn before lending, and an unverified copy cannot be labelled", async ({ page }) => {
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `연번 1 ${bookTitle}`, exact: true }).click();
  const detail = page.getByRole("dialog", { name: "도서 확인" });
  await detail.getByRole("button", { name: "실물 확인 취소", exact: true }).click();
  expect(service.commands).toHaveLength(0);
  await detail.getByRole("button", { name: "실물 확인 취소 확정", exact: true }).click();
  await expect(detail).toBeHidden();
  expect(service.commands[0]).toMatchObject({ op: "unverify", id: copyIds[0], revision: 1 });
  await page.getByRole("button", { name: "QR 라벨", exact: true }).click();
  await expect(page.getByText("라벨을 출력할 도서가 없습니다.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "QR 라벨 PDF 받기" })).toBeDisabled();
});

test("label download rechecks the selected copy if another operator withdraws its match", async ({ page }) => {
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "QR 라벨", exact: true }).click();
  const pick = page.getByRole("checkbox", { name: `연번 1 ${bookTitle} 라벨 선택` });
  await pick.check();
  let downloads = 0;
  page.on("download", () => { downloads++; });
  service.books[0].verified = false;
  service.books[0].barcode = null;
  service.books[0].revision++;
  await page.getByRole("button", { name: "QR 라벨 PDF 받기" }).click();
  await expect(page.getByText(/선택한 책의 실물 확인 상태가 바뀌었습니다/)).toBeVisible();
  await expect.poll(() => service.reads.includes("labels")).toBe(true);
  expect(downloads).toBe(0);
});

test("inventory-only staff can see book titles and lose access after their read permission is revoked", async ({ page }) => {
  const service = await libraryFixture(page, "staff");
  await loginAccessActor(page, "staff");
  await goTo(page, "도서관리");
  await expect(page.getByRole("button", { name: `연번 1 ${bookTitle}`, exact: true })).toBeVisible();
  const register = page.getByRole("button", { name: "새 도서 간단 등록" });
  expect(await register.count() === 0 || await register.isDisabled()).toBe(true);
  expect(service.reads).not.toContain("borrowers");
  expect(service.commands).toHaveLength(0);
  service.staff.permissions.inventory.read = false;
  service.staff.revision++;
  const previous = service.reads.length;
  await page.reload();
  await expect(page.locator("#role-page-access-gate")).toBeVisible();
  await expect(page.locator("main")).not.toContainText(bookTitle);
  expect(service.reads).toHaveLength(previous);
});
