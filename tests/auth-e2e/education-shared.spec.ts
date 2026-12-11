import { openLegacyWorkroom } from "../ui-navigation";
import { expect, test, type Page } from "@playwright/test";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { pdfFormFixture, downloadedBytes } from "../document-support/files";
import { mockDocuments as mockDocumentService } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

async function mockDocuments(
  page: Page,
  role: Parameters<typeof mockDocumentService>[1] = "coordinator",
) {
  const api = await mockDocumentService(page, role);
  await page.route(
    `${educationOrigin}/rest/v1/rpc/portal_account_entry`,
    async (route) => {
      const request = route.request();
      const token = request.headers().authorization?.replace(/^Bearer /i, "");
      expect(request.method()).toBe("POST");
      expect(token).toBeTruthy();
      const actorId = JSON.parse(
        Buffer.from(token!.split(".")[1], "base64url").toString(),
      ).sub;
      expect(Object.values(actors)).toContain(actorId);
      expect(request.postDataJSON()).toEqual({ p_expected_actor_id: actorId, p_include_signups: true, p_include_receiving: true });
      // Legacy document membership is not a managed business or operator grant.
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          contractVersion: "account-access-1",
          actorId,
          institutions: [],
          projects: [],
          requests: [],
        }),
      });
    },
  );
  return api;
}

const field = (page: Page) =>
  page.locator('.annotationLayer input[name="journal_note"]');
async function login(page: Page, name = "a") {
  await revealAccount(page);
  await page
    .getByLabel("이메일", { exact: true })
    .fill(`${name}@example.invalid`);
  await page
    .getByLabel("비밀번호", { exact: true })
    .fill("synthetic-document-fixture-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
}
async function openLibrary(page: Page) {
  await login(page);
  await chooseProject(page, projects.first);
  await goTo(page, "공동 교육일지 DEV");
  if (await page.locator(".document-raw-files > summary").isVisible()) await openLegacyWorkroom(page);
  await expect(page.locator("#document-library-status")).toContainText(
    "공동 보관함 ·",
  );
  await page.locator("#document-refresh").click();
}
async function openFile(
  page: Page,
  name = "local-document.pdf",
  bytes = pdfFormFixture(),
) {
  await openLegacyWorkroom(page);
  await page
    .locator("#document-upload")
    .setInputFiles({ name, mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#document-download")).toBeEnabled();
  await expect(field(page)).toBeVisible();
}

test("anonymous and nonmembers see no private library and legacy samples are never imported", async ({
  page,
}) => {
  const api = await mockDocuments(page),
    legacy = JSON.stringify({
      sessions: [{ id: "SESSION-A", activity: "LEGACY_MUST_NOT_UPLOAD" }],
    });
  await page.addInitScript(
    (value) => localStorage.setItem("hwasun-education-dev-v1", value),
    legacy,
  );
  await page.goto("/?view=education-shared");
  await openLegacyWorkroom(page);
  await expect(
    page.getByRole("heading", { name: "교육일지 작업실", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#document-list")).toContainText(
    "등록된 문서가 없습니다",
  );
  expect(api.reads).toEqual([]);
  expect(api.commands).toEqual([]);
  await login(page, "n");
  await expect(page.locator("#notice")).toContainText("참여 승인 대기");
  // Nonmembers have no development menu; direct navigation must still reveal no private material.
  await page.goto("/?view=education-shared");
  if (await page.locator(".document-raw-files > summary").isVisible()) await openLegacyWorkroom(page);
  await expect(page.locator("[data-shared-document]")).toHaveCount(0);
  await expect(page.locator("#document-save:enabled")).toHaveCount(0);
  await expect(page.locator("#document-upload")).toHaveCount(0);
  await expect(page.locator("#document-canvas > *")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(
    "LEGACY_MUST_NOT_UPLOAD",
  );
  expect(api.reads).toEqual([]);
  expect(api.commands).toEqual([]);
  expect(
    await page.evaluate(() => localStorage.getItem("hwasun-education-dev-v1")),
  ).toBe(legacy);
  expect(api.unexpected).toEqual([]);
  expect(api.portal.unexpected).toEqual([]);
});

for (const entry of ["header", "library"] as const) {
  test(`first login from the ${entry} preserves a private actual document without uploading it automatically`, async ({
    page,
  }) => {
    const api = await mockDocuments(page);
    await page.goto("/?view=education-shared");
    await openFile(page);
    await field(page).fill("PRIVATE_BEFORE_FIRST_LOGIN");
    if (entry === "library")
      await page
        .getByRole("link", { name: "로그인 · 프로젝트 선택", exact: true })
        .click();
    await login(page);
    await chooseProject(page, projects.first);
    await goTo(page, "공동 교육일지 DEV");
  if (await page.locator(".document-raw-files > summary").isVisible()) await openLegacyWorkroom(page);
    await expect(field(page)).toHaveValue("PRIVATE_BEFORE_FIRST_LOGIN");
    await expect(page.locator("[data-local-document]")).toHaveCount(1);
    expect(api.commands).toEqual([]);
    expect(api.objects.size).toBe(0);
  });
}

test("shared save stores the exact original and an edited version, which reloads into the document canvas", async ({
  page,
}) => {
  const api = await mockDocuments(page, "developer"),
    original = pdfFormFixture();
  await page.goto("/?view=education-shared");
  await openLibrary(page);
  await openFile(page, "actual-journal.pdf", original);
  await field(page).fill("EDITED_SHARED_DOCUMENT_VALUE");
  await page.locator("#document-save").click();
  await expect(page.locator("#document-notice")).toContainText(
    "버전 2을 저장했습니다",
  );
  expect(api.records.size).toBe(1);
  const record = [...api.records.values()][0],
    versions = api.versions.get(record.id)!;
  expect(versions).toHaveLength(2);
  expect(api.objects.get(versions[0].path)).toEqual(original);
  expect(api.objects.get(versions[1].path)?.equals(original)).toBe(false);
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  await expect(page.locator("[data-shared-document]")).toHaveCount(1);
  await page.reload();
  // Project choice is intentionally revalidated after a new browser load.
  await chooseProject(page, projects.first);
  await goTo(page, "공동 교육일지 DEV");
  if (await page.locator(".document-raw-files > summary").isVisible()) await openLegacyWorkroom(page);
  await expect(page.locator("[data-shared-document]")).toHaveCount(1);
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toHaveValue("EDITED_SHARED_DOCUMENT_VALUE");
  await page.locator(".document-history summary").click();
  await expect(page.locator("[data-document-version]")).toHaveCount(2);
  await page
    .locator("[data-document-version]")
    .filter({ hasText: /^원본 ·/ })
    .click();
  await expect(page.locator("#document-selected")).toContainText("버전 1");
  await expect(page.locator("#document-download")).toBeEnabled();
  const originalVersionDownload = page.waitForEvent("download");
  await page.locator("#document-download").click();
  expect(await downloadedBytes(await originalVersionDownload)).toEqual(
    original,
  );
  await expect(
    page.locator('.annotationLayer input[name="journal_note"]:enabled'),
  ).toHaveCount(0);
  await expect(page.locator("#document-save")).toBeDisabled();
  expect(api.unexpected).toEqual([]);
  expect(api.portal.unexpected).toEqual([]);
  expect(api.portal.operationsReads.length).toBeGreaterThan(0);
  expect(api.portal.operationsReads.every(read => read.actorId === actors.a && read.projectId === projects.first)).toBe(true);
});

test("reviewer can read actual pages but cannot edit forms or write a shared version", async ({
  page,
}) => {
  const api = await mockDocuments(page, "reviewer");
  api.seed();
  await page.goto("/?view=education-shared");
  await openLibrary(page);
  await page.locator("[data-shared-document]").click();
  await expect(page.locator("#document-download")).toBeEnabled();
  await expect(page.locator(".document-pdf-editor")).toBeVisible();
  await expect(page.locator("#document-save")).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "글상자", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator('.annotationLayer input[name="journal_note"]:enabled'),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "확대", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "확대", exact: true }).click();
  expect(api.commands).toEqual([]);
  expect(api.portal.operationsReads).toEqual([]);
  expect(api.portal.unexpected).toEqual([]);
});

test("a concurrent shared save preserves the working document and refuses to overwrite another version", async ({
  page,
}) => {
  const api = await mockDocuments(page);
  const record = api.seed();
  await page.goto("/?view=education-shared");
  await openLibrary(page);
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toHaveValue("SHARED_ORIGINAL");
  await field(page).fill("MY_UNSAVED_CONFLICT_COPY");
  api.concurrentSave(record.id);
  await page.locator("#document-save").click();
  await expect(page.locator("#document-notice")).toContainText(
    "다른 사람이 먼저 저장했습니다",
  );
  await expect(field(page)).toHaveValue("MY_UNSAVED_CONFLICT_COPY");
  await expect(page.locator("#document-save")).toBeDisabled();
  expect(api.versions.get(record.id)).toHaveLength(2);
  const download = page.waitForEvent("download");
  await page.locator("#document-download").click();
  const edited = await downloadedBytes(await download);
  expect(edited.byteLength).toBeGreaterThan(0);
  await page.locator("#document-refresh").click();
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toHaveValue("CONCURRENT_SAVED_VALUE");
  await expect(page.locator("[data-local-document]")).toHaveCount(1);
  await page.locator("[data-local-document]").click();
  await expect(field(page)).toHaveValue("MY_UNSAVED_CONFLICT_COPY");
  expect(api.versions.get(record.id)).toHaveLength(2);
});

test("a lost commit response blocks duplicate retry and leaves the saved version discoverable", async ({
  page,
}) => {
  const api = await mockDocuments(page);
  const record = api.seed();
  await page.goto("/?view=education-shared");
  await openLibrary(page);
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toBeVisible();
  await field(page).fill("UNCERTAIN_SAVED_VALUE");
  api.loseNextCommitResponse();
  await page.locator("#document-save").click();
  await expect(page.locator("#document-notice")).toContainText(
    "저장 응답을 확인하지 못했습니다",
  );
  await expect(page.locator("#document-save")).toBeDisabled();
  await expect(field(page)).toHaveValue("UNCERTAIN_SAVED_VALUE");
  expect(api.versions.get(record.id)).toHaveLength(2);
  await page.locator("#document-refresh").click();
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toHaveValue("UNCERTAIN_SAVED_VALUE");
  expect(api.versions.get(record.id)).toHaveLength(2);
});

test("membership revocation closes private documents and switching projects discards old private copies", async ({
  page,
}) => {
  const api = await mockDocuments(page);
  api.seed();
  api.seed(
    projects.second,
    "second-project.pdf",
    pdfFormFixture("SECOND_PROJECT_VALUE"),
  );
  await page.goto("/?view=education-shared");
  await openLibrary(page);
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toHaveValue("SHARED_ORIGINAL");
  await field(page).fill("OLD_SCOPE_PRIVATE_EDIT");
  await chooseProject(page, projects.second);
  await goTo(page, "공동 교육일지 DEV");
  if (await page.locator(".document-raw-files > summary").isVisible()) await openLegacyWorkroom(page);
  await expect(page.locator("[data-shared-document]")).toHaveCount(1);
  await expect(page.locator("#document-list")).toContainText(
    "second-project.pdf",
  );
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toHaveValue("SECOND_PROJECT_VALUE");
  api.revoke();
  await page.locator("#document-refresh").click();
  await expect(page.locator("#notice")).toContainText("접근 권한");
  await expect(page.locator("[data-shared-document]")).toHaveCount(0);
  await expect(page.locator("#document-canvas > *")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(
    "OLD_SCOPE_PRIVATE_EDIT",
  );
});
