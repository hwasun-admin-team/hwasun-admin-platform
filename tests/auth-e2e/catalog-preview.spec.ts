import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { workTemplates } from "../../src/work-forms-catalog";
import { templateFile } from "../../src/work-forms-export";
import { accessFixtureIds } from "../account-access-route-fixture";
import { setupForms } from "./work-forms-fixture";

const leave = "연차 사용 신청서";
const category = "인사·복무";
const custom = "교육원 연수 참가 신청서";
const bookText = "연수별 교육실시 현황";
const forms = (page: Page) => page.locator(".wf-app");
const cards = (page: Page) => forms(page).locator(".wf-card");
const card = (page: Page, title: string) => cards(page).filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const button = (root: Locator, name: string | RegExp) => root.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const registered = (page: Page, n: number) => button(forms(page), new RegExp("등록됨\\s*" + n + "(?!\\d)"));
const unregistered = (page: Page, n: number) => button(forms(page), new RegExp("미등록\\s*" + n + "(?!\\d)"));
const search = (page: Page) => forms(page).getByRole("searchbox", { name: "서식 검색" });

async function workbook() {
  // Keep the label inside A1 distinct from both the card title and the file name.
  const file = templateFile({ ...workTemplates[0], title: bookText });
  return { name: "최신 서식.xlsx", mimeType: file.type, buffer: Buffer.from(await file.arrayBuffer()) };
}

type Blank = { name: string; mimeType: string; buffer: Buffer };

async function save(editor: Locator, title: string, file?: Blank) {
  if (file) {
    await editor.getByLabel("서식 파일", { exact: true }).setInputFiles(file);
    await editor.getByRole("checkbox", { name: /개인정보가 없는 빈 서식/ }).check();
  }
  await expect(editor.getByLabel("제목", { exact: true })).toHaveValue(title);
  await button(editor, "저장").click();
  await expect(editor).toHaveCount(0);
}

async function fits(root: Locator) {
  await expect.poll(() => root.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

test("등록한 한글 파일의 제목과 첫 쪽을 열고 폴더·등록 상태·검색을 함께 적용한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const state = await setupForms(page);
  await expect(unregistered(page, 39)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"), button(card(page, leave), "다운로드 받기").click(),
  ]);
  expect(download.suggestedFilename()).toBe(leave + ".hwpx");
  const buffer = await readFile(await download.path());
  await button(forms(page), "서식 추가").click();
  const add = dialog(page, "서식 추가");
  await add.getByLabel("카테고리").fill(category);
  const title = add.getByLabel("제목", { exact: true });
  const file = add.getByLabel("서식 파일", { exact: true });
  const confirmed = add.getByRole("checkbox", { name: /개인정보가 없는 빈 서식/ });
  await file.setInputFiles({ name: "참가 양식.hwpx", mimeType: "application/vnd.hancom.hwpx", buffer });
  await expect(title).toHaveValue("참가 양식");
  await title.fill(custom);
  await expect(add.getByText(custom, { exact: true })).toBeVisible();
  await confirmed.check();
  await button(add, "미리보기").click();
  const preview = dialog(page, custom + " 미리보기");
  await expect(preview.getByRole("img", { name: "한글 서식 1쪽" })).toBeVisible({ timeout: 20000 });
  expect(state.storage.size).toBe(0);
  expect(state.calls.filter(op => !["list", "catalog"].includes(op))).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(confirmed).toBeChecked();
  await expect(add.getByLabel("카테고리")).toHaveValue(category);
  await save(add, custom);
  await expect(card(page, custom)).toBeVisible();
  await page.reload();
  await expect(registered(page, 1)).toBeVisible();
  const folders = forms(page).getByRole("navigation", { name: "서식 폴더" });
  await expect(button(folders, /인사·복무/)).toHaveAttribute("aria-pressed", "true");
  await expect(unregistered(page, 3)).toBeVisible();
  await button(folders, /전체 서식/).click();
  await expect(unregistered(page, 39)).toBeVisible();
  await button(forms(page).getByRole("navigation", { name: "서식 폴더" }), /인사·복무/).click();
  await unregistered(page, 3).click();
  await expect(cards(page)).toHaveCount(3);
  await expect(card(page, custom)).toHaveCount(0);
  await registered(page, 1).click();
  await expect(cards(page)).toHaveCount(1);
  await search(page).fill("출장");
  await expect(cards(page)).toHaveCount(0);
  await search(page).fill("연수 신청");
  const added = card(page, custom);
  await expect(added).toContainText("참가 양식.hwpx");
  await page.screenshot({ path: info.outputPath("registered-1149.png"), animations: "disabled" });
  expect(state.calls).not.toContain("download");
  const open = button(added, "미리보기");
  await page.route("**/storage/v1/object/hwasun-work-forms/**", route =>
    route.fulfill({ status: 400, json: { statusCode: "404", error: "not_found", message: "Object not found" } }),
    { times: 1 });
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(preview.getByRole("alert")).toContainText("미리보기에 필요한 원본을 불러오지 못했습니다");
  await expect(preview.getByRole("img")).toHaveCount(0);
  await button(preview, "다시 시도").click();
  await expect(preview.getByRole("img", { name: "한글 서식 1쪽" })).toBeVisible({ timeout: 20000 });
  await page.screenshot({ path: info.outputPath("preview-hwpx-1149.png"), animations: "disabled" });
  await preview.getByText("이 쪽의 글자 보기", { exact: true }).click();
  await expect(preview.locator(".wf-hangul-text")).toContainText(leave);
  await fits(preview);
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(state.storage.get(state.catalog[0].versions[0].file.path)).toEqual(buffer);
});

test("320px에서 정보만 바꾼 기본 서식과 파일 등록을 구분하고 최신판을 미리 본 후 직접 복사한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const state = await setupForms(page);
  const editor = dialog(page, "서식 수정");
  await button(card(page, leave), "수정").click();
  await editor.getByLabel("제목", { exact: true }).fill(custom);
  await save(editor, custom);
  const item = card(page, custom);
  await unregistered(page, 3).click();
  await expect(item).toBeVisible();
  expect(state.catalog[0].versions).toHaveLength(0);
  await button(item, "수정").click();
  const previous = { name: "처음 등록.csv", mimeType: "text/csv", buffer: Buffer.from("No,Item\n1,Sample\n") };
  await save(editor, custom, previous);
  await expect(item).toContainText("1판");
  const latest = await workbook();
  await button(item, "수정").click();
  await button(editor, "미리보기").click();
  const preview = dialog(page, custom + " 미리보기");
  await expect(preview.getByRole("table")).toContainText("Sample");
  await button(preview, "돌아가기").click();
  await save(editor, custom, latest);
  await expect(item).toContainText("2판");
  await page.reload();
  await registered(page, 1).click();
  await expect(cards(page)).toHaveCount(1);
  const folder = forms(page).getByRole("combobox", { name: "업무 분류" });
  await folder.selectOption(category);
  await search(page).fill("최신 서식");
  await expect(item).toBeVisible();
  await fits(item);
  await page.screenshot({ path: info.outputPath("registered-320.png"), animations: "disabled" });
  await button(item, "미리보기").click();
  await expect(preview.getByRole("table")).toContainText(bookText);
  await expect(preview.getByRole("table")).not.toContainText("Sample");
  await expect(preview.getByText(bookText, { exact: true })).toBeInViewport({ ratio: 0.95 });
  await fits(preview);
  await page.screenshot({ path: info.outputPath("preview-xlsx-320.png"), animations: "disabled" });
  await button(preview, "닫기").click();
  await expect(button(item, custom + " 즐겨찾기 추가")).toBeVisible();
  await button(item, custom + " 내 폴더에 복사").click();
  const copy = dialog(page, "내 폴더에 복사");
  await expect(copy.getByLabel("파일 제목")).toHaveValue(custom);
  await copy.getByLabel("새 폴더 이름").fill("내 연수 자료");
  await button(copy, "복사").click();
  await expect(copy).toHaveCount(0);
  await expect(forms(page).locator(".wf-list-file")).toContainText(custom);
  expect(state.folders).toMatchObject([{ scope: "private", name: "내 연수 자료" }]);
  expect(state.files).toMatchObject([{ title: custom, folderId: state.folders[0].id, name: latest.name }]);
  expect(state.storage.get(state.files[0].path)).toEqual(latest.buffer);
  expect(state.catalog[0].versions.map(v => v.version)).toEqual([2, 1]);
  expect(state.storage.get(state.catalog[0].versions[1].file.path)).toEqual(previous.buffer);
  await fits(forms(page));
});

test("등록한 PDF 제목을 눌러 두 쪽을 넘긴 뒤 작성기로 전환해도 원본은 그대로다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setupForms(page);
  const doc = await PDFDocument.create();
  for (const n of [1, 2]) doc.addPage([595, 842]).drawText("Blank form " + n, { x: 48, y: 710 });
  const buffer = Buffer.from(await doc.save());
  await button(forms(page), "서식 추가").click();
  const add = dialog(page, "서식 추가");
  await add.getByLabel("카테고리").fill(category);
  await add.getByLabel("제목", { exact: true }).fill(custom);
  await save(add, custom, { name: "참가 양식.pdf", mimeType: "application/pdf", buffer });
  const item = card(page, custom);
  await expect(item).toContainText("참가 양식.pdf");
  await button(item, custom).click();
  const preview = dialog(page, custom + " 미리보기");
  await expect(preview.getByRole("img", { name: "PDF 1쪽" })).toBeVisible({ timeout: 20000 });
  await button(preview, "다음 쪽").click();
  await expect(preview.getByRole("img", { name: "PDF 2쪽" })).toBeVisible();
  await expect(button(preview, "다음 쪽")).toBeDisabled();
  await fits(preview);
  await page.screenshot({ path: info.outputPath("preview-pdf-390.png"), animations: "disabled" });
  await button(preview, "PDF 작성").click();
  const editor = dialog(page, "PDF 작성");
  await expect(button(editor, "PDF에 글자 놓기")).toBeVisible({ timeout: 20000 });
  await button(editor, "닫기").click();
  await expect(editor).toHaveCount(0);
  expect(state.calls.filter(op => op === "commit")).toHaveLength(1);
  expect([...state.storage.values()]).toEqual([buffer]);
});

test("직원이 미리보기를 여는 도중 권한이 회수되면 내용을 표시하지 않고 개인 폴더도 만들지 않는다", async ({ page }) => {
  const state = await setupForms(page, "staff");
  await expect(card(page, leave)).toBeVisible();
  const { name, mimeType: mime, buffer } = await workbook();
  const id = randomUUID(), path = accessFixtureIds.project + "/" + id;
  const file = { id, name, title: custom, mime, path, folderId: state.staging.id, size: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"), uploadedAt: new Date().toISOString(), revision: 1 };
  state.catalogFiles.push(file);
  state.storage.set(path, buffer);
  state.catalog.push({ id: randomUUID(), title: custom, group: category, description: "", rank: 1,
    revision: 1, versions: [{ version: 1, file }] });
  await page.reload();
  const item = card(page, custom);
  await expect(item).toBeVisible();
  await expect(button(item, "수정")).toHaveCount(0);
  // Return the bytes but revoke access before the client revalidates the catalogue.
  await page.route("**/storage/v1/object/**", async route => {
    expect(new URL(route.request().url()).pathname.endsWith("/" + path)).toBe(true);
    state.setDenied(true);
    await route.fulfill({ body: buffer, contentType: mime });
  });
  await button(item, "미리보기").click();
  await expect(forms(page).getByRole("alert")).toContainText("권한");
  await expect(item).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(bookText)).toHaveCount(0);
  expect(state.calls.filter(op => !["list", "catalog"].includes(op))).toEqual([]);
  expect(state.files).toHaveLength(0);
  expect(state.folders).toHaveLength(0);
});

test("직원은 별표와 별개로 기본 서식을 내 폴더에 직접 복사하고 그 사본을 미리 본다", async ({page}) => {
  await page.setViewportSize({width:320,height:760});
  const state=await setupForms(page,"staff");
  const item=card(page,leave);
  const folder=button(item,leave+" 내 폴더에 복사");
  await expect(folder).toBeEnabled();
  await folder.focus();
  await page.keyboard.press("Enter");
  const copy=dialog(page,"내 폴더에 복사");
  await expect(copy.getByLabel("파일 제목")).toHaveValue(leave);
  await page.keyboard.press("Escape");
  await expect(folder).toBeFocused();
  expect(state.files).toHaveLength(0);
  expect(state.folders).toHaveLength(0);
  await folder.click();
  await button(copy,"복사").click();
  await expect(copy).toHaveCount(0);
  const row=forms(page).locator(".wf-list-file");
  await expect(row).toContainText(leave+".hwpx");
  expect(state.files).toHaveLength(1);
  expect(state.folders).toMatchObject([{scope:"private"}]);
  await button(row,"미리보기").click();
  const preview=dialog(page,leave+" 미리보기");
  await expect(preview.getByRole("img",{name:"한글 서식 1쪽"})).toBeVisible({timeout:20000});
  await fits(preview);
  await button(preview,"닫기").click();
  await button(forms(page),/^기본 서식/).click();
  await expect(button(item,leave+" 즐겨찾기 추가")).toBeVisible();
  await expect(registered(page,0)).toBeVisible();
});
