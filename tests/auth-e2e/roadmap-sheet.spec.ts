import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { januaryGuides } from "../../src/january-roadmap-guides";
import type { SheetDoc, SheetSnapshot } from "../../src/roadmap-sheet-model";
import { chooseProject, goTo } from "../ui-navigation";
import { actors, educationOrigin, mockSharedEducation, projects } from "./education-shared-fixture";

const rpc = educationOrigin + "/rest/v1/rpc/";
const params = { p_project_id: projects.first, p_expected_actor_id: actors.a };
const person = { id: actors.a, name: "합성담당", team: "교육팀" };
type Write = typeof params & { p_revision: number; p_document: SheetDoc };

async function login(page: Page) {
  const api = await mockSharedEducation(page, "coordinator");
  const writes: Write[] = [];
  const snapshot: SheetSnapshot = { document: null, revision: 0, canEdit: true, people: [person] };
  await page.route(rpc + "portal_account_entry", route =>
    route.fulfill({ json: { contractVersion: "account-access-1", actorId: actors.a, projects: [], requests: [], institutions: [] } }));
  await page.route(rpc + "portal_attendance_today_count", route => route.fulfill({ json: 0 }));
  await page.route(rpc + "portal_institution_calendar_read_v1", route =>
    route.fulfill({json:{projectId:projects.first,actorId:actors.a,canManage:false,events:[]}}));
  await page.route(rpc + "portal_leave_read_v4", route =>
    route.fulfill({ status: 403, json: { code: "42501", message: "Leave access not provided" } }));
  await page.route(rpc + "portal_roadmap_progress_v1", route => {
    expect(route.request().postDataJSON()).toEqual(params);
    return route.fulfill({ json: { canRegister: true, rows: [] } });
  });
  await page.route(rpc + "portal_roadmap_sheet_v1", route => {
    expect(route.request().method()).toBe("POST");
    const body = route.request().postDataJSON();
    expect(body).toMatchObject(params);
    if (body.p_document != null) {
      expect(body.p_revision).toBe(snapshot.revision);
      writes.push(body);
      if (writes.length === 1) return route.fulfill({ status: 500, json: { code: "XX000", message: "Synthetic failure" } });
      snapshot.document = body.p_document;
      snapshot.revision++;
    }
    return route.fulfill({ json: snapshot });
  });
  await page.addInitScript(() => {
    let requests = 0;
    window.print = () => {
      window.dispatchEvent(new Event("beforeprint"));
      document.body.dataset.printRequests = String(++requests);
    };
  });
  await page.goto("/?view=account");
  await page.locator("#login-form [name=email]").fill("a@example.invalid");
  await page.locator("#auth-password").fill("synthetic-document-fixture-password");
  await page.locator("#login-form button[type=submit]").click();
  await chooseProject(page, projects.first);
  await goTo(page, "로드맵");
  await expect(page).toHaveURL(/view=roadmap/);
  await page.getByRole("button", { name: "A4 업무 배분표 열기", exact: true }).click();
  return { writes, snapshot, unexpected: api.unexpected };
}

async function checkA4(page: Page, path: string, blank: boolean) {
  const pdf = await PDFDocument.load(await page.pdf({ path, preferCSSPageSize: true, printBackground: true }));
  expect(pdf.getPageCount()).toBeGreaterThan(0);
  if (blank) expect(pdf.getPageCount()).toBe(1);
  for (const sheet of pdf.getPages()) {
    const { width, height } = sheet.getSize();
    expect(Math.abs(width - 595.28)).toBeLessThan(2);
    expect(Math.abs(height - 841.89)).toBeLessThan(2);
  }
}

test("prints all twelve suggested projects on A4 without publishing any assignments", async ({page},testInfo)=>{
  await page.setViewportSize({width:1149,height:909});
  const api=await login(page);
  const board=page.locator("#roadmap-sheet-root");
  await expect(board.locator(".rs-groups button")).toHaveCount(12);
  await page.evaluate(()=>document.fonts.ready.then(()=>window.scrollTo(0,0)));
  await page.screenshot({path:testInfo.outputPath("sheet-initial.png")});
  await board.getByRole("button",{name:"현재 목록 인쇄"}).click();
  await page.emulateMedia({media:"print"});
  await expect(board.locator(".rs-print-entry")).toHaveCount(12);
  await checkA4(page,testInfo.outputPath("guides.pdf"),false);
  await page.emulateMedia({media:"screen"});
  await board.getByRole("button",{name:"빈 양식 인쇄"}).click();
  await page.emulateMedia({media:"print"});
  await checkA4(page,testInfo.outputPath("worksheet.pdf"),true);
  expect(api.writes).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

for (const width of [320, 1149]) {
  test("roadmap sheet keeps the assignment after a failed save and prints the list and a blank form at " + width + "px", async ({ page }, testInfo) => {
    test.setTimeout(80_000);
    await page.setViewportSize({ width, height: width === 320 ? 800 : 909 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const api = await login(page);
    const board = page.locator("#roadmap-sheet-root");
    const button = (name: string) => board.getByRole("button", { name, exact: true });
    const field = (name: string) => board.getByLabel(name, { exact: true });
    const category = "방학 중 환경 점검";
    const title = "강의실별 보조기기와 이동식 책상 배치 확인";
    const idea = "각 강의실의 이동 통로를 확인한다.\n담당자와 함께 점검표를 작성한다.";
    const dueOn = "2027-01-21";

    await button("분야 추가").press("Enter");
    await field("새 분야 이름").fill(category);
    await button("분야 만들기").click();
    await button("과제 추가").click();
    await field("과제명").fill(title);
    await field("아이디어와 다음 행동").fill(idea);
    await field("담당 팀").fill(person.team);
    await field("담당자").selectOption(person.id);
    await field("기한").fill(dueOn);
    await field("진행 상태").selectOption("진행");
    expect(api.writes).toHaveLength(0);

    const save = button("공용 저장");
    await save.click();
    await expect.poll(() => api.writes.length).toBe(1);
    await expect(save).toBeEnabled();
    await expect(field("과제명")).toHaveValue(title);
    await expect(field("아이디어와 다음 행동")).toHaveValue(idea);
    await expect(field("담당자")).toHaveValue(person.id);
    await expect(field("기한")).toHaveValue(dueOn);
    await expect(field("진행 상태")).toHaveValue("진행");
    expect(api.snapshot.document).toBeNull();
    await save.click();
    await expect.poll(() => api.snapshot.revision).toBe(1);
    expect(api.writes).toHaveLength(2);
    expect(api.writes[1]).toEqual(api.writes[0]);
    const { categories, items } = api.writes[1].p_document;
    const added = categories.find(row => row.title === category);
    expect(added).toBeDefined();
    expect(items.map(item => item.title)).toEqual(expect.arrayContaining(januaryGuides.map(guide => guide.title)));
    expect(items.filter(item => item.categoryId === added!.id)).toEqual([expect.objectContaining({
      title, idea, team: person.team, assigneeId: person.id, dueOn, status: "진행",
    })]);
    await expect(button("현재 목록 인쇄")).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await board.screenshot({ path: testInfo.outputPath("roadmap-board-" + width + ".png"), animations: "disabled" });

    const print = board.locator(".rs-print");
    for (const blank of [false, true]) {
      await button(blank ? "빈 양식 인쇄" : "현재 목록 인쇄").click();
      await expect(page.locator("body")).toHaveAttribute("data-print-requests", blank ? "2" : "1");
      await page.emulateMedia({ media: "print" });
      await expect(print).toBeVisible();
      await expect(page.locator("#admin-sidebar")).toBeHidden();
      await expect(save).toBeHidden();
      if (blank) {
        await expect(print.locator(".rs-print-blank")).toHaveCount(8);
        await expect(print).toContainText("작성자");
        await expect(print).not.toContainText(title);
        await expect(print).not.toContainText(person.name);
        await expect(print.locator(".rs-print-entry")).toHaveCount(0);
      } else {
        const row = print.locator(".rs-print-entry").filter({ hasText: title });
        for (const value of [category, idea, person.team, person.name, dueOn, "진행"]) await expect(row).toContainText(value);
        await expect(print.locator(".rs-print-blank")).toHaveCount(0);
      }
      if (width === 1149) await checkA4(page, testInfo.outputPath(blank ? "blank.pdf" : "list.pdf"), blank);
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      await expect(print).toBeHidden();
    }
    await expect(button("현재 목록 인쇄")).toBeVisible();
    expect(api.writes).toHaveLength(2);
    expect(api.unexpected).toEqual([]);
  });
}
