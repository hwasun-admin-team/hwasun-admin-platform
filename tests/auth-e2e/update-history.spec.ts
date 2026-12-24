import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { replyRolePageRead } from "../role-page-fixture";
import { chooseProject, goTo } from "../ui-navigation";
import { actors, educationOrigin, mockSharedEducation, projects } from "./education-shared-fixture";

const scope = { projectId: projects.first, actorId: actors.a };
const params = { p_project_id: scope.projectId, p_expected_actor_id: scope.actorId };
const rpc = educationOrigin + "/rest/v1/rpc/";
type Entry = { date: string; title: string; changes: string[] };

async function login(page: Page, access: "publisher" | "reader" | "blocked", entries: Entry[] = []) {
  const canPublish = access === "publisher";
  const api = await mockSharedEducation(page, canPublish ? "coordinator" : "reviewer");
  const writes: { p_request_id: string; p_entries: Entry[] }[] = [];
  const reads: unknown[] = [];
  const snapshot = () => ({ ...scope, canPublish, entries });
  await page.route(rpc + "portal_account_entry", route =>
    route.fulfill({ json: { contractVersion: "account-access-1", actorId: actors.a, projects: [], requests: [], institutions: [] } }));
  if (canPublish) {
    // Approved directors now land on the dashboard before opening history.
    await page.route(rpc + "portal_attendance_today_count", route => {
      expect(route.request().postDataJSON()).toEqual({ p_project_id: scope.projectId, p_actor_id: scope.actorId });
      return route.fulfill({ json: 0 });
    });
    await page.route(rpc + "portal_leave_read_v4", route => {
      expect(route.request().postDataJSON()).toEqual(params);
      return route.fulfill({ status: 403, json: { code: "42501", message: "Leave access not provided" } });
    });
  }
  if (!canPublish) {
    await page.route(rpc + "portal_role_page_read_v5", route => replyRolePageRead(route, {
      ...scope, role: "staff", allowedPages: access === "blocked" ? ["roadmap"] : ["roadmap", "handoff"],
    }));
  }
  await page.route(rpc + "portal_update_history_read", route => {
    const body = route.request().postDataJSON();
    reads.push(body);
    expect(body).toEqual(params);
    return route.fulfill({ json: snapshot() });
  });
  await page.route(rpc + "portal_update_history_publish", route => {
    const body = route.request().postDataJSON();
    writes.push(body);
    expect(canPublish).toBe(true);
    expect(body).toMatchObject(params);
    if (writes.length === 1) return route.fulfill({ status: 500, json: { code: "XX000", message: "Synthetic failure" } });
    entries.unshift(...body.p_entries);
    return route.fulfill({ json: snapshot() });
  });
  await page.goto("/?view=account");
  await page.locator("#login-form [name=email]").fill("a@example.invalid");
  await page.locator("#auth-password").fill("synthetic-document-fixture-password");
  await page.locator("#login-form button[type=submit]").click();
  await chooseProject(page, scope.projectId);
  expect(reads).toEqual([]);
  return { writes, reads, unexpected: api.unexpected };
}

test("one manual upload preserves two dated notes on failure and prints just the selected day on A4", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const api = await login(page, "publisher");
  await goTo(page, "로드맵");
  await expect(page.getByRole("heading", { name: "프로젝트 나무 · 작업 로드맵" })).toBeVisible();
  expect(api.reads).toEqual([]);
  await goTo(page, "업데이트 이력");
  await expect(page).toHaveURL(/view=update-history/);
  const history = page.locator(".update-history");
  const report = history.locator(".uh-report");
  await history.getByRole("button", { name: "이력 작성" }).press("Enter");
  const editor = history.locator(".uh-editor");
  const input = editor.getByRole("textbox", { name: "변경 사항" });
  await expect(input).toBeFocused();
  const notes = "2026-12-13 | 달력 인쇄\n- 월별 일정을 인쇄할 수 있습니다.\n\n2026-12-12 | 물품 조회\n- 분류별로 검색할 수 있습니다.";
  await input.fill(notes);
  expect(api.writes).toHaveLength(0);
  const upload = editor.getByRole("button", { name: /업로드/ });
  await upload.click();
  await expect.poll(() => api.writes.length).toBe(1);
  await expect(upload).toBeEnabled();
  await expect(input).toHaveValue(notes);
  expect(api.writes[0].p_request_id).toMatch(/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i);
  expect(api.writes[0].p_entries).toEqual([
    { date: "2026-12-13", title: "달력 인쇄", changes: ["월별 일정을 인쇄할 수 있습니다."] },
    { date: "2026-12-12", title: "물품 조회", changes: ["분류별로 검색할 수 있습니다."] },
  ]);
  await upload.click();
  await expect(editor).toBeHidden();
  expect(api.writes).toHaveLength(2);
  expect(api.writes[1]).toEqual(api.writes[0]);
  await expect(report).toContainText(/달력 인쇄[\s\S]*물품 조회/);
  await history.getByLabel("시작일").fill("2026-12-12");
  await history.getByLabel("종료일").fill("2026-12-12");
  await expect(report).not.toContainText("달력 인쇄");
  await expect(report).toContainText("물품 조회");
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.printRequested = "true";
      window.dispatchEvent(new Event("beforeprint"));
    };
  });
  const print = history.getByRole("button", { name: "A4 인쇄" });
  await print.click();
  await expect(page.locator("body")).toHaveAttribute("data-print-requested", "true");
  await page.emulateMedia({ media: "print" });
  await expect(report).toBeVisible();
  await expect(report).toContainText("분류별로 검색할 수 있습니다.");
  await expect(print).toBeHidden();
  await expect(page.locator("#admin-sidebar")).toBeHidden();
  const pdf = await PDFDocument.load(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
  expect(pdf.getPageCount()).toBe(1);
  const { width, height } = pdf.getPage(0).getSize();
  expect(Math.abs(width - 595.28)).toBeLessThan(2);
  expect(Math.abs(height - 841.89)).toBeLessThan(2);
  expect(api.unexpected).toEqual([]);
});

test("a reviewer can read long Korean summaries and print on mobile without a publishing action", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const change = "가나다라마바사아자차카타파하".repeat(7);
  const api = await login(page, "reader", [{ date: "2026-12-12", title: "모바일 조회", changes: [change] }]);
  await goTo(page, "업데이트 이력");
  const history = page.locator(".update-history");
  await expect(history.locator(".uh-report")).toContainText(change);
  await expect(history.getByRole("button", { name: "A4 인쇄" })).toBeEnabled();
  await expect(history.getByRole("button", { name: "이력 작성" })).toHaveCount(0);
  await expect(history.locator(".uh-editor")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(api.writes).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

test("a denied direct link neither displays nor requests the project history", async ({ page }) => {
  const api = await login(page, "blocked");
  await page.goto("/?view=update-history");
  await page.getByLabel("프로젝트 선택").selectOption(scope.projectId);
  await expect(page.locator("#role-page-access-gate")).toBeVisible();
  await expect(page.locator(".update-history")).toHaveCount(0);
  expect(api.reads).toEqual([]);
  expect(api.writes).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

test("mobile manual drafts survive navigation and never appear in the printout", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const api = await login(page, "publisher", [{ date: "2026-12-10", title: "조회 기록", changes: ["기존 내용"] }]);
  await goTo(page, "업데이트 이력");
  const history = page.locator(".update-history");
  await history.getByRole("button", { name: "이력 작성" }).click();
  const text = history.getByLabel("변경 사항", { exact: true });
  await text.fill("2026-02-30 | 없는 날짜\n- 올리면 안 되는 항목");
  await history.getByRole("button", { name: "업로드" }).click();
  await expect(history.getByRole("alert")).toContainText("날짜");
  await text.fill("<b>임시 초안</b>\n두 번째 항목");
  await expect(history.locator(".uh-preview li")).toHaveCount(2);
  await expect(history.locator(".uh-preview b")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await text.press("Escape");
  await expect(history.getByRole("button", { name: "이어서 작성" })).toBeFocused();
  await goTo(page, "로드맵");
  await expect(page.locator(".update-history")).toHaveCount(0);
  await goTo(page, "업데이트 이력");
  await history.getByRole("button", { name: "이어서 작성" }).click();
  await expect(text).toHaveValue("<b>임시 초안</b>\n두 번째 항목");
  await page.emulateMedia({ media: "print" });
  await expect(history.locator(".uh-editor")).toBeHidden();
  await expect(history.locator(".uh-print-heading")).toBeVisible();
  await expect(history.locator(".uh-report")).toContainText("기존 내용");
  expect(api.writes).toEqual([]);
});

test("long updates continue onto the next A4 sheet with all lines and no navigation", async ({page}) => {
  const entries = Array.from({ length: 4 }, (_, i) => ({
    date: "2026-12-" + (14-i), title: "회차 " + (i+1),
    changes: Array.from({ length: 10 }, (_, n) => "가".repeat(220) + " 끝 " + (n+1)),
  }));
  await login(page, "reader", entries);
  await goTo(page, "업데이트 이력");
  await expect(page.locator(".uh-report li")).toHaveCount(40);
  await page.emulateMedia({media:"print"});
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({data: new Uint8Array(await page.pdf({preferCSSPageSize: true}))});
  try {
    const pdf = await task.promise;
    expect(pdf.numPages).toBeGreaterThan(1);
    let text = "";
    for (let i=1; i<=pdf.numPages; i++) {
      const sheet = await pdf.getPage(i);
      expect(Math.abs(sheet.view[2]-595.28)).toBeLessThan(2);
      expect(Math.abs(sheet.view[3]-841.89)).toBeLessThan(2);
      const items = (await sheet.getTextContent()).items;
      const pageText = items.map(item => "str" in item ? item.str : "").join("");
      expect(pageText.trim()).not.toBe("");
      text += pageText;
    }
    expect(text.match(/가/g)).toHaveLength(8800);
    expect(text).not.toContain("로드맵");
  } finally { await task.destroy(); }
});
