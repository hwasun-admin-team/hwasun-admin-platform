import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { scenario, seedCase, staffName } from "./staff-workflow-fixture";

test("the six-week month prints its calendar, team briefing and institution footer on one A4 sheet", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-05-11T03:00:00Z"));
  await page.setViewportSize({ width: 1109, height: 901 });
  const task = { ...seedCase(false), title: "월간 인쇄 검증 업무", dueOn: "2026-05-12" };
  await scenario(page, "operator", [task], { calendarOverrides: new Map([[task.dutyId, {
    assignedByName: staffName,
    calendar: { startOn: "2026-05-10", recurring: false, importance: "normal", color: null },
  }]]) });

  await page.getByRole("group", { name: "업무 범위", exact: true })
    .getByRole("button", { name: "공유 업무", exact: true }).click();
  const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
  await calendar.getByRole("button", { name: "월간", exact: true }).click();
  const grid = calendar.locator('.shared-duty-calendar-grid[data-mode="month"]');
  await expect(grid.locator(".shared-duty-calendar-cell")).toHaveCount(42);
  await expect(grid.getByRole("button", { name: "업무 상세 보기 · " + task.title, exact: true })).toBeVisible();
  const briefing = calendar.locator(".shared-calendar-print-briefing");
  const brand = calendar.locator(".shared-calendar-print-brand");
  await expect(briefing).toBeHidden();
  await expect(brand).toBeHidden();
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.printRequested = "true";
      window.dispatchEvent(new Event("beforeprint"));
    };
  });
  await calendar.getByRole("button", { name: "인쇄", exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-print-requested", "true");

  await page.emulateMedia({ media: "print" });
  await expect(grid).toBeVisible();
  await expect(briefing.getByRole("heading", { name: "월간 업무 브리핑", exact: true })).toBeVisible();
  await expect(briefing).toContainText(task.title);
  await expect(brand.getByRole("img", { name: "화순장애인평생교육원" })).toBeVisible();
  await expect(brand).toContainText("2026-05-11");
  await expect(calendar.getByRole("button", { name: "인쇄", exact: true })).toBeHidden();

  const printed = await PDFDocument.load(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
  expect(printed.getPageCount()).toBe(1);
  const { width, height } = printed.getPage(0).getSize();
  expect(Math.abs(width - 595.28)).toBeLessThan(2);
  expect(Math.abs(height - 841.89)).toBeLessThan(2);
});
