import { test, expect } from "@playwright/test";
test("Korean composition keeps the search node and filters curriculum and timetable after commit", async ({
  page,
}) => {
  for (const route of ["curriculum", "timetable"]) {
    await page.goto("/?view=" + route, { waitUntil: "networkidle" });
    await page.locator("#oe-search").focus();
    const retained = await page.evaluate(() => {
      const el = document.querySelector<HTMLInputElement>("#oe-search")!;
      el.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
      el.value = "ㅋ";
      el.dispatchEvent(
        new InputEvent("input", { bubbles: true, isComposing: true }),
      );
      el.value = "컴퓨터";
      el.dispatchEvent(
        new InputEvent("input", { bubbles: true, isComposing: true }),
      );
      return el === document.querySelector("#oe-search");
    });
    expect(retained).toBe(true);
    await expect(page.locator("#oe-search")).toHaveValue("컴퓨터");
    await page.evaluate(() => {
      const el = document.querySelector("#oe-search")!;
      el.dispatchEvent(
        new CompositionEvent("compositionend", {
          bubbles: true,
          data: "컴퓨터",
        }),
      );
    });
    await expect(
      page.locator(".oe-program-table tbody tr[data-oe-program]"),
    ).toHaveCount(2);
    await expect(page.locator("#oe-search")).toHaveValue("컴퓨터");
    await page.locator("#oe-search").fill("컴퓨터활용");
    await expect(
      page.locator(".oe-program-table tbody tr[data-oe-program]"),
    ).toHaveCount(1);
  }
});
test("journal opens its input form and resolves conflicting weekday and teacher filters", async ({
  page,
}) => {
  await page.goto("/?view=education-journal", { waitUntil: "networkidle" });
  await expect(page.locator("[data-sj-field=topic]").first()).toBeVisible();
  const options = await page.locator("#sj-instructor option").allTextContents();
  await page.locator("#sj-weekday").selectOption("1");
  await page
    .locator("#sj-instructor")
    .selectOption({ label: options[options.length - 1] });
  await expect(page.locator("[data-sj-field=topic]").first()).toBeVisible();
  await expect(page.locator(".document-raw-files")).toBeHidden();
  const w = await page
    .locator("#sj-weekday")
    .evaluate((el) => el.getBoundingClientRect().width);
  expect(w).toBeLessThan(140);
});
test("attendance excludes special lectures", async ({ page }) => {
  await page.goto("/?view=education-attendance", { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    const url = "/src/attendance-plan.ts",
      model = "/src/operations-model.ts";
    const { AttendancePlan } = await import(/* @vite-ignore */ url),
      { sourcePrograms } = await import(/* @vite-ignore */ model);
    const base = {
      ...sourcePrograms()[0],
      title: "SYNTHETIC REGULAR",
      instructorName: "SYNTHETIC",
      category: "문화예술",
      room: "강의실1",
      sourceId: null,
    };
    const snapshot = {
      projectId: "synthetic",
      programs: [
        { id: "regular", data: base },
        {
          id: "special",
          data: { ...base, title: "특강:SYNTHETIC", category: "기타" },
        },
      ],
      learners: [],
      enrollments: [],
    };
    const root = document.createElement("section");
    document.body.replaceChildren(root);
    const plan = new AttendancePlan(() => snapshot);
    root.innerHTML = plan.view();
    plan.bind(root);
  });
  const titles = await page.locator("#ap-program option").allTextContents();
  expect(titles.join(" ")).not.toContain("특강:");
  expect(titles.join(" ")).toContain("SYNTHETIC REGULAR");
});
