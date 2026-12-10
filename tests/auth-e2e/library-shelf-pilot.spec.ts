import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { accessFixtureIds, loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { bookQR, copyIds, libraryFixture } from "./library-fixture";

test("mobile shelf report records each copy location and exports the saved check after reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await libraryFixture(page);
  const items = copyIds.slice(0,2).map((id, index) => ({
    id, serial: index + 1, title: "합성 복본", expected: "서가 A", observed: null as string | null,
    loaned: false, observedAt: null as string | null, status: "unverified",
  }));
  const startedAt = "2026-11-27T08:00:00Z";
  let session: { id: string; startedAt: string; closedAt: string | null } | null = null;
  const scanned: string[] = [];
  await page.route("**/rpc/portal_library_shelf_audit_v2", async route => {
    const data = route.request().postDataJSON();
    expect(data.p_project_id).toBe(accessFixtureIds.project);
    expect(data.p_expected_actor_id).toBe(accessFixtureIds.operator);
    if (data.p_action === "list") return route.fulfill({ json: { sessions: session ? [session] : [] } });
    if (data.p_action === "start") session = { id: data.p_audit_id, startedAt, closedAt: null };
    expect(data.p_audit_id).toBe(session?.id);
    if (data.p_action === "scan") {
      expect(data.p_book_id).toBe(items[1].id);
      scanned.push(data.p_book_id);
      const item = items.find(copy => copy.id === data.p_book_id)!;
      expect(data.p_location).toBe("서가 B");
      item.observed = data.p_location;
      item.observedAt = startedAt;
      item.status = "mismatch";
      return route.fulfill({ json: item });
    }
    return route.fulfill({ json: { ...session, copies: items } });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  const shelfTab = page.getByRole("button", { name: "서가 점검", exact: true });
  await shelfTab.click();
  const shelf = page.getByRole("region", { name: "서가 점검", exact: true });
  await shelf.getByRole("button", { name: "새 점검 시작" }).click();
  await page.getByRole("combobox", { name: "현재 서가 위치" }).fill("서가 B");
  const qr = page.getByRole("textbox", { name: "도서 QR", exact: true });
  await qr.fill(bookQR(items[1].id));
  const scanResponse = page.waitForResponse(response =>
    response.url().includes("/rpc/portal_library_shelf_audit_v2") &&
    response.request().method() === "POST" &&
    response.request().postDataJSON()?.p_action === "scan");
  await qr.press("Enter");
  expect((await scanResponse).ok()).toBe(true);
  // The page also has a global status for guarded navigation. Assert the
  // persisted shelf feedback, then wait for its scanner to finish before reload.
  await expect(shelf.getByRole("status")).toHaveText("도서 번호 2 · 위치 불일치");
  await expect(qr).toBeEnabled();
  await expect(qr).toHaveValue("");
  expect(scanned).toEqual([items[1].id]);
  await expect(shelf.getByRole("button", { name: "미확인 1권", exact: true })).toBeVisible();
  await page.reload();
  await shelfTab.click();
  await page.getByRole("combobox", { name: "저장된 점검" }).selectOption(session!.id);
  await page.getByRole("button", { name: "위치 불일치 1권" }).click();
  await expect(page.locator(".lb-audit-copies li")).toHaveCount(1);
  await expect(page.locator(".lb-audit-copies li")).toContainText("2 · 합성 복본");
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "점검 결과 CSV" }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("도서-서가점검.csv");
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  const csv = Buffer.concat(chunks).toString("utf8");
  expect(csv).toContain('"미확인"');
  expect(csv).toContain('"위치 불일치"');
  expect(csv).toContain('"서가 A","서가 B"');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("a closed shelf check exports only copies still requiring review", async ({ page }) => {
  await libraryFixture(page);
  const id = "76000000-0000-4000-8000-000000000001";
  const time = "2026-11-30T02:00:00Z";
  const session = { id, startedAt: time, closedAt: time };
  const common = { expected: "서가 A", observed: null, observedAt: null, loaned: false };
  const copies = [
    { ...common, id: copyIds[0], serial: 1, title: "확인 완료 예시", observed: "서가 A", observedAt: time, status: "confirmed" },
    { ...common, id: copyIds[1], serial: 2, title: "대여 중 확인 대기 예시", status: "unverified", loaned: true },
    { ...common, id: "76000000-0000-4000-8000-000000000003", serial: 3, title: "위치 다른 예시", observed: "서가 B", observedAt: time, status: "mismatch" },
  ];
  let details = 0;
  await page.route("**/rpc/portal_library_shelf_audit_v2", route => {
    const data = route.request().postDataJSON();
    expect(data.p_project_id).toBe(accessFixtureIds.project);
    if (data.p_action === "list") return route.fulfill({ json: { sessions: [session] } });
    expect(data.p_action).toBe("detail");
    expect(data.p_audit_id).toBe(id);
    details++;
    return route.fulfill({ json: { ...session, copies } });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "서가 점검", exact: true }).click();
  await page.getByRole("combobox", { name: "저장된 점검" }).selectOption(id);
  await page.getByRole("button", { name: "재확인 2권" }).click();
  await expect(page.locator(".lb-audit-copies li")).toHaveCount(2);
  await expect(page.getByText("미확인 1권 중 조사 시작 시 대여 중 1권")).toBeVisible();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "재확인 목록 CSV" }).click();
  const csvFile = await pending;
  expect(csvFile.suggestedFilename()).toBe("도서-서가점검-재확인.csv");
  const csv = await readFile((await csvFile.path())!, "utf-8");
  expect(csv).toContain("대여 중 확인 대기 예시");
  expect(csv).toContain("위치 다른 예시");
  expect(csv).not.toContain("확인 완료 예시");
  expect(details).toBe(2);
});

test("shelf exceptions stay actionable while the continuous scan skips copies on loan at audit start", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { books } = await libraryFixture(page);
  books.push(
    { ...books[0], id: "77000000-0000-4000-8000-000000000003", serial: 3, title: "합성 도서 다음 책", barcode: null, verified: false },
    { ...books[0], id: "77000000-0000-4000-8000-000000000004", serial: 4, title: "합성 도서 위치 확인", storageLocation: "서가 A" },
  );
  const time = "2026-11-30T02:00:00Z";
  const session = { id: "76000000-0000-4000-8000-000000000001", startedAt: time, closedAt: null };
  const copies = books.map(book => ({
    id: book.id, serial: book.serial, title: book.title, expected: "서가 A", loaned: book.serial === 2,
    observed: book.serial === 4 ? "서가 B" : null, observedAt: book.serial === 4 ? time : null,
    status: book.serial === 4 ? "mismatch" : "unverified",
  }));
  const scanned: string[] = [];
  await page.route("**/rpc/portal_library_shelf_audit_v2", route => {
    const body = route.request().postDataJSON();
    expect(body.p_project_id).toBe(accessFixtureIds.project);
    expect(body.p_expected_actor_id).toBe(accessFixtureIds.operator);
    if (body.p_action === "list") return route.fulfill({ json: { sessions: [session] } });
    expect(body.p_audit_id).toBe(session.id);
    if (body.p_action === "scan") {
      const copy = copies.find(row => row.id === body.p_book_id)!;
      expect(body.p_location).toBe("서가 A");
      expect(body.p_payload).toMatchObject({ allowShared: false, requestId: expect.stringMatching(/^[a-f0-9-]{36}$/) });
      scanned.push(copy.id);
      Object.assign(copy, { observed: "서가 A", observedAt: time, status: "confirmed" });
      return route.fulfill({ json: copy });
    }
    expect(body.p_action).toBe("detail");
    return route.fulfill({ json: { ...session, copies } });
  });

  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await page.getByRole("button", { name: "서가 점검", exact: true }).click();
  const shelf = page.getByRole("region", { name: "서가 점검", exact: true });
  const review = shelf.getByRole("group", { name: "재확인 유형" });
  const panel = page.getByRole("dialog", { name: "서가 점검 도서" });
  const rows = shelf.getByRole("list", { name: "서가 점검 결과" });
  const location = shelf.getByRole("combobox", { name: "현재 서가 위치" });

  await review.getByRole("button", { name: "현장 확인 대상 2권" }).click();
  await expect(shelf.getByRole("heading", { name: "점검 결과", exact: true })).toBeFocused();
  await expect(rows.getByRole("listitem")).toHaveCount(2);
  await location.fill("서가 A");
  await shelf.getByRole("button", { name: "점검 다시 조회" }).click();
  await expect(location).toHaveValue("서가 A");
  await expect(review.getByRole("button", { name: "현장 확인 대상 2권" })).toHaveAttribute("aria-pressed", "true");
  await expect(rows.getByRole("listitem")).toHaveCount(2);

  await shelf.getByRole("button", { name: "실물 바코드로 연속 점검" }).click();
  await expect(panel.getByRole("heading", { name: /^도서 번호 1 ·/ })).toBeVisible();
  const barcode = panel.getByRole("textbox", { name: "실물 바코드", exact: true });
  await barcode.fill(books[0].barcode!);
  await barcode.press("Enter");
  await expect(panel.getByRole("heading", { name: "도서 번호 3 · 합성 도서 다음 책" })).toBeVisible();
  await barcode.fill("9780306406157");
  await barcode.press("Enter");
  await panel.getByRole("button", { name: "점검 결과로 돌아가기" }).click();
  expect(scanned).toEqual([books[0].id, books[2].id]);
  await expect(shelf.getByRole("heading", { name: "점검 결과", exact: true })).toBeFocused();
  await expect(shelf.getByRole("button", { name: "재확인 2권" })).toHaveAttribute("aria-pressed", "true");
  await expect(review.getByRole("button", { name: "현장 확인 대상 0권" })).toBeVisible();

  await review.getByRole("button", { name: "미확인 · 시작 시 대여 중 1권" }).click();
  await expect(rows.getByRole("listitem")).toHaveCount(1);
  await rows.getByRole("button", { name: /^도서 번호 2 / }).click();
  await expect(panel.getByText("실물이 서가로 돌아온 것을 확인했다면 스캔할 수 있습니다.")).toBeVisible();
  await expect(barcode).toBeEnabled();
  await panel.getByRole("button", { name: "닫기" }).click();
  await review.getByRole("button", { name: "위치 불일치 1권" }).click();
  await rows.getByRole("button", { name: /^도서 번호 4 / }).click();
  await expect(panel.getByText("장부 위치와 실제 확인 위치를 대조하세요.", { exact: false })).toBeVisible();
  await expect(panel.getByRole("button", { name: "확인 위치로 채우기" })).toBeEnabled();
  expect(scanned).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
