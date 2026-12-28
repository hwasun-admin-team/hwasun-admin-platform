import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Locator, type Page, type TestInfo } from "@playwright/test";
import { unzipSync } from "fflate";
import { setupForms } from "./work-forms-fixture";

const leave = "연차 사용 신청서";
const sample = { name: "합성 양식.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nSYNTHETIC BLANK\n%%EOF\n") };
const app = (page: Page) => page.locator(".wf-app");
const button = (root: Locator, name: string | RegExp) => root.getByRole("button", { name, exact: typeof name === "string" });
const modal = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const title = (page: Page) => app(page).locator(".wf-card h3 > button").filter({ hasText: leave });
const row = (page: Page) => app(page).locator(".wf-list-file");
const shared = (page: Page) => button(app(page), /기관 공유\s*\d+/);
const mine = (page: Page) => button(app(page), /내 폴더\s*\d+/);

async function openForms(page: Page, role: "operator" | "staff" = "operator") {
  const state = await setupForms(page, role);
  await expect(app(page)).toBeVisible();
  await expect.poll(() => state.calls.includes("list")).toBe(true);
  await expect(button(app(page), /기본 서식\s*39/)).toBeVisible();
  return state;
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".portal-status-toast:visible")).toHaveCount(0, { timeout: 7000 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
}

async function download(page: Page, trigger: Locator): Promise<Download> {
  const [result] = await Promise.all([page.waitForEvent("download"), trigger.click()]);
  expect(await result.failure()).toBeNull();
  return result;
}

async function create(page: Page, name: string) {
  await button(app(page), /새 폴더/).click();
  const dialog = modal(page, "새 폴더");
  await dialog.getByLabel("폴더 이름", { exact: true }).fill(name);
  await button(dialog, "만들기").click();
  await expect(dialog).toHaveCount(0);
  await expect(app(page)).toContainText(name);
}

for (const width of [320, 1149]) {
  test("기본 서식 검색·즐겨찾기·미리보기와 개인 폴더 복사 " + width + "px", async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 320 ? 760 : 909 });
    const state = await openForms(page);
    const root = app(page);
    await expect(title(page)).toBeVisible();
    await capture(page, info, "base-" + width);
    const search = root.getByRole("searchbox", { name: "서식 검색" });
    await search.fill(leave);
    await expect(root.locator(".wf-card")).toHaveCount(1);
    await button(root, leave + " 즐겨찾기 추가").click();
    await search.clear();
    await button(root, /^즐겨찾기/).click();
    await expect(root.locator(".wf-card")).toHaveCount(1);
    await title(page).focus();
    await page.keyboard.press("Enter");
    const preview = modal(page, leave);
    await expect(preview).toBeVisible();
    await expect(preview.getByRole("table")).toBeVisible();
    await expect(preview.locator('a[href="?view=people-leave"]')).toHaveAttribute("rel", "noopener");
    await capture(page, info, "preview-" + width);
    const book = await download(page, button(preview, "엑셀 형식으로 저장"));
    expect(book.suggestedFilename()).toBe(leave + ".xlsx");
    const contents = unzipSync(await readFile(await book.path()));
    expect(new TextDecoder().decode(contents["xl/worksheets/sheet1.xml"])).toContain(leave);
    await page.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
    await expect(title(page)).toBeFocused();
    await title(page).click();
    await button(preview, "내 폴더에 복사").click();
    const copy = modal(page, "내 폴더에 복사");
    await copy.getByLabel("새 폴더 이름").fill("연차·출장 업무에 쓰는 개인 서식");
    await button(copy, "복사").click();
    await expect(copy).toHaveCount(0);
    await expect(row(page)).toContainText(leave);
    expect(state.folders).toMatchObject([{ scope: "private" }]);
    expect(state.files).toMatchObject([{ folderId: state.folders[0].id, name: leave + ".hwpx" }]);
    expect(state.calls.filter(op => op === "commit")).toHaveLength(1);
    if (width === 320) await row(page).evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(row(page)).toBeInViewport();
    await capture(page, info, "folder-" + width);
    await page.reload();
    await expect(mine(page)).toHaveAttribute("aria-pressed","true");
    await expect(row(page)).toContainText(leave);
    await button(root, /^기본 서식/).click();
    await button(root, /^즐겨찾기/).click();
    await expect(root.locator(".wf-card")).toHaveCount(1);
    await expect(button(root, leave + " 즐겨찾기 해제")).toBeVisible();
  });
}

test("기관 공유 관리자만 빈 양식을 올리고 실패한 전송을 같은 요청으로 재시도한다", async ({ page }) => {
  const state = await openForms(page);
  const root = app(page);
  await shared(page).click();
  await button(root, "승인본 확인").click();
  await expect(root.locator(".wf-approved")).toContainText("열람할 수 있는 승인본이 없습니다.");
  await create(page, "공용 양식");
  expect(state.folders).toMatchObject([{ scope: "shared", name: "공용 양식" }]);
  await button(root, /폴더 이름 변경/).click();
  const rename = modal(page, "폴더 이름 변경");
  await rename.getByLabel("폴더 이름", { exact: true }).fill("교육팀 공용 양식");
  await button(rename, "변경").click();
  await expect(rename).toHaveCount(0);
  await expect(root).toContainText("교육팀 공용 양식");

  await button(root, /파일 올리기/).click();
  const upload = modal(page, "파일 올리기");
  await upload.getByLabel("파일 선택").setInputFiles(sample);
  await expect(button(upload, "올리기")).toBeDisabled();
  await upload.getByRole("checkbox").check();
  state.failNextUpload();
  await button(upload, "올리기").click();
  await expect(upload.getByRole("alert")).toBeVisible();
  await expect(upload.getByLabel("파일 제목")).toHaveValue("합성 양식");
  expect(state.files).toHaveLength(0);
  await button(upload, "다시 시도").click();
  await expect(upload).toHaveCount(0);
  await expect(row(page)).toContainText("합성 양식");
  expect(state.files).toHaveLength(1);
  expect(state.commands.filter(cmd => cmd.op === "prepare").map(cmd => cmd.id)).toEqual([state.files[0].id, state.files[0].id]);
  expect(state.storage.size).toBe(1);

  await button(row(page), "더보기").click();
  await button(row(page), /파일 제목 변경/).click();
  const retitle = modal(page, "파일 제목 변경");
  await retitle.getByLabel("파일 제목").fill("검토한 교육 양식");
  await button(retitle, "변경").click();
  await expect(row(page)).toContainText("검토한 교육 양식");
  const original = await download(page, button(row(page), /받기/));
  expect(await readFile(await original.path())).toEqual(sample.buffer);

  await button(row(page), "더보기").click();
  await button(row(page), /목록에서 제외/).click();
  const archive = modal(page, "목록에서 제외");
  await expect(archive).toContainText("원본은 서버에 보존");
  await button(archive, "목록에서 제외").click();
  await expect(row(page)).toHaveCount(0);
  expect(state.files).toHaveLength(0);
  expect(state.storage.size).toBe(1);
  await button(root, /빈 폴더 삭제/).click();
  const remove = modal(page, "빈 폴더 삭제");
  await button(remove, "삭제").click();
  await expect(remove).toHaveCount(0);
  expect(state.folders).toHaveLength(0);
});

test("직원은 공유 폴더를 읽기만 하고 개인 폴더 전송만 취소할 수 있다", async ({ page }) => {
  const state = await openForms(page, "staff");
  state.folders.push({ id: randomUUID(), scope: "shared", name: "기관 공용", revision: 1 });
  await page.reload();
  await shared(page).click();
  await expect(app(page)).toContainText("기관 공용");
  await button(app(page), /기관 공용/).click();
  await expect(app(page).locator(".wf-approved")).toHaveCount(0);
  await expect(button(app(page), /새 폴더|파일 올리기|폴더 이름 변경|빈 폴더 삭제/)).toHaveCount(0);
  await mine(page).click();
  await create(page, "내 보관함");
  await button(app(page), /파일 올리기/).click();
  const upload = modal(page, "파일 올리기");
  await upload.getByLabel("파일 선택").setInputFiles(sample);
  await expect(upload.getByRole("checkbox")).toHaveCount(0);
  state.failNextUpload();
  await button(upload, "올리기").click();
  await button(upload, "업로드 취소").click();
  await expect(upload).toHaveCount(0);
  const request = state.commands.find(cmd => cmd.op === "prepare")!;
  expect(state.commands).toContainEqual({ op: "cancel", id: request.id });
  expect(state.calls.indexOf("remove")).toBeGreaterThan(state.calls.indexOf("cancel"));
  expect(state.files).toHaveLength(0);
});

test("업무별 주소로 들어가도 허용된 화면만 관련 업무에 나타난다", async ({ page }) => {
  await openForms(page, "staff");
  await page.goto("/?view=documents-templates&formSource=HR-04");
  await title(page).click();
  await expect(modal(page, leave).locator('a[href="?view=people-leave"]')).toHaveCount(0);
  await expect(modal(page, leave).locator('a[href="?view=common-staff-duties"]')).toBeVisible();
});

test("출장·여비에서 연 서식함은 해당 업무의 두 서식만 묶고 전체 목록으로 돌아간다", async ({ page }) => {
  const state = await openForms(page);
  await page.goto("/?view=documents-templates&formSource=HR-05");
  const root = app(page);
  await expect(root.locator(".wf-source a")).toHaveAttribute("href", "?view=travel");
  await expect(root.locator(".wf-card")).toHaveCount(2);
  await expect(root.getByRole("button",{name:/묶음 받기/})).toHaveCount(0);
  await expect(button(root,"다운로드 받기")).toHaveCount(2);
  await button(root, "전체 보기").click();
  await expect(root.locator(".wf-source")).toHaveCount(0);
  const all = root.getByRole("group", { name: "파일 등록 여부" }).getByRole("button", { name: /^전체\s*39$/ });
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(title(page)).toBeVisible();
  expect(state.commands.every(cmd => ["list","catalog"].includes(cmd.op))).toBe(true);
});

test("조회 권한이 회수되면 개인 목록을 지우고 복구 후 재확인한다", async ({ page }) => {
  const state = await openForms(page, "staff");
  await mine(page).click();
  await create(page, "권한 변경 전 양식");
  // Let the post-create catalog read finish before revoking access on the next refresh.
  await expect(button(app(page), "새로고침")).toBeEnabled();
  state.setDenied(true);
  await button(app(page), "새로고침").click();
  await expect(app(page).getByRole("alert")).toContainText("권한");
  await expect(app(page)).not.toContainText("권한 변경 전 양식");
  await expect(app(page).locator(".wf-files")).toHaveCount(0);
  state.setDenied(false);
  await button(app(page), "다시 시도").click();
  await expect(app(page)).toContainText("권한 변경 전 양식");
});

test("차단된 계정은 직접 주소에서도 서식함이나 파일을 열 수 없다", async ({ page }) => {
  const state = await setupForms(page, "denied");
  await expect(page.locator("#role-page-access-gate")).toBeVisible();
  await expect(app(page)).toHaveCount(0);
  await expect(page.locator('[data-go="문서양식"]')).toHaveCount(0);
  expect(state.calls).toEqual([]);
});
