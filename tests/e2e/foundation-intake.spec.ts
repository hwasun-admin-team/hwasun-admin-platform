import { test, expect, type Page, type Download } from "@playwright/test";
import type { FoundationIntake } from "../../src/foundation-intake";
import { providedProgramSource } from "../../src/foundation-program-source";
import { pdfFormFixture } from "../document-support/files";
import { goTo } from "../ui-navigation";

// These files are synthetic browser fixtures, never live institution records.
const csvName = "synthetic-foundation-table.csv";
const imageName = "synthetic-foundation-image.png";
const pdfName = "synthetic-foundation-original.pdf";
const csvBytes = Buffer.from("항목,수량\n=1+1,2\n합성 검증,3\n");
const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yK18AAAAASUVORK5CYII=", "base64");
const pdfBytes = Buffer.from(pdfFormFixture());

async function downloadBytes(download: Download) {
  const stream = await download.createReadStream();
  if (!stream) throw new Error("Synthetic download stream missing");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
async function classifySelected(page: Page, kind = "blankForm", noPersonal = false) {
  await page.locator("#foundation-bulk-kind").selectOption(kind);
  if (noPersonal) await page.locator("#foundation-bulk-nopersonal").check();
  await page.locator("#foundation-bulk-form").getByRole("button", { name: "선택한 문서에 공통 정보 적용", exact: true }).click();
  await page.locator("#foundation-confirm-selected").click();
}
async function openIntake(page: Page) {
  await page.goto("/?view=foundation-data");
  await expect(page.locator("#foundation-intake")).toBeVisible();
  await expect(page.getByRole("heading", { name: "기초자료 연결실", exact: true })).toBeVisible();
}
function row(page: Page, filename: string) {
  return page.locator(".foundation-file").filter({ has: page.locator(".foundation-file-select strong", { hasText: filename }) });
}

test("the real program snapshot preserves 37 source IDs, dated exceptions and separate weekdays in the new route", async ({ page }) => {
  await page.goto("/");
  await goTo(page, "기초자료 연결");
  await expect(page).toHaveURL(/view=foundation-data$/);
  await expect(page.locator(".foundation-source-counts")).toHaveText(/원본 37개 · 활성 35개 · 비활성 2개 · 지정 날짜 1개/);
  await page.locator("#foundation-program-list > summary").click();
  await expect(page.locator("[data-foundation-program-row]")).toHaveCount(37);
  const ids = await page.locator("[data-foundation-program-row]").evaluateAll(rows => rows.map(row => row.getAttribute("data-foundation-program-row")));
  expect(new Set(ids).size).toBe(37);
  const special = providedProgramSource.programs.find(program => program.scheduleMode === "specific_dates")!;
  await expect(page.locator("[data-foundation-program-row=" + JSON.stringify(special.sourceId) + "]")).toContainText("지정 날짜만 · 2026-11-06");
  const title = providedProgramSource.programs.find(program => providedProgramSource.programs.filter(other => other.title === program.title).length > 1)!.title;
  const sameTitle = providedProgramSource.programs.filter(program => program.title === title);
  expect(new Set(sameTitle.map(program => program.weekday)).size).toBeGreaterThan(1);
  await page.locator("#foundation-program-search").fill(title);
  for (const program of sameTitle) await expect(page.locator("[data-foundation-program-row=" + JSON.stringify(program.sourceId) + "]")).toBeVisible();
  await page.locator("#foundation-program-search").fill("");
  await page.locator("#foundation-program-active").selectOption("inactive");
  await expect(page.locator("[data-foundation-program-row]")).toHaveCount(2);
  await expect(page.locator(".foundation-source")).toContainText("활성은 실제 수업 실시·완료나 강사료 지급을 뜻하지 않습니다");
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test("actual batch drop, shared metadata confirmation, literal CSV and image previews retain original files", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", request => { if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) writes.push(request.url()); });
  await openIntake(page);
  const transfer = await page.evaluateHandle(files => {
    const data = new DataTransfer();
    for (const file of files) data.items.add(new File([new Uint8Array(file.bytes)], file.name, { type: file.mime }));
    return data;
  }, [
    { name: csvName, mime: "text/csv", bytes: Array.from(csvBytes) },
    { name: imageName, mime: "image/png", bytes: Array.from(pngBytes) },
    { name: "synthetic-unsupported.zip", mime: "application/zip", bytes: [80, 75, 3, 4] },
  ]);
  await page.locator("#foundation-dropzone").dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
  await expect(page.locator(".foundation-file")).toHaveCount(2);
  await expect(page.locator(".foundation-issues")).toContainText("synthetic-unsupported.zip");
  await page.locator("#foundation-context-program").selectOption(providedProgramSource.programs[0].sourceId);
  await page.locator("#foundation-bulk-context").check();
  await page.locator("#foundation-bulk-location").fill("합성 검증용 보관 위치");
  await classifySelected(page, "evidence");
  await expect(page.locator(".foundation-file > header .foundation-pill")).toHaveText(["이 창의 분류 확인됨", "이 창의 분류 확인됨"]);
  await row(page, csvName).locator("[data-preview-entry]").click();
  await expect(page.locator("#foundation-preview")).toContainText("읽기 전용");
  await expect(page.locator("#foundation-preview").getByRole("cell", { name: "=1+1", exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.locator("#foundation-preview [data-download-entry]").click();
  const original = await download;
  expect(original.suggestedFilename()).toBe(csvName);
  expect(await downloadBytes(original)).toEqual(csvBytes);
  await row(page, imageName).locator("[data-preview-entry]").click();
  await expect(page.locator("#foundation-preview > img")).toBeVisible();
  await expect.poll(() => page.locator("#foundation-preview > img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
  await page.locator("#foundation-preview-close").click();
  await expect(page.locator("#foundation-preview")).toHaveCount(0);
  expect(await page.evaluate(name => Object.keys(localStorage).some(key => localStorage.getItem(key)?.includes(name)), csvName)).toBe(false);
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test("a metadata backup restores no file bytes and requires original re-selection before the real editor handoff", async ({ page }) => {
  await openIntake(page);
  await page.locator("#foundation-document-upload").setInputFiles({ name: pdfName, mimeType: "application/pdf", buffer: pdfBytes });
  await expect(page.locator(".foundation-file")).toHaveCount(1);
  await classifySelected(page, "blankForm", true);
  const exported = page.waitForEvent("download");
  await page.locator("#foundation-export").click();
  const backup = await downloadBytes(await exported);
  const manifest = JSON.parse(backup.toString("utf8"));
  expect(manifest.entries[0].filename).toBe(pdfName);
  expect(manifest.entries[0]).not.toHaveProperty("bytes");
  expect(manifest.entries[0]).not.toHaveProperty("confirmed");
  const id = manifest.entries[0].id;
  const dismiss = (dialog: import("@playwright/test").Dialog) => dialog.dismiss();
  page.once("dialog", dismiss);
  await page.locator("#foundation-manifest-upload").setInputFiles({ name: "synthetic-classification-plan.json", mimeType: "application/json", buffer: backup });
  await expect(page.locator("[data-foundation-entry]")).toHaveAttribute("data-foundation-entry", id);
  await expect(row(page, pdfName).locator("[data-download-entry]")).toBeEnabled();
  const accept = (dialog: import("@playwright/test").Dialog) => dialog.accept();
  page.on("dialog", accept);
  await page.reload();
  page.off("dialog", accept);
  await expect(page.locator(".foundation-file")).toHaveCount(0);
  await page.locator("#foundation-manifest-upload").setInputFiles({ name: "synthetic-classification-plan.json", mimeType: "application/json", buffer: backup });
  await expect(row(page, pdfName)).toContainText("원본 다시 선택 필요");
  await expect(row(page, pdfName).locator("[data-confirm-entry]")).toBeDisabled();
  await page.locator("#foundation-document-upload").setInputFiles({ name: pdfName, mimeType: "application/pdf", buffer: pdfBytes });
  await expect(page.locator(".foundation-file")).toHaveCount(1);
  await expect(page.locator("[data-foundation-entry]")).toHaveAttribute("data-foundation-entry", id);
  await page.locator("#foundation-confirm-selected").click();
  await page.locator("#foundation-open-confirmed").click();
  await expect(page).toHaveURL(/view=education-journal$/);
  await expect(page.locator("#document-selected")).toContainText(pdfName);
  await expect(page.locator("#document-intake-context")).toHaveAttribute("data-restricted", "true");
  await expect(page.locator("#document-download")).toBeEnabled();
  await expect(page.locator("#document-save")).toBeDisabled();
});

test("mixed filename proposals keep their own fields until an explicit context override and one final confirmation", async ({ page }) => {
  await openIntake(page);
  const learnerName = "synthetic-교육생 명부.pdf", contractName = "synthetic-강사 계약 양식.pdf";
  await page.locator("#foundation-document-upload").setInputFiles([
    { name: learnerName, mimeType: "application/pdf", buffer: pdfBytes },
    { name: contractName, mimeType: "application/pdf", buffer: pdfBytes },
  ]);
  await expect(page.locator(".foundation-file")).toHaveCount(2);
  await expect(row(page, learnerName).locator('[data-field="bundleId"]')).toHaveValue("learners");
  await expect(row(page, contractName).locator('[data-field="bundleId"]')).toHaveValue("contracts");
  await page.locator('[data-foundation-bundle="operations"]').click();
  await page.locator("#foundation-context-program").selectOption(providedProgramSource.programs[0].sourceId);
  await page.locator("#foundation-bulk-kind").selectOption("guideline");
  await page.locator("#foundation-bulk-appliesFrom").fill("2026-08-01");
  await page.locator("#foundation-bulk-appliesTo").fill("2026-12-31");
  await page.locator("#foundation-bulk-form").getByRole("button", { name: "선택한 문서에 공통 정보 적용", exact: true }).click();
  for (const filename of [learnerName, contractName]) {
    await expect(row(page, filename).locator('[data-field="programId"]')).toHaveValue("");
    await expect(row(page, filename).locator('[data-field="appliesFrom"]')).toHaveValue("2026-08-01");
  }
  await expect(row(page, learnerName).locator('[data-field="bundleId"]')).toHaveValue("learners");
  await expect(row(page, contractName).locator('[data-field="bundleId"]')).toHaveValue("contracts");
  await row(page, contractName).locator("[data-select-entry]").uncheck();
  await page.locator("#foundation-bulk-context").check();
  await page.locator("#foundation-bulk-form").getByRole("button", { name: "선택한 문서에 공통 정보 적용", exact: true }).click();
  await expect(row(page, learnerName).locator('[data-field="bundleId"]')).toHaveValue("operations");
  await expect(row(page, learnerName).locator('[data-field="programId"]')).toHaveValue(providedProgramSource.programs[0].sourceId);
  await expect(row(page, contractName).locator('[data-field="bundleId"]')).toHaveValue("contracts");
  await expect(row(page, contractName).locator('[data-field="programId"]')).toHaveValue("");
  await page.locator("#foundation-select-all").click();
  await page.locator("#foundation-confirm-selected").click();
  await expect(page.locator(".foundation-file > header .foundation-pill")).toHaveText(["이 창의 분류 확인됨", "이 창의 분류 확인됨"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

type IntakeFixture = {
  model: FoundationIntake;
  flags: { saveAccepted: boolean };
  saves: { ids: string[]; bundles: string[]; names: string[] }[];
};
type IntakeFixtureWindow = Window & { foundationIntakeFixture: IntakeFixture };

test("cancelled handoff and uncertain mixed-format protected registration keep the same draft identities", async ({ page }) => {
  await openIntake(page);
  // Actual browser component with controlled callbacks; this never invokes a
  // live database, grants authority, or registers a fixture in production.
  await page.evaluate(async () => {
    const moduleUrl = "/src/foundation-intake.ts";
    const { FoundationIntake } = await import(/* @vite-ignore */ moduleUrl);
    const flags = { saveAccepted: false };
    const saves: IntakeFixture["saves"] = [];
    const hooks = {
      openDocuments: async () => false,
      navigate: () => {},
      saveDocuments: async (files: File[], entries: import("../../src/foundation-intake").FoundationEntry[]) => {
        saves.push({ ids: entries.map(entry => entry.id), bundles: entries.map(entry => entry.bundleId), names: files.map(file => file.name) });
        return flags.saveAccepted;
      },
    };
    const model = new FoundationIntake(hooks);
    const surface = document.createElement("main"); surface.innerHTML = model.view(); document.body.replaceChildren(surface);
    model.mount(surface.querySelector<HTMLElement>("#foundation-intake")!, hooks);
    (window as unknown as IntakeFixtureWindow).foundationIntakeFixture = { model, flags, saves };
  });
  await page.locator("#foundation-document-upload").setInputFiles([
    { name: pdfName, mimeType: "application/pdf", buffer: pdfBytes },
    { name: csvName, mimeType: "text/csv", buffer: csvBytes },
  ]);
  await expect(page.locator(".foundation-file")).toHaveCount(2);
  await classifySelected(page, "blankForm", true);
  await page.locator("#foundation-open-confirmed").click();
  await expect(page.locator("#foundation-notice")).toContainText("원본과 분류 계획을 유지");
  await expect(row(page, pdfName).locator("[data-open-entry]")).toBeEnabled();
  await row(page, csvName).locator("summary").click();
  await row(page, csvName).locator('[data-field="bundleId"]').selectOption("contracts");
  await row(page, csvName).locator("[data-confirm-entry]").click();
  await page.locator("#foundation-save-protected").click();
  await expect(page.locator("#foundation-notice")).toContainText("일부 결과 확인이 필요");
  await expect(page.locator(".foundation-file > header .foundation-pill")).toHaveText(["이 창의 분류 확인됨", "이 창의 분류 확인됨"]);
  await page.evaluate(() => { (window as unknown as IntakeFixtureWindow).foundationIntakeFixture.flags.saveAccepted = true; });
  await page.locator("#foundation-save-protected").click();
  await expect(page.locator(".foundation-file > header .foundation-pill")).toHaveText(["비공개 보관함 등록 확인", "비공개 보관함 등록 확인"]);
  const saves = await page.evaluate(() => (window as unknown as IntakeFixtureWindow).foundationIntakeFixture.saves);
  expect(saves).toHaveLength(2);
  expect(saves[0].ids).toEqual(saves[1].ids);
  expect(new Set(saves[1].bundles).size).toBe(2);
  expect(new Set(saves[1].names)).toEqual(new Set([pdfName, csvName]));
  expect(await page.evaluate(() => (window as unknown as IntakeFixtureWindow).foundationIntakeFixture.model.entries.every(entry => entry.reviewState === "unconfirmed"))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
