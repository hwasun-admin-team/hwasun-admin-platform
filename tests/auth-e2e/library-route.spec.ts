import { expect, test, type Download, type Locator, type Page } from "@playwright/test";
import { createCanvas } from "@napi-rs/canvas";
import JsBarcode from "jsbarcode";
import QRCode from "qrcode";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { decodePrintedLabel, installCameraFrames } from "./library-camera-fixture";
import { downloadedBytes } from "../document-support/files";
import { goTo } from "../ui-navigation";
import { installInventoryVoiceProbe, speechCuePitches, speechEvent, speechStats } from "../inventory-voice-fixture";
import { bookQR, bookTitle, borrower, copyIds, isbn, libraryFixture, recipientToken } from "./library-fixture";

async function scan(form: Page | Locator, label: string, value: string) {
  const input = form.getByRole("textbox", { name: label, exact: true });
  await input.fill(value);
  await input.press("Enter");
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
    const workArea = page.locator("#operations-library");
    const title = workArea.getByRole("heading", { name: "도서관리", exact: true });
    await expect(title).toBeVisible();
    const search = workArea.getByRole("search", { name: "도서 찾기" });
    await expect(search.getByRole("searchbox", { name: "도서 찾기" })).toBeVisible();
    await expect(search.getByRole("button", { name: "검색", exact: true })).toBeVisible();
    await expect(workArea.getByRole("region", { name: "도서 상태 및 정렬" }).getByRole("combobox", { name: "도서 정렬" })).toBeVisible();
    await expect(workArea.getByRole("region", { name: /검색 결과/ })).toBeVisible();
    if (width === 390) {
      await expect(title.locator("..")).toHaveCSS("min-height", "110px");
      const activeTab = page.locator("#main > .admin-tabs [aria-current='page']");
      await expect(activeTab).toHaveText("도서관리");
      await expect.poll(() => activeTab.evaluate(tab => {
        const bounds = tab.getBoundingClientRect(), strip = tab.parentElement!.getBoundingClientRect();
        return bounds.left >= strip.left - 1 && bounds.right <= strip.right + 1;
      })).toBe(true);
    } else {
      const top = await title.locator("..").evaluate(header => ({
        height: header.getBoundingClientRect().height,
        photo: getComputedStyle(header, "::before").content,
      }));
      expect(top.height).toBeLessThan(56);
      expect(top.photo).toBe("none");
      await expect(workArea.getByRole("navigation", { name: "도서 업무" })).toBeInViewport({ ratio: 1 });
      await expect(workArea.getByRole("button", { name: "새 도서 간단 등록" })).toBeInViewport({ ratio: 1 });
      await expect(workArea.getByRole("searchbox", { name: "도서 찾기" })).toBeInViewport({ ratio: 1 });
      await expect(workArea.getByRole("group", { name: "도서 상태" })).toBeInViewport({ ratio: 1 });
    }
    const rowName = `도서 번호 2 ${bookTitle}`;
    await page.getByRole("button", { name: rowName, exact: true }).click();
    const detail = page.getByRole("dialog", { name: "도서 확인" });
    await scan(detail, "실물 바코드", isbn);
    const duplicate = page.getByRole("alertdialog", { name: "같은 바코드가 읽혔습니다" });
    const consent = duplicate.getByRole("checkbox", { name: /같은 바코드.*실물 도서/ });
    await expect(consent).toBeVisible();
    const confirm = duplicate.getByRole("button", { name: "실물 확인 저장" });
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

    await page.getByRole("button", { name: "대여·반납", exact: true }).click();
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
      await page.getByLabel("승인자 이름", { exact: true }).fill("가상 승인자");
    } else {
      await page.getByRole("button", { name: "대여자 QR로 선택" }).click();
      await scan(page, "대여자 QR", `hwasun:inventory:v1:recipient:${ids.project}:${recipientToken}`);
    }
    await noHorizontalScroll(page);
    expect(service.commands.map(c => c.op)).toEqual(["verify"]);
    await page.getByRole("button", { name: "대여 확정" }).click();
    await expect.poll(() => service.books[1].loaned).toBe(true);
    expect(service.commands[1]).toMatchObject(width === 1440 ? { id: copyIds[1], borrowerId: borrower.id, approverName: "가상 승인자" } : { id: copyIds[1], recipientToken });
    expect(service.commands[1].bookSelection).toBe("qr");
    await scan(page, "도서 QR", printed.value);
    await expect(page.getByRole("button", { name: "대여 확정" })).toHaveCount(0);
    await page.getByRole("button", { name: "반납 확정" }).click();
    await expect.poll(() => service.books[1].loaned).toBe(false);
    expect(service.history.get(copyIds[1])![0].returnedAt).toBeTruthy();
    expect(service.commands.map(c => c.op)).toEqual(["verify", "loan", "return"]);
    expect(service.reference.discoveries).toBe(0);
    expect(service.reference.queries).toEqual([]);
  });
}

test("a verified copy can be lent directly from the ledger and the history records book selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const row = page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true });
  await page.getByRole("button", { name: /^대여 가능/ }).click();
  await row.click();
  await page.getByRole("dialog", { name: "도서 확인" }).getByRole("button", { name: "대여하기", exact: true }).click();
  const loan = page.getByRole("dialog", { name: "도서 대여", exact: true });
  expect(service.commands).toHaveLength(0);
  await loan.getByRole("radio", { name: new RegExp(borrower.name) }).check();
  await loan.getByLabel("승인자 이름", { exact: true }).fill("가상 승인자");
  await loan.getByRole("button", { name: "대여 확정", exact: true }).click();
  await expect(loan.getByRole("status")).toContainText("대여를 기록했습니다");
  expect(service.commands).toHaveLength(1);
  expect(service.commands[0]).toMatchObject({ op: "loan", id: copyIds[0], borrowerId: borrower.id, bookSelection: "ledger", approverName: "가상 승인자" });
  await loan.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: /^대여 중/ }).click();
  await row.click();
  await page.getByRole("dialog", { name: "도서 확인" }).getByRole("button", { name: "대여 이력", exact: true }).click();
  const history = page.getByRole("dialog", { name: "도서 대여 이력" });
  await expect(history.getByText("목록에서 직접 선택", { exact: true }).first()).toBeVisible();
  await expect(history.getByRole("button", { name: "반납 확정" })).toHaveCount(0);
});

test("a book missing from the ledger can be registered from its barcode and completed later", async ({ page }) => {
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true }).click();
  const copyDialog = page.getByRole("dialog", { name: "도서 확인" });
  await copyDialog.getByRole("button", { name: "복본 1권 추가", exact: true }).click();
  await expect(copyDialog).toContainText("도서 번호 1-1");
  await copyDialog.getByRole("button", { name: "닫기", exact: true }).click();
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
  const quickRow = page.getByRole("button", { name: `도서 번호 3 ${title}`, exact: true });
  await expect(quickRow.getByText("간단", { exact:true })).toBeVisible();
  await quickRow.click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "도서 정보 수정" }).click();
  await details.getByLabel("지은이", { exact: true }).fill("합성 글쓴이");
  await details.getByLabel("출판사", { exact: true }).fill("합성 출판사");
  await details.getByRole("button", { name: "변경 저장" }).click();
  const registered = () => service.books.find(book => book.barcode === barcode);
  await expect.poll(() => registered()?.author).toBe("합성 글쓴이");
  expect(registered()).toMatchObject({ serial: 4, bookNumber: "3", title, barcode, publisher: "합성 출판사", verified: true });
  await expect(quickRow.getByText("간단", { exact:true })).toHaveCount(0);
  expect(service.commands.map(c => c.op)).toEqual(["copy", "create", "edit"]);
});

test("scanning a new book leaves dictation off until requested and preserves subsequent keyboard edits", async ({ page }) => {
  await installInventoryVoiceProbe(page);
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name:"새 도서 간단 등록" }).click();
  const dialog = page.getByRole("dialog");
  const title = dialog.getByRole("textbox", { name:"도서명", exact:true });
  const scanOptions = dialog.getByText("스캔 설정", { exact:true });
  const automaticVoice = dialog.getByRole("switch", { name:"스캔 후 도서명 음성 입력" });
  await expect(scanOptions).toBeVisible();
  await expect(automaticVoice).toBeHidden();
  expect((await speechStats(page)).starts).toBe(0);
  const supplier = "https://publisher.example.test/books/345";
  await installCameraFrames(page,[await QRCode.toDataURL(supplier, { width:400, margin:6 })]);
  await dialog.getByRole("button", { name:"카메라로 스캔" }).click();
  await expect(dialog.getByText(supplier, { exact:true })).toBeVisible();
  expect((await speechStats(page)).starts).toBe(0);
  await dialog.getByRole("button", { name:"도서명 음성으로 입력" }).click();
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
  await scanOptions.click();
  await expect(automaticVoice).toBeVisible();
  await expect(automaticVoice).not.toBeChecked();
  await automaticVoice.check();
  await scanOptions.click();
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

test("dictates book metadata by field with distinct cues and saves a location preset", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installInventoryVoiceProbe(page);
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "새 도서 간단 등록", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "새 도서 간단 등록", exact: true });
  const bounds = await dialog.boundingBox();
  expect(bounds?.height).toBeCloseTo(844, 0);
  expect(bounds?.y).toBe(0);
  await expect(dialog.getByRole("textbox", { name: "실물 바코드", exact: true })).toBeVisible();
  const fields = [["도서명", "합성 텃밭 이야기"], ["출판사", "합성 출판사"], ["지은이", "합성 지은이"]];
  for (const [index, [label, value]] of fields.entries()) {
    await dialog.getByRole("button", { name: `${label} 음성으로 입력`, exact: true }).click();
    await expect.poll(async () => (await speechStats(page)).starts).toBe(index + 1);
    await speechEvent(page, index, "start");
    await expect(dialog.getByRole("button", { name: `${label} 음성 입력 중지`, exact: true })).toBeVisible();
    await expect.poll(async () => (await speechCuePitches(page)).length).toBe(index * 2 + 1);
    await speechEvent(page, index, "result", value);
    await speechEvent(page, index, "end");
    await expect(dialog.getByRole("textbox", { name: label === "지은이" ? "지은이(선택)" : label, exact: true })).toHaveValue(value);
    await expect.poll(async () => (await speechCuePitches(page)).length).toBe(index * 2 + 2);
  }
  const pitches = await speechCuePitches(page);
  for (let index = 0; index < pitches.length; index += 2) {
    expect(pitches[index][1]).toBeGreaterThan(pitches[index][0]);
    expect(pitches[index + 1][1]).toBeLessThan(pitches[index + 1][0]);
  }

  const locations = dialog.getByRole("group", { name: "보관 위치" });
  for (const name of ["도서관", "강의실", "사무실", "기타"]) {
    await expect(locations.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await locations.getByRole("button", { name: "강의실", exact: true }).click();
  await expect(locations.getByRole("button", { name: "강의실", exact: true })).toHaveAttribute("aria-pressed", "true");
  const isbnCode = "9780306406157";
  await scan(dialog, "실물 바코드", isbnCode);
  await expect(dialog.getByRole("textbox", { name: "국제표준도서번호(ISBN)", exact: true })).toHaveValue(isbnCode);
  expect(await speechCuePitches(page)).toEqual(pitches);
  await dialog.getByRole("button", { name: "도서 등록", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(service.commands).toEqual([expect.objectContaining({ op: "create", title: fields[0][1], publisher: fields[1][1], author: fields[2][1],
    barcode: isbnCode, isbn: isbnCode, storageLocation: "강의실" })]);
  await noHorizontalScroll(page);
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
  await expect(rows.first()).toContainText("도서 번호 1");
  await page.getByRole("combobox", { name:"도서 정렬" }).selectOption("status");
  await expect(rows.first()).toContainText("도서 번호 26");
  await page.getByRole("button", { name: /정보 추가 필요/ }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText("도서 번호 24");
  expect(service.catalogQueries.at(-1)).toMatchObject({ sort:"status", needsInfo:true, offset:0 });
  await page.getByRole("combobox", { name:"도서 정렬" }).selectOption("serial");
  await expect(rows.first()).toContainText("도서 번호 24");
});

test("catalog filters reset together without losing sort or keyboard focus at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const service = await libraryFixture(page);
  service.books[0].storageLocation = "도서관";
  service.books[1].title = "지역사회와 함께 만드는 누구나 읽기 쉬운 도서관 안내서".repeat(5);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const ledger = page.getByRole("region", { name: "도서대장", exact: true });
  const search = ledger.getByRole("searchbox", { name: "도서 찾기" });
  const sort = ledger.getByRole("combobox", { name: "도서 정렬" });
  await sort.selectOption("status");
  await ledger.getByRole("button", { name: /위치 확인 필요.*1권/ }).press("Enter");
  await expect(ledger.locator(".lb-book-row")).toHaveCount(1);
  await expect(ledger.locator(".lb-book-row")).toContainText(service.books[1].title);
  await expect(ledger.locator(".lb-book-row")).toHaveAccessibleDescription(/위치 확인 필요.*실물 미확인/);
  const needsInfo = ledger.getByRole("button", { name: "정보 추가 필요" });
  await needsInfo.press("Space");
  await expect(needsInfo).toHaveAttribute("aria-pressed", "true");
  await search.fill("일치하지 않는 도서명");
  await search.press("Enter");
  await expect(ledger.getByText("조건에 맞는 도서가 없습니다.")).toBeVisible();
  await ledger.getByRole("button", { name: "조건 초기화" }).press("Enter");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(sort).toHaveValue("status");
  await expect(needsInfo).toHaveAttribute("aria-pressed", "false");
  await expect(ledger.locator(".lb-book-row")).toHaveCount(2);
  expect(service.catalogQueries.at(-1)).toMatchObject({ status: "all", search: "", needsInfo: false, sort: "status" });
  await noHorizontalScroll(page);
});

// Read the actual download by physical position. A duplicate caption on the left
// must not pass for a matching strip on the detachable right half.
async function firstLabelRow(download: Download) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(await downloadedBytes(download)), disableFontFace: true, useSystemFonts: false });
  try {
    const pdf = await task.promise;
    const content = await (await pdf.getPage(1)).getTextContent();
    const runs = content.items.flatMap(item => "str" in item ? [{
      x: item.transform[4] * 25.4 / 72, y: 297 - item.transform[5] * 25.4 / 72, text: item.str,
    }] : []);
    const text = (left: number, right: number, top: number) => runs
      .filter(run => left <= run.x && run.x < right && top <= run.y && run.y < 67)
      .map(run => run.text).join("").replace(/\s/gu, "");
    return [10, 105].map(left => ({
      text: text(left, left + 95, 13),
      strips: [text(left, left + 47.5, 55), text(left + 47.5, left + 95, 55)],
    }));
  } finally { await task.destroy(); }
}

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
  // Sample clear spots in the lower color bands, outside text and cut lines.
  const bandColors = () => preview.evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d")!;
    return Array.from({ length: 10 }, (_, slot) => {
      const x = (14 + slot % 2 * 95) * canvas.width / 210;
      const y = (64 + Math.floor(slot / 2) * 54) * canvas.height / 297;
      return context.getImageData(x, y, 1, 1).data.join(",");
    });
  });
  await expect.poll(async () => new Set(await bandColors()).size, { timeout: 20_000 }).toBe(10);
  const colors = await bandColors();
  const zoom = page.getByRole("group", { name: "라벨 미리보기 배율" });
  await zoom.getByRole("button", { name: "라벨 한 칸" }).click();
  const enlarged = page.getByRole("img", { name: "도서 QR 라벨 예시 한 칸 확대" });
  const enlargedBand = () => enlarged.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(5 * canvas.width / 97, 52 * canvas.height / 56, 1, 1).data.join(","));
  await expect(enlarged).toBeVisible();
  const categories = ["총류", "철학", "종교", "사회과학", "자연과학", "기술과학", "예술", "언어", "문학", "역사"];
  const buttons = page.getByRole("button", { name: /^\d00\s*\S+$/u });
  await expect(buttons).toHaveCount(10);
  for (const [index, category] of categories.entries()) {
    await expect(buttons.nth(index)).toHaveAccessibleName(`${index}00 ${category}`);
  }
  for (const part of [/004/u, /총류/u, /처음 만나는 컴퓨터/u, /추천도서/u]) await expect(enlarged).toHaveAccessibleDescription(part);
  await expect.poll(enlargedBand).toBe(colors[0]);
  await buttons.nth(1).click();
  for (const part of [/180/u, /철학/u, /마음을 돌보는 시간/u]) await expect(enlarged).toHaveAccessibleDescription(part);
  await expect.poll(enlargedBand).toBe(colors[1]);
  await zoom.getByRole("button", { name: "책등 보기" }).click();
  const spine = page.getByRole("img", { name: "책등에 붙인 세로 라벨 예시" });
  const spineColors = () => spine.evaluate((canvas: HTMLCanvasElement) => {
    if (Math.abs(canvas.height / canvas.width - 47.5 / 12) > .02) return [];
    return [.2, .75].map(x => canvas.getContext("2d")!.getImageData(x * canvas.width, .05 * canvas.height, 1, 1).data.join(","));
  });
  await expect.poll(spineColors).toEqual(["255,255,255,255", colors[1]]);
  await buttons.nth(8).click();
  await expect(spine).toHaveAccessibleDescription(/추천도서.*813 문학/);
  await expect.poll(spineColors).toEqual(["255,218,120,255", colors[8]]);
  await zoom.getByRole("button", { name: "A4 전체" }).click();
  await expect(preview).toBeVisible();
  const file = page.waitForEvent("download");
  await page.getByRole("link", { name:"미리보기 PDF 받기" }).click();
  const sample = await file;
  expect(sample.suggestedFilename()).toBe("도서 QR 라벨 양식 미리보기.pdf");
  const [computers, philosophy] = await firstLabelRow(sample);
  expect(computers.text).toContain("처음만나는컴퓨터");
  expect(computers.text).toContain("컴퓨터과학");
  for (const strip of computers.strips) {
    expect(strip).toContain("004총류");
    expect(strip).toContain("추천도서");
  }
  expect(philosophy.text).toContain("마음을돌보는시간");
  for (const strip of philosophy.strips) {
    expect(strip).toContain("180철학");
    expect(strip).not.toMatch(/추천도서|권장도서|★/u);
  }
  const printed = await decodePrintedLabel(sample);
  expect(printed.value).not.toMatch(/^hwasun:library:v1:book:/i);
  await page.getByRole("button", { name:"대여·반납", exact:true }).click();
  const count = service.reads.length;
  await scan(page,"도서 QR",printed.value);
  await expect(page.getByRole("alert")).toContainText("도서 QR");
  expect(service.reads).toHaveLength(count);
  expect(service.commands).toHaveLength(0);
});

test("refreshes a selected copy's KDC and staff rating before printing both halves of its label", async ({ page }) => {
  const service = await libraryFixture(page);
  const book = service.books[0];
  Object.assign(book, { kdcClassification: "004", recommendationLevel: 2 });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "QR 라벨", exact: true }).click();
  await page.getByRole("checkbox", { name: `도서 번호 1 ${bookTitle} 라벨 선택` }).check();
  const proof = page.getByRole("region", { name: "실제 도서 인쇄 대조" }).getByRole("listitem");
  await expect(proof).toContainText("004");
  await expect(proof).toContainText("총류");
  await expect(proof).toContainText(/★★\s*추천도서/u);
  await proof.getByRole("button", { name: "연결 QR 확인" }).click();
  await expect(proof.getByRole("img")).toBeVisible();

  Object.assign(book, { kdcClassification: "813", recommendationLevel: 1, revision: book.revision + 1 });
  const downloads: Download[] = [];
  page.on("download", download => downloads.push(download));
  const print = page.getByRole("button", { name: "QR 라벨 PDF 받기" });
  await print.click();
  await expect(page.getByText(/선택한 책의 정보가 바뀌었습니다/)).toBeVisible();
  await expect(proof.getByRole("img")).toHaveCount(0);
  await expect(proof).toContainText("813");
  await expect(proof).toContainText("문학");
  await expect(proof).toContainText(/★\s*권장도서/u);
  await expect(proof).not.toContainText(/004|총류|★★|추천도서/u);
  expect(downloads).toHaveLength(0);

  const pending = page.waitForEvent("download");
  await print.click();
  const download = await pending;
  const [printed] = await firstLabelRow(download);
  expect(printed.text).toContain("한국소설");
  expect(printed.text).not.toMatch(/예시|총류|추천도서|스테디/u);
  for (const strip of printed.strips) {
    expect(strip).toContain("813문학");
    expect(strip).toContain("권장도서");
  }
  expect((await decodePrintedLabel(download)).value).toBe(bookQR(copyIds[0]));
  expect(downloads).toHaveLength(1);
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
    await page.getByRole("button", { name:"도서 번호 1 가상 서재 원본 1", exact:true }).click();
    await dialog.getByRole("button", { name:"도서 정보 수정" }).click();
    await expect(dialog.getByRole("button", { name:"도서 삭제", exact:true })).toBeEnabled();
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
    const firstPage = pages.getByRole("button", { name: "처음", exact: true });
    const lastPage = pages.getByRole("button", { name: "끝", exact: true });
    await expect(firstPage).toBeDisabled();
    await jump(5).press("Enter");
    await expect(numbers).toHaveText(["3","4","5","6","7"]);
    await expect(jump(5)).toBeFocused();
    await lastPage.press("Enter");
    await expect(jump(9)).toHaveAttribute("aria-current","page");
    await expect(lastPage).toBeDisabled();
    await expect(jump(9)).toBeFocused();
    await firstPage.press("Enter");
    await expect(jump(1)).toBeFocused();
    await expect(firstPage).toBeDisabled();
    await jump(5).click();
    await expect(jump(7)).toBeVisible();
    await jump(7).click();
    await expect(numbers).toHaveText(["5","6","7","8","9"]);
    await jump(9).click();
    await expect(jump(9)).toHaveAttribute("aria-current","page");
    await expect(lastPage).toBeDisabled();
    await noHorizontalScroll(page);

    const row = page.getByRole("button", { name:`도서 번호 161 ${title}`, exact:true });
    await row.click();
    await dialog.getByRole("button", { name:"도서 정보 수정" }).click();
    await dialog.getByLabel("지은이", { exact:true }).fill("합성 저자");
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
    await expect(page.getByRole("checkbox", { name:"도서 번호 81 가상 서재 원본 81 라벨 선택", exact:true })).toBeEnabled();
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
  await page.getByRole("button", { name: `도서 번호 20 ${service.books[19].title}`, exact: true }).click();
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
  await page.getByRole("button", { name: `도서 번호 2 ${bookTitle}`, exact: true }).click();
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
  await expect(dialog.locator(".portal-status-toast").filter({ hasText: "스캔이 완료되었습니다." })).toBeVisible();
  await expect(dialog.locator(".portal-status-toast").filter({ hasText: "도서 번호 2 실물 확인 저장" })).toBeVisible();
  const first = await page.evaluate(() => ({ ...window.shelfCameraProbe }));
  expect(first.starts).toBe(1);
  await expect.poll(() => page.evaluate(() => window.shelfCameraProbe.paints)).toBeGreaterThan(first.paints + 12);
  expect(service.walks).toHaveLength(1);
  await page.evaluate(() => { window.shelfCameraProbe.frame = 1; });
  await expect(dialog).toContainText("이후 미확인 도서가 없습니다.");
  await expect(dialog.locator(".portal-status-toast").filter({ hasText: "도서 번호 3 실물 확인 저장" })).toBeVisible();
  expect(service.walks.map(w => [w.after, w.command?.barcode])).toEqual([[2,"SHELF-C00002"],[3,"SHELF-C00003"]]);
  await expect.poll(() => page.evaluate(() => [window.shelfCameraProbe.starts, window.shelfCameraProbe.stops])).toEqual([1,1]);
  await noHorizontalScroll(page);
});

test("a lost response replays the same verification before another book can be scanned or skipped", async ({ page }) => {
  const service = await libraryFixture(page);
  addShelfCopies(service, 3);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: `도서 번호 2 ${bookTitle}`, exact: true }).click();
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
  await page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true }).click();
  const detail = page.getByRole("dialog", { name: "도서 확인" });
  await detail.getByRole("button", { name: "도서 정보 수정", exact: true }).click();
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
  const pick = page.getByRole("checkbox", { name: `도서 번호 1 ${bookTitle} 라벨 선택` });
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
  await expect(page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true })).toBeVisible();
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
    await page.getByRole("button", { name:`도서 번호 ${book.serial} ${book.title}`, exact:true }).click();
    const editor = page.getByRole("dialog",{ name:"도서 확인" });
    await editor.getByRole("button",{ name:"도서 정보 수정" }).click();
    await expect(editor.getByRole("button",{ name:"변경 저장" })).toBeVisible();
    const remove = editor.getByRole("button",{ name:"도서 삭제", exact:true });
    if (staff) await expect(remove).toHaveCount(0);
    else await expect(remove).toBeDisabled();
    expect(service.commands).toHaveLength(0);
  });
}
