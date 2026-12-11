import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { scenario, seedCase } from "./staff-workflow-fixture";

for (const width of [320, 360, 390]) {
  test(`mobile month fits three named ribbons, overflow and a separate DOT at ${width}px`, async ({ page }) => {
    await page.setViewportSize({width, height: 820});
    const first = seoulToday().slice(0, 7) + "-01";
    const weekStart = dutyDateAdd(first, (7 - new Date(first).getUTCDay()) % 7 + 7);
    const from = dutyDateAdd(weekStart, 1);
    const overlap = dutyDateAdd(weekStart, 3);
    const through = dutyDateAdd(weekStart, 5);
    const single = dutyDateAdd(weekStart, 8);
    const titles = ["교구 주문 검토", "상담 일정 확인", "프로그램 자료 준비", "활동 결과 정리", "요청서 확인", "단독 자료 점검"];
    const overrides = new Map<string, Partial<SharedDuty>>();
    const cases = titles.map((title, index) => {
      const id = "98000000-0000-4000-8000-00000000000" + index;
      const band = index < 4;
      const dueOn = band ? through : index === 4 ? overlap : single;
      overrides.set(id, { visibility: band ? "team" : "private",
        calendar: { startOn: band ? from : null, recurring: false, importance: band ? "normal" : "low", color: "#703998" } });
      return { ...seedCase(false), id, dutyId: id, title, dueOn };
    });
    await scenario(page, "staff", cases, { calendarOverrides: overrides });
    const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
    const week = calendar.locator(`[data-week-start="${weekStart}"]`);
    const cards = week.locator(".shared-duty-calendar-segment");
    await expect(cards).toHaveCount(3);
    const dateButton = week.locator(`[data-shared-calendar-date="${overlap}"]`);
    const dateBox = (await dateButton.boundingBox())!;
    expect(dateBox.height).toBeGreaterThanOrEqual(44);
    let previousBottom = dateBox.y + dateBox.height;
    for (const card of await cards.all()) {
      const name = card.locator(".shared-duty-calendar-preview-title");
      await expect(name).toBeVisible();
      expect(titles.slice(0, 4)).toContain(await name.innerText());
      expect(await name.evaluate(element => element.clientWidth >= element.scrollWidth)).toBe(true);
      const box = (await card.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(24);
      expect(box.y).toBeGreaterThanOrEqual(previousBottom - 1);
      previousBottom = box.y + box.height;
      await expect(card).toHaveAttribute("data-calendar-band-scope", "education");
      await expect(card).toHaveCSS("border-inline-start-color", "rgb(140, 112, 0)");
    }
    const more = week.locator(`[data-overflow-date="${overlap}"]`);
    await expect(more).toHaveText("+2");
    const moreBox = (await more.boundingBox())!;
    expect(moreBox.y).toBeGreaterThanOrEqual(previousBottom - 1);
    const empty = calendar.locator(".shared-duty-calendar-week").filter({ hasNot: page.locator(".shared-duty-calendar-tracks") }).first();
    expect((await empty.boundingBox())!.height).toBeLessThan(62);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (width === 320) {
      // Both account actions must stay within the narrow header with larger text spacing.
      const largerText = await page.addStyleTag({ content: ".admin-topbar :is(.account-nav a, [data-portal-logout]) { letter-spacing: .09em; }" });
      const account = page.getByRole("navigation", { name: "계정 메뉴" }).getByRole("link", { name: "내 계정", exact: true });
      const logout = page.getByRole("button", { name: "로그아웃", exact: true });
      for (const action of [account, logout]) {
        await expect(action).toBeVisible();
        const box = (await action.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(await action.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      }
      await largerText.evaluate(style => style.parentNode?.removeChild(style));
    }
    await more.click();
    const expanded = page.locator(".shared-calendar-overflow");
    await expect(expanded.locator("li")).toHaveCount(5);
    await expect(expanded.locator("[data-overflow-hidden]")).toHaveCount(2);
    await expanded.getByRole("button", {name: "업무 상세 보기 · 요청서 확인", exact: true}).click();
    const dialog = page.getByRole("dialog", {name: "요청서 확인", exact: true});
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", {name:"닫기", exact: true}).click();
    await calendar.locator(`[data-calendar-dot-row="${single}"]`).getByRole("button", {name:/단독 자료 점검/}).click();
    await expect(page.getByRole("dialog", {name: "단독 자료 점검", exact: true})).toBeVisible();
  });
}
