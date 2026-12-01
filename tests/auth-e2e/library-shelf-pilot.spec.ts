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
  await page.route("**/rpc/portal_library_shelf_audit_v2", async route => {
    const data = route.request().postDataJSON();
    expect(data.p_project_id).toBe(accessFixtureIds.project);
    expect(data.p_expected_actor_id).toBe(accessFixtureIds.operator);
    if (data.p_action === "list") return route.fulfill({ json: { sessions: session ? [session] : [] } });
    if (data.p_action === "start") session = { id: data.p_audit_id, startedAt, closedAt: null };
    expect(data.p_audit_id).toBe(session?.id);
    if (data.p_action === "scan") {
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
  await page.getByRole("button", { name: "새 점검 시작" }).click();
  await page.getByRole("combobox", { name: "현재 서가 위치" }).fill("서가 B");
  const qr = page.getByRole("textbox", { name: "도서 QR", exact: true });
  await qr.fill(bookQR(items[1].id));
  await qr.press("Enter");
  await expect(page.getByRole("status")).toHaveText("도서 번호 2 · 위치 불일치");
  await expect(page.getByRole("button", { name: "미확인 1권" })).toBeVisible();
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
