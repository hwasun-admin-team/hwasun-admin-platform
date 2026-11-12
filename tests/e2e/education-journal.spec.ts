import { openLegacyWorkroom } from "../ui-navigation";
import { expect, test, type Page } from "@playwright/test";
import { goTo } from "../ui-navigation";
import {
  downloadedBytes,
  hangulFixture,
  hangulText,
  pdfFormFixture,
} from "../document-support/files";

const original = pdfFormFixture();
const uploadPdf = async (
  page: Page,
  name = "document.pdf",
  bytes = original,
) => {
  await page
    .locator("#document-upload")
    .setInputFiles({ name, mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#document-download")).toBeEnabled();
  await expect(
    page.locator('.annotationLayer input[name="journal_note"]'),
  ).toBeVisible();
};

test("the education workroom starts empty and never imports retired sample sessions", async ({
  page,
}) => {
  const previous = JSON.stringify({
    marker: "LEGACY_RECORD_MUST_REMAIN_PRIVATE",
    sessions: [{ id: "SESSION-A" }],
  });
  await page.addInitScript(
    (value) => localStorage.setItem("hwasun-education-dev-v1", value),
    previous,
  );
  await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);

  await expect(
    page.getByRole("heading", { name: "교육일지 작업실", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#document-list")).toContainText(
    "등록된 문서가 없습니다",
  );
  await expect(page.locator("#document-canvas")).toBeEmpty();
  await expect(page.locator("#education-journal-form")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("SESSION-A");
  await expect(page.locator("body")).not.toContainText(
    "LEGACY_RECORD_MUST_REMAIN_PRIVATE",
  );
  await expect(page.locator("#document-save")).toBeDisabled();
  expect(
    await page.evaluate(() => localStorage.getItem("hwasun-education-dev-v1")),
  ).toBe(previous);
});

test("an uploaded PDF form edits inside its page, downloads, and reopens with the edited value", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method()))
      writes.push(request.url());
  });
  await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);
  await uploadPdf(page);
  const field = page.locator('.annotationLayer input[name="journal_note"]');
  await expect(field).toHaveValue("ORIGINAL_TEST_VALUE");
  await field.fill("교육일지 문서 안에서 수정한 내용");
  await expect(page.locator("#document-selected")).toContainText(
    "저장하지 않은",
  );
  const download = page.waitForEvent("download");
  await page.locator("#document-download").click();
  const result = await download;
  expect(result.suggestedFilename()).toBe("document_수정본.pdf");
  const edited = await downloadedBytes(result);
  expect(edited.equals(original)).toBe(false);
  await uploadPdf(page, "reopened.pdf", edited);
  await expect(
    page.locator('.annotationLayer input[name="journal_note"]'),
  ).toHaveValue("교육일지 문서 안에서 수정한 내용");
  await expect(page.locator("[data-local-document]")).toHaveCount(2);
  await expect(page.locator("#document-save")).toBeDisabled();
  expect(writes).toEqual([]);
  expect(
    await page.evaluate(() =>
      Object.entries(localStorage).some(
        ([key, value]) =>
          key.includes("document") ||
          value.includes("교육일지 문서 안에서 수정한 내용"),
      ),
    ),
  ).toBe(false);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("original download stays byte-identical and switching documents preserves each actual working copy", async ({
  page,
}) => {
  await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);
  await uploadPdf(page, "first.pdf");
  await page
    .locator('.annotationLayer input[name="journal_note"]')
    .fill("FIRST_UNSAVED_PAGE_EDIT");
  const download = page.waitForEvent("download");
  await page.locator("#document-original").click();
  expect(await downloadedBytes(await download)).toEqual(original);
  await uploadPdf(page, "second.pdf", pdfFormFixture("SECOND_ORIGINAL"));
  await page
    .locator("[data-local-document]")
    .filter({ hasText: "first.pdf" })
    .click();
  await expect(page.locator("#document-download")).toBeEnabled();
  await expect(
    page.locator('.annotationLayer input[name="journal_note"]'),
  ).toHaveValue("FIRST_UNSAVED_PAGE_EDIT");
  await goTo(page, "예산 작업실");
  await expect(
    page.getByRole("heading", { name: "예산 작업실", exact: true }),
  ).toBeVisible();
  await goTo(page, "교육일지 작업실");
  await openLegacyWorkroom(page);
  await expect(
    page.locator('.annotationLayer input[name="journal_note"]'),
  ).toHaveValue("FIRST_UNSAVED_PAGE_EDIT");
});

for (const format of ["hwp", "hwpx"] as const) {
  test(`an uploaded ${format.toUpperCase()} edits in the embedded document and exports the same format`, async ({
    page,
  }) => {
    test.setTimeout(100_000);
    const original = hangulFixture(format);
    const requests: string[] = [];
    page.on("request", (request) => {
      if (!["127.0.0.1", "localhost"].includes(new URL(request.url()).hostname))
        requests.push(request.url());
    });
    await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);
    await page.locator("#document-upload").setInputFiles({
      name: `actual.${format}`,
      mimeType: "application/octet-stream",
      buffer: original,
    });
    await expect(page.locator("#document-download")).toBeEnabled({
      timeout: 90_000,
    });
    const frame = page.frameLocator(
      'iframe[title="업로드한 한글 문서 편집기"]',
    );
    const input = frame.locator('[aria-label="문서 편집 입력"]');
    await input.focus();
    await input.press("Control+End");
    await page.keyboard.insertText("_문서 안에서 수정");
    await expect(page.locator("#document-selected")).toContainText(
      "저장하지 않은 수정 있음",
    );
    const download = page.waitForEvent("download");
    await page.locator("#document-download").click();
    const result = await download;
    expect(result.suggestedFilename()).toBe(`actual_수정본.${format}`);
    const edited = await downloadedBytes(result);
    expect(hangulText(edited)).toContain("ORIGINAL_DOCUMENT_TEXT");
    expect(hangulText(edited)).toContain("_문서 안에서 수정");
    const originalDownload = page.waitForEvent("download");
    await page.locator("#document-original").click();
    expect(await downloadedBytes(await originalDownload)).toEqual(original);
    expect(requests).toEqual([]);
  });
}

test("bad extensions, mismatched files and a failed editor never create a sample document", async ({
  page,
}) => {
  await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);
  await page.locator("#document-upload").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("NOT_A_DOCUMENT"),
  });
  await expect(page.locator("#document-import-report")).toContainText("HWP·HWPX·PDF");
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  await page.locator("#document-upload").setInputFiles({
    name: "renamed.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("NOT_A_PDF"),
  });
  await expect(page.locator("#document-import-report")).toContainText(
    "형식이 일치하지 않습니다",
  );
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  await page.locator("#document-upload").setInputFiles({
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\nBROKEN"),
  });
  await expect(page.locator("#document-notice")).toContainText(
    "편집기로 열지 못했습니다",
  );
  await expect(page.locator("#document-download")).toBeDisabled();
  await expect(page.locator("#document-original")).toBeEnabled();
  await expect(page.locator("#education-journal-form")).toHaveCount(0);
});
