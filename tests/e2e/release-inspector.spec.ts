import { expect, test } from "@playwright/test";

const record = {
  schemaVersion: 1, kind: "build_source_record",
  repository: "hwasun-admin-team/hwasun-admin-platform",
  projectId: "appgprj_6ae94f0251048191b9645ccf5f5eca2d",
  githubSha: "a".repeat(40), sitesSha: "b".repeat(40), sourceTree: "c".repeat(40),
  builtAt: "2026-11-05T12:00:00.000Z", entryScripts: ["/assets/current-fixture.js"],
};

test("the optional source record checks only its public path and leaves unsaved work in place", async ({ page }) => {
  const calls: { path: string; authorization: string | undefined; accept: string | undefined }[] = [];
  await page.route("**/release.json", async route => {
    const headers = route.request().headers();
    calls.push({ path: new URL(route.request().url()).pathname, authorization: headers.authorization, accept: headers.accept });
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(record) });
  });
  await page.goto("/?view=education-journal");
  await page.getByLabel("가상 활동 내용", { exact: true }).fill("게시본을 확인해도 유지할 가상 미저장 활동입니다.");
  const panel = page.locator(".release-inspector");
  await expect(panel).not.toHaveAttribute("open", "");
  expect(calls).toEqual([]);
  await panel.locator("summary").click();
  expect(calls).toEqual([]);
  // Test-owned DOM represents a loaded, hashed production entry. Changing an already
  // executed script's src attribute does not execute a replacement module.
  await page.evaluate(() => {
    const scripts = Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'));
    scripts.forEach((script, index) => { if (index) script.remove(); else script.src = "/assets/current-fixture.js"; });
  });
  await panel.getByRole("button", { name: "게시본 기록 새로 확인", exact: true }).click();
  await expect(panel.locator('[data-release-comparison="same"]')).toBeVisible();
  await expect(panel).toContainText(record.githubSha);
  await expect(panel).toContainText(record.sitesSha);
  await expect(panel).toContainText("실제 배포 성공, 로그인 권한, 공동 자료 교환은 각각의 검증 결과");
  await expect(panel.getByRole("link")).toHaveAttribute("href", `https://github.com/hwasun-admin-team/hwasun-admin-platform/commit/${record.githubSha}`);
  await expect(page.getByLabel("가상 활동 내용", { exact: true })).toHaveValue("게시본을 확인해도 유지할 가상 미저장 활동입니다.");
  expect(calls).toEqual([{ path: "/release.json", authorization: undefined, accept: "application/json" }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await expect(panel).toBeHidden();
});

test("a new server record warns an older open tab without reloading or discarding a draft", async ({ page }) => {
  await page.route("**/release.json", route => route.fulfill({ contentType: "application/json", body: JSON.stringify(record) }));
  await page.goto("/?view=education-journal");
  const draft = "다른 소스가 게시돼도 자동으로 지우지 않는 가상 초안입니다.";
  await page.getByLabel("가상 활동 내용", { exact: true }).fill(draft);
  const panel = page.locator(".release-inspector");
  await panel.locator("summary").click();
  await panel.getByRole("button", { name: "게시본 기록 새로 확인", exact: true }).click();
  await expect(panel.locator('[data-release-comparison="different"]')).toContainText("작성한 작업을 저장한 뒤 새로고침");
  await expect(page.getByLabel("가상 활동 내용", { exact: true })).toHaveValue(draft);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("missing or unexpected records give a retryable fallback without exposing values or blocking the workroom", async ({ page }) => {
  let invalid = false;
  await page.route("**/release.json", route => invalid
    ? route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...record, token: "FAKE_DO_NOT_DISPLAY" }) })
    : route.fulfill({ status: 404, contentType: "text/html", body: "<main>not found</main>" }));
  await page.goto("/?view=budget-workspace");
  const panel = page.locator(".release-inspector");
  await panel.locator("summary").click();
  const refresh = panel.getByRole("button", { name: "게시본 기록 새로 확인", exact: true });
  await refresh.click();
  await expect(panel).toContainText("게시본 기록을 읽지 못했습니다");
  await expect(refresh).toBeEnabled();
  invalid = true;
  await refresh.click();
  await expect(panel).toContainText("게시본 기록을 읽지 못했습니다");
  await expect(panel).not.toContainText("FAKE_DO_NOT_DISPLAY");
  await expect(page.getByRole("heading", { name: "예산 작업실", exact: true })).toBeVisible();
  await page.locator('[data-budget-form="request"]').getByLabel("가상 품의 제목", { exact: true }).fill("기록 조회 실패 후 가상 품의");
  await expect(page.locator("#budget-draft-notice")).toContainText("미저장 편집");
});
