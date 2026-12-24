import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { accessFixtureIds as ids, accessFixturePermissions, loginAccessActor } from "../account-access-route-fixture";
import { rolePageFixtureSnapshot } from "../role-page-fixture";
import { copyIds, libraryFixture } from "./library-fixture";

const rpc = "**/rest/v1/rpc/portal_library_reader_report_v1";
const reader = "합성 한가람", otherReader = "합성 김새봄";
const longTitle = "우리마을의사계절과숲속에서만나는작은생명들".repeat(5);
const returnedTitle = "어느 여름의 기록";
const privateData = /SYNTHETIC_PRIVATE|HSL-SYNTHETIC|010[- ]?0000[- ]?000[359]|합성후기원문|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/iu;
const analysisTab = (page: Page) => page.getByRole("button", { name: "대여 분석", exact: true });
const readerButton = (page: Page, name = reader) => page.getByRole("button", { name: name + " 대여 내역 보기", exact: true });
const nationalComparison = /전국 성인|국민독서실태조사|종이책 1\.3권/u;
type Query = {
  kind: "readers" | "loans"; asOf: string; from?: string; search?: string;
  borrowerId?: string; offset: number; limit: number;
};

const shiftDay = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
function startMonth(day: string, monthsBack: number) {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - monthsBack, 1)).toISOString().slice(0, 10);
}

async function openReport(page: Page, paged = false) {
  const service = await libraryFixture(page);
  // Only synthetic report UI tests opt in, on a local Vite module response.
  await page.route(/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/src\/library-report-release\.ts(?:\?.*)?$/, async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    const source = await response.text();
    const marker = "const readerReportEnabled = false;";
    expect(response.ok()).toBe(true);
    expect(source).toContain(marker);
    await route.fulfill({ response, body: source.replace(marker, "const readerReportEnabled = true;") });
  });
  const today = seoulToday(), first = startMonth(today, 2), latest = shiftDay(today, -2);
  const loans = [
    { loanId: "77000000-0000-4000-8000-000000000051", bookId: copyIds[0], bookNumber: "19-1",
      title: longTitle, author: "합성 글쓴이", kdcClassification: "480", loanedAt: latest + "T02:00:00Z",
      returnedAt: null, dueDate: shiftDay(latest, 7), hasReview: false },
    { loanId: "77000000-0000-4000-8000-000000000052", bookId: copyIds[1], bookNumber: "22",
      title: returnedTitle, author: "합성 지은이", kdcClassification: "813", loanedAt: first + "T02:00:00Z",
      returnedAt: shiftDay(first, 3) + "T02:00:00Z", dueDate: shiftDay(first, 7), hasReview: true },
  ];
  // Keep private content behind the separate book-review API. A report only needs the Boolean.
  const returned = loans[1];
  service.history.set(returned.bookId, [{ id: returned.loanId, borrowerName: reader, bookSelection: "qr",
    loanedAt: returned.loanedAt, returnedAt: returned.returnedAt }]);
  service.feedbackByLoan.set(returned.loanId, { review: "합성후기원문", recommend: true });
  if (paged) {
    const middle = startMonth(today, 1);
    loans.splice(1, 0, { ...returned, loanId: "77000000-0000-4000-8000-000000000053",
      loanedAt: middle + "T02:00:00Z", returnedAt: shiftDay(middle, 3) + "T02:00:00Z",
      dueDate: shiftDay(middle, 7), hasReview: false });
  }
  const overdue = { ...loans[0], loanId: "77000000-0000-4000-8000-000000000054",
    bookId: "77000000-0000-4000-8000-000000000055", bookNumber: "24", title: "합성 별빛 도서",
    loanedAt: shiftDay(today, -8) + "T02:00:00Z", dueDate: shiftDay(today, -1) };
  const main = { borrowerId: ids.learner, name: reader, loanCount: loans.length, activeCount: 1,
    returnedCount: loans.length - 1, reviewCount: 1, firstLoanDate: first, lastLoanDate: latest,
    annualLoans: loans.length, latestTitle: longTitle };
  const single = { borrowerId: ids.otherLearner, name: otherReader, loanCount: 1, activeCount: 1, returnedCount: 0,
    reviewCount: 0, firstLoanDate: shiftDay(today, -8), lastLoanDate: shiftDay(today, -8), annualLoans: 1, latestTitle: overdue.title };
  const people = paged ? [single, ...Array.from({ length: 24 }, (_, i) => ({
    ...single, borrowerId: `78000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, name: `합성 독자 ${i + 1}`,
  })), main] : [main, single];
  const state = { queries: [] as Query[], fail: false };
  await page.route(rpc, route => {
    const request = route.request();
    const token = request.headers().authorization?.replace(/^Bearer /i, "");
    expect(request.method()).toBe("POST");
    expect(JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub).toBe(ids.operator);
    const body = request.postDataJSON(), q: Query = body.p_query;
    expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids.operator, p_query: q });
    state.queries.push(q);
    if (state.fail) return route.fulfill({ status: 500, json: { code: "XX000", message: "SYNTHETIC_PRIVATE_ERROR" } });
    if (q.kind === "loans") {
      expect(q).toMatchObject({ offset: 0, limit: 100 });
      expect([ids.learner, ids.otherLearner]).toContain(q.borrowerId);
      const entries = q.borrowerId === ids.otherLearner ? [overdue] : loans;
      return route.fulfill({ json: { total: entries.length, loans: entries } });
    }
    expect(q.kind).toBe("readers");
    expect(q.borrowerId).toBeUndefined();
    expect([25, 100]).toContain(q.limit);
    expect(q.offset).toBeGreaterThanOrEqual(0);
    expect(q.offset % q.limit).toBe(0);
    const readers = people.filter(person => person.name.includes(q.search ?? ""));
    const sum = (key: "loanCount" | "activeCount" | "reviewCount") => readers.reduce((n, row) => n + row[key], 0);
    return route.fulfill({ json: { readers: readers.slice(q.offset, q.offset + q.limit), total: readers.length,
      totalLoans: sum("loanCount"), totalActive: sum("activeCount"), totalReviews: sum("reviewCount") } });
  });
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  await expect(analysisTab(page)).toBeVisible();
  expect(state.queries).toHaveLength(0);
  await analysisTab(page).click();
  await expect(readerButton(page, otherReader)).toBeVisible();
  expect(state.queries).toMatchObject([{ kind: "readers", asOf: today, offset: 0, limit: 25 }]);
  expect(state.queries[0].from).toBeUndefined();
  expect(state.queries[0].search ?? "").toBe("");
  return { state, today, service, overdue };
}

async function selectReader(page: Page, queries: Query[], name = reader) {
  const before = queries.length;
  await readerButton(page, name).click();
  await expect(page.locator(".lr-loans")).toBeVisible();
  await expect(page.getByLabel("대여자 검색", { exact: true })).toBeHidden();
  expect(queries.slice(before)).toMatchObject([{ kind: "loans", offset: 0, limit: 100,
    borrowerId: name === reader ? ids.learner : ids.otherLearner }]);
}

async function printReport(page: Page, name: "대여자 목록 출력" | "개인 보고서 출력", queries: Query[], offset = 0) {
  const paper = page.locator("body > article.lb-reader-print");
  await expect(paper).toHaveCount(0);
  await page.evaluate(() => {
    delete document.documentElement.dataset.readerPrinted;
    window.print = () => {
      document.documentElement.dataset.readerPrinted = String(document.querySelectorAll("body > article.lb-reader-print").length);
    };
  });
  const before = queries.length;
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-reader-printed", "1");
  expect(queries.slice(before)).toMatchObject(name === "대여자 목록 출력" ?
    [{ kind: "readers", offset: 0, limit: 100 }] :
    [{ kind: "readers", offset, limit: 25 }, { kind: "loans", borrowerId: ids.learner, offset: 0, limit: 100 }]);
  await page.emulateMedia({ media: "print" });
  let text: string;
  try {
    await expect(paper).toBeVisible();
    await expect(page.locator("body > :visible")).toHaveCount(1);
    await expect(paper.locator("button:visible, input:visible, textarea:visible")).toHaveCount(0);
    text = await paper.innerText();
    expect(text).not.toMatch(privateData);
    expect(text).not.toMatch(nationalComparison);
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await page.emulateMedia({ media: "screen" });
  }
  await expect(paper).toHaveCount(0);
  return text;
}

for (const width of [1149, 390, 320]) {
  test(`the released administrator tab stays disabled without fetching reader data at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1149 ? 909 : 844 });
    const service = await libraryFixture(page);
    let reports = 0;
    await page.route(rpc, route => { reports++; return route.fulfill({ status: 403, json: { code: "42501" } }); });
    await page.route("**/rest/v1/rpc/portal_library_shelf_audit_v2", route => {
      expect(route.request().postDataJSON()).toMatchObject({
        p_project_id: ids.project, p_expected_actor_id: ids.operator, p_action: "list",
      });
      return route.fulfill({ json: { sessions: [] } });
    });
    await loginAccessActor(page, "operator");
    await page.goto("/?view=operations-library");
    const nav = page.getByRole("navigation", { name: "도서 업무" });
    const stage = (name: string) => nav.getByRole("button", { name, exact: true });
    const disabled = nav.getByRole("button", { name: /대여 분석.*준비중/u });
    const ledger = stage("도서대장"), audit = stage("서가 점검");
    const search = page.getByRole("searchbox", { name: "도서 찾기", exact: true });
    const report = page.locator("#operations-library .lr-report, body > article.lb-reader-print");
    await expect(search).toBeVisible();
    await expect(nav.getByRole("button")).toHaveCount(5);
    await expect(disabled).toBeVisible();
    await expect(disabled).toBeDisabled();
    await expect(disabled).toHaveJSProperty("disabled", true);
    await expect(disabled).not.toHaveAttribute("aria-current", "page");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

    // Tab must skip the unavailable action in both directions.
    await audit.focus();
    await page.keyboard.press("Tab");
    await expect(disabled).not.toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(audit).toBeFocused();
    // Force a real pointer click past Playwright's disabled-control guard.
    await disabled.click({ force: true });
    await expect(ledger).toHaveAttribute("aria-current", "page");
    await ledger.focus();
    await disabled.evaluate((button: HTMLButtonElement) => { button.focus(); button.click(); });
    await expect(ledger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(search).toBeVisible();
    await expect(report).toHaveCount(0);
    expect(reports).toBe(0);

    for (const [button, content] of [
      [stage("QR 라벨"), page.getByRole("group", { name: "QR 라벨 작업" })],
      [stage("대여·반납"), page.getByRole("region", { name: "도서 대여·반납" })],
      [audit, page.getByRole("region", { name: "서가 점검", exact: true })],
      [ledger, search],
    ] as const) {
      await button.click();
      await expect(button).toHaveAttribute("aria-current", "page");
      await expect(content).toBeVisible();
      await expect(disabled).toBeDisabled();
      await expect(report).toHaveCount(0);
    }
    expect(reports).toBe(0);
    expect(service.commands).toHaveLength(0);
  });
}

test("an administrator prints the list and an isolated reader report at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { today, state, service } = await openReport(page);
  const workspace = page.locator("#operations-library");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  await expect(page.getByLabel("기준일", { exact: true })).toHaveValue(today);
  await expect(page.getByLabel("시작일", { exact: true })).toHaveValue("");
  await expect(workspace).toContainText(otherReader);
  await expect(workspace).not.toContainText(privateData);
  await expect.poll(fits).toBe(true);
  const list = await printReport(page, "대여자 목록 출력", state.queries);
  expect(list).toContain(reader);
  expect(list).toContain(otherReader);
  await selectReader(page, state.queries);
  await expect(workspace).toContainText(returnedTitle);
  expect(state.queries.at(-1)).toMatchObject({ kind: "loans", asOf: today, borrowerId: ids.learner });
  await expect(page.getByRole("button", { name: "대여자 목록 출력" })).toBeHidden();
  await expect(workspace).not.toContainText(otherReader);
  await expect(workspace).not.toContainText(privateData);
  for (const value of [reader, longTitle, "대여 중", "반납", "후기 작성", "대여 경향", "월평균 대여"])
    await expect(workspace).toContainText(value);
  await expect(workspace).not.toContainText(nationalComparison);
  await expect(workspace.locator(".lr-survey, .lr-charts")).toHaveCount(0);
  const rows = workspace.locator(".lr-loans tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: longTitle })).toContainText(shiftDay(today, 5));
  await expect(rows.filter({ hasText: longTitle })).toContainText("반납 기한");
  // Two loans across three calendar months, including a month with no checkouts.
  await expect(workspace).toContainText(/0\.7\s*권/u);
  await expect.poll(fits).toBe(true);
  const beforeFilter = state.queries.length;
  await page.getByRole("button", { name: "반납 완료 1건", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(returnedTitle);
  await expect(rows).toContainText("작성");
  await page.getByRole("button", { name: "전체 2건", exact: true }).click();
  await expect(rows).toHaveCount(2);
  expect(state.queries).toHaveLength(beforeFilter);
  // Browser print outside the explicit report action cannot expose a reader's history.
  await page.emulateMedia({ media: "print" });
  try {
    await expect(page.locator(".lr-report")).toBeHidden();
    await expect(page.locator("body > article.lb-reader-print")).toHaveCount(0);
  } finally { await page.emulateMedia({ media: "screen" }); }
  const individual = await printReport(page, "개인 보고서 출력", state.queries);
  for (const value of [reader, returnedTitle, "대여 중", "반납", "후기 작성"]) expect(individual).toContain(value);
  expect(individual).not.toContain(otherReader);
  expect(individual).not.toContain("합성 별빛 도서");
  await page.getByRole("button", { name: "목록으로", exact: true }).click();
  await expect(readerButton(page)).toBeFocused();
  expect(service.reads).not.toContain("reviews");
  expect(service.reads).not.toContain("borrowers");
  expect(service.commands).toHaveLength(0);
});

test("reader report applies the entered search and dates on request and recovers from a failed read", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const { state, today } = await openReport(page);
  const asOf = shiftDay(today, -1), from = startMonth(asOf, 3);
  const search = page.getByLabel("대여자 검색", { exact: true });
  const submit = page.getByRole("button", { name: "조회", exact: true });
  const workspace = page.locator("#operations-library");
  const before = state.queries.length;
  await search.fill("한가람");
  await expect(readerButton(page)).toBeHidden();
  await expect(workspace.locator(".lr-readers")).toBeHidden();
  await page.getByLabel("기준일", { exact: true }).fill(asOf);
  await page.getByLabel("시작일", { exact: true }).fill(from);
  expect(state.queries).toHaveLength(before);
  state.fail = true;
  await submit.click();
  await expect(workspace.getByRole("alert")).toBeVisible();
  await expect(workspace).not.toContainText(privateData);
  expect(state.queries.at(-1)).toMatchObject({ kind: "readers", asOf, from, search: "한가람", offset: 0, limit: 25 });
  await expect(search).toHaveValue("한가람");
  state.fail = false;
  const retry = page.waitForResponse(rpc);
  await submit.click();
  expect((await retry).ok()).toBe(true);
  await expect(workspace.getByRole("alert")).toBeHidden();
  await expect(readerButton(page)).toBeVisible();
  await expect(workspace).not.toContainText(otherReader);
  expect(state.queries.at(-1)).toMatchObject({ kind: "readers", asOf, from, search: "한가람", offset: 0, limit: 25 });
  await selectReader(page, state.queries);
  await expect(workspace).toContainText(returnedTitle);
  expect(state.queries.at(-1)).toMatchObject({ kind: "loans", asOf, from, borrowerId: ids.learner });
  await expect(workspace).toContainText(/0\.5\s*권/u);
  await page.getByRole("button", { name: "목록으로", exact: true }).click();
  await expect(readerButton(page)).toBeFocused();
  const beforeDateChange = state.queries.length;
  await page.getByLabel("기준일", { exact: true }).fill(today);
  await expect(readerButton(page)).toBeHidden();
  await expect(workspace.locator(".lr-readers")).toBeHidden();
  expect(state.queries).toHaveLength(beforeDateChange);
});

test("one overdue checkout shows its due date without averages, insights or charts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { state, overdue } = await openReport(page);
  await selectReader(page, state.queries, otherReader);
  const report = page.locator(".lr-report");
  const rows = report.locator(".lr-loans tbody tr");
  await expect(rows).toHaveCount(1);
  for (const text of [overdue.title, overdue.dueDate, "반납 기한", "기한 지남"]) await expect(rows).toContainText(text);
  await expect(report.locator(".lr-metrics, .lr-charts, .lr-insight, .lr-survey")).toHaveCount(0);
  await expect(report).not.toContainText(/월평균|대여 경향/u);
  await expect(report).not.toContainText(nationalComparison);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("the 26th reader opens three loans and returns to the same row on the second page", async ({ page }) => {
  const { state } = await openReport(page, true);
  const entries = page.getByRole("button", { name: /대여 내역 보기$/u });
  await expect(entries).toHaveCount(25);
  await expect(readerButton(page)).toHaveCount(0);
  const list = await printReport(page, "대여자 목록 출력", state.queries);
  expect(list).toContain(reader);
  expect(list).toContain(otherReader);
  await expect(entries).toHaveCount(25);
  const before = state.queries.length;
  await page.getByRole("button", { name: "다음 페이지", exact: true }).click();
  await expect(readerButton(page)).toBeVisible();
  await expect(entries).toHaveCount(1);
  expect(state.queries.slice(before)).toMatchObject([{ kind: "readers", offset: 25, limit: 25 }]);
  await selectReader(page, state.queries);
  await expect(page.locator(".lr-loans tbody tr")).toHaveCount(3);
  await expect(page.locator(".lr-charts")).toBeVisible();
  await expect(page.locator(".lr-metrics")).toContainText("월평균 대여");
  const paper = await printReport(page, "개인 보고서 출력", state.queries, 25);
  expect(paper).toContain(reader);
  expect(paper).not.toContain(otherReader);
  await page.getByRole("button", { name: "목록으로", exact: true }).click();
  await expect(readerButton(page)).toBeFocused();
  await expect(entries).toHaveCount(1);
  await expect(readerButton(page, otherReader)).toHaveCount(0);
});

for (const tester of [false, true]) {
  test(`${tester ? "a scoped library tester" : "a staff member with loan access"} cannot open or preload reader reports`, async ({ page }) => {
    const service = await libraryFixture(page, "staff", tester ? [] : undefined);
    service.staff.permissions.inventory = { read: true, write: true, delete: false };
    service.staff.permissions.learners.read = !tester;
    if (tester) {
      service.accounts.accounts.delete(ids.staff);
      const permissions = accessFixturePermissions();
      permissions.inventory = { read: true, write: true, delete: false };
      const project = { id: ids.project, label: "합성 실습 기관", code: "", mode: "staff", canManage: false,
        accountRevision: 1, instructorId: null, permissions, workScope: "library-inventory" };
      await page.route("**/rest/v1/rpc/portal_account_entry", route => route.fulfill({ json: {
        contractVersion: "account-access-1", actorId: ids.staff, institutions: [], projects: [project], requests: [],
      } }));
      await page.route("**/rest/v1/rpc/portal_role_page_read_v5", route => route.fulfill({ json: {
        ...rolePageFixtureSnapshot({ actorId: ids.staff, projectId: ids.project, allowedPages: ["operations-inventory"] }),
        workScope: "library-inventory",
      } }));
    }
    let reports = 0;
    await page.route(rpc, route => { reports++; return route.fulfill({ status: 403, json: { code: "42501" } }); });
    await loginAccessActor(page, "staff");
    await page.goto("/?view=operations-library");
    await page.getByRole("button", { name: "대여·반납", exact: true }).click();
    await expect(page.getByRole("region", { name: "도서 대여·반납" })).toBeVisible();
    await expect(page.getByRole("button", { name: /대여 분석/u })).toHaveCount(0);
    expect(service.reference.discoveries > 0).toBe(tester);
    expect(reports).toBe(0);
  });
}
