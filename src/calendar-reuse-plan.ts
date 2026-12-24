import type { CopyOutline } from "./calendar-copy-outline";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import type { StaffWorkflowFile, StageReference } from "./staff-workflow-files-api";
import { validWorkflowStepPlan, workflowProcedures, workflowStepTitleLimit, type WorkflowStepDefinition } from "./staff-workflow-model";

type Placement = {stepKey: string; dotKey: string | null; sourceCaseId: string; fileId: string};
export type ReuseFile = {id: string; file: StaffWorkflowFile; placement: Placement};
export type ReuseSelection = {omittedSteps: string[]; materials: Placement[]};
export type SelectedOutline = CopyOutline & {plan: {selection: ReuseSelection}};
export type DraftStage = {
  step: WorkflowStepDefinition;
  selected: boolean;
  omitted: ReadonlySet<string>;
  files: readonly ReuseFile[];
};

// A file can be referenced twice in the same place or used in different stages.
// Group by placement and original identity, never by file name.
export function reuseStages(outline: CopyOutline, files: readonly StaffWorkflowFile[],
  references: readonly StageReference[], links: readonly WorkflowFlowLink[]): DraftStage[] {
  const stages = outline.plan.steps.map(step => ({step, selected:true, omitted:new Set<string>(), files:[] as ReuseFile[]}));
  const byKey = new Map(stages.map(stage=>[stage.step.key,stage]));
  const seen = new Set<string>();
  function place(key: string | null, dotKey: string | null, file: StaffWorkflowFile) {
    if (!key || file.kind !== "material") return;
    const stage = byKey.get(key);
    if (!stage || (dotKey && !stage.step.subtasks?.some(dot=>dot.key===dotKey))) return;
    const placement = {stepKey:key,dotKey,sourceCaseId:file.originalCaseId ?? file.caseId,fileId:file.originalFileId ?? file.id};
    const id = JSON.stringify(placement);
    if (!seen.has(id)) {
      seen.add(id);
      stage.files.push({id,file,placement});
    }
  }
  for (const file of files) place(file.stepKey,file.dotKey ?? null,file);
  for (const ref of references) place(ref.stepKey,null,ref.file);
  for (const link of links) if (!link.wholeCase && link.caseId===outline.sourceId) {
    for (const file of link.files) place(link.stepKey,"linked_"+link.id,file);
  }
  return stages;
}

export function chooseStage(row: DraftStage, selected: boolean): DraftStage {
  return {...row, selected, omitted:new Set(selected ? [] : row.step.subtasks?.map(dot=>dot.key))};
}

export function chooseDot(row: DraftStage, key: string, checked: boolean): DraftStage {
  const omitted = new Set(row.omitted);
  if (checked) omitted.delete(key); else omitted.add(key);
  return {...row, omitted, selected:!!row.step.subtasks?.some(dot=>!omitted.has(dot.key))};
}

export function selectedReuse(outline: CopyOutline, stages: readonly DraftStage[], excluded: ReadonlySet<string>) {
  const materials: Placement[] = [];
  const steps = stages.filter(row=>row.selected).map(({step, omitted, files})=>{
    for (const item of files) if (!excluded.has(item.id) && (!item.placement.dotKey || !omitted.has(item.placement.dotKey))) {
      materials.push(item.placement);
    }
    return {...step, title:step.title.trim(), ...(step.subtasks && {subtasks:step.subtasks
      .filter(dot=>!omitted.has(dot.key)).map(dot=>({...dot, title:dot.title.trim(), done:false}))})};
  });
  const omittedSteps = workflowProcedures[outline.plan.category].steps
    .filter(step=>step.requirement==="required" && !steps.some(row=>row.key===step.key)).map(step=>step.key);
  const valid = !!steps.length && steps.every(step=>step.title && [...step.title].length<=workflowStepTitleLimit && validWorkflowStepPlan(step,false));
  const result: SelectedOutline = {...outline,plan:{...outline.plan,steps,selection:{omittedSteps,materials}}};
  return {valid,result,dots:steps.reduce((sum,step)=>sum+(step.subtasks?.length??0),0)};
}
