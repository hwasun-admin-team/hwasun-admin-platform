import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor, db, openWorkflowMapDatabase } from "../staff-workflow-db-fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

export const names = { expense: "급간식비 지출", ledger: "월별 급간식 관리대장", daily: "급간식 배부 확인", extra: "정산 증빙 검토",
  dot: "신청자와 수령 인원 대조", file: "일일 확인서.txt" };
export const step = workflowProcedures.general.steps[0].key;
export const day = seoulToday();
const year = Number(day.slice(0, 4));
export const call = <T,>(fn: string, ...args: unknown[]) => asActor<T>(ids.staff,
  "select public." + fn + "(" + ["$1", "$2", ...args.map((_, i) => "$" + (i + 3))].join(",") + ") result",
  [ids.project, ids.staff, ...args]);
const changeCase = (action: object) => call<{ id: string; revision: number }>("portal_staff_workflow_command_v1", randomUUID(), action);

export async function createCase(title: string, recurring = false, visibility: "private" | "team" = "private", section = "예산·회계") {
  const standard = workflowProcedures.general;
  return (await changeCase({ op: "create", mode: "new", category: "general", year, basisVersion: standard.version, sourceCaseId: null,
    task: { op: "create", title, assigneeId: ids.staff, dueOn: day, visibility,
      structure: { section, workType: "primary", checklist: [] },
      calendar: { startOn: day, importance: recurring ? "low" : "high", recurring, ...(recurring ? { repeat: "daily" } : {}), color: null } },
    steps: standard.steps.map(s => s.key === step && recurring ? { ...s, subtasks: [
      { key: "served", title: names.dot, done: false, important: false, evidenceHint: "당일 서명부" },
    ] } : s),
  })).id;
}

export async function seedOriginal(caseId: string, name: string, dotKey?: string) {
  const id = randomUUID();
  const bytes = Buffer.from("123");
  const args = [name, "text/plain", bytes.length, createHash("sha256").update(bytes).digest("hex")];
  const { path } = dotKey
    ? await call<{path: string}>("portal_staff_workflow_dot_file_prepare_v1", caseId, id, "material", step, dotKey, ...args)
    : await call<{path: string}>("portal_staff_workflow_file_prepare_v1", caseId, id, "material", step, ...args);
  await asActor(ids.staff, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path, ids.staff, { size: bytes.length, mimetype: "text/plain" }]);
  await call("portal_staff_workflow_file_commit_v1", caseId, id);
  return id;
}

// Calendar registration validates the chosen band owner even without a due date.
export async function installMapRegistration() {
  for (const migration of ["20261204025721_staff_workflow_map_defaults", "20261204025747_staff_workflow_map_reference_files",
    "20261204030731_staff_workflow_map_source_procedure", "20261207092100_staff_duty_create_link",
    "20261207092200_staff_duty_add_reference_files", "20261207110000_staff_duty_reopen",
    "20261207111000_staff_duty_metadata", "20261210103300_staff_duty_band_scope"]) {
    await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
  }
}

export async function seedMap(ledgerSection = "예산·회계") {
  await openWorkflowMapDatabase();
  for (const migration of ["20261203060500_staff_duty_coassignees", "20261203071000_staff_workflow_whiteboard", "20261203071001_staff_workflow_related_bands",
    "20261204002505_staff_map_layout_projection", "20261204002542_staff_map_personal_presets",
    "20261204003616_staff_map_preset_owner_lookup", "20261204004444_staff_workflow_move_dot",
    "20261204073800_staff_map_own_calendar_leaves", "20261204073832_staff_duty_child_kind", "20261204073833_staff_cross_case_dot_references"]) {
    await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
  }
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1),($2)", [ids.staff, ids.applicant]);
  await db.query("insert into public.portal_access_accounts values ($1,$2,'교육 담당','staff','active',false),($1,$3,'다른 직원','staff','active',false)",
    [ids.project, ids.staff, ids.applicant]);
  const expense = await createCase(names.expense);
  const ledger = await createCase(names.ledger, false, "private", ledgerSection);
  const daily = await createCase(names.daily, true);
  const extra = await createCase(names.extra);
  await changeCase({ op: "setExpenditure", id: expense, expectedRevision: 1, expenditure: true });
  await changeCase({ op: "editTimeline", action: "update", id: daily, expectedRevision: 1, stepKey: step,
    title: workflowProcedures.general.steps[0].title, estimatedMinutes: null,
    subtasks: [{ key: "served", title: names.dot, done: true, important: false, evidenceHint: "당일 서명부" }] });
  const file = await seedOriginal(daily, names.file, "served");
  for (const [parent, child, evidence] of [[expense, ledger, []], [ledger, daily, [file]]] as const) {
    await call("portal_staff_workflow_flow_command_v1", randomUUID(), { op: "link", caseId: parent, stepKey: step, dutyId: child,
      childIndex: null, occurrenceOn: day, fileIds: evidence });
  }
  await call("portal_staff_duty_command_v1", randomUUID(), { op: "complete", id: daily });
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='당일 기록 정리' where id=$1", [daily]);
  return { expense, ledger, daily, extra, file };
}

export async function connect(page: Page, actor: "staff" | "applicant" | "operator", service: ReturnType<typeof workflowSqlService>) {
  page.setDefaultTimeout(10_000);
  await scenario(page, actor, []);
  await service.attachRpcs(page, ids[actor], [
    "portal_staff_duty_list_v1", "portal_staff_duty_command_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
    "portal_staff_workflow_map_v1", "portal_staff_workflow_map_v2", "portal_staff_workflow_map_positions_v1",
    "portal_staff_workflow_whiteboard_save_v2", "portal_staff_workflow_map_presets_v1", "portal_staff_workflow_map_preset_save_v1",
    "portal_staff_workflow_map_move_v1", "portal_staff_workflow_map_classify_v1",
    "portal_staff_workflow_dot_references_v1", "portal_staff_workflow_dot_reference_save_v1",
    "portal_staff_workflow_map_evidence_v1", "portal_staff_workflow_command_v1", "portal_staff_workflow_whiteboard_v1",
    "portal_staff_workflow_whiteboard_save_v1", "portal_staff_workflow_map_register_v1", "portal_staff_workflow_map_related_v1",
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
  await page.getByRole("tab", { name: "공유 업무 지도", exact: true }).click();
  return page.getByRole("region", { name: "공유 업무 지도", exact: true });
}

export const node = (map: Locator, dutyId: string) => map.locator('button[data-node-id="duty:' + dutyId + '"]');

export const focusPanel = (map: Locator) => map.getByRole("region", { name: "선택한 업무", exact: true });
export const editPanel = (map: Locator) => map.getByRole("region", { name: "업무 연결 관리", exact: true });
export const linkedTo = (map: Locator, child: string, parent: string, targetStep = step) =>
  map.locator('[data-link-kind="recorded"][data-parent-id="duty:' + parent + '/stage:' + targetStep +
    '"][data-child-id="duty:' + child + '"]');
