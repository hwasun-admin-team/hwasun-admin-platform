import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { seoulToday } from "../../src/directory-presentation";
import { workflowProcedures, type WorkflowDetails } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor, db, openStaffWorkflowDatabase } from "../staff-workflow-db-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";
import { expandCalendarStage, openCalendarRecord, openCalendarTool, openDotMaterials, scenario } from "./staff-workflow-fixture";

const proof = { name: "교육비 집행 증빙.txt", mimeType: "text/plain", buffer: Buffer.from("합성 집행 원본 42") };
const dotTitle = "증빙 서류 대조";
const section = "예산·회계";

async function createBand(title: string, dotKey: string, completedDot: boolean) {
  const standard = workflowProcedures.general;
  const first = standard.steps[0];
  const dot = { key: dotKey, title: dotTitle, done: false, important: false, evidenceHint: "지출 증빙" };
  const command = (action: object) => asActor<{ id: string; revision: number }>(ids.staff,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [ids.project, ids.staff, randomUUID(), action]);
  const receipt = await command({
    op: "create", task: { op: "create", title, assigneeId: ids.staff, visibility: "private", dueOn: seoulToday(),
      structure: { section, workType: "primary", checklist: [] } },
    mode: "new", category: "general", basisVersion: standard.version, year: Number(seoulToday().slice(0, 4)), sourceCaseId: null,
    steps: standard.steps.map(step => step.key === first.key ? { ...step, subtasks: [dot] } : step),
  });
  if (completedDot) await command({ op: "editTimeline", action: "update", id: receipt.id,
    expectedRevision: receipt.revision, stepKey: first.key, title: first.title, estimatedMinutes: null, subtasks: [{ ...dot, done: true }] });
  return (await asActor<WorkflowDetails>(ids.staff, "select public.portal_staff_workflow_get_v1($1,$2,$3) result",
    [ids.project, ids.staff, receipt.id])).case;
}

// The RPCs and Storage policies run on the real migrations in isolated Postgres.
// Only the HTTP transport and the bytes of the private object store are local.
function evidenceService() {
  const objects = new Map<string, Buffer>();
  const { run, attachRpcs } = workflowSqlService();
  const rpcNames = ["portal_staff_workflow_material_library_v1", "portal_staff_workflow_link_material_v1", "portal_staff_workflow_unlink_material_v1",
    "portal_staff_workflow_file_list_v1", "portal_staff_workflow_dot_file_prepare_v1", "portal_staff_workflow_file_commit_v1"];
  async function attach(page: Page, actor: string) {
    await attachRpcs(page, actor, rpcNames);
    await page.route("**/storage/v1/object/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname.split("/hwasun-staff-workflow/")[1];
      if (!path) return route.fallback();
      if (req.method() === "GET") {
        const allowed = await run<boolean>(actor, "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result", [path]);
        if (!allowed) return route.fulfill({ status: 403, json: { message: "private original" } });
        return route.fulfill({ body: objects.get(path)!, contentType: proof.mimeType });
      }
      expect(req.method()).toBe("POST");
      const form = await new Response(Uint8Array.from(req.postDataBuffer()!), { headers: { "Content-Type": req.headers()["content-type"] } }).formData();
      const field = form.get("");
      if (!field || typeof field === "string") throw new Error("Missing uploaded original");
      const bytes = Buffer.from(await field.arrayBuffer());
      await run(actor, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
        [path, actor, { size: bytes.length, mimetype: field.type }]);
      objects.set(path, bytes);
      await route.fulfill({ json: { Id: path.split("/").pop(), Key: path } });
    });
  }
  return { attach, objects };
}

async function openLibrary(page: Page) {
  await page.getByRole("tab", { name: "공유 업무 보관함", exact: true }).click();
  await page.getByRole("button", { name: "분류별 제출 자료", exact: true }).click();
  return page.getByRole("region", { name: "분류별 제출 자료", exact: true });
}

test("a completed DOT can submit an original, another band can recall it, and private originals stay scoped in the category library", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  await openStaffWorkflowDatabase();
  const teammate = await browser.newContext();
  const manager = await browser.newContext();
  try {
    for (const migration of ["20261202074312_staff_workflow_stage_help",
      "20261202074735_staff_workflow_document_formats", "20261203031500_staff_workflow_material_library"])
      await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
    await db.query("insert into public.portal_projects values ($1)", [ids.project]);
    await db.query("insert into auth.users values ($1),($2),($3)", [ids.staff, ids.applicant, ids.operator]);
    await db.query("insert into public.portal_access_accounts values ($1,$2,'교육 담당','staff','active',false),($1,$3,'동료','staff','active',false)",
      [ids.project, ids.staff, ids.applicant]);
    await db.query("insert into public.portal_memberships values ($1,$2,'coordinator')", [ids.project, ids.operator]);
    await db.query("insert into public.portal_foundation_operators values ($1,$2,true)", [ids.project, ids.operator]);
    const source = await createBand("지난 회차 지출", "prior-proof", true);
    const target = await createBand("다음 회차 지출", "next-proof", false);
    const service = evidenceService();
    await scenario(page, "staff", [source, target]);
    await service.attach(page, ids.staff);
    let drawer = await openCalendarRecord(page, source.title);
    await expandCalendarStage(drawer, source.steps[0].key);
    const completedDot = drawer.locator('[data-workflow-subtask="prior-proof"]');
    await expect(completedDot.getByRole("button", { name: "점 업무 완료 취소 · " + dotTitle, exact: true })).toBeVisible();
    await openDotMaterials(completedDot);
    await completedDot.locator("input[type=file]").setInputFiles(proof);
    await completedDot.getByRole("button", { name: "점 업무 자료 저장", exact: true }).click();
    await expect(completedDot.getByRole("button", { name: proof.name + " 다운로드" })).toBeVisible();
    await drawer.getByRole("button", { name: "보관함에서 확인", exact: true }).click();
    const openedFile = page.getByRole("region", { name: "보관함 업무 상세" })
      .getByRole("button", { name: proof.name + " 다운로드", exact: true });
    await expect(openedFile).toBeFocused();
    await page.getByRole("button", { name: "캘린더로 돌아가기", exact: true }).click();

    drawer = await openCalendarRecord(page, target.title);
    await expandCalendarStage(drawer, target.steps[0].key);
    const nextDot = drawer.locator('[data-workflow-subtask="next-proof"]');
    await openDotMaterials(nextDot);
    await nextDot.getByText("이전 자료 불러오기", { exact: true }).click();
    const picker = nextDot.getByRole("region", { name: "지난 제출 자료 찾기" });
    await expect(picker).toContainText(source.title);
    await picker.getByRole("button", { name: proof.name + " 연결", exact: true }).click();
    await expect(nextDot.getByRole("button", { name: proof.name + " 다운로드", exact: true })).toBeVisible();
    expect(service.objects.size).toBe(1);

    await page.reload();
    drawer = await openCalendarRecord(page, target.title);
    const evidence = drawer.locator(".workflow-final-evidence");
    await openCalendarTool(drawer, "지출·증빙");
    await expect(evidence).toContainText("원본 1건 · DOT 미첨부 0건");
    await expect(evidence).toContainText(proof.name);
    const [download] = await Promise.all([page.waitForEvent("download"),
      evidence.getByRole("button", { name: "증빙 파일철 ZIP 받기" }).click()]);
    const zip = unzipSync(await readFile((await download.path())!));
    const names = Object.keys(zip).filter(key => key.endsWith(proof.name));
    expect(names).toHaveLength(1);
    expect(Buffer.from(zip[names[0]])).toEqual(proof.buffer);
    await drawer.getByRole("button", { name: "닫기", exact: true }).click();

    const calendarSearch = page.getByRole("searchbox", { name: "업무 검색", exact: true });
    await calendarSearch.fill("집행 증빙");
    const findMaterials = page.getByRole("button", { name: "제출 자료 찾기", exact: true });
    await findMaterials.press("Enter");
    const library = page.getByRole("region", { name: "분류별 제출 자료", exact: true });
    await expect(library.getByLabel("자료 검색")).toHaveValue("집행 증빙");
    await expect(library).toContainText(proof.name);
    await page.getByRole("button", { name: "캘린더로 돌아가기", exact: true }).click();
    await expect(findMaterials).toBeFocused();
    await expect(calendarSearch).toHaveValue("집행 증빙");
    await calendarSearch.clear();
    await openLibrary(page);
    await library.getByLabel("업무 분류").selectOption({ label: section });
    await library.getByLabel("자료 검색").fill(dotTitle);
    await expect(library).toContainText(proof.name);
    await expect(library).toContainText(source.title);
    await expect(library.getByRole("status")).toHaveText("제출 자료 1건");
    await page.setViewportSize({ width: 390, height: 820 });
    const location = library.getByRole("button", { name: proof.name + " 원본 위치 열기 · " + source.title, exact: true });
    await location.click();
    const archiveDetail = page.getByRole("region", { name: "보관함 업무 상세", exact: true });
    const files = archiveDetail.getByRole("region", { name: "업무 자료", exact: true });
    await expect(files.getByText("점 업무 · " + dotTitle, { exact: true })).toBeVisible();
    await expect(files.getByRole("button", { name: proof.name + " 다운로드", exact: true })).toBeFocused();
    await archiveDetail.getByRole("button", { name: "자료 목록으로", exact: true }).click();
    await expect(location).toBeFocused();
    await expect(library.getByLabel("자료 검색")).toHaveValue(dotTitle);
    await library.getByRole("button", { name: "검색 조건 초기화", exact: true }).click();
    await expect(library.getByLabel("자료 검색")).toBeFocused();
    await expect(library.getByLabel("자료 검색")).toHaveValue("");
    await expect(library.getByLabel("업무 분류")).toHaveValue("");
    await page.setViewportSize({ width: 1109, height: 901 });
    const [original] = await Promise.all([page.waitForEvent("download"),
      library.getByRole("button", { name: proof.name + " 원본 받기", exact: true }).click()]);
    expect(await readFile((await original.path())!)).toEqual(proof.buffer);

    await page.goto("/?view=common-staff-duties");
    drawer = await openCalendarRecord(page, target.title);
    await expandCalendarStage(drawer, target.steps[0].key);
    const linkedDot = drawer.locator('[data-workflow-subtask="next-proof"]');
    await openDotMaterials(linkedDot);
    await linkedDot.getByRole("button", { name: proof.name + " 이 DOT에서 연결 해제", exact: true }).click();
    await expect(linkedDot.getByRole("button", { name: proof.name + " 다운로드", exact: true })).toHaveCount(0);
    await openCalendarTool(drawer, "지출·증빙");
    await expect(evidence.locator("summary")).toContainText("원본 0건 · DOT 미첨부 1건");
    await drawer.getByRole("button", { name: "닫기", exact: true }).click();
    const retained = await openLibrary(page);
    await retained.getByLabel("자료 검색").fill(source.title);
    const [retainedFile] = await Promise.all([page.waitForEvent("download"),
      retained.getByRole("button", { name: proof.name + " 원본 받기", exact: true }).click()]);
    expect(await readFile((await retainedFile.path())!)).toEqual(proof.buffer);
    expect(service.objects.size).toBe(1);

    const other = await teammate.newPage();
    await scenario(other, "applicant", []);
    await service.attach(other, ids.applicant);
    const otherLibrary = await openLibrary(other);
    const searched = other.waitForResponse(res => res.url().endsWith("/portal_staff_workflow_material_library_v1") &&
      res.request().postDataJSON().p_query === dotTitle);
    await otherLibrary.getByLabel("자료 검색").fill(dotTitle);
    expect((await (await searched).json()).items).toEqual([]);
    await expect(otherLibrary).not.toContainText(proof.name);

    const managerPage = await manager.newPage();
    await scenario(managerPage, "operator", [source]);
    await service.attach(managerPage, ids.operator);
    await managerPage.getByRole("button", { name: "전체 업무", exact: true }).click();
    const managerDrawer = await openCalendarRecord(managerPage, source.title);
    await expandCalendarStage(managerDrawer, source.steps[0].key);
    const managerDot = managerDrawer.locator('[data-workflow-subtask="prior-proof"]');
    await openDotMaterials(managerDot);
    const supplement = { ...proof, name: "추가 확인.txt", buffer: Buffer.from("합성 관리자 제출") };
    await managerDot.locator("input[type=file]").setInputFiles(supplement);
    await managerDot.getByRole("button", { name: "점 업무 자료 저장", exact: true }).click();
    await expect(managerDot.getByRole("button", { name: supplement.name + " 다운로드" })).toBeVisible();
    await retained.getByLabel("자료 검색").fill(supplement.name);
    await expect(retained).toContainText(supplement.name);
  } finally {
    await manager.close();
    await teammate.close();
    await db.close();
  }
});
