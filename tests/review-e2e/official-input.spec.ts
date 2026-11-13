import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
test("official draft writes inside its paper and preserves preview export and copy source", async ({
  page,
}) => {
  await page.goto("/?view=approvals-compose", { waitUntil: "networkidle" });
  await page.locator("#od-new").click();
  await page.locator("[name=kind]").selectOption("external");
  await expect(page.locator(".od-editable-paper [name=title]")).toBeVisible();
  await page.locator("[name=title]").fill("SYNTHETIC DIRECT TITLE");
  await page.locator("[name=recipient]").fill("SYNTHETIC RECIPIENT");
  await page.locator("[name=body]").fill("SYNTHETIC DIRECT BODY");
  await page.locator("[name=attachments]").fill("SYNTHETIC ATTACHMENT");
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#od-export").click();
  const download = await downloadPromise,
    json = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(json.data.title).toBe("SYNTHETIC DIRECT TITLE");
  expect(json.data.body).toBe("SYNTHETIC DIRECT BODY");
  await page.evaluate(() => {
    window.print = () => {};
  });
  await page.locator("#od-print").click();
  await page.emulateMedia({ media: "print" });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(
      await page.pdf({
        path: ".cache/official-direct-preview.pdf",
        preferCSSPageSize: true,
        printBackground: true,
      }),
    ),
  });
  try {
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(1);
    const p = await pdf.getPage(1),
      data = await p.getTextContent(),
      text = data.items.map((x) => ("str" in x ? x.str : "")).join("");
    expect(text).toContain("SYNTHETIC DIRECT TITLE");
    expect(text).toContain("SYNTHETIC DIRECT BODY");
    expect(text).toContain("SYNTHETIC ATTACHMENT");
  } finally {
    await task.destroy();
  }
  await page.emulateMedia({ media: "screen" });
  await page.locator("[data-od-tab=preview]").first().click();
  await expect(page.locator("#od-copy-text")).toContainText(
    "SYNTHETIC DIRECT BODY",
  );
  await page.locator("[data-od-tab=body]").click();
  await expect(page.locator("[name=title]")).toHaveValue(
    "SYNTHETIC DIRECT TITLE",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
