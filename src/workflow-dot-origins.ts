import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowMapNode, WorkflowMapSnapshot } from "./staff-workflow-map";
import { mapSearchRank } from "./staff-workflow-map-layout";
import { workflowSourceRecords } from "./staff-workflow-source-records";

export const originKinds = {all:"전체",timeline:"단계의 점",calendar:"캘린더 점",child:"하위 점",occurrence:"날짜별 실행"} as const;
type OriginKind = keyof typeof originKinds;
type Origin = {node:WorkflowMapNode; kind:Exclude<OriginKind,"all">; path:string; date:string; linked:boolean};

// The same graph and save paths are used by the map and the calendar. Never
// use a label or a child position without its original duty, day and revision.
export function dotOrigins(target:string, stageKey:string, nodes:ReadonlyMap<string,WorkflowMapNode>,
  snapshot:WorkflowMapSnapshot, tasks:readonly SharedDuty[], allowed:ReadonlySet<string>, day:string) {
  const rows = new Map<string,Origin>();
  const references = new Set(snapshot.dotReferences?.filter(r => r.targetCaseId===target && r.targetStepKey===stageKey)
    .map(r => "duty:"+r.sourceCaseId+"/stage:"+r.sourceStepKey+"/dot:"+r.sourceDotKey));
  const calendar = new Set(snapshot.links.filter(l=>l.caseId===target && l.stepKey===stageKey && !l.wholeCase)
    .map(l=>JSON.stringify([l.dutyId,l.childIndex,l.occurrenceOn])));
  for (const node of nodes.values()) {
    if (!node.dotKey || !node.stepKey || !allowed.has(node.dutyId) || node.dutyId===target) continue;
    const owner = nodes.get("duty:"+node.dutyId);
    const stage = nodes.get("duty:"+node.dutyId+"/stage:"+node.stepKey);
    if (!owner || !stage) continue;
    const date = owner.dueOn ?? owner.startOn ?? "";
    if (day && day!==date) continue;
    rows.set(node.id,{node,kind:"timeline",path:owner.title+" › "+stage.title,date,linked:references.has(node.id)});
  }
  for (const record of workflowSourceRecords(tasks,target,day,"dot")) {
    const {task,childIndex,occurrenceOn} = record;
    const base = "duty:"+task.id+(childIndex===null?"":"/child:"+childIndex);
    const root = nodes.get(base);
    if (!root || root.kind!=="dot") continue;
    const dated = !!occurrenceOn && (root.recurring || occurrenceOn!==root.dueOn);
    const id = occurrenceOn ? base+"/date:"+occurrenceOn : base;
    const node:WorkflowMapNode = {...root,id,kind:dated?"occurrence":"dot",date:occurrenceOn??undefined,done:record.done};
    rows.set(id,{node,kind:dated?"occurrence":childIndex===null?"calendar":"child",path:childIndex===null?"캘린더":task.title,
      date:occurrenceOn??"", linked:calendar.has(JSON.stringify([task.id,childIndex,occurrenceOn]))});
  }
  return [...rows.values()];
}

export function rankOrigins(rows:readonly Origin[],kind:OriginKind,query:string) {
  const rank=mapSearchRank(query);
  return rows.flatMap(row=>{
    if (kind!=="all" && kind!==row.kind) return [];
    const score=rank(row.node.title,row.path,row.date,row.node.assigneeName,row.node.dutyId,row.node.dotKey);
    return Number.isFinite(score) ? [{...row,score}] : [];
  }).sort((a,b)=>a.score-b.score || Number(b.linked)-Number(a.linked) || b.date.localeCompare(a.date) ||
    a.node.title.localeCompare(b.node.title,"ko"));
}
