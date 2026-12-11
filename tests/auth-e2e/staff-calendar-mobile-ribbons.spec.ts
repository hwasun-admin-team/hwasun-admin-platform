import { expect, test } from "@playwright/test";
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
    await scenario(page, "staff", cases, { calendarOverrides: overrides });
    const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
    const week = calendar.locator(`[data-week-start="${weekStart}"]`);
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
    const empty = calendar.locator(".shared-duty-calendar-week").filter({ hasNot: page.locator(".shared-duty-calendar-tracks") }).first();
    await expect(empty).toBeVisible();
    await expect(empty.locator(".shared-duty-calendar-cell")).toHaveCount(7);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (width === 320) {
      // Wider text metrics must wrap the account link inside the header's available space.
      const largerText = await page.addStyleTag({ content: ".admin-topbar .account-nav a { letter-spacing: .09em; }" });
      const account = page.getByRole("navigation", { name: "계정 메뉴" }).getByRole("link", { name: "내 계정 · 프로젝트" });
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
