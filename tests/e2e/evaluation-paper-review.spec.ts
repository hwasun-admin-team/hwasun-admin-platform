import { test, expect } from "@playwright/test";
import {
  satisfactionHeaders,
  monitoringHeaders,
} from "../../src/evaluation-schema";
test("three score sheets each fit all fifteen courses on one A4 page", async ({
  page,
}) => {
  await page.goto("/?view=evaluation-feedback", { waitUntil: "networkidle" });
  await page.locator("#ew-start").fill("2026-10-12T09:00"); await page.locator("#ew-end").fill("2026-10-16T18:00");
  const courses = Array.from(
    { length: 15 },
    (_, i) => "SYNTHETIC COURSE " + (i + 1),
  );
  const sat = courses.map((c) =>
    ["time", c, "여", "40대", ...Array(6).fill("5"), "없음", "", "그렇다"].join(
      "\t",
    ),
  );
  await page
    .locator("[data-ew-import=satisfaction]")
    .setInputFiles({
      name: "synthetic-sat.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from(
        satisfactionHeaders.join("\t") + "\n" + sat.join("\n"),
      ),
    });
  await page.locator("[data-ew-tab=monitoring]").click();
  await page.locator("#ew-monitoringStart").fill("2026-10-05"); await page.locator("#ew-monitoringEnd").fill("2026-10-09"); await page.locator("#ew-monitoringEnd").press("Tab");
  const mon = courses.flatMap((c) =>
    [0, 1, 2].map((i) =>
      [
        "time",
        c,
        "SYNTHETIC TEACHER",
        "date",
        "7강",
        "5명",
        "SYNTHETIC " + i,
        ...Array(10).fill("8"),
        "없음",
        "",
      ].join("\t"),
    ),
  );
  await page
    .locator("[data-ew-import=monitoring]")
    .setInputFiles({
      name: "synthetic-mon.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from(monitoringHeaders.join("\t") + "\n" + mon.join("\n")),
    });
  await page.locator("#ew-report-comments").fill("SYNTHETIC COMMENT");
  await page.locator("#ew-report-improvements").fill("SYNTHETIC FOLLOW-UP END");
  await page.evaluate(() => {
    window.print = () => {};
  });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  for (const mode of ["combined", "monitoring", "satisfaction"]) {
    await page.locator("#ew-report-mode").selectOption(mode);
    await page.locator("#ew-report-print").click();
    await page.emulateMedia({ media: "print" });
    const task = getDocument({
      data: new Uint8Array(
        await page.pdf({
          path: ".cache/evaluation-" + mode + ".pdf",
          preferCSSPageSize: true,
          printBackground: true,
        }),
      ),
    });
    try {
      const pdf = await task.promise;
      expect(pdf.numPages).toBe(1);
      const p = await pdf.getPage(1);
      expect(Math.abs(p.view[2] - (210 * 72) / 25.4)).toBeLessThan(1);
      expect(Math.abs(p.view[3] - (297 * 72) / 25.4)).toBeLessThan(1);
      const data = await p.getTextContent(),
        text = data.items.map((x) => ("str" in x ? x.str : "")).join("");
      expect(text.replace(/\s/g, "")).toContain("SYNTHETICCOURSE15");
      expect(text).toContain(mode === "monitoring" ? "2026-10-05" : "2026-10-12");
      if (mode === "combined") {
        expect(text).toContain("90.0");
        expect(text).toContain("SYNTHETIC FOLLOW-UP END");
      }
    } finally {
      await task.destroy();
    }
    await page.emulateMedia({ media: "screen" });
  }
});
