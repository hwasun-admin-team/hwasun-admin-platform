import { expect, test, type Page } from "@playwright/test";
import QRCode from "qrcode";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { randomUUID } from "node:crypto";
import { actors, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewItems, reviewStock } from "./inventory-review-fixture";

async function openAudit(page: Page, manager: boolean) {
  const fixture = await mockInventoryReview(page);
  const state = fixture.data.get(projects.first)!;
  state.auditPolicy = { manualApproval: manager };
  await openInventoryReview(page);
  await page.clock.setFixedTime(new Date("2026-11-18T02:10:00Z"));
  await page.locator("#si-tab-quarterly").click();
  return { fixture, state, panel: page.locator("#si-quarterly") };
}
const code = (index: number) => "hwasun:inventory:v1:item:" + projects.first + ":" + reviewItems[index];

test.setTimeout(60_000);

test("keeps a scanned count in its scope, previews the ledger effect and opens recorded differences", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const { fixture, state, panel } = await openAudit(page, true);
  const scanner = panel.getByRole("region", { name: "현장 검수" });
  const place = panel.locator("#si-quarterly-place");
  const period = panel.locator("#si-quarterly-period");
  await place.selectOption({ label: "합성 선반 A" });
  await expect(scanner).toContainText("검수 위치 · 합성 선반 A");
  await expect(scanner).toContainText("라벨을 읽어 실물 확인을 기록합니다.");
  await scanner.getByLabel("스캔 후 위치·수량 확인").check();
  await expect(scanner).toContainText("라벨을 읽은 뒤 위치와 수량을 확인하고 저장합니다.");
  await scanner.getByRole("button", { name: "바코드 리더기" }).click();
  const reader = scanner.getByLabel("리더기로 물품 라벨 스캔");
  await reader.fill(code(0)); await reader.press("Enter");

  const quantity = panel.locator("#si-quarterly-count");
  await expect(quantity).toBeFocused();
  await expect(panel.getByLabel("검수 구분")).toBeDisabled();
  await expect(period).toBeDisabled();
  await expect(place).toBeDisabled();
  await expect(panel.locator('[data-quarterly-item="' + reviewItems[1] + '"] [data-quarterly-edit]')).toBeDisabled();
  await quantity.fill("3");
  await expect(panel.locator(".si-quarterly-effect")).toContainText("저장하면 장부 수량이 5개에서 3개로 바뀝니다.");
  const save = panel.getByRole("button", { name: "저장하고 다음 스캔" });
  await expect(save).toBeDisabled();
  expect(fixture.attempts).toHaveLength(0);
  await panel.locator("#si-quarterly-reason").fill("합성 현장 수량 대조");
  await save.click();
  await expect(reader).toBeFocused();
  await expect(place).toBeEnabled();
  await expect(panel.locator(".si-quarterly-message.portal-status-toast")).toContainText("장부 5개 → 3개");
  expect(fixture.attempts).toMatchObject([{ bookQuantity: 5, countedQuantity: 3, method: "scan", presenceOnly: false,
    code: code(0), location: "합성 선반 A" }]);
  expect(reviewStock(state, reviewItems[0])).toBe(3);

  const differences = panel.getByRole("button", { name: "차이·위치 변경 이력만 보기" });
  await expect(panel.locator(".si-quarterly-progress")).toContainText("차이·위치 변경 이력 1종");
  await differences.click();
  await expect(differences).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator("#si-quarterly-filter")).toHaveValue("difference");
  await expect(place).toHaveValue("location:합성 선반 A");
  await expect(panel.locator("[data-quarterly-item]")).toHaveCount(1);
  const changed = panel.locator('[data-quarterly-item="' + reviewItems[0] + '"]');
  await expect(changed).toContainText("차이·위치 변경 이력 있음");
  await changed.getByText("검수 이력 1건").click();
  await expect(changed).toContainText("합성 현장 수량 대조");
  await differences.click();
  await expect(panel.locator("[data-quarterly-item]")).toHaveCount(2);

  await reader.fill(code(1)); await reader.press("Enter");
  await expect(period).toBeDisabled();
  await panel.locator(".si-quarterly-form").getByRole("button", { name: "취소", exact: true }).click();
  await expect(period).toBeEnabled();
  await expect(reader).toBeFocused();
  expect(fixture.attempts).toHaveLength(1);
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("continuous scan on a tablet records two physical labels using one camera acquisition and releases on exit", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1100 });
  const { fixture, state, panel } = await openAudit(page, false);
  const pictures = await Promise.all([0, 1].map(n => QRCode.toDataURL(code(n), { margin: 4, width: 480 })));
  await page.evaluate(async urls => {
    const images = await Promise.all(urls.map(async url => { const img = new Image(); img.src = url; await img.decode(); return img; }));
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 480;
    const ctx = canvas.getContext("2d")!;
    const probe = { shown: 0, streams: [] as MediaStream[] };
    const draw = () => { ctx.drawImage(images[probe.shown], 0, 0); requestAnimationFrame(draw); };
    draw();
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      const stream = canvas.captureStream(12); probe.streams.push(stream); return stream;
    } });
    Object.assign(window, { auditCamera: probe });
  }, pictures);
  await panel.getByLabel("검수 구분").selectOption("annual");
  await expect(panel.getByRole("button", { name: "수동 승인" })).toHaveCount(0);
  await panel.getByRole("button", { name: "카메라 연속 스캔" }).click();
  await expect.poll(() => fixture.attempts.length).toBe(1);
  await expect(panel.locator(".si-quarterly-progress")).toContainText("1 / 3종");
  await page.evaluate(() => { (window as unknown as { auditCamera: { shown: number } }).auditCamera.shown = 1; });
  await expect.poll(() => fixture.attempts.length).toBe(2);
  await expect(panel.getByRole("progressbar", { name: "실물 존재 확인" })).toHaveAttribute("value", "2");
  await expect(panel.getByRole("progressbar", { name: "수량 실사 완료" })).toHaveAttribute("value", "0");
  expect(fixture.attempts).toMatchObject([0, 1].map(n => ({ auditScope: "annual", method: "scan", code: code(n), presenceOnly: true })));
  expect(reviewStock(state, reviewItems[0])).toBe(5);
  expect(reviewStock(state, reviewItems[1])).toBe(8);
  await expect(panel.locator('[data-quarterly-item="' + reviewItems[0] + '"] .si-quarterly-state')).toContainText("수량 미실사");
  const streams = () => page.evaluate(() => (window as unknown as { auditCamera: { streams: MediaStream[] } }).auditCamera.streams.map(s => s.getVideoTracks()[0].readyState));
  await expect.poll(streams).toEqual(["live"]);
  await page.locator("#si-tab-home").click();
  await expect.poll(streams).toEqual(["ended"]);
});

test("manager manual approval, scanner location correction and historical unknown remain distinguishable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, state, panel } = await openAudit(page, true);
  state.quarterlyAudits.push({ id: randomUUID(), itemId: reviewItems[2], year: 2026, quarter: 4, bookQuantity: 0, countedQuantity: 0,
    previousLocation: "", location: "", reason: "", at: "2026-11-17T02:00:00Z", actorId: actors.a });
  state.revision++;
  await page.locator("#oi-refresh").click();
  await expect(panel.locator('[data-quarterly-item="' + reviewItems[2] + '"] .si-quarterly-state')).toContainText("확인 방법 미기록");
  await panel.getByLabel("검수 구분").selectOption("semester");
  await expect(panel.locator(".si-quarterly-progress")).toContainText("0 / 3종");
  const first = panel.locator('[data-quarterly-item="' + reviewItems[0] + '"]');
  await first.getByRole("button", { name: "수동 승인" }).click();
  await panel.locator("#si-quarterly-count").fill("5");
  await panel.getByRole("button", { name: "관리자 승인 저장" }).click();
  await expect(first.locator(".si-quarterly-state")).toContainText("관리자 수동 승인");
  await panel.getByLabel("스캔 후 위치·수량 확인").check();
  await panel.getByRole("button", { name: "바코드 리더기" }).click();
  const reader = panel.getByLabel("리더기로 물품 라벨 스캔");
  await reader.fill(code(1)); await reader.press("Enter");
  await panel.locator("#si-quarterly-location").fill("합성 새 선반");
  await expect(panel.getByRole("button", { name: "저장하고 다음 스캔" })).toBeDisabled();
  await panel.locator("#si-quarterly-reason").fill("실물 위치 변경");
  await panel.getByRole("button", { name: "저장하고 다음 스캔" }).click();
  await expect(reader).toBeFocused();
  await expect(panel.locator(".si-quarterly-progress")).toContainText("2 / 3종");
  await panel.getByRole("combobox", { name: "확인 방법", exact: true }).selectOption("scan");
  await expect(panel.locator("[data-quarterly-item]")).toHaveCount(1);
  const second = panel.locator('[data-quarterly-item="' + reviewItems[1] + '"]');
  await second.locator("[data-quarterly-history] > summary").click();
  await expect(second).toContainText("합성 선반 A → 합성 새 선반");
  expect(fixture.attempts).toMatchObject([{ method: "manual", auditScope: "semester", presenceOnly: false },
    { method: "scan", auditScope: "semester", presenceOnly: true, code: code(1), location: "합성 새 선반", countedQuantity: 8 }]);
  await panel.getByLabel("검수 구분").selectOption("spot");
  await expect(panel.locator(".si-quarterly-progress")).toContainText("0 / 3종");
  await expect(panel.locator("#si-quarterly-period")).toHaveValue("2026-11-18");
  await panel.getByRole("button", { name: "바코드 리더기" }).click();
  await reader.fill(code(2)); await reader.press("Enter");
  await expect(panel.getByRole("button", { name: "저장하고 다음 스캔" })).toBeDisabled();
  await panel.locator("#si-quarterly-count").fill("1"); await panel.locator("#si-quarterly-reason").fill("실물 발견");
  await panel.getByRole("button", { name: "저장하고 다음 스캔" }).click();
  await expect(panel.locator(".si-quarterly-progress")).toContainText("1 / 3종");
  expect(fixture.attempts.at(-1)).toMatchObject({ method: "scan", auditScope: "spot", presenceOnly: false, bookQuantity: 0, countedQuantity: 1 });
});

test("preserves an earlier count, distinguishes zero from presence and exports the full filtered location", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { state, panel } = await openAudit(page, true);
  const base = { year: 2026, quarter: 4 as const, auditScope: "quarter" as const,
    bookQuantity: 5, previousLocation: "합성 선반 A", location: "합성 선반 A", reason: "", actorId: actors.b };
  state.actorLabels = [{ actorId: actors.b, name: "합성 검수자", role: "담당" }];
  state.quarterlyAudits.push(
    { ...base, id: randomUUID(), itemId: reviewItems[0], countedQuantity: 5, method: "manual", presenceOnly: false, at: "2026-11-17T01:00:00Z" },
    { ...base, id: randomUUID(), itemId: reviewItems[0], countedQuantity: 5, method: "scan", presenceOnly: true, at: "2026-11-17T02:00:00Z" },
    { ...base, id: randomUUID(), itemId: reviewItems[1], bookQuantity: 8, countedQuantity: 0, reason: "실물 없음", method: "manual", presenceOnly: false, at: "2026-11-17T03:00:00Z" },
  );
  for (let i = 0; i < 41; i++) {
    const item = structuredClone(state.operations.items[0]);
    item.id = randomUUID(); item.data.name = "합성 추가 " + i; state.operations.items.push(item);
    state.itemRegistrations.push({ itemId: item.id, registeredAt: null }); state.itemMetadata.push({ itemId: item.id, category: "" });
    state.itemNumbers.push({ itemId: item.id, serial: 101 + i, productCode: "2611" + String(101 + i).padStart(4, "0") });
  }
  state.revision++;
  await page.locator("#oi-refresh").click();
  const progress = panel.locator(".si-quarterly-progress");
  await expect(progress).toContainText("현재 사용 중 44종");
  await expect(progress).toContainText("실물 존재 확인1 / 44종");
  await expect(progress).toContainText("수량 실사 완료2 / 44종");
  await expect(progress).toContainText("실물 없음 1종");
  const row = panel.locator('[data-quarterly-item="' + reviewItems[0] + '"]');
  await expect(row.locator(".si-quarterly-state")).toContainText("실사 5개");
  await expect(row.locator(".si-quarterly-state")).toContainText("QR·바코드 확인");
  await expect(row.locator(".si-quarterly-state")).toContainText("관리자 수동 승인");
  const view = await row.evaluate(el => {
    const item = el.querySelector('[data-sheet-column="name"]')!.getBoundingClientRect(), book = el.querySelector('[data-sheet-column="quantity"]')!.getBoundingClientRect();
    return { left: item.left, right: book.right, sameRow: Math.abs(item.y-book.y) < 8, width: innerWidth };
  });
  expect(view.left).toBeGreaterThanOrEqual(0); expect(view.right).toBeLessThanOrEqual(view.width); expect(view.sameRow).toBe(true);
  await panel.locator("#si-quarterly-filter").selectOption("absent");
  await expect(panel.locator("[data-quarterly-item]")).toHaveCount(1);
  await expect(panel.locator(".si-quarterly-state")).toContainText("실물 없음");
  await expect(panel.locator(".si-quarterly-state")).toContainText("실사 0개");
  await panel.locator("#si-quarterly-filter").selectOption("all");
  await panel.locator("#si-quarterly-place").selectOption({ label: "합성 선반 A" });
  await expect(progress).toContainText("현재 사용 중 43종");
  await expect(panel.locator("[data-quarterly-item]")).toHaveCount(40);
  const got = page.waitForEvent("download");
  await panel.getByRole("button", { name: "엑셀용 검색 결과 내려받기" }).click();
  const csv = await readFile((await (await got).path())!, "utf8");
  expect(csv).toContain("현재 사용 중 43종"); expect(csv).toContain("합성 검수자"); expect(csv).toContain("실사 당시 장부");
  expect(csv.split("\r\n").length).toBe(48);
  await page.evaluate(() => { window.print = () => {}; });
  await panel.getByRole("button", { name: "인쇄·PDF" }).click();
  const print = page.locator("body > .si-audit-print");
  await expect(print.locator("tbody tr")).toHaveCount(43);
  await expect(print).toContainText("실물 없음"); await expect(print).toContainText("관리자 수동 승인");
  await page.emulateMedia({ media: "print" });
  await expect(print).toBeVisible();
  const pdf = await PDFDocument.load(await page.pdf({ preferCSSPageSize: true }));
  expect(pdf.getPageCount()).toBeGreaterThan(1);
  expect(pdf.getPage(0).getWidth()).toBeGreaterThan(pdf.getPage(0).getHeight());
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(print).toHaveCount(0);
});

test("scan review keeps an immediate choice of location and requires the reason", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, panel } = await openAudit(page, true);
  await panel.getByLabel("스캔 후 위치·수량 확인").check();
  await panel.getByRole("button", { name: "바코드 리더기" }).click();
  const reader = panel.getByLabel("리더기로 물품 라벨 스캔");
  await reader.fill(code(1));
  // Choose the location as soon as the form is mounted, before its next frame.
  await panel.evaluate(root => {
    const observer = new MutationObserver(() => {
      const input = root.querySelector<HTMLInputElement>("#si-quarterly-location");
      if (!input) return;
      observer.disconnect();
      input.focus();
      input.select();
    });
    observer.observe(root, { childList: true, subtree: true });
  });
  await reader.press("Enter");
  const location = panel.locator("#si-quarterly-location");
  await expect(location).toBeVisible();
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await expect(location).toBeFocused();
  await page.keyboard.insertText("합성 새 선반");
  await expect(location).toHaveValue("합성 새 선반");
  await expect(panel.locator("#si-quarterly-count")).toHaveValue("");
  await expect(panel.locator("#si-quarterly-confirm")).toBeDisabled();
  await panel.locator("#si-quarterly-reason").fill("실물 위치 변경");
  await expect(panel.locator("#si-quarterly-confirm")).toBeEnabled();
  expect(fixture.attempts).toEqual([]);
});
