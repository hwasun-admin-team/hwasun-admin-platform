import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { setupForms } from "./work-forms-fixture";

const app = (page: Page) => page.locator(".wf-app");
const tabs = (page: Page) => app(page).getByRole("group", { name: "서식함 선택" });
const catalog = (page: Page) => app(page).getByRole("navigation", { name: "서식 폴더" });
const files = (page: Page) => app(page).getByRole("group", { name: "폴더 선택" });

test("교육운영 폴더와 필터는 새로고침 후 복원하고 검색어는 저장하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const state = await setupForms(page);
  const root = app(page);
  const education = catalog(page).getByRole("button", { name: /교육운영/ });
  await education.press("Enter");
  const search = root.getByRole("searchbox", { name: "서식 검색" });
  await root.getByRole("button", { name: "교육일지 즐겨찾기 추가" }).click();
  await root.getByRole("button", { name: /^즐겨찾기/ }).click();
  await root.getByRole("button", { name: /^미등록/ }).click();
  await search.fill("합성 검색 기록");
  await page.reload();
  await expect(education).toHaveAttribute("aria-pressed", "true");
  await expect(root.getByRole("button", { name: /^즐겨찾기/ })).toHaveAttribute("aria-pressed", "true");
  await expect(root.getByRole("button", { name: /^미등록/ })).toHaveAttribute("aria-pressed", "true");
  await expect(search).toHaveValue("");
  await expect(root.locator(".wf-card")).toHaveCount(1);
  await expect(root.locator(".wf-card")).toContainText("교육일지");
  expect(new URL(page.url()).search).toBe("?view=documents-templates");
  await catalog(page).getByRole("button", { name: /전체 서식/ }).click();
  await page.reload();
  await expect(catalog(page).getByRole("button", { name: /전체 서식/ })).toHaveAttribute("aria-pressed", "true");
  expect(state.commands.every(cmd => ["list","catalog"].includes(cmd.op))).toBe(true);
});

test("모바일에서 선택한 폴더보다 업무별 바로가기가 우선하며 분류를 다시 고르면 새 선택을 유지한다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await setupForms(page);
  const group = app(page).getByRole("combobox", {name:"업무 분류"});
  await group.selectOption("교육운영");
  await page.reload();
  await expect(group).toHaveValue("교육운영");
  await expect(app(page).locator(".wf-card")).toHaveCount(4);
  await page.goto("/?view=documents-templates&formSource=HR-05");
  await expect(app(page).locator(".wf-source")).toBeVisible();
  await expect(app(page).locator(".wf-card")).toHaveCount(2);
  await group.selectOption("기관운영");
  await expect(page).not.toHaveURL(/formSource/);
  await page.reload();
  await expect(group).toHaveValue("기관운영");
  await expect(app(page).locator(".wf-source")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("기본 목록에 없는 맞춤 분류는 최신 서식 조회가 끝난 후에만 존재 여부를 판단한다", async ({ page }) => {
  const state = await setupForms(page);
  await expect(catalog(page)).toBeVisible();
  state.catalog.push({id:"lesson", title:"교육일지", group:"추가한 서식 분류", description:"", rank:1, revision:1, versions:[]});
  await page.reload();
  const choice = catalog(page).getByRole("button", { name: /추가한 서식 분류/ });
  await choice.click();
  await page.reload();
  await expect(choice).toHaveAttribute("aria-pressed","true");
  await expect(app(page).locator(".wf-card")).toHaveCount(1);
  await expect(app(page).locator(".wf-card")).toContainText("교육일지");
  state.catalog.pop();
  await page.reload();
  await expect(catalog(page).getByRole("button", { name: /전체 서식/ })).toHaveAttribute("aria-pressed","true");
  await expect(choice).toHaveCount(0);
});

test("기관 공유와 내 폴더는 최신 권한으로 확인하고 사라진 폴더는 같은 탭의 전체 파일로 복구한다", async ({ page }) => {
  const state = await setupForms(page, "staff");
  await expect(catalog(page)).toBeVisible();
  state.folders.push({id:randomUUID(), name:"공유용 양식", scope:"shared", revision:1});
  state.folders.push({id:randomUUID(), name:"개인용 양식", scope:"private", revision:1});
  await page.reload();
  for(const [name, folder, canWrite] of [[/^기관 공유/,/공유용 양식/,false],[/^내 폴더/,/개인용 양식/,true]] as const){
    const tab = tabs(page).getByRole("button", {name});
    await tab.click();
    const choice = files(page).getByRole("button", {name:folder});
    await choice.click();
    await page.reload();
    await expect(tab).toHaveAttribute("aria-pressed","true");
    await expect(choice).toHaveAttribute("aria-pressed","true");
    await expect(app(page).getByRole("heading", {name:folder})).toBeVisible();
    await expect(app(page).getByRole("button", {name:/파일 올리기/})).toHaveCount(canWrite ? 1 : 0);
  }
  state.folders.pop();
  await page.reload();
  await expect(files(page).getByRole("button", {name:/전체 파일/})).toHaveAttribute("aria-pressed","true");
  await expect(tabs(page).getByRole("button", {name:/^내 폴더/})).toHaveAttribute("aria-pressed","true");
  await expect(app(page)).not.toContainText("개인용 양식");
  expect(state.commands.every(cmd => ["list","catalog"].includes(cmd.op))).toBe(true);
});
