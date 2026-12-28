import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { accessFixtureIds } from "../account-access-route-fixture";
import { setupForms } from "./work-forms-fixture";

const title = "외부 연수 참석 확인서";
const category = "연수 및 자체 교육";
const sample = (version: number) => ({
  name: "빈 양식 " + version + "판.pdf", mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.7\nSYNTHETIC BLANK " + version + "\n%%EOF\n"),
});
const app = (page: Page) => page.locator(".wf-app");
const card = (page: Page, text = title) => app(page).locator(".wf-card").filter({ hasText: text });
const button = (root: Locator, name: string) => root.getByRole("button", { name, exact: true });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });

async function chooseBlank(editor: Locator, version: number) {
  await editor.getByLabel("서식 파일", { exact: true }).setInputFiles(sample(version));
  await editor.getByRole("checkbox", { name: /개인정보가 없는 빈 서식/ }).check();
}

async function save(editor: Locator) {
  await button(editor, "저장").click();
  await expect(editor).toHaveCount(0);
}

async function checkDownload(page: Page, trigger: Locator, version: number) {
  const [file] = await Promise.all([page.waitForEvent("download"), trigger.click()]);
  expect(await file.failure()).toBeNull();
  expect(file.suggestedFilename()).toBe(sample(version).name);
  expect(await readFile(await file.path())).toEqual(sample(version).buffer);
}

test("서식을 맨 앞에 추가하고 새 폴더로 옮긴 뒤 이전 판만 삭제한다", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const state = await setupForms(page);
  await button(app(page), "서식 추가").click();
  const add = dialog(page, "서식 추가");
  await add.getByLabel("카테고리").fill("인사·복무");
  await add.getByLabel("위치").selectOption("0");
  await add.getByLabel("제목", { exact: true }).fill(title);
  await add.getByLabel("설명", { exact: true }).fill("교육 참여 확인용");
  await chooseBlank(add, 1);
  await save(add);
  await expect(app(page).locator(".wf-card").first()).toContainText(title);
  expect(state.catalog).toMatchObject([{ title, group: "인사·복무", description: "교육 참여 확인용",
    revision: 1, versions: [{ version: 1 }] }]);
  const entry = state.catalog[0], first = entry.versions[0].file;
  expect(first.folderId).toBe(state.staging.id);
  expect(state.folders).toHaveLength(0);
  expect(state.files).toHaveLength(0);

  const edit = dialog(page, "서식 수정");
  await button(card(page), "수정").click();
  await edit.getByLabel("카테고리").fill(category);
  await save(edit);
  await expect(card(page)).toContainText(category);
  expect(state.catalog).toMatchObject([{ id: entry.id, group: category, revision: 2, versions: [{ version: 1 }] }]);
  expect(state.calls.filter(op => op === "upload")).toHaveLength(1);
  expect(state.commands.filter(cmd => cmd.op === "saveTemplate")[1]).toMatchObject({ expectedRevision: 1, fileId: null });

  await button(card(page), "수정").click();
  await chooseBlank(edit, 2);
  await save(edit);
  await expect(card(page)).toContainText("2판");
  expect(entry.versions.map(v => v.version)).toEqual([2, 1]);
  await checkDownload(page, button(card(page), "다운로드 받기"), 2);
  await button(card(page), "버전 기록").click();
  const history = dialog(page, "버전 기록");
  await expect(button(history, "2판 삭제")).toHaveCount(0);
  await checkDownload(page, button(history, "1판 다운로드"), 1);
  page.once("dialog", alert => alert.accept());
  await button(history, "1판 삭제").click();
  await expect(history).toHaveCount(0);
  expect(entry.versions.map(v => v.version)).toEqual([2]);
  expect(state.archived.has(first.id)).toBe(true);
  expect(state.storage.get(first.path)).toEqual(sample(1).buffer);
  expect(state.calls).not.toContain("remove");
  await page.reload();
  await checkDownload(page, button(card(page), "다운로드 받기"), 2);
  await button(card(page), "버전 기록").click();
  await expect(button(history, "2판 다운로드")).toBeVisible();
  await expect(button(history, "1판 다운로드")).toHaveCount(0);
});

test("320px에서 기본 서식의 위치를 바꾸고 전송 실패 시 같은 파일로 다시 시도한다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const state = await setupForms(page);
  const trip = card(page, "출장결과보고서"), edit = dialog(page, "서식 수정");
  await button(trip, "수정").click();
  await edit.getByLabel("위치").selectOption("0");
  await save(edit);
  await expect(app(page).locator(".wf-card").first()).toContainText("출장결과보고서");
  expect(state.catalog).toMatchObject([{ id: "trip", revision: 1, versions: [] }]);
  expect(state.calls).not.toContain("catalogFolder");
  await button(trip, "수정").click();
  await chooseBlank(edit, 1);
  state.failNextUpload();
  await button(edit, "저장").click();
  await expect(edit.getByRole("alert")).toBeVisible();
  await expect(edit.getByLabel("제목", { exact: true })).toHaveValue("출장결과보고서");
  expect(state.catalog[0].versions).toHaveLength(0);
  await expect.poll(() => edit.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await button(edit, "다시 시도").click();
  await expect(edit).toHaveCount(0);
  const reservations = state.commands.filter(cmd => cmd.op === "prepare");
  expect(reservations).toHaveLength(2);
  expect(reservations[0].id).toBe(reservations[1].id);
  expect(state.catalogFiles).toHaveLength(1);
  await button(trip, "버전 기록").click();
  const history = dialog(page, "버전 기록");
  await expect(button(history, "기본 서식 다운로드")).toBeVisible();
  await expect(button(history, "1판 삭제")).toHaveCount(0);
  await checkDownload(page, button(history, "1판 다운로드"), 1);
});

test("열람 권한 직원은 현재판과 이전판을 내려받고 추가·수정·삭제할 수 없다", async ({ page }) => {
  const state = await setupForms(page, "staff");
  await expect(card(page, "연차 사용 신청서")).toBeVisible();
  const versions = [2, 1].map(version => {
    const { name, buffer, mimeType } = sample(version), id = randomUUID();
    const file = { id, name, title, folderId: state.staging.id, path: accessFixtureIds.project + "/" + id,
      size: buffer.length, mime: mimeType, sha256: createHash("sha256").update(buffer).digest("hex"),
      uploadedAt: new Date().toISOString(), revision: 1 };
    state.catalogFiles.push(file);
    state.storage.set(file.path, buffer);
    return { version, file };
  });
  state.catalog.push({ id: randomUUID(), title, group: category, description: "", rank: 1, revision: 2, versions });
  await page.reload();
  // Custom categories appear after the built-in categories and can be on a later page.
  await app(page).getByRole("searchbox", { name: "서식 검색" }).fill(title);
  await expect(card(page)).toBeVisible();
  await expect(button(app(page), "서식 추가")).toHaveCount(0);
  await expect(button(app(page), "수정")).toHaveCount(0);
  await checkDownload(page, button(card(page), "다운로드 받기"), 2);
  await button(card(page), "버전 기록").click();
  const history = dialog(page, "버전 기록");
  await checkDownload(page, button(history, "1판 다운로드"), 1);
  await expect(history.getByRole("button", { name: /삭제/ })).toHaveCount(0);
  expect(state.calls.filter(op => !["list", "catalog", "download"].includes(op))).toEqual([]);
});
