import { test, expect } from "@playwright/test";
import {
  satisfactionHeaders,
  monitoringHeaders,
} from "../../src/evaluation-schema";
test("three score sheets include charts and common tasks for twenty four courses on one A4 page", async ({
  page,
}) => {
  await page.goto("/?view=evaluation-feedback", { waitUntil: "networkidle" });
  await page.locator("#ew-start").fill("2026-10-12T09:00");
  await page.locator("#ew-end").fill("2026-10-16T18:00");
  const courses = Array.from(
    { length: 24 },
    (_, i) => "SYNTHETIC COURSE " + (i + 1),
  );
  const sat = courses.map((c) =>
    [
      "time",
      c,
      c.endsWith("1") ? "남" : "여",
      c.endsWith("2") ? "" : "40대",
      ...Array(6).fill("5"),
      "없음",
      "",
      "그렇다",
    ].join("\t"),
  );
  await page.locator("[data-ew-import=satisfaction]").setInputFiles({
    name: "synthetic-sat.tsv",
    mimeType: "text/tab-separated-values",
    buffer: Buffer.from(satisfactionHeaders.join("\t") + "\n" + sat.join("\n")),
  });
  await page.locator("[data-ew-tab=monitoring]").click();
  await page.locator("#ew-monitoringStart").fill("2026-10-05");
  await page.locator("#ew-monitoringEnd").fill("2026-10-09");
  await page.locator("#ew-monitoringEnd").press("Tab");
  const mon = courses.flatMap((c) =>
    [0, 1, 2].map((i) =>
      [
        "time",
        c,
        "SYNTHETIC TEACHER",
        "date",
        "7강",
        "5명",
        ["원장", "부원장", "평생교육사"][i],
        ...Array(10).fill("8"),
        [
          "보조강사, 지원인력, 교구(도구, 기기)",
          "실시간 자막, 학습자료",
          "교육생 배치",
        ][i],
        "",
      ].join("\t"),
    ),
  );
  await page.locator("[data-ew-import=monitoring]").setInputFiles({
    name: "synthetic-mon.tsv",
    mimeType: "text/tab-separated-values",
    buffer: Buffer.from(monitoringHeaders.join("\t") + "\n" + mon.join("\n")),
  });
  await page.locator("[data-ew-tab=combined]").click();
  await page.locator("#ew-report-comments").fill("SYNTHETIC COMMENT");
  await page.locator("#ew-report-improvements").fill("SYNTHETIC FOLLOW-UP END");
  await page.locator(".ew-improvement-editor summary").click();
  await page
    .locator('[data-ew-improvement-note="교육생 배치"]')
    .fill("교육생의 학습 수준을 고려한 수강 배치 · 합성 검토 내용 끝");
  await page.evaluate(() => {
    window.print = () => {};
  });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  for (const mode of ["combined", "monitoring", "satisfaction"]) {
    await page.locator(`[data-ew-tab="${mode}"]`).click();
    await expect(
      page.locator(".ew-report-preview .ew-report-paper"),
    ).toHaveCount(1);
    const fit = await page
      .locator(".ew-report-preview .ew-report-paper")
      .evaluate((paper) => {
        const p = paper.getBoundingClientRect(),
          content = paper
            .querySelector(".ew-paper-content")!
            .getBoundingClientRect();
        return {
          bottom: content.bottom,
          limit: p.bottom,
          scale: Number((paper as HTMLElement).dataset.fitScale),
        };
      });
    expect(fit.bottom).toBeLessThanOrEqual(fit.limit);
    expect(fit.scale).toBeGreaterThan(0.55);
    if (mode === "monitoring") {
      await expect(
        page.locator(".ew-report-preview thead").first(),
      ).toContainText("교육원장");
      await expect(page.locator(".ew-report-preview svg")).toHaveCount(1);
      await expect(
        page.locator(".ew-report-preview .ew-improvement-table"),
      ).toContainText("33.3%");
    }
    if (mode === "satisfaction") {
      await expect(page.locator(".ew-response-total")).toContainText("168건 중 24건 수집 · 14.3%");
      await expect(page.locator(".ew-report-preview svg")).toHaveCount(4);
      await expect(page.locator(".ew-report-preview")).toContainText(
        "응답 성별",
      );
      await expect(page.locator(".ew-report-preview")).toContainText("미입력");
      await expect(page.locator(".ew-report-preview thead")).toContainText(
        "친절도",
      );
      await expect(page.locator(".ew-report-preview thead")).toContainText(
        "전반적만족도",
      );
    }
    if (test.info().project.name === "desktop") {
      await page.locator(".ew-report-preview").evaluate((el) => {
        (el as HTMLElement).style.maxHeight = "none";
        (el as HTMLElement).style.overflow = "visible";
      });
      await page
        .locator(".ew-report-preview .ew-report-paper")
        .screenshot({ path: ".cache/evaluation-one-page-" + mode + ".png" });
      await page.locator(".ew-report-preview").evaluate((el) => {
        (el as HTMLElement).style.maxHeight = "";
        (el as HTMLElement).style.overflow = "";
      });
    }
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
      expect(text.replace(/\s/g, "")).toContain("SYNTHETICCOURSE24");
      expect(text).toContain(
        mode === "satisfaction" ? "2026-10-12" : "2026-10-05",
      );
      if (mode === "combined") {
        expect(text).toContain("2026-10-16");
        expect(text).not.toContain("2026-10-12");
        expect(text).not.toContain("2026-10-09");
        expect(text).toContain("90.0");
        expect(text).toContain("SYNTHETIC FOLLOW-UP END");
        expect(text).toContain("합성 검토 내용 끝");
        expect(text).toContain("33.3%");
      }
      if (mode === "monitoring") expect(text).toContain("합성 검토 내용 끝");
      if (mode === "satisfaction") expect(text).toContain("응답 성별");
    } finally {
      await task.destroy();
    }
    await page.emulateMedia({ media: "screen" });
  }
});
