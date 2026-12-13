import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { randomUUID } from "node:crypto";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, createCase, day, names, seedMap } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

async function openReport(page: Page) {
  const map = await connect(page, "staff", workflowSqlService());
  const report = map.locator("details.work-map-meeting");
  await report.locator("summary").focus();
  await page.keyboard.press("Enter");
  const list = report.getByRole("table", { name: "회의용 업무 목록" });
  await expect(list).toBeVisible();
  return { map, report, list };
}

async function printAndCompare(page: Page, rows: string[][], minPages: number) {
  // Use a checked-in Korean typeface on runners without system Hangul
  // fonts. Assert the extracted characters from the actual printed PDF.
  const face = await readFile("vendor/rhwp/rhwp-studio/public/fonts/NotoSansKR-Regular.woff2");
  await page.evaluate(async encoded => {
    const font = new FontFace("Noto Sans CJK KR", "url(data:font/woff2;base64," + encoded + ")");
    (document.fonts as FontFaceSet & { add(font: FontFace): void }).add(await font.load());
    await document.fonts.ready;
    window.print = () => window.dispatchEvent(new Event("beforeprint"));
  }, face.toString("base64"));
  await page.getByRole("button", { name: "요약 인쇄·PDF" }).click();
  await page.emulateMedia({ media: "print" });
  const copy = page.locator("body > .work-map-meeting-print");
  await expect(copy).toBeVisible();
  const logo = copy.getByRole("img", {name: "화순장애인평생교육원"});
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate(e => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(copy).toContainText("캘린더 업무 " + rows.length + "건");
  await expect(copy).toContainText("기준일 " + day);
  await expect(copy).toContainText("조회 ");
  await expect(copy).toContainText("인쇄 ");
  await expect(copy.locator("button,input,select,a,nav")).toHaveCount(0);
  await expect(page.getByRole("button", {name:"요약 인쇄·PDF"})).toHaveCount(0);
  expect(await cells(copy.locator("table"))).toEqual(rows);
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const bytes = await page.pdf({ printBackground: true, preferCSSPageSize: true });
  const pdf = await PDFDocument.load(bytes);
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true });
  try {
    const paper = await loading.promise;
    let text = "";
    for (let i = 1; i <= paper.numPages; i++) {
      const content = await (await paper.getPage(i)).getTextContent();
      const section = content.items.map(item => "str" in item ? item.str : "").join("").replace(/\s/gu, "");
      expect(section).toContain("저장된연결");
      text += section;
    }
    expect(text).not.toMatch(/월간업무브리핑|마감3일전|요약인쇄·PDF|지도검색/);
    expect(text).toContain("캘린더업무" + rows.length + "건");
    if (rows.length === 3) {
      expect(paper.numPages).toBe(1);
      expect(text).not.toContain(names.extra.replace(/\s/gu, ""));
    } else expect(text).toContain("끝18");
  } finally { await loading.destroy(); }
  expect(pdf.getPageCount()).toBeGreaterThanOrEqual(minPages);
  for (const sheet of pdf.getPages()) {
    expect(Math.abs(sheet.getWidth() - 841.89)).toBeLessThan(2);
    expect(Math.abs(sheet.getHeight() - 595.28)).toBeLessThan(2);
  }
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(copy).toHaveCount(0);
}
const cells = (table: import("@playwright/test").Locator) => table.locator("tbody tr").evaluateAll(entries =>
  entries.map(row => Array.from(row.children, cell => cell.textContent!.trim())));

test("meeting list opens a recorded relation by ID, restores the map and prints the same filtered calendar rows", async ({ page, browser }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 360, height: 780 });
  await seedMap();
  const other = await browser.newContext({ viewport: { width: 320, height: 740 } });
  try {
    const { map, report, list } = await openReport(page);
    const rows = list.locator("tbody tr");
    await expect(rows).toHaveCount(4);
    const search = map.getByLabel("지도 검색");
    await search.fill(names.ledger);
    await expect(rows).toHaveCount(3);
    await expect(report).not.toContainText(names.extra);
    const target = list.getByRole("button", { name: /^하위 \d+\. 월별 급간식 관리대장$/ });
    await expect(target).toHaveCount(1);
    await target.focus();
    const scroll = () => report.locator(".work-map-meeting-rows").evaluate(root => [root.scrollTop, window.scrollY]);
    const before = await scroll();
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", {name: names.ledger, exact:true});
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "닫기", exact: true }).first().click();
    await expect(drawer).toHaveCount(0);
    await expect(target).toBeFocused();
    await expect(search).toHaveValue(names.ledger);
    await expect.poll(scroll).toEqual(before);
    for (const width of [320,360,390]) {
      await page.setViewportSize({ width, height: 780 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      expect(await report.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await printAndCompare(page, await cells(list), 1);
    await expect(search).toHaveValue(names.ledger);
    await search.fill("없는 업무 검색");
    await expect(report).toContainText("0건");
    await expect(report.getByRole("button", { name:"요약 인쇄·PDF" })).toBeDisabled();
    await expect(report).not.toContainText(names.ledger);
    const peer = await other.newPage();
    const restricted = await connect(peer,"applicant",workflowSqlService());
    const restrictedReport = restricted.locator("details.work-map-meeting");
    await restrictedReport.locator("summary").click();
    await restricted.getByLabel("지도 검색").fill(names.expense);
    await expect(restrictedReport).toContainText("0건");
    await expect(restrictedReport.getByRole("button", { name: "요약 인쇄·PDF" })).toBeDisabled();
    for (const title of Object.values(names)) await expect(restricted).not.toContainText(title);
  } finally { await other.close(); await db.close(); }
});

test("a long meeting uses every visible duty and neutral band references without inventing a dependency", async ({page}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1440, height: 940 });
  const { extra } = await seedMap();
  try {
    const peer = await createCase("교육 자료 제출 현황");
    await call("portal_staff_workflow_map_related_v1",randomUUID(),extra,peer,1,1,[],0,false,null);
    for(let i=1;i<=18;i++) await createCase("보고서 " + i + " " + "교육과정별 출결과 일지의 원본 연결 확인 ".repeat(4) + "끝 " + i);
    const { map, report, list } = await openReport(page);
    await expect(list.locator("tbody tr")).toHaveCount(23);
    await expect(list.getByRole("button", { name: /^관련 \d+\. 교육 자료 제출 현황$/ })).toHaveCount(1);
    await expect(report).not.toContainText(/(상위|하위) \d+\. 교육 자료 제출 현황/);
    await expect(list).toContainText("끝 18");
    await printAndCompare(page, await cells(list), 2);
    await map.getByRole("tab", {name:"화이트보드",exact:true}).click();
    await expect(report).toContainText("현재 펼친 묶음만");
    const limited = await cells(list);
    expect(limited.length).toBeLessThan(23);
    await expect(report.locator("summary")).toContainText(limited.length + "건");
  } finally { await db.close(); }
});

test("the manager's meeting follows the selected institution and assignee, including empty results", async ({ page }) => {
  test.setTimeout(90000);
  await seedMap();
  try {
    // Local PGlite fixture only, using the same manager fixture as the workflow SQL tests.
    await db.query("insert into auth.users values ($1)", [ids.operator]);
    await db.query("insert into public.portal_memberships values ($1,$2,'coordinator')", [ids.project, ids.operator]);
    await db.query("insert into public.portal_foundation_operators values ($1,$2,true)", [ids.project, ids.operator]);
    const map = await connect(page, "operator", workflowSqlService());
    const scope = page.getByRole("group", { name: "업무 범위", exact: true });
    await scope.getByRole("button", { name: "전체 업무", exact: true }).click();
    const report = map.locator("details.work-map-meeting");
    await report.locator("summary").click();
    await expect(report).toContainText("기관 전체");
    const rows = report.locator("tbody tr");
    await expect(rows).toHaveCount(4);
    const who = page.getByRole("combobox", { name: /담당자별 보기/u });
    await who.selectOption(ids.applicant);
    await expect(rows).toHaveCount(0);
    await expect(report.getByRole("button", { name: "요약 인쇄·PDF" })).toBeDisabled();
    await expect(report).not.toContainText(names.ledger);
    await who.selectOption(ids.staff);
    await expect(rows).toHaveCount(4);
    await expect(report).toContainText("담당 교육 담당");
    await expect(report).toContainText(names.expense);
    await scope.getByRole("button", {name:"내 업무",exact:true}).click();
    await expect(rows).toHaveCount(0);
  } finally { await db.close(); }
});
