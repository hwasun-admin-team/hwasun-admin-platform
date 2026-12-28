import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { setupForms } from "./work-forms-fixture";

const filename = "공동으로 사용하는 교육운영 점검 기록 빈 양식.pdf";
const bytes = "%PDF-1.7\nSYNTHETIC BLANK\n%%EOF\n";
const mime = "application/pdf";
const app = (page: Page) => page.locator(".wf-app");
const pane = (page: Page) => app(page).locator(".wf-files");
const row = (page: Page) => pane(page).locator(".wf-list-file");
const button = (where: Locator, name: string | RegExp) =>
  where.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });

async function drop(page: Page, names = [filename]) {
  const dataTransfer = await page.evaluateHandle(({ names, bytes, mime }) => {
    const data = new DataTransfer();
    for (const name of names) data.items.add(new File([bytes], name, { type: mime }));
    return data;
  }, { names, bytes, mime });
  try {
    for (const event of ["dragenter", "dragover", "drop"]) {
      await pane(page).dispatchEvent(event, { dataTransfer });
    }
  } finally {
    await dataTransfer.dispose();
  }
}

async function open(page: Page, role: "operator" | "staff", scope: "shared" | "private") {
  const state = await setupForms(page, role);
  await expect(app(page).locator(".wf-card").first()).toBeVisible();
  const folder = { id: randomUUID(), name: "교육 운영", revision: 1, scope };
  state.folders.push(folder);
  await page.reload();
  const tabs = app(page).getByRole("group", { name: "서식함 선택" });
  await button(tabs, scope === "shared" ? /^기관 공유/ : /^내 폴더/).click();
  const target = button(app(page).getByRole("group", { name: "폴더 선택" }), /교육 운영/);
  await target.click();
  await expect(target).toHaveAttribute("aria-pressed", "true");
  await expect(button(app(page), "새로고침")).toBeEnabled();
  return { state, folder };
}

test("개인 폴더에서 여러 파일의 동시 등록을 막고 선택한 한 파일의 설명과 일자를 표시한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const { state, folder } = await open(page, "staff", "private");
  const upload = dialog(page, "파일 올리기");
  await drop(page, ["첫째.pdf", "둘째.pdf"]);
  await expect(app(page).getByRole("alert")).toContainText("하나씩");
  await expect(upload).toHaveCount(0);
  await drop(page, ["지원하지 않는 파일.txt"]);
  await expect(pane(page).getByRole("alert")).toContainText("PDF");
  await expect(upload).toHaveCount(0);
  await drop(page);
  await expect(upload.getByLabel("파일 제목")).toHaveValue(filename.replace(/\.pdf$/, ""));
  await expect(upload.getByRole("checkbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(upload).toHaveCount(0);
  expect(state.commands.every(command => ["list", "catalog"].includes(command.op))).toBe(true);
  await drop(page);
  const title = "매주 점검하는 교육 진행 상황과 준비물 확인용";
  await upload.getByLabel("파일 제목").fill(title);
  await button(upload, "올리기").click();
  await expect(upload).toHaveCount(0);
  await expect(row(page).getByRole("heading", { name: filename })).toBeVisible();
  await expect(row(page).locator(".wf-doc-note")).toHaveText(title);
  await expect(row(page).locator(".wf-doc-note")).toBeVisible();
  const centers = await row(page).locator(".wf-doc-name, .wf-doc-note, time, .wf-doc-actions").evaluateAll(nodes =>
    nodes.map(node => { const { top, height } = node.getBoundingClientRect(); return top + height / 2; }));
  expect(centers).toHaveLength(4);
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(2);
  expect(state.files).toMatchObject([{ name:filename, title, folderId:folder.id }]);
  await expect(row(page).locator("time")).toHaveAttribute("datetime", state.files[0].uploadedAt);
  await expect(row(page).locator("time")).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
  expect([...state.storage.values()]).toEqual([Buffer.from(bytes)]);
  await page.screenshot({path:info.outputPath("personal-files-1149.png"),animations:"disabled"});
  await page.setViewportSize({ width: 320, height: 760 });
  await button(row(page), "더보기").press("Enter");
  await expect(button(row(page), /파일 제목 변경/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await row(page).scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("personal-files-320.png"),animations:"disabled"});
});

test("기관 공유 전체 파일에서 끌어 놓아도 대상 폴더와 빈 서식을 확인해야 등록된다", async ({ page }) => {
  const { state, folder } = await open(page, "operator", "shared");
  await button(app(page).getByRole("group", { name: "폴더 선택" }), /^전체 파일/).click();
  await drop(page);
  const upload = dialog(page, "파일 올리기");
  const target = upload.getByRole("combobox", { name: /저장할 폴더/ });
  await target.selectOption(folder.id);
  const submit = button(upload, "올리기");
  await expect(submit).toBeDisabled();
  await upload.getByRole("checkbox").check();
  await expect(submit).toBeEnabled();
  expect(state.storage.size).toBe(0);
  expect(state.commands.every(command => ["list", "catalog"].includes(command.op))).toBe(true);
  await submit.click();
  await expect(row(page)).toContainText(filename);
  expect(state.files).toMatchObject([{ name:filename, folderId:folder.id }]);
  expect(state.calls.filter(op => op === "commit")).toHaveLength(1);
});

async function sharedSource(page: Page) {
  const { state, folder } = await open(page, "staff", "shared");
  const id = randomUUID(), path = ids.project + "/" + id;
  const file = { id, path, folderId: folder.id, title: "공용 확인서", name: filename, mime,
    size: Buffer.byteLength(bytes), sha256: createHash("sha256").update(bytes).digest("hex"),
    revision: 1, uploadedAt: "2026-12-24T16:00:00Z" };
  state.files.push({ ...file });
  state.storage.set(file.path, Buffer.from(bytes));
  await button(app(page), "새로고침").click();
  await expect(row(page)).toContainText(filename);
  await expect(row(page).locator("time")).toHaveText("2026-12-25");
  return { state, file };
}

test("직원의 공유 폴더 드롭은 등록을 열지 않고, 확인한 개인 사본만 새 파일로 만든다", async ({ page }) => {
  const { state, file } = await sharedSource(page);
  await drop(page);
  await expect(dialog(page, "파일 올리기")).toHaveCount(0);
  await expect(app(page).locator(".wf-heading")).not.toContainText("권한이 있는 직원이 함께 쓰는 빈 서식입니다.");
  await expect(button(pane(page), /파일 올리기|폴더 이름 변경/)).toHaveCount(0);
  await button(row(page), "더보기").click();
  await expect(button(row(page), /파일 제목 변경|목록에서 제외/)).toHaveCount(0);
  await button(row(page), "더보기").click();
  const copy = button(row(page), "내 폴더에 복사");
  await expect(copy).toBeEnabled();
  await copy.press("Enter");
  const modal = dialog(page, "내 폴더에 복사");
  await expect(modal.getByLabel("파일 제목")).toHaveValue(file.title);
  await page.keyboard.press("Escape");
  await expect(copy).toBeFocused();
  expect(state.calls.every(op => ["list", "catalog"].includes(op))).toBe(true);
  await copy.click();
  await modal.getByLabel("새 폴더 이름").fill("개인 교육 문서");
  await modal.getByLabel("파일 제목").fill("내 작성용");
  await button(modal, "복사").click();
  await expect(modal).toHaveCount(0);
  await expect(row(page)).toContainText("내 작성용");
  await expect(button(app(page), /^내 폴더\s*1$/)).toHaveAttribute("aria-pressed", "true");
  expect(state.folders).toMatchObject([{scope:"shared"}, {scope:"private",name:"개인 교육 문서"}]);
  expect(state.files).toHaveLength(2);
  const [personal, original] = state.files;
  expect(original).toEqual(file);
  expect(personal).toMatchObject({title:"내 작성용",folderId:state.folders[1].id,name:filename});
  expect(personal.id).not.toEqual(file.id);
  expect(state.storage.get(personal.path)).toEqual(Buffer.from(bytes));
  expect(state.storage.get(file.path)).toEqual(Buffer.from(bytes));
});

test("개인 사본 전송 중 공유 원본의 권한을 잃으면 파일이나 개인 폴더를 만들지 않는다", async ({ page }) => {
  const { state, file } = await sharedSource(page);
  await button(row(page), "내 폴더에 복사").click();
  await page.route("**/storage/v1/object/hwasun-work-forms/**", async route => {
    expect(route.request().method()).toBe("GET");
    state.setDenied(true);
    await route.fulfill({body:Buffer.from(bytes),contentType:mime});
  });
  await button(dialog(page, "내 폴더에 복사"), "복사").click();
  await expect(app(page).getByRole("alert")).toContainText("권한");
  await expect(pane(page)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(state.commands.every(command => ["list", "catalog"].includes(command.op))).toBe(true);
  expect(state.files).toEqual([file]);
  expect(state.folders).toHaveLength(1);
  expect(state.storage.size).toBe(1);
});
