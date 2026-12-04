import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { accessFixtureIds, loginAccessActor } from "../account-access-route-fixture";
import { installInventoryVoiceProbe } from "../inventory-voice-fixture";
import { bookQR, bookTitle, copyIds, isbn, libraryFixture, recipientToken } from "./library-fixture";

async function openLibrary(page: Page) {
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
}

async function editFirst(page: Page, title = bookTitle) {
  await page.getByRole("button", { name: `도서 번호 1 ${title}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "도서 확인", exact: true });
  await dialog.getByRole("button", { name: "도서 정보 수정" }).click();
  return dialog;
}

function save(dialog: Locator) {
  return dialog.getByRole("button", { name: "변경 저장", exact: true });
}

test("retains all manually edited book fields after reopening and refreshing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const service = await libraryFixture(page);
  const title = "합성 저장 검증 도서";
  await openLibrary(page);
  let dialog = await editFirst(page);
  await expect(save(dialog)).toBeInViewport();
  await dialog.getByLabel("도서명", { exact: true }).fill("   ");
  await expect(save(dialog)).toBeDisabled();
  await dialog.getByLabel("도서명", { exact: true }).fill(` ${title} `);
  await dialog.getByLabel("지은이", { exact: true }).fill("합성 지은이");
  await dialog.getByLabel("출판사", { exact: true }).fill("합성 출판사");
  await dialog.getByRole("button", { name: "기타", exact: true }).click();
  await dialog.getByLabel("기타 보관 위치").fill("별관 합성 서가");
  await dialog.getByLabel("한국십진분류번호(KDC)", { exact: true }).fill("004.16");
  await dialog.getByText("기존 라벨 설정", { exact: true }).click();
  await dialog.getByLabel("기존 라벨 분류", { exact: true }).selectOption("201");
  const isbnField = dialog.getByLabel("국제표준도서번호(ISBN)");
  await isbnField.fill("9780306406158");
  await save(dialog).click();
  await expect(dialog.getByRole("alert")).toContainText("숫자를 다시 확인");
  expect(service.commands).toHaveLength(0);
  await isbnField.fill("978-0-306-40615-7");
  await dialog.getByRole("textbox", { name: "비고", exact: true }).fill("합성 비고");
  await save(dialog).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: `도서 번호 1 ${title}`, exact: true })).toBeVisible();
  await page.reload();
  dialog = await editFirst(page, title);
  await expect(dialog.getByLabel("도서명", { exact: true })).toHaveValue(title);
  await expect(dialog.getByLabel("지은이", { exact: true })).toHaveValue("합성 지은이");
  await expect(dialog.getByLabel("출판사", { exact: true })).toHaveValue("합성 출판사");
  await expect(dialog.getByLabel("기타 보관 위치")).toHaveValue("별관 합성 서가");
  await expect(dialog.getByLabel("한국십진분류번호(KDC)", { exact: true })).toHaveValue("004.16");
  await dialog.getByText("기존 라벨 설정", { exact: true }).click();
  await expect(dialog.getByLabel("기존 라벨 분류", { exact: true })).toHaveValue("201");
  await expect(dialog.getByLabel("국제표준도서번호(ISBN)")).toHaveValue("9780306406157");
  await expect(dialog.getByRole("textbox", { name: "비고", exact: true })).toHaveValue("합성 비고");
  expect(service.commands).toHaveLength(1);
});

test("saves distinct KDC fallback categories without treating them as numbered classifications", async ({ page }) => {
  const service = await libraryFixture(page);
  service.addedIds.add(copyIds[0]);
  await openLibrary(page);
  for (const fallback of ["기타1 · 번호 없음", "기타2 · 분류 불명확"]) {
    const dialog = await editFirst(page);
    await dialog.getByLabel("한국십진분류번호(KDC)", { exact: true }).fill("81");
    await expect(save(dialog)).toBeDisabled();
    await dialog.getByRole("button", { name: fallback, exact: true }).click();
    await expect(dialog.getByRole("button", { name: fallback, exact: true })).toHaveAttribute("aria-pressed", "true");
    await save(dialog).click();
    await expect(dialog).toBeHidden();
    const row = page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true });
    await expect(row).toContainText("주제 분류 · " + fallback.slice(0, 3));
    await expect(row.getByText("간단", { exact: true })).toBeVisible();
  }
  const search = page.getByRole("searchbox", { name: "도서 찾기" });
  await search.fill("기타2");
  await search.press("Enter");
  await expect(page.getByRole("heading", { name: "검색 결과 1권", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true })).toBeVisible();
  expect(service.commands.map(command => command.kdcClassification)).toEqual(["기타1", "기타2"]);
});

test("does not infer a stored ISBN when editing an old barcode record", async ({ page }) => {
  const service = await libraryFixture(page);
  service.books[0].isbn = null;
  service.books[0].barcode = "9780306406157";
  await openLibrary(page);
  let dialog = await editFirst(page);
  const stored = dialog.getByLabel("국제표준도서번호(ISBN)");
  await expect(stored).toHaveValue("");
  await dialog.getByRole("textbox", { name: "비고", exact: true }).fill("변경하는 항목은 비고뿐");
  await save(dialog).click();
  await expect(dialog).toBeHidden();
  expect(service.commands[0]).not.toHaveProperty("isbn");

  dialog = await editFirst(page);
  await dialog.getByRole("button", { name: /기존 바코드 .*ISBN에 입력/ }).click();
  await expect(stored).toHaveValue("9780306406157");
  await save(dialog).click();
  await expect(dialog).toBeHidden();
  expect(service.commands[1]).toHaveProperty("isbn", "9780306406157");
  await editFirst(page);
  await stored.clear();
  await save(dialog).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await editFirst(page);
  await expect(stored).toHaveValue("");
  expect(service.commands[2]).toHaveProperty("isbn", null);
});

test("waits for a newly typed barcode to be confirmed or cleared before saving", async ({ page }) => {
  const service = await libraryFixture(page);
  await openLibrary(page);
  const dialog = await editFirst(page);
  await dialog.getByRole("textbox", { name: "비고", exact: true }).fill("합성 수정");
  const barcode = dialog.getByLabel("새 실물 바코드", { exact: true });
  await barcode.fill("SYNTH-REPLACEMENT");
  await expect(save(dialog)).toBeDisabled();
  await dialog.getByRole("button", { name: "입력 지우기" }).click();
  await expect(save(dialog)).toBeEnabled();
  await barcode.fill("SYNTH-REPLACEMENT");
  await expect(save(dialog)).toBeDisabled();
  expect(service.commands).toHaveLength(0);
  await dialog.getByRole("button", { name: "새 실물 바코드 확인", exact: true }).click();
  await save(dialog).click();
  await expect(dialog).toBeHidden();
  expect(service.commands[0]).toMatchObject({ op: "edit", barcode: "SYNTH-REPLACEMENT", note: "합성 수정" });
});

test("retries an uncertain metadata save with the same command and request ID", async ({ page }) => {
  const service = await libraryFixture(page);
  const requests: { p_request_id: string; p_command: unknown }[] = [];
  await page.route("**/rpc/portal_library_command_v1", async route => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      const { p_command: command } = route.request().postDataJSON();
      service.commands.push(command);
      Object.assign(service.books[0], { note: command.note, revision: 2 });
      return route.abort("connectionreset");
    }
    return route.fulfill({ json: { id: copyIds[0] } });
  });
  await openLibrary(page);
  const dialog = await editFirst(page);
  await dialog.getByRole("textbox", { name: "비고", exact: true }).fill("연결 끊김 시험");
  await save(dialog).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(service.commands).toHaveLength(1);
  await expect(save(dialog)).toBeDisabled();
  await expect(dialog.getByRole("textbox", { name: "비고", exact: true })).toBeDisabled();
  const retry = dialog.getByRole("button", { name: "같은 저장 요청 확인" });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(dialog).toBeHidden();
  expect(requests[0].p_request_id).toBe(requests[1].p_request_id);
  expect(requests[0].p_command).toEqual(requests[1].p_command);
  expect(service.commands).toHaveLength(1);
  await page.reload();
  await editFirst(page);
  await expect(dialog.getByRole("textbox", { name: "비고", exact: true })).toHaveValue("연결 끊김 시험");
});

test("keeps the original observation when a shelf QR is replayed at another location", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await libraryFixture(page);
  const startedAt = "2026-12-01T02:00:00Z";
  const session = { id: "76000000-0000-4000-8000-000000000001", startedAt, closedAt: null };
  const copies = copyIds.map((id, index) => ({ id, serial: index + 1, title: `합성 점검 도서 ${index + 1}`, expected: "서가 A",
    observed: null as string | null, observedAt: null as string | null, loaned: false, status: "unverified" }));
  await page.route("**/rpc/portal_library_shelf_audit_v2", async route => {
    const data = route.request().postDataJSON();
    if (data.p_action === "list") return route.fulfill({ json: { sessions: [session] } });
    if (data.p_action === "detail") return route.fulfill({ json: { ...session, copies, lastLocation: null } });
    expect(data.p_action).toBe("scan");
    const copy = copies.find(copy => copy.id === data.p_book_id)!;
    if (!copy.observedAt) {
      copy.observed = data.p_location;
      copy.observedAt = startedAt;
      copy.status = copy.expected === copy.observed ? "confirmed" : "mismatch";
    }
    return route.fulfill({ json: copy });
  });
  await openLibrary(page);
  await page.getByRole("button", { name: "서가 점검", exact: true }).click();
  const shelf = page.getByRole("combobox", { name: "현재 서가 위치" });
  const qr = page.getByRole("textbox", { name: "도서 QR", exact: true });
  await shelf.fill("서가 A");
  await qr.fill(bookQR(copyIds[0]));
  await qr.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "도서 번호 1 · 확인 완료" })).toBeVisible();
  await shelf.fill("서가 B");
  const replay = page.waitForResponse("**/rpc/portal_library_shelf_audit_v2");
  await qr.fill(bookQR(copyIds[0]));
  await qr.press("Enter");
  await replay;
  await expect(qr).toBeEnabled();
  await expect(page.locator(".lb-audit .lb-feedback")).toContainText("이미 확인한 도서 · 기존 확인 위치 서가 A");
  await expect(shelf).toHaveValue("서가 B");
  await expect(page.getByRole("button", { name: "도서 번호 1 합성 점검 도서 1", exact: true })).toContainText("확인 위치 서가 A");
  await qr.fill(bookQR(copyIds[1]));
  await qr.press("Enter");
  await expect(page.getByRole("button", { name: "도서 번호 2 합성 점검 도서 2", exact: true })).toContainText("확인 위치 서가 B");
});

test("keeps a selected QR across the two label views and distinguishes the sample", async ({ page }) => {
  const service = await libraryFixture(page);
  expect(service.books[0].barcode).toBe(isbn);
  await openLibrary(page);
  await page.getByRole("button", { name: "QR 라벨", exact: true }).click();
  const selected = page.getByRole("checkbox", { name: `도서 번호 1 ${bookTitle} 라벨 선택` });
  await selected.check();
  await page.getByRole("button", { name: "양식 미리보기", exact: true }).click();
  await expect(page.getByRole("link", { name: "미리보기 PDF 받기" })).toBeVisible();
  await page.getByRole("button", { name: "도서 선택", exact: true }).click();
  await expect(selected).toBeChecked();
  await expect(page.getByRole("region", { name: "실제 도서 인쇄 대조" })).toContainText(bookTitle);
  expect(service.commands).toHaveLength(0);
});


test("defaults to borrower QR after an eligible book scan and keeps the roster fallback", async ({ page }) => {
  const service = await libraryFixture(page);
  await openLibrary(page);
  await page.getByRole("button", { name: "대여·반납", exact: true }).click();
  const book = page.getByRole("textbox", { name: "도서 QR", exact: true });
  await book.fill(bookQR(copyIds[0]));
  await book.press("Enter");
  const qrChoice = page.getByRole("button", { name: "대여자 QR로 선택" });
  await expect(qrChoice).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "명부에서 선택" }).click();
  await expect(page.getByLabel("이름·기관번호 검색")).toBeVisible();
  await qrChoice.click();
  const reader = page.getByRole("textbox", { name: "대여자 QR", exact: true });
  await reader.fill(`hwasun:inventory:v1:recipient:${accessFixtureIds.project}:${recipientToken}`);
  await reader.press("Enter");
  await expect(page.getByRole("button", { name: "대여 확정", exact: true })).toBeEnabled();
  expect(service.commands).toHaveLength(0);
});

test("requests a fresh label review when only the visible book number changes", async ({ page }) => {
  const service = await libraryFixture(page);
  await openLibrary(page);
  await page.getByRole("button", { name: "QR 라벨", exact: true }).click();
  await page.getByRole("checkbox", { name: `도서 번호 1 ${bookTitle} 라벨 선택` }).check();
  service.books[0].bookNumber = "1-1";
  const print = page.getByRole("button", { name: "QR 라벨 PDF 받기" });
  await print.click();
  await expect(page.getByText(/선택한 책의 정보가 바뀌었습니다/)).toBeVisible();
  const proof = page.getByRole("region", { name: "실제 도서 인쇄 대조" });
  await expect(proof).toContainText("도서 번호 1-1");
  expect(service.commands).toHaveLength(0);
});

test("registers several numbered copies and keeps the original book's condition independent", async ({ page }) => {
  const service = await libraryFixture(page);
  service.books[0].serial = 139;
  await installInventoryVoiceProbe(page);
  await openLibrary(page);
  const row = page.getByRole("button", { name: `도서 번호 139 ${bookTitle}`, exact: true });
  const dialog = page.getByRole("dialog", { name: "도서 확인", exact: true });
  await row.click();
  await dialog.getByRole("button", { name: "도서 정보 수정" }).click();
  await dialog.getByText("복본 여러 권 추가", { exact: true }).click();
  await dialog.getByRole("spinbutton", { name: "복본 수량" }).fill("2");
  await dialog.getByRole("button", { name: "복본 등록", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: `도서 번호 139-2 ${bookTitle}`, exact: true })).toBeVisible();
  expect(service.books.slice(-2).map(book => [book.bookNumber, book.verified])).toEqual([["139-1", false], ["139-2", false]]);

  await row.click();
  await dialog.getByRole("button", { name: "도서 정보 수정", exact: true }).click();
  await dialog.getByText("실물 상태 변경", { exact: true }).click();
  await dialog.getByRole("button", { name: "도서명 음성으로 입력", exact: true }).click();
  const condition = dialog.getByRole("combobox", { name: "실물 상태", exact: true });
  await expect(condition).toBeDisabled();
  await dialog.getByRole("button", { name: "도서명 음성 입력 중지", exact: true }).click();
  await condition.selectOption("damaged");
  const record = dialog.getByRole("button", { name: "실물 상태 기록", exact: true });
  await expect(record).toBeDisabled();
  await dialog.getByLabel("상태 변경 사유").fill("합성 표지 훼손");
  await record.click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("훼손 · 대여 보류");
  expect(service.commands).toEqual([
    expect.objectContaining({ op: "copy", id: copyIds[0], count: 2 }),
    expect.objectContaining({ op: "condition", id: copyIds[0], condition: "damaged", reason: "합성 표지 훼손" }),
  ]);
  expect(service.books.slice(-2).map(book => book.condition ?? "ok")).toEqual(["ok", "ok"]);
});

test("requires explicit confirmation before archiving an imported book", async ({ page }) => {
  const service = await libraryFixture(page);
  service.books[0].serial = 493;
  await openLibrary(page);
  const row = page.getByRole("button", { name: `도서 번호 493 ${bookTitle}`, exact: true });
  await row.click();
  const dialog = page.getByRole("dialog", { name: "도서 확인", exact: true });
  await dialog.getByRole("button", { name: "도서 정보 수정" }).click();
  const remove = dialog.getByRole("button", { name: "도서 삭제", exact: true });
  await remove.click();
  const confirmation = page.getByRole("alertdialog", { name: "도서 삭제 확인" });
  await expect(confirmation).toContainText(`도서 번호 493 · ${bookTitle}`);
  await confirmation.getByRole("button", { name: "X 삭제 취소" }).click();
  expect(service.commands).toHaveLength(0);
  await remove.click();
  await confirmation.getByRole("button", { name: "O 삭제 확정" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
  expect(service.commands).toEqual([expect.objectContaining({ op: "delete", id: copyIds[0] })]);
  expect(service.books[0].id).toBe(copyIds[1]);
});
