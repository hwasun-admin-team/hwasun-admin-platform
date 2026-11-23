import { expect, test, type Page } from "@playwright/test";
import QRCode from "qrcode";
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
  await expect(panel.locator(".si-quarterly-progress")).toContainText("2 / 3종");
  expect(fixture.attempts).toMatchObject([0, 1].map(n => ({ auditScope: "annual", method: "scan", code: code(n), presenceOnly: true })));
  expect(reviewStock(state, reviewItems[0])).toBe(5);
  expect(reviewStock(state, reviewItems[1])).toBe(8);
  await expect(panel.locator('[data-quarterly-item="' + reviewItems[0] + '"] .si-quarterly-state')).toContainText("실물 확인 · 수량 미실사");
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
  await second.locator("summary").click();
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
