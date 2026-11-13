import { test, expect } from "@playwright/test";
test("twenty-one assigned learners remain confirmed and fit on one A4 page", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop",
    "A4 page geometry is independent of the screen viewport",
  );
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    const path = "/src/attendance-plan.ts",
      model = "/src/operations-model.ts";
    const { AttendancePlan } = await import(/* @vite-ignore */ path),
      { sourcePrograms } = await import(/* @vite-ignore */ model);
    const learners = Array.from({ length: 21 }, (_, i) => ({
      id: `synthetic-${i}`,
      revision: 1,
      data: {
        name: `SYNTHETIC ${String(i + 1).padStart(2, "0")}`,
        institutionNumber: `SYNTHETIC-${i}`,
        phone: "",
        guardianName: "",
        guardianPhone: "",
        status: "active",
        notes: "",
      },
    }));
    const snapshot = {
      projectId: "synthetic-project",
      programs: [
        {
          id: "synthetic-program",
          revision: 1,
          data: {
            ...sourcePrograms()[0],
            title: "SYNTHETIC SPECIAL",
            capacity: 21,
          },
        },
      ],
      learners,
      enrollments: learners.map((l) => ({
        data: {
          learnerId: l.id,
          programId: "synthetic-program",
          status: "active",
        },
      })),
    };
    const form = new AttendancePlan(() => snapshot);
    document.body.innerHTML = form.view();
    form.bind(document.body);
  });
  await page.locator("#ap-program").selectOption("synthetic-program");
  await expect(page.locator(".ap-register tbody tr")).toHaveCount(25);
  await expect(page.locator(".ap-register tbody tr.ap-reserve")).toHaveCount(4);
  await expect(page.locator(".ap-register tbody tr").nth(20)).toContainText(
    "SYNTHETIC 21",
  );
  await page.evaluate(() => {
    window.print = () => {};
  });
  await page.locator("#ap-print").click();
  await page.emulateMedia({ media: "print" });
  const bytes = await page.pdf({
    preferCSSPageSize: true,
    printBackground: true,
    path: "test-results/education-review/attendance-bulk-a4.pdf",
  });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes) });
  try {
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(1);
  } finally {
    await task.destroy();
  }
});
