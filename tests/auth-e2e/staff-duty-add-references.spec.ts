import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { openAdditionalTools, openCalendarTools } from "./staff-workflow-fixture";
import { call, connect, day, names, seedMap, seedOriginal } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

async function openFiles(page: Page, title: string) {
  await page.locator(".shared-duty-calendar-agenda").getByRole("button", { name: "업무 상세 보기 · " + title, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: title, exact: true });
  await openCalendarTools(drawer);
  await openAdditionalTools(drawer);
  await drawer.getByRole("button", { name: "상세정보 연동", exact: true }).click();
  return page.getByRole("dialog", { name: "상세정보 연동", exact: true }).getByRole("region", { name: "업무 자료", exact: true });
}

test("saved DOT and band connect existing originals without an archive and preserve registration files and access", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const reader = await browser.newContext();
  const service = workflowSqlService();
  const openCalendar = async (target: Page, actor: "staff" | "applicant") => {
    await connect(target, actor, service);
    await service.attachRpcs(target, ids[actor], [
      "portal_staff_workflow_map_files_v1", "portal_staff_duty_add_reference_files_v1", "portal_staff_duty_relation_history_v1",
    ]);
    await target.goto("/?view=common-staff-duties");
  };
  try {
    const { daily, file, extra } = await seedMap();
    for (const migration of ["20261204025721_staff_workflow_map_defaults", "20261204025747_staff_workflow_map_reference_files",
      "20261207092000_staff_duty_relation_history", "20261207092200_staff_duty_add_reference_files"]) {
      await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    }
    const later = "나중에 연결할 확인서.txt";
    const fileId = await seedOriginal(extra, later);
    const create = (title: string, visibility: "private" | "team") => call<{ id: string }>("portal_staff_duty_command_v1", randomUUID(), {
      op: "create", title, assigneeId: ids.staff, dueOn: day, visibility,
      calendar: { startOn: day, recurring: false, importance: visibility === "team" ? "high" : "low", color: null },
      ...(visibility === "private" ? { referenceFiles: [{ sourceCaseId: daily, fileId: file }] } : {}),
    });
    const dotTitle = "기록 검토", bandTitle = "주간 확인", dot = await create(dotTitle, "private"), band = await create(bandTitle, "team");
    await openCalendar(page, "staff");
    let reads = 0;
    page.on("request", request => { if (request.url().endsWith("/rpc/portal_staff_workflow_map_files_v1")) reads++; });
    const files = await openFiles(page, dotTitle);
    const add = files.getByRole("button", { name: "기존 자료 연결", exact: true });
    await expect(add).toBeVisible();
    expect(reads).toBe(0);
    await add.click();
    const source = files.getByRole("combobox", { name: "원본 업무", exact: true });
    await source.selectOption(daily);
    const linked = files.getByRole("checkbox", { name: new RegExp(names.file) });
    await expect(linked).toBeChecked();
    await expect(linked).toBeDisabled();
    await source.selectOption(extra);
    await expect(files.getByRole("checkbox", { name: new RegExp(names.file) })).toHaveCount(0);
    await files.getByRole("checkbox", { name: later, exact: true }).check();
    await files.getByRole("button", { name: "선택한 자료 1개 연결", exact: true }).click();
    await expect(files.getByRole("button", { name: names.file + " 원본 받기" })).toBeVisible();
    const download = page.waitForEvent("download");
    await files.getByRole("button", { name: later + " 원본 받기", exact: true }).click();
    expect(await readFile((await (await download).path())!, "utf8")).toBe("123");
    await page.reload();
    const bandFiles = await openFiles(page, bandTitle);
    await bandFiles.getByRole("button", { name: "기존 자료 연결" }).click();
    await bandFiles.getByRole("combobox", { name: "원본 업무" }).selectOption(extra);
    await bandFiles.getByRole("checkbox", { name: later, exact: true }).check();
    await bandFiles.getByRole("button", { name: "선택한 자료 1개 연결" }).click();
    await expect(bandFiles.getByRole("button", { name: later + " 원본 받기" })).toBeVisible();
    expect((await db.query("select id from portal_private.staff_workflow_cases where id in ($1,$2)", [dot.id, band.id])).rows).toEqual([]);
    expect((await db.query("select file_id from portal_private.staff_duty_reference_files where duty_id=$1", [dot.id])).rows)
      .toEqual(expect.arrayContaining([{file_id:file}, {file_id:fileId}]));

    const other = await reader.newPage();
    await openCalendar(other, "applicant");
    const team = other.getByRole("button", { name: "팀원 공유 업무", exact: true });
    if (await team.isVisible()) await team.click();
    const readonly = await openFiles(other, bandTitle);
    await expect(readonly.getByRole("button", { name: "기존 자료 연결" })).toHaveCount(0);
    await readonly.locator("summary").filter({ hasText: "연결된 참고 자료" }).click();
    await expect(readonly.getByRole("button", { name: later + " 원본 받기" })).toHaveCount(0);
    await expect(readonly.getByText("연결된 참고 자료가 없습니다.")).toBeVisible();
    const link = readonly.getByRole("link", { name: "증빙 처리 흐름 보기" });
    await expect(link).toHaveAttribute("href", /^\/(?:src\/)?assets\/evidence-review(?:-[\w-]+)?\.html$/u);
    const [guide] = await Promise.all([other.waitForEvent("popup"), link.click()]);
    try {
      await expect(guide.getByRole("heading", { name: "증빙 제출과 검토" })).toBeVisible();
      await expect(guide.getByRole("img", { name: "증빙 처리의 역할별 흐름" })).toBeVisible();
    } finally { await guide.close(); }
    await call("portal_staff_duty_command_v1", randomUUID(), { op: "complete", id: dot.id });
    await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='확인 완료' where id=$1", [extra]);
    await page.reload();
    const completed = await openFiles(page, dotTitle);
    await completed.locator("summary").filter({ hasText: "연결된 참고 자료" }).click();
    await expect(completed.getByRole("button", { name: later + " 원본 받기" })).toBeVisible();
    await expect(completed.getByRole("button", { name: "기존 자료 연결" })).toHaveCount(0);
    await page.reload();
    const closedArchive = await openFiles(page, names.extra);
    await expect(closedArchive.getByRole("button", { name: "업무 보관함 열기" })).toBeVisible();
    await expect(closedArchive.getByRole("button", { name: "기존 자료 연결" })).toHaveCount(0);
  } finally {
    await reader.close();
    await page.goto("about:blank");
    await db.close();
  }
});
