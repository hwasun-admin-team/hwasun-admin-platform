import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { earlierId, scenario, seedCase } from "./staff-workflow-fixture";

// Install before the pointer moves. Checking only after click misses :active and the first spring frames.
function trackMain(fan: Element) {
  const sample = () => Array.from(fan.querySelectorAll(".quick-fan-main button"), button => {
    const { x, y, width, height } = button.getBoundingClientRect();
    const label = button.querySelector(".quick-fan-content")!;
    const text = document.createRange();
    text.selectNodeContents(label);
    return { x, y, width, height, font: getComputedStyle(label).fontSize,
      content: label.getBoundingClientRect().toJSON(), text: text.getBoundingClientRect().toJSON() };
  });
  const frames = [sample()];
  const record = () => { frames.push(sample()); };
  let frame = requestAnimationFrame(function tick() {
    record();
    frame = requestAnimationFrame(tick);
  });
  fan.addEventListener("pointerdown", record, true);
  fan.addEventListener("pointerup", record, true);
  return async () => {
    do {
      await new Promise(requestAnimationFrame);
    } while (fan.getAnimations({ subtree: true }).some(a => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity));
    cancelAnimationFrame(frame);
    fan.removeEventListener("pointerdown", record, true);
    fan.removeEventListener("pointerup", record, true);
    return frames;
  };
}

// Each tier shares its leading button, icon and text edges even if the date wraps.
function columnGeometry(column: Element) {
  return Array.from(column.querySelectorAll("button"), button => {
    const box = button.getBoundingClientRect();
    const icon = button.querySelector("svg")!.getBoundingClientRect();
    const label = button.querySelector(".quick-fan-label")!.getBoundingClientRect();
    return { action:button.dataset.action, x:box.x, y:box.y, height:box.height,
      icon:icon.x, label:label.x, right:box.right, textEnd:label.right };
  });
}

// A transparent container can still intercept clicks on the calendar underneath.
function gapsPassThrough(fan: Element) {
  const boxes = Array.from(fan.querySelectorAll("button"), b => b.getBoundingClientRect());
  const right = Math.max(...boxes.map(b => b.right)), bottom = Math.max(...boxes.map(b => b.bottom));
  let tested = 0;
  for (let x = Math.min(...boxes.map(b => b.left)) + 3; x < right; x += 8) {
    for (let y = Math.min(...boxes.map(b => b.top)) + 3; y < bottom; y += 8) {
      if (boxes.some(b => x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2)) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || fan.contains(hit)) return false;
      tested++;
    }
  }
  return tested > 0;
}

for (const width of [1149, 320]) test(`자주 쓰는 띠 업무의 2단 메뉴를 열고 닫아도 1단과 목록 위치가 유지된다 · ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 320 ? 640 : 909 });
  const today = seoulToday();
  const band = { ...seedCase(false), title: "교육 프로그램 교재비 집행 내역 및 월별 정산 증빙 자료 검토", dueOn: today };
  const dot = { ...seedCase(false), id: earlierId, dutyId: earlierId, title: "출결 확인", dueOn: today };
  const mine = { assignedByMe: true, assignedAt: today + "T08:00:00+09:00" };
  const { commands, cases } = await scenario(page, "staff", [band, dot], {
    calendarOverrides: new Map<string, Partial<SharedDuty>>([
      [band.dutyId, { ...mine, calendar: { ...defaultSharedDutyCalendar, importance: "high" } }],
      [dot.dutyId, { ...mine, calendar: { ...defaultSharedDutyCalendar, importance: "low" } }],
    ]),
  });
  const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  if (width === 320) await rail.getByRole("button", { name: "자주 쓰는 업무", exact: true }).click();
  const item = rail.locator('.shared-calendar-quick-item[data-shape="bar"]').filter({ hasText: band.title });
  const point = rail.locator('.shared-calendar-quick-item[data-shape="dot"]').filter({ hasText: dot.title });
  const row = rail.locator(".shared-calendar-quick-row").filter({ hasText: band.title });
  const fan = page.locator(".quick-fan");
  const track = async () => {
    const handle = await fan.evaluateHandle(trackMain);
    return async () => {
      const frames = await handle.evaluate(stop => stop());
      await handle.dispose();
      return frames;
    };
  };
  const main = fan.locator(".quick-fan-main");
  const extra = fan.locator(".quick-fan-extra");
  const outerAction = extra.locator("button").first();
  const more = fan.getByRole("button", { name: "더보기", exact: true });
  const inline = rail.locator(".shared-calendar-quick-tools:visible");
  const toggle = rail.getByRole("switch", { name: "띠 업무 부채꼴 메뉴" });
  await expect(item).toBeEnabled();
  await expect(point).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await item.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const rows = () => rail.locator(".shared-calendar-quick-row").evaluateAll(nodes => nodes.map(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  }));
  const originalRows = await rows();
  const anchor = (await row.boundingBox())!;
  await item.click();
  await expect(more).toBeVisible();
  await expect(outerAction).toBeHidden();
  await expect(fan.locator(".quick-fan-card, .quick-fan-heading, .quick-fan-footer, [role=dialog]")).toHaveCount(0);
  await expect(fan).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const opened = await track();
  const first = (await opened()).at(-1)!;
  expect(first).toHaveLength(3);
  expect((await main.evaluate(columnGeometry)).map(b=>b.action)).toEqual(["copy", "detail", "more"]);
  for (const button of first) {
    expect(parseFloat(button.font)).toBeGreaterThanOrEqual(14);
    if (width === 1149) expect(button.x).toBeGreaterThanOrEqual(anchor.x + anchor.width);
  }
  for (const button of await fan.locator(".quick-fan-main button").all()) await expect(button).toBeInViewport({ ratio: 1 });
  expect(await rows()).toEqual(originalRows);
  const expanding = await track();
  await more.click();
  await expect(outerAction).toBeVisible();
  for (const frame of await expanding()) expect(frame).toEqual(first);
  expect(await fan.evaluate(gapsPassThrough)).toBe(true);
  expect(await fan.evaluate(el => !el.matches(":popover-open") ||
    getComputedStyle(el, "::backdrop").backgroundColor === "rgba(0, 0, 0, 0)")).toBe(true);
  expect(await rows()).toEqual(originalRows);
  await expect(outerAction).toBeFocused();
  for (const tier of [main, extra]) {
    const column = await tier.evaluate(columnGeometry);
    for (const [index, button] of column.entries()) {
      expect(button.x).toBeCloseTo(column[0].x);
      expect(button.icon).toBeCloseTo(column[0].icon);
      expect(button.label).toBeCloseTo(column[0].label);
      expect(button.textEnd).toBeLessThanOrEqual(button.right);
      expect(button.height).toBeGreaterThanOrEqual(44);
      if (index) expect(button.y).toBeGreaterThan(column[index-1].y + column[index-1].height);
    }
  }
  const choices = await extra.getByRole("button").all();
  expect(choices.length).toBeGreaterThan(0);
  for (const button of choices) {
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThan(first[2].x + first[2].width);
    expect(await button.locator(".quick-fan-content").evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
    expect(first.some(b => b.x < box.x + box.width && box.x < b.x + b.width &&
      b.y < box.y + box.height && box.y < b.y + b.height)).toBe(false);
  }
  const collapsing = await track();
  await page.keyboard.press("Escape");
  await expect(outerAction).toBeHidden();
  await expect(more).toBeFocused();
  for (const frame of await collapsing()) expect(frame).toEqual(first);
  await page.keyboard.press("Escape");
  await expect(fan).toHaveCount(0);
  await expect(item).toBeFocused();
  expect(await rows()).toEqual(originalRows);

  await item.press("Enter");
  await expect(more).toBeVisible();
  await expect(toggle).toHaveCount(0);
  await row.locator(".shared-calendar-quick-tools-toggle").click();
  await expect(fan).toHaveCount(0);
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(fan).toHaveCount(0);
  await expect(inline).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeFocused();
  await expect(inline.getByRole("button", { name: /일에 복사$/ })).toBeVisible();
  await toggle.click();
  await expect(more).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(main.locator('[data-action="detail"]')).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(more).toBeFocused();
  if (width === 320) {
    await more.press("Enter");
    await expect(outerAction).toBeVisible();
    await page.goBack();
    await expect(outerAction).toBeHidden();
    await expect(more).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await point.click();
  await expect(inline).toBeVisible();
  await expect(fan).toHaveCount(0);
  await expect(toggle).toHaveCount(0);
  expect(commands).toEqual([]);

  // Both keyboard cancellation and explicit registration start from the same
  // item. Only the latter is allowed to write a new copy in this fixture.
  const copyId = "98000000-0000-4000-8000-000000000923";
  const copied: string[] = [];
  await page.route("**/rpc/portal_staff_calendar_copy_v1", route => {
    const {p_source_id, p_command} = route.request().postDataJSON();
    copied.push(p_source_id);
    cases.set(copyId, { ...band, id: copyId, dutyId: copyId, title: p_command.task.title });
    return route.fulfill({ json: { id:copyId, revision:1 } });
  });
  const review = page.getByRole("dialog", { name:"업무 등록 확인", exact:true });
  const register = review.getByRole("button", { name:"등록", exact:true });
  const openReview = async () => {
    await item.press("Enter");
    await main.locator('[data-action="copy"]').press("Enter");
    await expect(review).toBeVisible();
    await expect(register).toBeEnabled();
  };
  await page.keyboard.press("Escape");
  await openReview();
  await review.getByRole("button", { name:"취소", exact:true }).press("Enter");
  await expect(review).toBeHidden();
  await expect(item).toBeFocused();
  expect(copied).toEqual([]);
  await openReview();
  await register.click();
  await expect(review).toBeHidden();
  await expect.poll(()=>copied.slice()).toEqual([band.dutyId]);
  expect(cases.get(band.dutyId)?.title).toBe(band.title);
  expect(commands).toEqual([]);
});
