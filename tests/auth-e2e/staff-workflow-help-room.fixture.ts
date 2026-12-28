import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor, db } from "../staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "../staff-workflow-dot-plans-db.fixture";
import { scenario } from "./staff-workflow-fixture";
import { createCase, names, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

export const messagesRpc = "portal_staff_workflow_help_messages_v1";
export const sendRpc = "portal_staff_workflow_help_message_send_v1";

async function setupOriginalHelp() {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208050000_staff_stage_help_messages",
  ]) await db.exec(await readFile("supabase/migrations/" + migration + ".sql", "utf8"));
}

export async function setupHelpRoom(review = false) {
  if (review) {
    await (await import("../staff-request-review-db.fixture")).setupRequestReview();
    await db.exec(`create or replace function portal_private.role_page_role(uuid,uuid) returns text language sql stable as
      $$select case when $2='${ids.applicant}'::uuid then 'admin' else 'education' end$$;`);
  } else await setupOriginalHelp();
  await db.query("insert into public.portal_projects values ($1)", [ids.project]);
  await db.query("insert into auth.users values ($1),($2),($3)", [ids.staff, ids.applicant, ids.operator]);
  await db.query(`insert into public.portal_access_accounts values
    ($1,$2,'교육 담당','staff','active',false),($1,$3,'자료 담당','staff','active',false),($1,$4,'다른 담당','staff','active',false)`,
    [ids.project, ids.staff, ids.applicant, ids.operator]);
  const caseId = await createCase("수업 준비", true, review ? "private" : "team");
  const { id: helpId } = await asActor<{ id: string }>(ids.staff,
    "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [ids.project, ids.staff, randomUUID(), { op: "request", caseId, stepKey: step, dotKey: "served",
      expectedDot: { title: names.dot, position: 1 }, recipientId: ids.applicant, material: "준비물 확인표",
      note: "확인표와 점검 메모를 부탁합니다.", ...(review && {format:"서명한 PDF",dueOn:"2026-12-30"}) }]);
  return { helpId, caseId, url: "/?view=common-staff-duties&stageHelp=" + helpId };
}

type Service = ReturnType<typeof workflowSqlService>;
export const canReadObject = (service: Service, actor: string, path: string) => service.run<boolean>(actor,
  "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result", [path]);

export async function connectHelpRoom(page: Page, role: "staff" | "applicant", service: Service, originals: Map<string, Buffer>) {
  const actor = ids[role];
  await scenario(page, role, []);
  await service.attachRpcs(page, actor, [
    "portal_staff_duty_list_v1", "portal_staff_workflow_list_v1", "portal_staff_workflow_get_v1",
    "portal_staff_workflow_flow_v1", "portal_staff_workflow_help_v1", "portal_staff_workflow_help_count_v1",
    "portal_staff_workflow_help_history_v1", "portal_staff_workflow_help_command_v1",
    "portal_staff_workflow_help_file_prepare_v1", "portal_staff_workflow_file_commit_v1",
    "portal_staff_recall_submission_v1", messagesRpc, sendRpc,
  ]);
  await page.route("**/storage/v1/object/**", async route => {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname.split("/hwasun-staff-workflow/")[1] ?? "");
    if (!path) return route.fallback();
    if (request.method() === "GET") {
      const body = originals.get(path);
      return body && await canReadObject(service, actor, path)
        ? route.fulfill({ body, contentType: "text/plain" })
        : route.fulfill({ status: 403 });
    }
    expect(request.method()).toBe("POST");
    const form = await new Response(Uint8Array.from(request.postDataBuffer()!),
      { headers: { "Content-Type": request.headers()["content-type"] } }).formData();
    const blob = form.get("");
    if (!(blob instanceof Blob)) throw Error("The upload must contain a file.");
    const body = Buffer.from(await blob.arrayBuffer());
    await service.run(actor,
      "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
      [path, actor, { size: body.length, mimetype: blob.type }]);
    originals.set(path, body);
    await route.fulfill({ json: { Key: path, Id: path.split("/").at(-1) } });
  });
}
