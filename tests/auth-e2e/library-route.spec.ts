import { expect, test, type Download, type Locator, type Page } from "@playwright/test";
import { createCanvas } from "@napi-rs/canvas";
import { BrowserQRCodeReader } from "@zxing/browser";
import JsBarcode from "jsbarcode";
import QRCode from "qrcode";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { downloadedBytes } from "../document-support/files";
import { goTo } from "../ui-navigation";
import { installInventoryVoiceProbe, speechEvent, speechStats } from "../inventory-voice-fixture";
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

declare global {
  interface Window { shelfCameraProbe: { frame: number; paints: number; starts: number; stops: number } }
}

async function installCameraFrames(page: Page, sources: string[]) {
  // Only the camera source is synthetic. Every frame passes through the real application decoder.
  await page.evaluate(async sources => {
    const images = await Promise.all(sources.map(async src => {
      const image = new Image(); image.src = src; await image.decode(); return image;
    }));
    const probe = window.shelfCameraProbe = { frame: 0, paints: 0, starts: 0, stops: 0 };
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      probe.starts++;
      const canvas = document.createElement("canvas");
      canvas.width = images[0].width; canvas.height = images[0].height;
      const draw = () => { canvas.getContext("2d")!.drawImage(images[probe.frame], 0, 0); probe.paints++; };
      draw();
      const stream = canvas.captureStream(12);
      const timer = window.setInterval(draw, 80);
      const track = stream.getVideoTracks()[0], stop = track.stop.bind(track);
      track.stop = () => { clearInterval(timer); probe.stops++; stop(); };
      return stream;
    } });
  }, sources);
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
    await expect(detail).toContainText("이후 미확인 도서가 없습니다.");
    await detail.getByRole("button", { name: "닫기" }).click();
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
    if (width === 390) {
      await installCameraFrames(page, [printed.png]);
      await page.getByRole("button", { name: "카메라로 스캔" }).click();
    }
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
    expect(service.reference.discoveries).toBe(0);
    expect(service.reference.queries).toEqual([]);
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
  const quickRow = page.getByRole("button", { name: `연번 3 ${title}`, exact: true });
  await expect(quickRow.getByText("간단", { exact:true })).toBeVisible();
  await quickRow.click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "도서 정보 수정" }).click();
  await details.getByLabel("저자", { exact: true }).fill("합성 글쓴이");
  await details.getByLabel("출판사", { exact: true }).fill("합성 출판사");
  await details.getByRole("button", { name: "변경 저장" }).click();
  await expect.poll(() => service.books[2]?.author).toBe("합성 글쓴이");
  expect(service.books[2]).toMatchObject({ serial: 3, title, barcode, publisher: "합성 출판사", verified: true });
  await expect(quickRow.getByText("간단", { exact:true })).toHaveCount(0);
  expect(service.commands.map(c => c.op)).toEqual(["create", "edit"]);
});

test("optional dictation fills a quick title after a supplier QR and preserves subsequent keyboard edits", async ({ page }) => {
  await installInventoryVoiceProbe(page);
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name:"새 도서 간단 등록" }).click();
  const dialog = page.getByRole("dialog");
  const title = dialog.getByRole("textbox", { name:"도서명", exact:true });
  const voice = dialog.getByRole("switch", { name:"도서명 음성 입력" });
  await expect(voice).not.toBeChecked();
  await voice.check();
  expect((await speechStats(page)).starts).toBe(0);
  const supplier = "https://publisher.example.test/books/345";
  await installCameraFrames(page,[await QRCode.toDataURL(supplier, { width:400, margin:6 })]);
  await dialog.getByRole("button", { name:"카메라로 스캔" }).click();
  await expect.poll(async () => (await speechStats(page)).starts).toBe(1);
  await speechEvent(page,0,"start");
  await speechEvent(page,0,"result","말로 입력한 도서명");
  await speechEvent(page,0,"end");
  await expect(title).toHaveValue("말로 입력한 도서명");
  await scan(dialog,"실물 바코드","9788920000080");
  await expect(dialog.getByText("9788920000080", { exact:true })).toBeVisible();
  expect((await speechStats(page)).starts).toBe(1);
  await expect(title).toHaveValue("말로 입력한 도서명");
  await title.fill("");
  await scan(dialog,"실물 바코드","9788920000081");
  await expect.poll(async () => (await speechStats(page)).starts).toBe(2);
  await speechEvent(page,1,"start");
  await title.fill("직접 고친 도서명");
  await speechEvent(page,1,"result","늦게 도착한 다른 이름");
  await speechEvent(page,1,"end");
  await expect(title).toHaveValue("직접 고친 도서명");
  expect(service.commands).toHaveLength(0);
  await dialog.getByRole("button", { name:"도서 등록", exact:true }).click();
  await expect(dialog).toBeHidden();
  expect(service.books[2]).toMatchObject({ title:"직접 고친 도서명", barcode:"9788920000081" });
});

test("catalog status sorting and incomplete metadata filtering cover all pages", async ({ page }) => {
  const service = await libraryFixture(page);
  addShelfCopies(service, 26);
  for (const book of service.books) {
    book.verified = book.serial !== 26;
    book.loaned = book.serial === 1;
    book.publisher = book.serial === 24 || book.serial === 26 ? "" : "합성 출판사";
  }
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const rows = page.locator(".lb-book-row");
  await expect(rows.first()).toContainText("연번 1");
  await page.getByRole("combobox", { name:"도서 정렬" }).selectOption("status");
  await expect(rows.first()).toContainText("연번 26");
  await page.getByRole("button", { name: /정보 추가 필요/ }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText("연번 24");
  expect(service.catalogQueries.at(-1)).toMatchObject({ sort:"status", needsInfo:true, offset:0 });
  await page.getByRole("combobox", { name:"도서 정렬" }).selectOption("serial");
  await expect(rows.first()).toContainText("연번 24");
});

test("the A4 label template previews and downloads before any copy is verified", async ({ page }) => {
  const service = await libraryFixture(page);
  Object.assign(service.books[0], { barcode:null, verified:false });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name:"QR 라벨", exact:true }).click();
  await page.getByRole("button", { name:"양식 미리보기", exact:true }).click();
  const preview = page.locator("canvas[aria-label='A4 도서 QR 라벨 양식 미리보기']");
  // Rendering the cold PDF.js worker and embedded Korean font can outlast an ordinary UI transition.
  await expect(preview).toBeVisible({ timeout: 20_000 });
  const file = page.waitForEvent("download");
  await page.getByRole("link", { name:"미리보기 PDF 받기" }).click();
  const sample = await file;
  expect(sample.suggestedFilename()).toBe("도서 QR 라벨 양식 미리보기.pdf");
  const printed = await decodePrintedLabel(sample);
  expect(printed.value).not.toMatch(/^hwasun:library:v1:book:/i);
  await page.getByRole("button", { name:"대출·반납", exact:true }).click();
  const count = service.reads.length;
  await scan(page,"도서 QR",printed.value);
  await expect(page.getByRole("alert")).toContainText("도서 QR");
  expect(service.reads).toHaveLength(count);
  expect(service.commands).toHaveLength(0);
});

function addShelfCopies(service: Awaited<ReturnType<typeof libraryFixture>>, last: number) {
  for (let serial = 3; serial <= last; serial++) {
    service.books.push({ ...service.books[1], serial, id: `77000000-0000-4000-8000-${String(serial).padStart(12, "0")}`,
      title: `합성 서가의 책 ${serial}` });
  }
}

for (const width of [1440,390]) {
  test(`deleting an added book requires O, preserves the source catalog, and clamps the five-page navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height:900 });
    const service = await libraryFixture(page);
    addShelfCopies(service,160);
    for (const book of service.books) {
      book.title = `가상 서재 원본 ${book.serial}`;
      book.verified = true; book.barcode = `SOURCE-${book.serial}`;
    }
    await loginAccessActor(page,"operator");
    await goTo(page,"도서관리");
    const dialog = page.getByRole("dialog", { name:"도서 확인" });
    await page.getByRole("button", { name:"연번 1 가상 서재 원본 1", exact:true }).click();
    await dialog.getByRole("button", { name:"도서 정보 수정" }).click();
    await expect(dialog.getByRole("button", { name:"도서 삭제", exact:true })).toHaveCount(0);
    await dialog.getByRole("button", { name:"닫기" }).click();

    const title = "가상 서재 현장 추가 도서";
    await page.getByRole("button", { name:"새 도서 간단 등록" }).click();
    const add = page.getByRole("dialog", { name:"새 도서 간단 등록" });
    await scan(add,"실물 바코드","SHELF-NEW-161");
    await add.getByRole("textbox", { name:"도서명", exact:true }).fill(title);
    await add.getByRole("button", { name:"도서 등록", exact:true }).click();
    await expect(add).toBeHidden();
    const created = service.books.find(book => book.title === title)!;
    expect(created.serial).toBe(161);
    await page.getByRole("searchbox", { name:"도서 찾기" }).fill("가상 서재");
    await page.getByRole("button", { name:"검색", exact:true }).click();

    const pages = page.getByRole("navigation", { name:"도서 목록 페이지" });
    const jump = (n: number) => pages.getByRole("button", { name:`${n}쪽`, exact:true });
    const numbers = pages.getByRole("button", { name:/^\d+쪽$/ });
    await expect(numbers).toHaveText(["1","2","3","4","5"]);
    await expect(jump(1)).toHaveAttribute("aria-current","page");
    await expect(pages.getByRole("button", { name:"이전" })).toBeDisabled();
    await jump(5).press("Enter");
    await expect(numbers).toHaveText(["3","4","5","6","7"]);
    await expect(jump(5)).toBeFocused();
    const forward = pages.getByRole("button", { name: "다음" });
    await forward.press("Enter");
    await expect(jump(6)).toHaveAttribute("aria-current","page");
    await expect(forward).toBeFocused();
    await jump(7).click();
    await expect(numbers).toHaveText(["5","6","7","8","9"]);
    await jump(9).click();
    await expect(jump(9)).toHaveAttribute("aria-current","page");
    await expect(pages.getByRole("button", { name:"다음" })).toBeDisabled();
    await noHorizontalScroll(page);

    const row = page.getByRole("button", { name:`연번 161 ${title}`, exact:true });
    await row.click();
    await dialog.getByRole("button", { name:"도서 정보 수정" }).click();
    await dialog.getByLabel("저자", { exact:true }).fill("합성 저자");
    await dialog.getByLabel("출판사", { exact:true }).fill("합성 출판사");
    await dialog.getByRole("button", { name:"변경 저장" }).click();
    await expect(dialog).toBeHidden();
    await row.click();
    await expect(dialog.getByText("간단", { exact:true })).toHaveCount(0);
    await dialog.getByRole("button", { name:"도서 정보 수정" }).click();
    await dialog.getByRole("textbox", { name:"도서명", exact:true }).fill("저장하지 않은 초안 제목");
    const ask = dialog.getByRole("button", { name:"도서 삭제", exact:true });
    await ask.click();
    const confirmation = page.getByRole("alertdialog", { name:"도서 삭제 확인" });
    await expect(confirmation).toContainText(title);
    await expect(confirmation).not.toContainText("저장하지 않은 초안 제목");
    const cancel = confirmation.getByRole("button", { name:"X 삭제 취소" });
    await expect(cancel).toBeFocused();
    await cancel.click();
    await expect(confirmation).toBeHidden();
    await expect(dialog.getByRole("textbox", { name:"도서명", exact:true })).toHaveValue("저장하지 않은 초안 제목");
    expect(service.commands.filter(c=>c.op==="delete")).toEqual([]);
    await ask.click();

    let release!: () => void;
    const response = new Promise<void>(resolve => { release = resolve; });
    let submitted = 0;
    await page.route("**/rpc/portal_library_command_v1", async route => {
      if (route.request().postDataJSON().p_command.op === "delete") { submitted++; await response; }
      await route.fallback();
    });
    const confirm = confirmation.getByRole("button", { name:"O 삭제 확정" });
    try {
      await confirm.dblclick();
      await expect.poll(() => submitted).toBe(1);
      await expect(confirmation.getByRole("button",{ name:"삭제 중…" })).toBeDisabled();
    } finally { release(); }
    await expect(confirmation).toBeHidden();
    await expect(dialog).toBeHidden();
    await expect(jump(8)).toHaveAttribute("aria-current","page");
    await expect(numbers).toHaveText(["4","5","6","7","8"]);
    await expect(page.getByRole("searchbox", { name:"도서 찾기" })).toHaveValue("가상 서재");
    expect(service.books.some(book=>book.id===created.id)).toBe(false);
    expect(service.commands.filter(c=>c.op==="delete")).toEqual([{ op:"delete",id:created.id,revision:2 }]);
    await page.getByRole("button", { name:"QR 라벨", exact:true }).click();
    await expect(numbers).toHaveText(["1","2","3","4","5"]);
    await jump(5).click();
    await expect(jump(5)).toHaveAttribute("aria-current","page");
    await expect(page.getByRole("checkbox", { name:"연번 81 가상 서재 원본 81 라벨 선택", exact:true })).toBeEnabled();
  });
}

test("keyboard shelf check advances past the displayed page and search, skips without writing, and stops at the end", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const service = await libraryFixture(page);
  addShelfCopies(service, 23);
  Object.assign(service.books[20], { verified: true, barcode: "ALREADY-21" });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const search = page.getByRole("searchbox", { name: "도서 찾기" });
  await search.fill(service.books[19].title);
  await page.getByRole("button", { name: "검색", exact: true }).click();
  await page.getByRole("button", { name: `연번 20 ${service.books[19].title}`, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const reads = service.reads.length;
  let started!: () => void, release!: () => void;
  const saving = new Promise<void>(resolve => { started = resolve; });
  const response = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rpc/portal_library_walk_v1", async route => {
    if (route.request().postDataJSON().p_after_serial === 20) { started(); await response; }
    await route.fallback();
  });
  await scan(dialog, "실물 바코드", "SHELF20");
  await saving;
  await page.keyboard.type("EARLY-");
  release();
  await expect(dialog.getByText(service.books[21].title, { exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "실물 바코드" })).toBeFocused();
  // An interrupted scanner burst must not attach its trailing characters to the next copy.
  await page.keyboard.type("BOOK22");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("다시 스캔");
  expect(service.walks).toHaveLength(1);
  await dialog.getByRole("button", { name: "건너뛰기", exact: true }).click();
  await expect(dialog.getByText(service.books[22].title, { exact: true })).toBeVisible();
  const input = dialog.getByRole("textbox", { name: "실물 바코드" });
  await expect(input).toBeFocused();
  // Hardware scanners send key events to the current focus without clicking the input.
  await page.keyboard.type("SHELF23");
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("이후 미확인 도서가 없습니다.");
  expect(service.walks.map(w => [w.after, w.command?.op ?? null])).toEqual([[20,"verify"],[22,null],[23,"verify"]]);
  expect(service.commands.map(c => c.barcode)).toEqual(["SHELF20","SHELF23"]);
  expect(service.books[21]).toMatchObject({ verified: false, barcode: null, revision: 1 });
  expect(service.books[1].verified).toBe(false);
  expect(service.reads.slice(reads)).not.toContain("list");
  await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => service.reads.slice(reads).includes("list")).toBe(true);
});

test("one mobile camera stream verifies two physical barcodes without reusing the label held over the next row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  addShelfCopies(service, 3);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `연번 2 ${bookTitle}`, exact: true }).click();
  const pictures = ["SHELF-C00002","SHELF-C00003"].map(code => {
    const barcode = createCanvas(1,1);
    JsBarcode(barcode as unknown as HTMLCanvasElement, code, { format:"CODE128", displayValue:false, width:3, height:140 });
    const frame = createCanvas(640,480), ctx = frame.getContext("2d");
    ctx.fillStyle = "white"; ctx.fillRect(0,0,640,480);
    ctx.drawImage(barcode,(640-barcode.width)/2,(480-barcode.height)/2);
    return frame.toDataURL("image/png");
  });
  await installCameraFrames(page,pictures);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "카메라로 스캔" }).click();
  await expect(dialog.getByText(service.books[2].title, { exact: true })).toBeVisible();
  const first = await page.evaluate(() => ({ ...window.shelfCameraProbe }));
  expect(first.starts).toBe(1);
  await expect.poll(() => page.evaluate(() => window.shelfCameraProbe.paints)).toBeGreaterThan(first.paints + 12);
  expect(service.walks).toHaveLength(1);
  await page.evaluate(() => { window.shelfCameraProbe.frame = 1; });
  await expect(dialog).toContainText("이후 미확인 도서가 없습니다.");
  expect(service.walks.map(w => [w.after, w.command?.barcode])).toEqual([[2,"SHELF-C00002"],[3,"SHELF-C00003"]]);
  await expect.poll(() => page.evaluate(() => [window.shelfCameraProbe.starts, window.shelfCameraProbe.stops])).toEqual([1,1]);
  await noHorizontalScroll(page);
});

test("a lost response replays the same verification before another book can be scanned or skipped", async ({ page }) => {
  const service = await libraryFixture(page);
  addShelfCopies(service, 3);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `연번 2 ${bookTitle}`, exact: true }).click();
  service.network.dropNextCommittedResponse = true;
  const dialog = page.getByRole("dialog");
  await scan(dialog,"실물 바코드","SHELF-RETRY");
  const retry = dialog.getByRole("button", { name:"같은 요청 다시 보내기" });
  await expect(retry).toBeVisible();
  expect(service.books[1]).toMatchObject({ verified:true, revision:2 });
  await expect(dialog.getByRole("button", { name:"건너뛰기", exact:true })).toBeDisabled();
  await expect(dialog.getByRole("textbox", { name:"실물 바코드" })).toBeDisabled();
  await retry.click();
  await expect(dialog.getByText(service.books[2].title, { exact:true })).toBeVisible();
  expect(service.commands).toHaveLength(1);
  expect(service.walks).toHaveLength(2);
  expect(service.walks[1]).toEqual(service.walks[0]);
  await dialog.getByRole("button", { name:"닫기" }).click();
  await expect(dialog).toBeHidden();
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
  expect(service.reference.discoveries).toBe(0);
  expect(service.reference.queries).toEqual([]);
  service.staff.permissions.inventory.read = false;
  service.staff.revision++;
  const previous = service.reads.length;
  await page.reload();
  await expect(page.locator("#role-page-access-gate")).toBeVisible();
  await expect(page.locator("main")).not.toContainText(bookTitle);
  expect(service.reads).toHaveLength(previous);
});

for (const fixture of ["active-loan", "no-delete-permission"] as const) {
  test(`an added book cannot be deleted during editing with ${fixture}`, async ({ page }) => {
    const staff = fixture === "no-delete-permission";
    const actor = staff ? "staff" : "operator";
    const service = await libraryFixture(page, actor);
    const book = service.books[0];
    service.addedIds.add(book.id);
    if (staff) {
      service.staff.permissions.inventory.write = true;
      service.staff.permissions.inventory.delete = false;
    } else book.loaned = true;
    await loginAccessActor(page, actor);
    await goTo(page, "도서관리");
    await page.getByRole("button", { name:`연번 ${book.serial} ${book.title}`, exact:true }).click();
    const editor = page.getByRole("dialog",{ name:"도서 확인" });
    await editor.getByRole("button",{ name:"도서 정보 수정" }).click();
    await expect(editor.getByRole("button",{ name:"변경 저장" })).toBeVisible();
    const remove = editor.getByRole("button",{ name:"도서 삭제", exact:true });
    if (staff) await expect(remove).toHaveCount(0);
    else await expect(remove).toBeDisabled();
    expect(service.commands).toHaveLength(0);
  });
}
