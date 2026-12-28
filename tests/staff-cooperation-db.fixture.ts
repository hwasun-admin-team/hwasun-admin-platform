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

export async function setupMaterialReviewDatabase() {
  await setupCooperationDatabase();
  await db.exec(`create table portal_private.calendar_holiday_years(year integer primary key, days jsonb);
    create table portal_private.calendar_holiday_corrections(project_id uuid,holiday_date date,action text,revision integer);`);
  for (const name of [
    "20261222030139_staff_calendar_read_efficiency", "20261222064108_staff_dot_requester_detail",
    "20261223004448_staff_duty_occurrence", "20261223010815_staff_cooperation_guards",
    "20261223010830_staff_check_days", "20261223010843_staff_stage_daily",
    "20261223011613_staff_cooperation_own_completion", "20261223034121_staff_today_personal_history",
    "20261223041736_staff_dot_adjustments", "20261223045555_staff_dot_handoff_consent",
    "20261223060322_staff_work_receipts", "20261223060346_staff_dot_reoffer",
    "20261223070400_staff_dot_questions", "20261223072100_staff_work_inbox",
    "20261223081000_staff_receipt_followups", "20261224012149_staff_pending_materials",
    "20261224020000_staff_material_roles", "20261224030000_staff_material_review",
    "20261224040000_staff_material_deadlines",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8").replaceAll("\r\n","\n"));
}

export async function setupAttachUndoDatabase(beforeUndoMigration?: () => Promise<void>) {
  await setupMaterialReviewDatabase();
  const apply = (name: string) => db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8").replaceAll("\r\n", "\n"));
  for (const name of [
    "20261204004601_staff_workflow_stage_memos", "20261214034413_staff_workflow_stage_references",
    "20261221064648_staff_calendar_copy", "20261221073712_staff_calendar_reuse",
    "20261222044455_staff_calendar_reuse_selection",
  ]) await apply(name);
  await beforeUndoMigration?.();
  await apply("20261228090000_staff_workflow_undo_attach");
}
