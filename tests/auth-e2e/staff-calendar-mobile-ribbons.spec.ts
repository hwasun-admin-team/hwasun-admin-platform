import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { scenario, seedCase } from "./staff-workflow-fixture";

for (const width of [320, 360, 390]) {
  test(`mobile month fits the visible ribbons, date-header overflow and a separate DOT at ${width}px`, async ({ page }) => {
    await page.setViewportSize({width, height: 820});
    const first = seoulToday().slice(0, 7) + "-01";
    const weekStart = dutyDateAdd(first, (7 - new Date(first).getUTCDay()) % 7 + 7);
    const from = dutyDateAdd(weekStart, 1);
    const overlap = dutyDateAdd(weekStart, 3);
    const through = dutyDateAdd(weekStart, 5);
    const single = dutyDateAdd(weekStart, 8);
    const bandTitles = ["교구 주문 검토", "상담 일정 확인", "프로그램 자료 준비", "활동 결과 정리", "교육실 확인", "출석부 준비", "교안 점검", "회의실 확인"];
    const titles = [...bandTitles, "요청서 확인", "단독 자료 점검"];
    const overrides = new Map<string, Partial<SharedDuty>>();
    const cases = titles.map((title, index) => {
      const id = "98000000-0000-4000-8000-00000000000" + index;
      const band = index < bandTitles.length;
      const dueOn = band ? through : index === bandTitles.length ? overlap : single;
      overrides.set(id, { visibility: band ? "team" : "private",
        calendar: { startOn: band ? from : null, recurring: false, importance: band ? "normal" : "low", color: "#703998" } });
      return { ...seedCase(false), id, dutyId: id, title, dueOn };
    });
    // Two cooperation symbols and three ordinary dots share this date with eight ribbons.
    const crowded = dutyDateAdd(weekStart, 4);
    for (let i = 0; i < 3; i++) {
      const id = "98000000-0000-4000-8000-00000000010" + i;
      overrides.set(id, { visibility: "private",
        calendar: { startOn: null, recurring: false, importance: "low", color: "#097254" } });
      cases.push({ ...seedCase(false), id, dutyId: id, title: "일반 점검 " + i, dueOn: crowded });
    }
    const plans = [0, 1].map(i => {
      const id = "98000000-0000-4000-8000-00000000020" + i;
      return { id, caseId: id, dutyId: id, caseTitle: "교육 자료", stepKey: "check", stepTitle: "준비",
        dotKey: "check-" + i, dotTitle: "자료 준비 협조 " + i, occurrenceOn: null, startOn: crowded, dueOn: crowded,
        done: false, revision: 1, canManage: false, canWork: true, requesterId: ids.operator,
        requesterName: "합성 요청자", assigneeId: ids.staff, assigneeName: "합성 협조자", color: "#b352ac",
        metadata: { leadTeam: "행정팀", expenditure: true, budgetSource: "지자체", paymentMethod: "카드" },
        note: "합성 요청", response: "", files: [], sharedFiles: [] };
    });
    await scenario(page, "staff", cases, { calendarOverrides: overrides,
      institutionRpc: route => route.fulfill({ json: { projectId: ids.project, actorId: ids.staff, canManage: false,
        events: [{ id: "service", title: "합성 담당자 · 반차", source: "service", kind: "leave", start: crowded, end: crowded, revision: 1 }] } }),
      dotPlanRpc: route => route.fulfill({ json: { rows: plans } }) });
    const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
    const week = calendar.locator(`[data-week-start="${weekStart}"]`);
    // The mobile stack must preserve the board width and the seven date columns.
    const board = calendar.locator(".shared-duty-calendar-board");
    await expect(board).toHaveAttribute("data-calendar-width", /compact/);
    const box = (await board.boundingBox())!;
    expect(box.width).toBeGreaterThan(width * 0.8);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    const cells = await week.locator("[data-calendar-cell]").evaluateAll(items =>
      items.map(item => { const { left, right } = item.getBoundingClientRect(); return { left, right }; }));
    expect(cells).toHaveLength(7);
    expect(cells[0].left).toBeGreaterThanOrEqual(box.x - 1);
    for (let i = 1; i < cells.length; i++) expect(cells[i].left).toBeGreaterThanOrEqual(cells[i - 1].right - 1);
    expect(cells[6].right).toBeLessThanOrEqual(box.x + box.width + 1);
    const cards = week.locator(".shared-duty-calendar-segment");
    await expect(cards).toHaveCount(7);
    const dateButton = week.locator(`[data-shared-calendar-date="${overlap}"]`);
    const dateBox = (await dateButton.boundingBox())!;
    expect(dateBox.height).toBeGreaterThanOrEqual(20);
    let previousBottom = dateBox.y + dateBox.height;
    for (const card of await cards.all()) {
      const name = card.locator(".shared-duty-calendar-preview-title");
      await expect(name).toBeVisible();
      expect(bandTitles).toContain(await name.innerText());
      expect(await name.evaluate(element => element.clientWidth >= element.scrollWidth)).toBe(true);
      const box = (await card.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(24);
      expect(box.y).toBeGreaterThanOrEqual(previousBottom - 1);
      previousBottom = box.y + box.height;
      await expect(card).toHaveAttribute("data-calendar-band-scope", "education");
      await expect(card).toHaveCSS("background-color", "rgb(255, 248, 170)");
    }
    const more = week.locator(`[data-calendar-cell="${overlap}"] .shared-duty-calendar-date-head [data-overflow-date="${overlap}"]`);
    await expect(more).toHaveText("+1");
    const moreBox = (await more.boundingBox())!;
    const firstCardBox = (await cards.first().boundingBox())!;
    expect(moreBox.y + moreBox.height).toBeLessThanOrEqual(firstCardBox.y + 1);
    const cell = week.locator(`[data-calendar-cell="${crowded}"]`);
    await expect(cell.locator("[data-calendar-header-dot] .shared-calendar-dot-bulb")).toHaveCount(2);
    await expect(cell.locator("[data-calendar-header-dot] .shared-duty-calendar-dot")).toHaveCount(2);
    const combined = cell.locator("[data-calendar-overflow]");
    await expect(combined).toHaveText("+2");
    expect(await cell.locator("[data-shared-calendar-date]").evaluate(button =>
      button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    for (const date of [crowded, overlap, single]) {
      const head = calendar.locator(`[data-calendar-cell="${date}"] .shared-duty-calendar-date-head`);
      const number = (await head.locator(".shared-duty-calendar-day-number").boundingBox())!;
      const area = (await head.boundingBox())!;
      const marks = head.locator("[data-calendar-header-dot] > :first-child");
      await expect(marks).toHaveCount(date === crowded ? 4 : 1);
      for (const mark of await marks.all()) {
        const rect = (await mark.boundingBox())!;
        expect(rect.x).toBeGreaterThanOrEqual(number.x + number.width - 1);
        expect(rect.x + rect.width).toBeLessThanOrEqual(area.x + area.width + 1);
        expect(rect.y + rect.height / 2).toBeGreaterThanOrEqual(number.y);
        expect(rect.y + rect.height / 2).toBeLessThanOrEqual(number.y + number.height);
        if (date !== single) expect(rect.y + rect.height).toBeLessThanOrEqual(firstCardBox.y);
      }
    }
    const event = cell.locator(".institution-calendar-day-events");
    await expect(event).toBeVisible();
    const eventBox = (await event.boundingBox())!;
    const combinedBox = (await combined.boundingBox())!;
    expect(combinedBox.y + combinedBox.height).toBeLessThanOrEqual(eventBox.y);
    expect(eventBox.y + eventBox.height).toBeLessThanOrEqual(firstCardBox.y + 3);
    if (width === 390) {
      // A week with leave markers uses a different minimum date size on wider screens.
      await page.setViewportSize({ width: 481, height: 820 });
      await expect(board).toHaveAttribute("data-calendar-width", /medium/);
      const digits = (await cell.locator(".shared-duty-calendar-day-number").boundingBox())!;
      for (const mark of await cell.locator("[data-calendar-header-dot]").all()) {
        const rect = (await mark.boundingBox())!;
        expect(rect.y + rect.height / 2).toBeLessThanOrEqual(digits.y + digits.height);
      }
      await page.setViewportSize({ width, height: 820 });
      await expect(board).toHaveAttribute("data-calendar-width", /compact/);
    }
    await combined.click();
    await expect(page.locator(".shared-calendar-overflow li")).toHaveCount(13);
    await expect(page.locator(".shared-calendar-overflow [data-overflow-hidden]")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(combined).toBeFocused();
    const empty = calendar.locator(".shared-duty-calendar-week").filter({ hasNot: page.locator(".shared-duty-calendar-tracks") }).first();
    await expect(empty).toBeVisible();
    await expect(empty.locator(".shared-duty-calendar-cell")).toHaveCount(7);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (width === 320) {
      // Wider text metrics must wrap the account link inside the header's available space.
      const largerText = await page.addStyleTag({ content: ".admin-topbar .account-nav a { letter-spacing: .09em; }" });
      const account = page.getByRole("navigation", { name: "계정 메뉴" }).getByRole("link", { name: "내 계정", exact: true });
      const accountBox = (await account.boundingBox())!;
      expect(accountBox.x + accountBox.width).toBeLessThanOrEqual(width);
      expect(await account.evaluate(link => link.scrollWidth <= link.clientWidth + 1)).toBe(true);
      await largerText.evaluate(style => style.parentNode?.removeChild(style));
    }
    await more.click();
    const expanded = page.locator(".shared-calendar-overflow");
    await expect(expanded.locator("li")).toHaveCount(9);
    await expect(expanded.locator("[data-overflow-hidden]")).toHaveCount(1);
    await expanded.getByRole("button", {name: "업무 상세 보기 · 요청서 확인", exact: true}).click();
    const dialog = page.getByRole("dialog", {name: "요청서 확인", exact: true});
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", {name:"닫기", exact: true}).click();
    const standalone = calendar.locator(`[data-calendar-cell="${single}"] .shared-duty-calendar-date-head`).getByRole("button", {name:/단독 자료 점검/});
    await expect(standalone).toHaveAccessibleName("업무 상세 보기 · 단독 자료 점검");
    await standalone.click();
    await expect(page.getByRole("dialog", {name: "단독 자료 점검", exact: true})).toBeVisible();
  });
}

for (const width of [320, 360, 390]) {
  test(`folding the progress diagram keeps the same ribbon and body scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    const today = seoulToday();
    const first = seedCase(false);
    const second = { ...seedCase(false), id: "98000000-0000-4000-8000-000000000083", title: "다른 점검" };
    second.dutyId = second.id;
    const cases = [first, second].map(task => ({ ...task, dueOn: today,
      steps: Array.from({ length: 8 }, (_, i) => ({ ...task.steps[0], key: "step-" + i, title: "준비 점검 " + i })) }));
    const calendarOverrides = new Map<string, Partial<SharedDuty>>();
    for (const task of cases) calendarOverrides.set(task.id, { visibility: "team",
      calendar: { startOn: today, importance: "normal", recurring: false, color: null } });
    const { commands } = await scenario(page, "staff", cases, { calendarOverrides });
    const openBand = async (title: string) => {
      await page.locator(".shared-duty-calendar-segment .shared-duty-calendar-preview").filter({ hasText: title }).first().click();
      const drawer = page.getByRole("dialog", { name: title, exact: true });
      await expect(drawer.getByRole("region", { name: "업무 진행 요약" })).toContainText("준비 점검 0");
      return drawer;
    };
    const drawer = await openBand(first.title);
    const body = drawer.locator(".shared-duty-calendar-drawer-body");
    const dock = drawer.locator(".shared-duty-companion-dock");
    const summary = drawer.getByRole("region", { name: "업무 진행 요약" });
    const fold = drawer.getByRole("button", { name: "업무 요약 접기", exact: true });
    const expand = drawer.getByRole("button", { name: "업무 요약 펼치기", exact: true });
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await expect(fold).toHaveText("");
    await expect(drawer.getByRole("heading", { name: "진행 요약도" })).toBeVisible();
    await expect(drawer.locator("[data-calendar-share-mark=drawer]")).toHaveText("팀 공유");
    await body.evaluate(el => { el.scrollTop = 80; });
    const position = () => body.evaluate(el => el.scrollTop);
    expect(await position()).toBe(80);
    const before = await body.evaluate(el => el.clientHeight);
    await dock.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(fold).toBeInViewport();
    expect((await fold.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await fold.click();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(expand).toHaveText("");
    await expect(drawer.getByRole("heading", { name: "진행 요약도" })).toBeVisible();
    await expect(summary).toBeHidden();
    expect(await dock.evaluate(el => el.clientHeight)).toBeLessThanOrEqual(52);
    expect((await expand.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await body.evaluate(el => el.clientHeight)).toBeGreaterThan(before);
    expect(await position()).toBe(80);
    await body.evaluate(el => { el.scrollBy(0, 100); });
    expect(await position()).toBe(180);
    await expand.press("Enter");
    await expect(fold).toBeFocused();
    await expect(summary).toBeVisible();
    expect(await position()).toBe(180);
    await expect(drawer.locator("[data-calendar-share-mark=drawer]")).toHaveText("팀 공유");
    await fold.click();
    await page.setViewportSize({ width: 1109, height: 900 });
    await expect(summary).toBeVisible();
    await expect(expand).toHaveCount(0);
    await page.setViewportSize({ width, height: 720 });
    await drawer.getByRole("button", { name: "닫기", exact: true }).click();
    const other = await openBand(second.title);
    await expect(other.getByRole("button", { name: "업무 요약 접기" })).toHaveAttribute("aria-expanded", "true");
    expect(commands).toEqual([]);
  });
}
