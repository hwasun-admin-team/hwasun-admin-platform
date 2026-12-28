import { workflowProcedures, stepsFromWorkflowCase, type WorkflowStart, type WorkflowStepDefinition } from "./staff-workflow-model";
import { favoriteChecklist } from "./calendar-personal-copy";
import type { DutyBandScope, SharedDuty } from "./shared-staff-duty-api";

export type FavoriteOptions = {
  day: string;
  scope?: DutyBandScope;
  fresh?: WorkflowStart;
  checks?: {index:number; title:string}[];
};

export function favoriteItems(source:SharedDuty|undefined, day:string, checks?:FavoriteOptions["checks"]) {
  const items=favoriteChecklist(source,day);
  if(!checks) return items;
  return checks.map(({index,title}):typeof items[number] => {
    const previous=items.at(index);
    return previous ? {...previous,title} : {title,workType:null,childKind:"dot"};
  });
}

export function newFavoritePlan(date:string):WorkflowStart {
  return { category:"general", mode:"new", year:Number(date.slice(0,4)), sourceCaseId:null,
    basisVersion:workflowProcedures.general.version, steps:stepsFromWorkflowCase("general") };
}

export function protectedStep(plan:WorkflowStart, step:WorkflowStepDefinition) {
  return workflowProcedures[plan.category].steps.some(item=>item.key===step.key && item.requirement==="required");
}
