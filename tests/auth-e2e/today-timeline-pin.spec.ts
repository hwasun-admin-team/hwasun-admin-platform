import { expect, test, type Page } from "@playwright/test";
import { openTodaySection } from "./today-menu.fixture";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase } from "./staff-workflow-fixture";

const url = "/?view=common-staff-duties&dutyWindow=today";
const title = "합성 교육원 수업 운영 계획 확인";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const finish = (page: Page) => button(page, title + " 완료");
const confirmEnd = (page: Page) => button(page, "반복 종료 및 완료");

async function setup(page: Page, {fromCalendar = false, recurring = true} = {}) {
  const task = { ...seedCase(false), title, dueOn: seoulToday() };
  const { commands } = await scenario(page, "staff", [task], {
    browserContext: page.context(),
    calendarOverrides: new Map([[task.dutyId, { visibility: "private",
      calendar: recurring ? { importance: "normal", color: null, startOn: task.dueOn, recurring: true, repeat: "daily" } : undefined,
    }]]),
  });
  await page.context().route("**/rest/v1/rpc/portal_staff_workflow_list_v1", route => route.fulfill({ json: { cases: [] } }));
  if (!fromCalendar) {
    await page.goto(url);
    await expect(finish(page)).toBeEnabled();
  }
  return { commands, id: task.dutyId };
}

// The native PiP surface need not be exposed as a Playwright Page. Use its
// same-origin document, without replacing the implementation or the controls.
async function nativePin(page: Page, action?: "finish" | "confirmEnd" | "unpin") {
  return page.evaluate(({ step, name }) => {
    const floating = (window as Window & { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
    if (!floating || floating.closed) return null;
    const doc = floating.document;
    const toggle = doc.querySelector<HTMLButtonElement>(".today-pin");
    const item = Array.from(doc.querySelectorAll("button")).find(b => b.getAttribute("aria-label") === name);
    const save = doc.querySelector<HTMLButtonElement>(".today-save");
    const celebration = doc.querySelector(".today-celebration");
    const view = {
      pinned: toggle?.getAttribute("aria-pressed"),
      hasTask: !!item,
      confirming: save?.textContent === "반복 종료 및 완료",
      celebrated: celebration?.querySelector(".tc-title")?.textContent,
      pointerEvents: celebration && floating.getComputedStyle(celebration).pointerEvents,
      ready: !!item && !item.disabled && !save?.disabled,
      width: floating.innerWidth,
      height: floating.innerHeight,
      overflow: doc.documentElement.scrollWidth - floating.innerWidth,
      styles: doc.styleSheets.length,
      layout: floating.getComputedStyle(doc.querySelector(".today-timeline")!).display,
      buttons: toggle && floating.getComputedStyle(toggle).minHeight,
    };
    if (step === "finish") item?.click();
    if (step === "confirmEnd") save?.click();
    if (step === "unpin") toggle?.click();
    return view;
  }, { step: action, name: title + " 완료" });
}

for (const mock of [false, true]) {
  test("캘린더에서 독립 창 하나를 열어 고정하고 숨긴 뒤에도 한 번만 완료한다 · " + (mock ? "모의 320px" : "브라우저"), async ({ page: calendar, context }, info) => {
    const width = mock ? 320 : 1149;
    await calendar.setViewportSize({ width, height: 720 });
    const { commands, id } = await setup(calendar, { fromCalendar: true });
    const original = calendar.url();
    const trigger = calendar.getByRole("link", { name: "오늘의 업무", exact: true });
    await expect(trigger).toHaveAttribute("title", "오늘의 업무 새 창으로 열기");
    await expect(trigger).toHaveText("오늘의 업무");
    await expect(calendar.getByText("독립 창", { exact: true })).toHaveCount(0);
    const opened = context.waitForEvent("page");
    await trigger.press("Enter");
    const page = await opened;
    await page.setViewportSize({ width, height: 720 });
    await expect(page).toHaveURL(/[?&]dutyWindow=today(?:&|$)/);
    expect(await page.evaluate(() => window.opener === null)).toBe(true);
    await expect(calendar.getByRole("dialog", { name: "오늘의 업무", exact: true })).toHaveCount(0);
    const timeline = page.getByRole("region", { name: "오늘 내 업무 타임라인", exact: true });
    await finish(page).click();
    await expect(confirmEnd(page)).toBeEnabled();
    expect(context.pages()).toHaveLength(2);
    expect(await timeline.evaluate(el => Math.max(el.scrollWidth - el.clientWidth,
      document.documentElement.scrollWidth - innerWidth, el.getBoundingClientRect().right - innerWidth,
      -el.getBoundingClientRect().left))).toBeLessThanOrEqual(1);
    if (mock) await page.evaluate(() => {
      let popup: Window | null = null;
      const api = {
        get window() { return popup?.closed ? null : popup; },
        requestWindow: async () => {
          const child = window.open("about:blank", "_blank", "popup,width=320,height=650")!;
          popup = child;
          const focus = child.focus.bind(child);
          child.focus = () => { child.document.body.dataset.refocused = "true"; focus(); };
          return child;
        },
      };
      Object.defineProperty(window, "documentPictureInPicture", { configurable: true, value: api });
    });
    const supported = await page.evaluate(() => "documentPictureInPicture" in window);
    info.annotations.push({ type: "고정 경로", description: mock ? "모의" : supported ? "Document PiP" : "기본 화면" });
    await button(page, "항상 위에 고정").click();
    if (!supported) {
      await expect(timeline.locator(".today-pin-notice")).toBeVisible();
      await expect(confirmEnd(page)).toBeVisible();
      expect(context.pages()).toHaveLength(2);
      return;
    }
    await expect(timeline).toBeHidden();
    await expect(calendar.getByRole("region", { name: "업무 캘린더" })).toBeVisible();
    await expect(page.locator(".today-pin-placeholder")).toBeVisible();
    await expect.poll(() => nativePin(page)).toMatchObject({ pinned: "true", confirming: true, ready: true });
    const floating = context.pages().find(candidate => candidate !== page && candidate !== calendar);
    if (mock) {
      expect(context.pages()).toHaveLength(3);
      await floating!.setViewportSize({ width: 320, height: 650 });
      await floating!.evaluate(() => { delete document.body.dataset.refocused; });
    }
    await calendar.bringToFront();
    await trigger.click();
    await expect(calendar).toHaveURL(original);
    await expect(button(page, "고정 창 찾기")).toBeVisible();
    await button(page, "고정 창 찾기").click();
    if (mock) await expect(floating!.locator("body")).toHaveAttribute("data-refocused", "true");
    await expect(timeline).toBeHidden();
    expect(context.pages().filter(candidate => candidate !== calendar && candidate !== floating)).toHaveLength(1);
    expect(page.isClosed()).toBe(false);
    // Simulate the visibility events of minimizing the independent window. Native
    // desktop window management itself is outside a browser test's scope.
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      window.dispatchEvent(new Event("blur"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => nativePin(page)).toMatchObject({ pinned: "true", confirming: true, ready: true });
    expect((await nativePin(page))!.overflow).toBeLessThanOrEqual(1);
    expect(commands).toHaveLength(0);
    await nativePin(page, "confirmEnd");
    await expect.poll(() => commands).toEqual([expect.objectContaining({ op: "complete", id })]);
    await expect.poll(() => nativePin(page)).toMatchObject({ pinned: "true", hasTask: false });
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await nativePin(page, "unpin");
    await expect.poll(() => nativePin(page)).toBeNull();
    await expect(timeline).toBeVisible();
    await openTodaySection(page, "완료 내역");
    await expect(timeline.getByRole("list", {name:"완료한 업무"}).getByText(title, { exact: true })).toBeVisible();
    await page.close();
    await expect(trigger).toBeVisible();
    await expect(calendar).toHaveURL(original);
    await expect(calendar.getByRole("dialog", { name: "오늘의 업무", exact: true })).toHaveCount(0);
    expect(commands).toHaveLength(1);
  });
}

test("브라우저 고정 창에서 일반 업무를 한 번 눌러 완료한 후 원래 창으로 복귀한다", async ({ page }, info) => {
  const { commands, id } = await setup(page, { recurring: false });
  const supported = await page.evaluate(() => "documentPictureInPicture" in window);
  await button(page, "항상 위에 고정").click();
  if (!supported) {
    info.annotations.push({ type: "환경", description: "이 브라우저에서는 Document PiP를 지원하지 않아 일반 창을 검증했습니다." });
    await expect(page.locator(".today-pin-notice")).toContainText("이 환경");
    await expect(finish(page)).toBeEnabled();
    return;
  }
  await expect(page.locator(".today-pin-placeholder")).toBeVisible();
  await expect(finish(page)).toHaveCount(0);
  await expect.poll(() => nativePin(page)).toMatchObject({ pinned: "true", hasTask: true, confirming: false, ready: true });
  await expect.poll(async () => (await nativePin(page))?.styles ?? 0).toBeGreaterThan(0);
  const size = await nativePin(page);
  const layout = size && size.width >= 860 && size.height >= 620 ? "grid" : "flex";
  await expect.poll(() => nativePin(page)).toMatchObject({ layout, buttons: "44px" });
  const floating = page.context().pages().find(candidate => candidate !== page);
  if (floating) {
    await floating.setViewportSize({ width: 380, height: 680 });
    await floating.bringToFront();
    await expect(button(floating, "고정 해제")).toBeVisible();
  }
  const before = await nativePin(page);
  expect(before!.overflow).toBeLessThanOrEqual(1);
  expect(commands).toHaveLength(0);
  if (floating) await finish(floating).click();
  else await nativePin(page, "finish");
  await expect.poll(() => commands).toEqual([expect.objectContaining({ op: "complete", id })]);
  await expect.poll(() => nativePin(page)).toMatchObject({ celebrated: title, pointerEvents: "none" });
  await expect.poll(() => nativePin(page)).toMatchObject({ pinned: "true", hasTask: false });
  if (floating) await button(floating, "고정 해제").click();
  else await nativePin(page, "unpin");
  await expect(button(page, "항상 위에 고정")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => nativePin(page)).toBeNull();
  await openTodaySection(page, "완료 내역");
  await expect(page.getByRole("list", {name:"완료한 업무"}).getByText(title, { exact: true })).toBeVisible();
  expect(commands).toHaveLength(1);
});

test("고정을 지원하지 않거나 권한을 거부해도 선택한 업무를 유지하고 일반 창에서 저장한다", async ({ page }) => {
  const { commands, id } = await setup(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await finish(page).click();
  const pin = button(page, "항상 위에 고정");
  await page.evaluate(() => {
    Object.defineProperty(window, "documentPictureInPicture", { configurable: true, value: undefined });
  });
  await pin.click();
  await expect(page.locator(".today-pin-notice")).toContainText("이 환경");
  await expect(pin).toHaveAttribute("aria-pressed", "false");
  await expect(confirmEnd(page)).toBeVisible();
  await button(page, "고정 안내 닫기").click();
  await expect(pin).toBeFocused();
  await page.evaluate(() => {
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true,
      value: { requestWindow: () => Promise.reject(new DOMException("denied", "NotAllowedError")) },
    });
  });
  await pin.click();
  await expect(page.locator(".today-pin-notice")).toContainText("권한");
  await expect(pin).toHaveAttribute("aria-pressed", "false");
  await expect(confirmEnd(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(commands).toHaveLength(0);
  await confirmEnd(page).click();
  await expect(finish(page)).toHaveCount(0);
  expect(commands).toEqual([expect.objectContaining({ op: "complete", id })]);
});

test("고정 창에서도 설정을 바로 저장하고 목록으로 돌아와 고정을 풀어도 완료 선택을 유지한다", async ({ page }, testInfo) => {
  const { commands } = await setup(page);
  await page.setViewportSize({ width: 390, height: 710 });
  // Use a loaded same-origin test document so Chromium can resolve the bundled font
  // in the simulated 320px window, even when the opener has network interception.
  await page.context().route("**/today-test-panel.html", route => route.fulfill({
    contentType: "text/html", body: "<!doctype html><html><body></body></html>",
  }));
  await page.evaluate(() => {
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true,
      value: { requestWindow: async () => {
        const popup = window.open("/today-test-panel.html", "_blank", "popup,width=320,height=660");
        await new Promise<void>(ready => window.addEventListener("test-popup-ready", () => ready(), { once:true }));
        return popup;
      } },
    });
  });
  const settings = button(page, "오늘의 업무 설정");
  await expect(page.locator(".tt-settings + .today-pin")).toHaveCount(1);
  await expect(settings.locator("svg circle")).toHaveCount(1);
  await expect(settings).toHaveAccessibleDescription(/협조함.*기한 지난 업무.*공유 업무.*업무 도우미/);
  await finish(page).click();
  await settings.click();
  await expect(page.getByText("사용 중 4/5")).toBeVisible();
  await page.getByRole("switch", {name: "업무 검색"}).press("Space");
  await expect(page.getByText("사용 중 5/5")).toBeVisible();
  await expect(settings).toHaveAccessibleDescription(/업무 검색/);
  const opened = page.waitForEvent("popup");
  await button(page, "항상 위에 고정").click();
  const child = await opened;
  await child.setViewportSize({ width: 320, height: 660 });
  await child.waitForURL("**/today-test-panel.html");
  await page.evaluate(() => window.dispatchEvent(new Event("test-popup-ready")));
  await expect(button(child, "고정 해제")).toHaveAttribute("aria-pressed", "true");
  await expect(child.getByRole("switch", { name: "업무 검색" })).toBeChecked();
  const inbox = child.getByRole("switch", { name: "협조함" });
  await inbox.press("Space");
  await expect(inbox).toBeFocused();
  await expect(child.getByText("사용 중 4/5")).toBeVisible();
  await expect(child.locator(".tt-panel").getByRole("button", { name: /^(적용|취소)$/ })).toHaveCount(0);
  await expect(button(child, "오늘의 업무 설정")).not.toHaveAccessibleDescription(/협조함/);
  await expect(child.locator(".tt-settings svg")).toHaveCSS("width", "22px");
  await expect(child.locator(".tt-feature-main .tt-switch").first()).toHaveCSS("height", "44px");
  expect(await child.locator(".tt-options").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await child.screenshot({ path: testInfo.outputPath("today-pinned-settings-320.png") });
  await button(child, "뒤로가기").click();
  await expect(button(child, "오늘의 업무 설정")).toBeFocused();
  await expect(button(child, "고정 해제")).toHaveAttribute("aria-pressed", "true");
  await expect(button(child, "업무 검색")).toBeVisible();
  await expect(button(child, "협조 요청 보기")).toHaveCount(0);
  await expect(confirmEnd(child)).toBeVisible();
  await button(child, "고정 해제").click();
  await expect(settings).toHaveAccessibleDescription(/업무 검색/);
  await expect(settings).not.toHaveAccessibleDescription(/협조함/);
  await expect(confirmEnd(page)).toBeVisible();
  await expect(button(page, "업무 검색")).toBeVisible();
  await expect(button(page, "협조 요청 보기")).toHaveCount(0);
  await settings.click();
  await expect(page.getByText("사용 중 4/5")).toBeVisible();
  await expect(page.getByRole("switch", { name: "협조함" })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
  await expect(confirmEnd(page)).toBeVisible();
  expect(commands).toHaveLength(0);
});

test("모의 창에서 브라우저 닫기와 고정 해제는 선택을 보존하고 원래 창 이탈 시 함께 닫힌다", async ({ page }) => {
  const { commands } = await setup(page);
  // Simulate an embedded browser which immediately dismisses the new window.
  await page.clock.setFixedTime(new Date());
  await page.evaluate(() => {
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true,
      value: { requestWindow: async () => window.open("about:blank", "_blank", "popup,width=380,height=650") },
    });
  });
  async function move() {
    const opened = page.waitForEvent("popup");
    await button(page, "항상 위에 고정").click();
    const child = await opened;
    await expect(button(child, "고정 해제")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".today-pin-placeholder")).toBeVisible();
    await expect(finish(page)).toHaveCount(0);
    return child;
  }
  await finish(page).click();
  const first = await move();
  await expect(confirmEnd(first)).toBeVisible();
  await first.evaluate(() => window.close());
  await expect(confirmEnd(page)).toBeVisible();
  await expect(button(page, "오늘의 업무 주소 복사")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async () => { throw new Error("clipboard unavailable"); },
    } });
  });
  await button(page, "오늘의 업무 주소 복사").click();
  await expect(page.getByRole("textbox", { name: "오늘의 업무 주소" })).toHaveValue(new URL(url, page.url()).href);
  await button(page, "고정 안내 닫기").click();
  const second = await move();
  await expect(confirmEnd(second)).toBeVisible();
  await button(second,"취소").click();
  await page.bringToFront();
  await button(page, "고정 해제하고 이 창에서 보기").click();
  await expect.poll(() => second.isClosed()).toBe(true);
  await expect(confirmEnd(page)).toHaveCount(0);
  await expect(finish(page)).toBeVisible();
  const third = await move();
  await page.goto("about:blank");
  await expect.poll(() => third.isClosed()).toBe(true);
  expect(commands).toHaveLength(0);
});
