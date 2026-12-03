import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor, db, openStaffWorkflowDatabase } from "../staff-workflow-db-fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

const names = { expense: "급간식비 지출", ledger: "월별 급간식 관리대장", daily: "급간식 배부 확인", extra: "정산 증빙 검토",
  dot: "신청자와 수령 인원 대조", file: "일일 확인서.txt" };
const step = workflowProcedures.general.steps[0].key;
const day = seoulToday();
const year = Number(day.slice(0, 4));
const call = <T,>(fn: string, ...args: unknown[]) => asActor<T>(ids.staff,
  "select public." + fn + "(" + ["$1", "$2", ...args.map((_, i) => "$" + (i + 3))].join(",") + ") result",
  [ids.project, ids.staff, ...args]);
const changeCase = (action: object) => call<{ id: string; revision: number }>("portal_staff_workflow_command_v1", randomUUID(), action);

async function createCase(title: string, recurring = false, visibility: "private" | "team" = "private") {
  const standard = workflowProcedures.general;
  return (await changeCase({ op: "create", mode: "new", category: "general", year, basisVersion: standard.version, sourceCaseId: null,
    task: { op: "create", title, assigneeId: ids.staff, dueOn: day, visibility,
      structure: { section: "예산·회계", workType: "primary", checklist: [] },
      calendar: { startOn: day, importance: recurring ? "low" : "high", recurring, ...(recurring ? { repeat: "daily" } : {}), color: null } },
    steps: standard.steps.map(s => s.key === step && recurring ? { ...s, subtasks: [
      { key: "served", title: names.dot, done: false, important: false, evidenceHint: "당일 서명부" },
    ] } : s),
  })).id;
}

async function seedMap() {
  await openStaffWorkflowDatabase();
  // This test exercises workflows and their official expenditure projection.
  // The external purchase register has no purchase records in this scenario.
  await db.exec("create table portal_private.staff_purchase_executions(project_id uuid,case_id uuid,state text); grant select on portal_private.staff_purchase_executions to portal_foundation_executor;");
  for (const migration of ["20261202074312_staff_workflow_stage_help", "20261202074455_staff_workflow_expenditure",
    "20261202074735_staff_workflow_document_formats", "20261203031500_staff_workflow_material_library", "20261203051000_staff_workflow_map"]) {
    await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
  }
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1),($2)", [ids.staff, ids.applicant]);
  await db.query("insert into public.portal_access_accounts values ($1,$2,'교육 담당','staff','active',false),($1,$3,'다른 직원','staff','active',false)",
    [ids.project, ids.staff, ids.applicant]);
  const expense = await createCase(names.expense);
  const ledger = await createCase(names.ledger);
  const daily = await createCase(names.daily, true);
  const extra = await createCase(names.extra);
  await changeCase({ op: "setExpenditure", id: expense, expectedRevision: 1, expenditure: true });
  await changeCase({ op: "editTimeline", action: "update", id: daily, expectedRevision: 1, stepKey: step,
    title: workflowProcedures.general.steps[0].title, estimatedMinutes: null,
    subtasks: [{ key: "served", title: names.dot, done: true, important: false, evidenceHint: "당일 서명부" }] });
  const file = randomUUID(), name = names.file;
  const { path } = await call<{ path: string }>("portal_staff_workflow_dot_file_prepare_v1", daily, file, "material", step, "served",
    name, "text/plain", 3, createHash("sha256").update("123").digest("hex"));
  await asActor(ids.staff, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path, ids.staff, { size: 3, mimetype: "text/plain" }]);
  await call("portal_staff_workflow_file_commit_v1", daily, file);
  for (const [parent, child, evidence] of [[expense, ledger, []], [ledger, daily, [file]]] as const) {
    await call("portal_staff_workflow_flow_command_v1", randomUUID(), { op: "link", caseId: parent, stepKey: step, dutyId: child,
      childIndex: null, occurrenceOn: day, fileIds: evidence });
  }
  await call("portal_staff_duty_command_v1", randomUUID(), { op: "complete", id: daily });
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='당일 기록 정리' where id=$1", [daily]);
  return { expense, ledger, daily, extra };
}

async function connect(page: Page, actor: "staff" | "applicant", service: ReturnType<typeof workflowSqlService>) {
  page.setDefaultTimeout(10_000);
  await scenario(page, actor, []);
  await service.attachRpcs(page, ids[actor], [
    "portal_staff_duty_list_v1", "portal_staff_duty_command_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
    "portal_staff_workflow_map_v1", "portal_staff_workflow_map_move_v1", "portal_staff_workflow_map_classify_v1",
    "portal_staff_workflow_map_evidence_v1",
    "portal_staff_workflow_flow_v1", "portal_staff_workflow_flow_command_v1", "portal_staff_workflow_file_list_v1",
  ]);
  await page.route("**/storage/v1/object/**", async route => {
    const path = new URL(route.request().url()).pathname.split("/hwasun-staff-workflow/")[1];
    if (!path) return route.fallback();
    expect(route.request().method()).toBe("GET");
    const allowed = await service.run<boolean>(ids[actor], "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result", [path]);
    await route.fulfill(allowed ? { contentType: "text/plain", body: "123" } : { status: 403, json: { message: "private original" } });
  });
  await page.reload();
  await page.getByRole("button", { name: "공유 업무 지도", exact: true }).click();
  return page.getByRole("region", { name: "공유 업무 지도", exact: true });
}

const node = (map: Locator, dutyId: string) => map.locator('button[data-node-id="duty:' + dutyId + '"]');

const focusPanel = (map: Locator) => map.getByRole("region", { name: "선택한 업무", exact: true });
const editPanel = (map: Locator) => map.getByRole("region", { name: "업무 연결 관리", exact: true });
const linkedTo = (map: Locator, child: string, parent: string, targetStep = step) =>
  map.locator('[data-link-kind="recorded"][data-parent-id="duty:' + parent + '/stage:' + targetStep +
    '"][data-child-id="duty:' + child + '"]');

test("expense, ledger and recurring DOTs stay connected when a worker opens the calendar, adds, moves and removes a recorded connection", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1109, height: 901 });
  const data = await seedMap();
  try {
    const map = await connect(page, "staff", workflowSqlService());
    const goal = node(map, data.expense), ledger = node(map, data.ledger), daily = node(map, data.daily);
    const visit = data.daily + "/date:" + day;
    await expect(goal).toHaveAttribute("data-node-kind", "expense");
    await expect(linkedTo(map, data.ledger, data.expense)).toHaveCount(1);
    await expect(linkedTo(map, visit, data.ledger)).toHaveCount(1);
    expect((await goal.boundingBox())!.y).toBeLessThan((await ledger.boundingBox())!.y);
    expect((await ledger.boundingBox())!.y).toBeLessThan((await node(map, visit).boundingBox())!.y);
    await goal.click();
    const selected = focusPanel(map);
    await selected.getByText("제출 자료 보기 · 1건", { exact: true }).click();
    await expect(selected).toContainText("연결 업무의 증빙");
    await expect(selected).toContainText(names.daily);
    await selected.locator("summary").filter({ hasText: "사용 위치" }).click();
    await expect(selected).toContainText(names.ledger);
    const [rolledUp] = await Promise.all([page.waitForEvent("download"),
      selected.getByRole("button", { name: names.file + " 원본 받기" }).click()]);
    expect(await readFile((await rolledUp.path())!, "utf8")).toBe("123");
    const confirmed = map.locator('button[data-node-kind="dot"][data-title="' + names.dot + '"]');
    await confirmed.click();
    await expect(selected).toContainText(names.dot);
    await selected.locator("summary").filter({ hasText: "제출 자료 보기" }).click();
    const [original] = await Promise.all([page.waitForEvent("download"),
      selected.getByRole("button", { name: names.file + " 원본 받기" }).click()]);
    expect(await readFile((await original.path())!, "utf8")).toBe("123");
    await selected.getByRole("button", { name: "캘린더에서 열기" }).click();
    const drawer = page.getByRole("dialog", { name: names.daily, exact: true });
    await expect(drawer).toBeVisible();
    await drawer.locator('[data-workflow-subtask="served"] .workflow-dot-materials > summary').click();
    await expect(drawer).toContainText(names.file);
    await drawer.getByRole("button", { name: "지도에서 보기" }).click();
    await expect(daily).toHaveAttribute("aria-pressed", "true");

    // Attach the unlinked work to the ledger using its real case identity.
    await ledger.click();
    await selected.getByRole("button", { name: "연결 편집" }).click();
    const editor = editPanel(map);
    await editor.getByRole("button", { name: "이 업무에 하위업무 연결" }).click();
    const sourceSelect = editor.getByLabel("연결할 업무");
    const sourceOption = sourceSelect.locator("option").filter({ hasText: names.extra }).first();
    await sourceSelect.selectOption((await sourceOption.getAttribute("value"))!);
    await editor.getByLabel("연결할 단계").selectOption(step);
    await editor.getByRole("button", { name: "연결 저장", exact: true }).click();
    await expect(linkedTo(map, data.extra, data.ledger)).toHaveCount(1);

    // Move the SAME recorded connection, then remove that one edge.
    await node(map, data.extra).click();
    await selected.getByRole("button", { name: "연결 편집" }).click();
    await editor.getByRole("button", { name: "연결 변경" }).click();
    await editor.getByLabel("목표 업무").selectOption(data.expense);
    await editor.getByLabel("연결할 단계").selectOption("run");
    await editor.getByRole("button", { name: "변경 저장", exact: true }).click();
    await expect(linkedTo(map, data.extra, data.expense, "run")).toHaveCount(1);
    await expect(linkedTo(map, data.extra, data.ledger)).toHaveCount(0);
    await page.reload();
    await expect(linkedTo(map, data.extra, data.expense, "run")).toHaveCount(1);
    await node(map, data.extra).click();
    await selected.getByRole("button", { name: "연결 편집" }).click();
    await editor.getByRole("button", { name: "연결 해제", exact: true }).click();
    await expect(linkedTo(map, data.extra, data.expense, "run")).toHaveCount(0);
    await expect(node(map, data.extra)).toBeVisible();
    await expect(linkedTo(map, visit, data.ledger)).toHaveCount(1);
    await daily.click();
    await selected.getByRole("button", { name: "연결 편집" }).click();
    await editor.getByRole("button", { name: "증빙 선택", exact: true }).click();
    const proof = editor.getByRole("checkbox", { name: names.file, exact: true });
    await expect(proof).toBeChecked();
    await proof.uncheck();
    const afterEdit = page.waitForResponse(response => response.url().endsWith("/portal_staff_workflow_map_v1"));
    await editor.getByRole("button", { name: "증빙 선택 저장", exact: true }).click();
    const refreshed = await (await afterEdit).json() as { links: { dutyId: string; materialCount: number }[] };
    expect(refreshed.links.find(link => link.dutyId === data.daily)?.materialCount).toBe(0);
    await editor.getByRole("button", { name: "증빙 선택", exact: true }).click();
    await expect(proof).not.toBeChecked();
    await editor.getByRole("button", { name: "취소", exact: true }).click();
    await editor.getByRole("button", { name: "연결 해제", exact: true }).click();
    await expect(linkedTo(map, visit, data.ledger)).toHaveCount(0);

    // The first dated visit and the whole recurring case can feed the same stage independently.
    for (const scope of [day, "whole"]) {
      await ledger.click();
      await selected.getByRole("button", { name: "연결 편집" }).click();
      await editor.getByRole("button", { name: "이 업무에 하위업무 연결" }).click();
      await editor.getByLabel("연결할 업무").selectOption(data.daily + "//" + scope);
      await editor.getByLabel("연결할 단계").selectOption(step);
      const snapshot = page.waitForResponse(response => response.url().endsWith("/portal_staff_workflow_map_v1"));
      await editor.getByRole("button", { name: "연결 저장", exact: true }).click();
      const payload = await (await snapshot).json() as { cases: { id: string; rollupMaterialCount: number }[] };
      expect(payload.cases.find(row => row.id === data.expense)?.rollupMaterialCount).toBe(scope === day ? 0 : 1);
      await expect(linkedTo(map, visit, data.ledger)).toHaveCount(1);
      await expect(linkedTo(map, data.daily, data.ledger)).toHaveCount(scope === day ? 0 : 1);
    }
    await map.getByRole("button", { name: "업무 등록", exact: true }).click();
    const added = "추가 정산 문의";
    await page.getByRole("textbox", { name: "업무명", exact: true }).fill(added);
    await page.getByRole("button", { name: "등록 저장", exact: true }).click();
    await expect(map.locator('button[data-title="' + added + '"]')).toBeVisible();
  } finally {
    await db.close();
  }
});

test("a mobile worker classifies a completed DOT for evidence, returns through the archive and another worker sees no private map data", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const mobile = { width: 390, height: 844 };
  await page.setViewportSize(mobile);
  const other = await browser.newContext({ viewport: mobile });
  const data = await seedMap();
  try {
    const shared = await createCase("팀 공유 처리 기록", false, "team");
    await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='정리 완료' where id=$1", [shared]);
    await call("portal_staff_workflow_map_classify_v1", shared, 1, "general");
    const service = workflowSqlService();
    const map = await connect(page, "staff", service);
    await map.getByLabel("업무 범위").selectOption({ label: "지출 최종업무" });
    await expect(node(map, data.expense)).toBeVisible();
    await expect(node(map, data.extra)).toHaveCount(0);
    await expect.poll(() => node(map, data.expense).evaluate(card => {
      const frame = card.closest(".work-map-scroll")!.getBoundingClientRect();
      const goal = card.getBoundingClientRect();
      return goal.left >= frame.left - 1 && goal.right <= frame.right + 1;
    })).toBe(true);
    await node(map, data.daily).click();
    await focusPanel(map).getByRole("button", { name: "보관함에서 열기" }).click();
    const archive = page.getByRole("region", { name: "공유 업무 보관함", exact: true });
    await expect(archive).toContainText(names.daily);
    await archive.getByLabel("증빙 보관 구분").selectOption({ label: "증빙으로 보관" });
    await expect(archive).toContainText("보관 구분을 저장했습니다.");
    await archive.getByRole("button", { name: "지도에서 보기" }).click();
    await expect(node(map, data.daily)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await page.getByRole("button", { name: "공유 업무 보관함", exact: true }).click();
    await archive.getByRole("button", { name: "완료 이력", exact: true }).click();
    await archive.getByRole("combobox", { name: "보관 구분", exact: true }).selectOption({ label: "일반 완료" });
    await expect(archive.locator(".workflow-case-list li").filter({ hasText: names.daily })).toHaveCount(0);
    await archive.getByRole("combobox", { name: "보관 구분", exact: true }).selectOption({ label: "증빙으로 보관" });
    await expect(archive.locator(".workflow-case-list")).toContainText(names.daily);

    const secondPage = await other.newPage();
    const secondMap = await connect(secondPage, "applicant", service);
    await secondMap.getByLabel("지도 검색").fill(names.expense);
    for (const title of Object.values(names)) await expect(secondMap).not.toContainText(title);
    await secondMap.getByLabel("지도 검색").fill("");
    await expect(node(secondMap, data.expense)).toHaveCount(0);
    await node(secondMap, shared).click();
    await focusPanel(secondMap).getByRole("button", { name: "보관함에서 열기" }).click();
    const sharedArchive = secondPage.getByRole("region", { name: "공유 업무 보관함", exact: true });
    await expect(sharedArchive).toContainText("증빙 보관 구분 · 일반 완료");
    await expect(sharedArchive.getByRole("combobox", { name: "증빙 보관 구분" })).toHaveCount(0);
  } finally {
    await other.close();
    await db.close();
  }
});
