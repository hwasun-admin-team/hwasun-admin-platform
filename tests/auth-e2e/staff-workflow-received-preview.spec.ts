import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { strToU8, zipSync } from "fflate";
import { hangulFixture, hangulText, pdfFormFixture, downloadedBytes } from "../document-support/files";

async function preview(page: Page, name: string, bytes: Buffer, deny = false, readOnly = false) {
  await page.route("**/received-test", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await page.goto("/received-test");
  await page.evaluate(async data => {
    const path = "/tests/auth-e2e/staff-workflow-received-fixture.tsx";
    await (await import(/* @vite-ignore */ path)).openReceived(data.name, data.bytes, data.deny, data.readOnly);
  }, { name, bytes: Array.from(bytes), deny, readOnly });
}
async function apply(page: Page, extension: string) {
  await page.getByRole("button", { name: "수정본 적용" }).click();
  const result = page.locator("[data-bytes]");
  await expect(result).toHaveText("문서 (수정본)." + extension);
  return Buffer.from(JSON.parse((await result.getAttribute("data-bytes"))!));
}

test("read-only linked files have no edit or replacement actions", async ({ page }) => {
  await preview(page, "문서.txt", Buffer.from("원본"), false, true);
  await expect(page.getByRole("textbox", { name:"원본 내용" })).not.toBeEditable();
  await expect(page.getByRole("button", {name:"수정본 적용"})).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.getByRole("button", {name:"원본 받기"})).toBeEnabled();
});

test("revoked access blocks edited copies before loading a document", async ({page}) => {
  await preview(page, "문서.txt", Buffer.from("test"), true);
  await expect(page.locator("body")).toHaveText("denied");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Excel sheet previews without evaluating formulas, then accepts a separate workbook", async ({page}) => {
  function workbook(value: string) {
    return Buffer.from(zipSync({
      "[Content_Types].xml":strToU8("<Types/>"),
      "xl/workbook.xml":strToU8('<workbook><sheets><sheet r:id="r1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels":strToU8('<Relationships><Relationship Id="r1" Type="test/worksheet" Target="worksheets/sheet.xml"/></Relationships>'),
      "xl/worksheets/sheet.xml":strToU8('<worksheet><sheetData><row><c t="inlineStr"><is><t>합계</t></is></c></row><row><c><f>' + value + '</f></c></row></sheetData></worksheet>'),
    }));
  }
  await preview(page, "문서.xlsx", workbook("1+1"));
  await expect(page.getByRole("columnheader")).toHaveText("합계");
  await expect(page.getByRole("cell")).toHaveText("=1+1");
  const revised = workbook("2+2");
  await page.locator('input[type="file"]').setInputFiles({ name: "문서.xlsx", mimeType:"application/octet-stream", buffer:revised });
  expect(await apply(page, "xlsx")).toEqual(revised);
});

test("rotation applies to the exported image dimensions", async ({page}) => {
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 25;
    return canvas.toDataURL().split(",")[1];
  });
  await preview(page, "문서.png", Buffer.from(png, "base64"));
  await page.getByRole("button", { name:"오른쪽으로 90° 회전" }).click();
  const rotated = await apply(page, "png");
  expect([rotated.readUInt32BE(16), rotated.readUInt32BE(20)]).toEqual([25, 100]);
});

test("received PDF edits the actual form and downloads the unchanged original", async ({page}) => {
  const original = pdfFormFixture();
  await preview(page, "문서.pdf", original);
  await page.locator('.annotationLayer input[name="journal_note"]').fill("SYNTHETIC_UPDATED");
  const download = page.waitForEvent("download");
  await page.getByRole("button", {name:"원본 받기"}).click();
  expect(await downloadedBytes(await download)).toEqual(original);
  const copy = await PDFDocument.load(await apply(page, "pdf"));
  expect(copy.getForm().getTextField("journal_note").getText()).toBe("SYNTHETIC_UPDATED");
});

for (const extension of ["hwp","hwpx"] as const) {
  test("received " + extension + " edits and exports without replacing the original", async ({ page }) => {
    test.setTimeout(100_000);
    await preview(page, "문서." + extension, hangulFixture(extension));
    await expect(page.getByText("한글 문서의 내용을 직접 수정하세요.")).toBeVisible({ timeout: 90_000 });
    const input = page.frameLocator("iframe").locator('[aria-label="문서 편집 입력"]');
    await input.focus();
    await input.press("Control+End");
    await page.keyboard.insertText("수정한 내용");
    const text = hangulText(await apply(page, extension));
    expect(text).toContain("ORIGINAL_DOCUMENT_TEXT");
    expect(text).toContain("수정한 내용");
  });
}

test("mobile text draft validates a dropped file and lets Escape keep local edits", async ({page}) => {
  await page.setViewportSize({width:360, height:740});
  await preview(page, "문서.txt", Buffer.from("원본\r\n두 줄"));
  const draft = page.getByRole("textbox", { name: "수정본 내용" });
  await expect(draft).toHaveValue("원본\n두 줄");
  await expect(page.getByRole("button", {name:"수정본 적용"})).toBeDisabled();
  await draft.fill("편집\n두 줄");
  await draft.press("Escape");
  await page.getByRole("button", { name: "계속 편집" }).click();
  const drop = page.locator(".workflow-file-drop");
  await drop.evaluate(element => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["bad"], "invalid.pdf"));
    element.dispatchEvent(new DragEvent("drop", {bubbles:true,dataTransfer}));
  });
  await expect(page.getByRole("alert")).toContainText("파일 형식");
  expect(await page.getByRole("dialog").evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect((await apply(page, "txt")).toString()).toBe("편집\r\n두 줄");
});
