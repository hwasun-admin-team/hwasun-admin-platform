import { createCanvas } from "@napi-rs/canvas";
import { expect, test } from "@playwright/test";
import JsBarcode from "jsbarcode";
import { accessFixtureIds, loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { installCameraFrames } from "./library-camera-fixture";
import { bookTitle, libraryFixture } from "./library-fixture";

test("a shelf inspector continues the same saved audit and sends its observations and ledger edits for approval", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { books } = await libraryFixture(page);
  const isbn = "9780306406157";
  books[0].barcode = isbn;
  const location = "자료실 A-2", inspector = "합성 담당자", note = "판권면에서 저자를 확인함", author = "수정한 합성 저자";
  const time = "2026-11-30T03:04:00Z";
  const session = {
    id: "", startedAt: time, startedByName: inspector, closedAt: null as string | null,
    pausedAt: null as string | null, submittedAt: null as string | null, approvedAt: null as string | null,
    submittedByName: null as string | null, approvedByName: null as string | null,
  };
  const copies = books.map(book => ({
    id: book.id, title: book.title, serial: book.serial, expected: location, loaned: false, status: "unverified",
    observed: null as string | null, observedAt: null as string | null, observedByName: null as string | null,
    note: null as string | null, noteAt: null as string | null, noteByName: null as string | null,
  }));
  let lastLocation: string | null = null;
  let pauseRequest: string | null = null;
  const writes: string[] = [];

  await page.route("**/rpc/portal_library_shelf_audit_v2", route => {
    const data = route.request().postDataJSON();
    expect(data.p_project_id).toBe(accessFixtureIds.project);
    expect(data.p_expected_actor_id).toBe(accessFixtureIds.operator);
    const action: string = data.p_action;
    if (action === "list") return route.fulfill({ json: { sessions: session.id ? [session] : [] } });
    if (action === "start") {
      expect(session.id).toBe("");
      expect(data.p_audit_id).toMatch(/^[a-f0-9-]{36}$/);
      session.id = data.p_audit_id;
    }
    expect(data.p_audit_id).toBe(session.id);
    if (action !== "detail") writes.push(action);
    if (action === "scan") {
      expect(data).toMatchObject({ p_book_id: books[0].id, p_location: location,
        p_payload: { barcode: isbn, allowShared: false, requestId: expect.stringMatching(/^[a-f0-9-]{36}$/) } });
      lastLocation = data.p_location;
      Object.assign(copies[0], { observed: lastLocation, observedAt: time, observedByName: inspector, status: "confirmed" });
      return route.fulfill({ json: copies[0] });
    }
    if (action === "edit") {
      expect(data).toMatchObject({ p_book_id: books[1].id, p_payload: { note, requestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
        command: { op: "edit", id: books[1].id, author, title: books[1].title, revision: books[1].revision } } });
      books[1].author = data.p_payload.command.author;
      books[1].revision++;
      Object.assign(copies[1], { note: data.p_payload.note, noteAt: time, noteByName: inspector });
      return route.fulfill({ json: copies[1] });
    }
    switch (action) {
      case "start": case "detail": break;
      case "pause":
        expect(data.p_location).toBe(location);
        expect(data.p_payload.requestId).toMatch(/^[a-f0-9-]{36}$/);
        if (!pauseRequest) {
          pauseRequest = data.p_payload.requestId;
          session.pausedAt = time;
          return route.abort("connectionreset");
        }
        expect(data.p_payload.requestId).toBe(pauseRequest);
        session.pausedAt = time;
        break;
      case "resume":
        expect(session.pausedAt).toBe(time);
        session.pausedAt = null;
        break;
      case "submit":
        session.submittedAt = time;
        session.submittedByName = inspector;
        break;
      case "approve":
        expect(session.submittedAt).toBe(time);
        session.approvedAt = time;
        session.closedAt = time;
        session.approvedByName = inspector;
        break;
      default: throw new Error(`Unexpected shelf audit action ${action}`);
    }
    return route.fulfill({ json: { ...session, copies, lastLocation,
      inspectorNames: copies.some(copy => copy.observedAt) ? [inspector] : [], canApprove: true } });
  });

  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const shelfTab = page.getByRole("button", { name: "서가 점검", exact: true });
  await shelfTab.click();
  const shelf = page.getByRole("region", { name: "서가 점검", exact: true });
  const button = (name: string) => shelf.getByRole("button", { name, exact: true });
  const locationField = shelf.getByRole("combobox", { name: "현재 서가 위치" });
  const second = button(`도서 번호 2 ${bookTitle}`);
  const panel = page.getByRole("dialog", { name: "서가 점검 도서" });

  await button("새 점검 시작").click();
  await locationField.fill(location);
  await button(`도서 번호 1 ${bookTitle}`).click();
  const barcode = createCanvas(1, 1);
  JsBarcode(barcode as unknown as HTMLCanvasElement, isbn, { format: "EAN13", displayValue: false, width: 3, height: 140 });
  const frame = createCanvas(640, 480), image = frame.getContext("2d");
  image.fillStyle = "white";
  image.fillRect(0, 0, frame.width, frame.height);
  const blank = frame.toDataURL("image/png");
  image.drawImage(barcode, (frame.width - barcode.width) / 2, (frame.height - barcode.height) / 2);
  await installCameraFrames(page, [frame.toDataURL("image/png"), blank]);
  await panel.getByRole("button", { name: "카메라로 스캔" }).click();
  await expect(panel.getByRole("heading", { name: `도서 번호 2 · ${bookTitle}` })).toBeVisible();
  await page.evaluate(() => { window.shelfCameraProbe.frame = 1; });
  expect(await page.evaluate(() => [window.shelfCameraProbe.starts, window.shelfCameraProbe.stops])).toEqual([1, 0]);
  await panel.getByRole("button", { name: "도서 정보 수정" }).click();
  await panel.getByLabel("저자", { exact: true }).fill(author);
  await panel.getByLabel("점검 메모", { exact: true }).fill(note);
  await panel.getByRole("button", { name: "메모·변경 저장" }).click();
  await expect(panel.getByRole("region", { name: "저장된 점검 메모" })).toContainText(note);
  await panel.getByRole("button", { name: "닫기" }).click();
  await expect.poll(() => page.evaluate(() => window.shelfCameraProbe.stops)).toBe(1);
  await button("점검 일시중지").click();
  await expect(shelf.getByRole("alert")).toContainText("같은 작업을 다시 시도해 주세요");
  await button("점검 일시중지").click();
  await expect(button("점검 이어서 진행")).toBeVisible();

  await page.reload();
  await shelfTab.click();
  await expect(shelf.getByRole("combobox", { name: "저장된 점검" })).toHaveValue(session.id);
  await expect(button("확인 완료 1권")).toBeVisible();
  await expect(button("미확인 1권")).toBeVisible();
  await expect(second).toContainText(note);
  await button("점검 이어서 진행").click();
  await expect(locationField).toHaveValue(location);
  await second.click();
  await expect(panel.getByRole("region", { name: "저장된 점검 메모" })).toContainText(inspector);
  await panel.getByRole("button", { name: "도서 정보 수정" }).click();
  await expect(panel.getByLabel("저자", { exact: true })).toHaveValue(author);
  await panel.getByRole("button", { name: "닫기" }).click();

  page.once("dialog", dialog => dialog.accept());
  await button("점검 결과 제출").click();
  await expect(shelf.getByText(`제출 ${inspector}`, { exact: false })).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await button("점검 승인").click();
  await expect(shelf.getByText(`승인 ${inspector}`, { exact: false })).toBeVisible();
  await expect(button("점검 승인")).toHaveCount(0);
  await expect(button("미확인 1권")).toBeVisible();
  expect(writes).toEqual(["start", "scan", "edit", "pause", "pause", "resume", "submit", "approve"]);
});
