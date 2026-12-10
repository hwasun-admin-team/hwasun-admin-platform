import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, db, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

export const dotHelperC = randomUUID();
export const [sourceStep, nextStep] = workflowProcedures.general.steps.map(s => s.key);
export async function setupDotPlanDatabase(loadPurchase?: () => Promise<void>) {
  await openWorkflowMapDatabase(loadPurchase);
  for (const name of [
    "20261203060500_staff_duty_coassignees", "20261203071000_staff_workflow_whiteboard", "20261203071001_staff_workflow_related_bands",
    "20261204002505_staff_map_layout_projection", "20261204002542_staff_map_personal_presets", "20261204004319_staff_stage_help_material_history", "20261204004444_staff_workflow_move_dot",
    "20261204025721_staff_workflow_map_defaults", "20261204025747_staff_workflow_map_reference_files",
    "20261204030731_staff_workflow_map_source_procedure", "20261204073800_staff_map_own_calendar_leaves",
    "20261204073832_staff_duty_child_kind", "20261204073833_staff_cross_case_dot_references",
    "20261207025746_staff_stage_help_shared_files", "20261207030500_staff_workflow_dot_settings",
    "20261207092100_staff_duty_create_link", "20261207092200_staff_duty_add_reference_files",
    "20261207110000_staff_duty_reopen", "20261207111000_staff_duty_metadata", "20261207112000_staff_workflow_dot_plans",
    "20261209042700_staff_workflow_dot_plan_budget",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));
  await db.query("insert into auth.users values($1)", [dotHelperC]);
  await db.query("insert into public.portal_access_accounts values($1,$2,'협조 C','staff','active',false)", [project, dotHelperC]);
}
export function dotWorkflowCommand() {
  const baseline = workflowProcedures.general;
  return {
    op:"create", task:{op:"create",title:"점 일정 테스트",assigneeId:owner,visibility:"private",dueOn:"2026-12-28"},
    category:"general",mode:"new",sourceCaseId:null,basisVersion:baseline.version,year:2026,
    steps:baseline.steps.map((s,i) => i < 2 ? {...s,subtasks:[{key:"inspect",title:"점검",important:false,done:false,recurrence:"repeat"}]} : s),
  };
}
export async function createDotCase() {
  return (await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),dotWorkflowCommand()])).id;
}
export const changeDotPlan = (actor:string, command:Record<string,unknown>, request=randomUUID()) =>
  asActor<{id:string}>(actor,"select public.portal_staff_workflow_dot_plan_command_v1($1,$2,$3,$4) result",[project,actor,request,command]);
export const saveDotPlan = (caseId:string, fields:Record<string,unknown>={}) => ({
  op:"save",caseId,stepKey:sourceStep,dotKey:"inspect",occurrenceOn:null,startOn:null,dueOn:null,expectedRevision:0,
  assigneeId:null,note:"",sharedFileIds:[],...fields,
});
