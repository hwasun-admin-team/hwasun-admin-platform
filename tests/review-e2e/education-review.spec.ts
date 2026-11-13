import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.route("https://*.supabase.co/**", (r) => r.abort());
});
test("attendance has one A4 page with symbols, legible metadata, and preserved local marks", async ({
  page,
}, info) => {
  await page.goto("/?view=education-attendance", { waitUntil: "networkidle" });
  const mark = page.locator("[data-ap-mark]").first();
  await mark.selectOption("absent");
  await expect(mark.locator("..").locator(".ap-print-mark")).toHaveText("/");
  await page.getByLabel("출석부 전반적인 특이사항").fill("SYNTHETIC NOTE");
  await expect(page.locator(".ap-register select")).toHaveCount(140);
  await expect(page.locator('select[aria-label$="사유"]')).toHaveCount(0);
  await page.screenshot({
    path: `test-results/education-review/attendance-${info.project.name}.png`,
    fullPage: true,
  });
  if (info.project.name === "desktop") {
    await page.evaluate(() => {
      window.print = () => {};
    });
    await page.locator("#ap-print").click();
    await page.emulateMedia({ media: "print" });
    const bytes = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      path: "test-results/education-review/attendance-a4.pdf",
    });
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(bytes) });
    try {
      const pdf = await task.promise;
      expect(pdf.numPages).toBe(1);
      const p = await pdf.getPage(1);
      expect(Math.abs(p.view[2] - (210 * 72) / 25.4)).toBeLessThan(1);
      const text = (await p.getTextContent()).items
        .map((t) => ("str" in t ? t.str : ""))
        .join("");
      expect(text).toContain("SYNTHETIC NOTE");
      expect(text).toContain("10강");
      expect(text).toContain("/");
    } finally {
      await task.destroy();
    }
  }
});
test("enrollment excludes lectures and sorts self help last in each day and time", async ({
  page,
}) => {
  await page.goto("/?view=education-enrollments", { waitUntil: "networkidle" });
  await expect(page.getByRole("checkbox", { name: /특강/ })).toHaveCount(0);
  await expect(
    page.locator(".ed-time-head").filter({ hasText: "오전" }),
  ).toHaveCount(1);
  const cell = page.locator(".ed-course-cell").first();
  const titles = await cell.locator("button strong").allTextContents();
  expect(titles.at(-1)).toContain("자조");
  await expect(cell.locator("button .ed-room-label")).toHaveCount(3);
  await expect(cell.locator("button .ed-room-label")).toHaveText([
    "강의실1",
    "강의실2",
    "강의실3",
  ]);
  await expect(cell.locator("button small:not(.ed-room-label)")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "바리 스타", exact: false }).click();
  await expect(page.locator(".ed-choices")).toContainText("바리 스타");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
test("room timetable has one header row and controls share the filter row", async ({
  page,
}) => {
  await page.goto("/?view=timetable", { waitUntil: "networkidle" });
  await page.locator("#oe-room").selectOption({ label: "강의실 2" });
  await expect(page.locator(".oe-weekly-table thead tr")).toHaveCount(1);
  await expect(page.locator(".oe-filters #oe-print-timetable")).toHaveCount(1);
  await expect(page.locator(".oe-weekly-table caption")).toContainText(
    "강의실 2",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
test("journal groups and filters programs by weekday and instructor", async ({
  page,
}) => {
  await page.goto("/?view=education-journal", { waitUntil: "networkidle" });
  await page.locator("#sj-weekday").selectOption("2");
  const labels = await page.locator("#sj-program option").allTextContents();
  expect(labels.slice(1).every((t) => t.includes("화 "))).toBe(true);
  await page.locator("#sj-grouping").selectOption("instructor");
  await expect(page.locator("#sj-program optgroup")).toHaveAttribute(
    "label",
    "강사 연결 전",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
test("official composer drafts, copies and imports without carrying official numbers", async ({
  page,
}, info) => {
  await page.goto("/?view=approvals-compose", { waitUntil: "networkidle" });
  await page.locator("#od-new").click();
  await page.locator("[name=title]").fill("SYNTHETIC 공문");
  await page.locator("[name=body]").fill("1. 검증 본문\n가. 검증 세부내용");
  await page.locator("[name=attachments]").fill("1. 검증 붙임 1부.");
  await page.locator("[name=kind]").selectOption("external");
  await page.locator("[name=recipient]").fill("SYNTHETIC 수신기관");
  await page
    .getByRole("button", { name: "미리보기·복사", exact: true })
    .last()
    .click();
  await expect(page.locator(".od-paper")).toContainText("문서번호 미발급");
  await expect(page.locator(".od-paper")).toContainText("SYNTHETIC 수신기관");
  await page.screenshot({
    path: `test-results/education-review/official-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "본문·붙임", exact: true }).click();
  await page.locator("#od-duplicate").click();
  await expect(page.locator("[name=title]")).toHaveValue("SYNTHETIC 공문");
  await expect(page.locator("#od-issue")).toBeDisabled();
  await page.getByRole("button", { name: "문서 선택", exact: true }).click();
  await expect(page.locator(".od-table-wrap tbody tr")).toHaveCount(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
