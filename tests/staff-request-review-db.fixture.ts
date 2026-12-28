import { readFileSync } from "node:fs";
import { db } from "./staff-workflow-db-fixture";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";

export async function setupRequestReview() {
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
    "20261224040000_staff_material_deadlines", "20261228020100_staff_material_versions",
    "20261228020500_staff_request_review",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8").replaceAll("\r\n","\n"));
}
