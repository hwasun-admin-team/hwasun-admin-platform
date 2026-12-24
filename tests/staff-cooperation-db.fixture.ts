import { readFileSync, readdirSync } from "node:fs";
import { db } from "./staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "./staff-workflow-dot-plans-db.fixture";

export async function setupCooperationDatabase(beforeCompletion?: () => Promise<void>) {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208050000_staff_stage_help_messages", "20261208060000_staff_stage_help_alerts",
    "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
    "20261210103000_staff_duty_personal_trash", "20261210103100_staff_workflow_dot_progress",
    "20261210103200_staff_duty_scoped_share", "20261210103300_staff_duty_band_scope",
    "20261211001000_staff_workflow_dot_occurrence_expense", "20261214082327_staff_stage_help_completion_alerts",
    "20261215044013_staff_workflow_step_completes_dots", "20261215065125_staff_duty_creator_flag",
    "20261215083130_staff_duty_stage_dot_selection", "20261216030000_staff_duty_repeat_rule",
    "20261217083325_staff_cooperation_results", "20261218012604_staff_workflow_dot_amount",
    "20261218012746_staff_workflow_dot_amount_check", "20261218014722_staff_duty_edit_assignees",
    "20261218030625_staff_duty_calendar_priority",
  ]) {
    const sql = readFileSync("supabase/migrations/" + migration + ".sql", "utf8");
    await db.exec(migration.endsWith("_occurrence_expense") ? sql : sql.replaceAll("\r\n", "\n"));
  }

  await beforeCompletion?.();
  const files = readdirSync("supabase/migrations");
  for (const suffix of ["_staff_today_dot_completion.sql", "_staff_joint_dot_completion.sql", "_staff_request_reminders.sql", "_staff_assignment_revisions.sql"]) {
    const matches = files.filter(name => name.endsWith(suffix));
    if (matches.length !== 1) throw Error("Missing or duplicate migration " + suffix);
    await db.exec(readFileSync("supabase/migrations/" + matches[0], "utf8"));
  }
}
