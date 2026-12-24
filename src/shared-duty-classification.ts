import type { SharedDuty } from "./shared-staff-duty-api";
import { boardQuickId, type RailBoardTemplate } from "./shared-duty-board-defaults";
import { workflowSectionKey, type WorkflowProcedureTemplate } from "./staff-workflow-model";
import { dutyDateAdd } from "./staff-duty-progress";
import { isDutyAssignedTo } from "./shared-duty-assignees";

type Section = { id: string; title: string; menuKey?: string | null };
export type DutyShortcut = { section: string; value: string; title: string };
type Usage = { count: number; last: number };
function bump(map: Map<string, Usage>, key: string, at: number) {
  const old = map.get(key);
  map.set(key, {count:(old?.count ?? 0)+1,last:Math.max(at,old?.last ?? 0)});
}
const key = workflowSectionKey;
const order = (a?: Usage,b?: Usage) => (b?.count ?? 0) - (a?.count ?? 0) || (b?.last ?? 0) - (a?.last ?? 0);

/** Options for a new association only. Never relabel a saved record to enforce an input filter. */
export function registrationCatalog(options: {
  domains: readonly Section[]; canonical: readonly Section[]; menus: readonly string[];
  manager: boolean; board: readonly RailBoardTemplate[]; procedures: readonly WorkflowProcedureTemplate[];
  tasks: readonly SharedDuty[]; actor: string; today: string;
  sections: ReadonlyMap<string, string>; middle: ReadonlyMap<string,string>;
}) {
  const {domains,canonical,menus,manager,board,tasks,actor,today} = options;
  const denied = new Set<string>(), hiddenIds = new Set<string>();
  for (const domain of [...canonical,...domains]) {
    if (domain.menuKey && !menus.includes(domain.menuKey)) {
      denied.add(key(domain.title)); hiddenIds.add(domain.id);
    }
  }
  const allows = (section: string, id?: string) => !denied.has(key(section)) && (!id || !hiddenIds.has(id));
  const visible = board.filter(item => (manager || item.assigned || !item.roleId) &&
    allows(item.originalSection) && allows(item.structure.section,item.domainKey));
  const permitted = new Set(visible.filter(row=>row.source.itemId === null).map(row=>row.id));
  const visibleKeys = new Set(visible.map(item=>boardQuickId(item.source)));
  // A saved personal override can move either a parent or an individual child.
  // Match by source identity and keep the checklist and its IDs in lockstep.
  const entries = visible.filter(item=>permitted.has(item.source.taskId)).map(item=>{
    if (item.source.itemId !== null) return item;
    const keep = (index:number) => {
      const child = item.checklistSource?.[index];
      return child ? visibleKeys.has(boardQuickId({taskId:item.id,itemId:child.id}))
        : allows(item.structure.checklist[index]?.section ?? item.structure.section);
    };
    if (item.structure.checklist.every((_,i)=>keep(i))) return item;
    return {...item,structure:{...item.structure,checklist:item.structure.checklist.filter((_,i)=>keep(i))},
      checklistSource:item.checklistSource?.filter((_,i)=>keep(i))};
  });
  const byKey = new Map(entries.map(item => [boardQuickId(item.source),item]));
  const procedures = options.procedures.filter(row=>allows(row.section,row.domainKey) && (!row.boardTaskId || permitted.has(row.boardTaskId)));
  const since = Date.parse(dutyDateAdd(today,-89)+"T00:00:00+09:00");
  const until = Date.parse(dutyDateAdd(today,1)+"T00:00:00+09:00");
  const use = new Map<string,Usage>(), sections = new Map<string,Usage>();
  const mapKey = (section:string,title:string)=>JSON.stringify([key(section),key(title)]);
  const maps = new Map(procedures.flatMap(item=>item.middleTitle && !item.boardTaskId
    ? [[mapKey(item.section,item.middleTitle),"map:"+item.id] as const] : []));
  for(const task of tasks) {
    if(!isDutyAssignedTo(task,actor)) continue;
    const at = Date.parse(task.assignedAt);
    if(!(at>=since && at<until)) continue;
    const id=task.boardSource?.taskId;
    if(id && !permitted.has(id)) continue;
    const section = options.sections.get(task.id) || task.structure?.section || "";
    if (!section || !allows(section)) continue;
    bump(sections, key(section), at);
    const middle = options.middle.get(task.id);
    const choice = id ?? (middle && maps.get(mapKey(section,middle)));
    if(choice) bump(use, choice, at);
  }
  const parents = entries.filter(item=>item.source.itemId===null);
  const direct = new Set(parents.filter(item=>item.assigned).map(item=>item.id));
  const ownSections = new Set(parents.filter(item=>item.assigned).map(item=>key(item.structure.section)));
  const compare = (a:string,b:string) => Number(direct.has(b))-Number(direct.has(a)) || order(use.get(a),use.get(b));
  const compareSection = (a:string,b:string) => Number(ownSections.has(key(b)))-Number(ownSections.has(key(a))) ||
    order(sections.get(key(a)),sections.get(key(b)));
  parents.sort((a,b)=>compare(a.id,b.id));
  const names = [...new Set([
    ...domains.filter(d=>allows(d.title,d.id)).map(d=>d.title),
    ...parents.map(e=>e.structure.section),...procedures.filter(p=>p.middleTitle).map(p=>p.section),"기타",
  ].filter(Boolean))].sort(compareSection);
  const choices: DutyShortcut[] = [
    ...parents.map(item=>({section:item.structure.section,value:item.id,title:item.title})),
    ...procedures.flatMap(item=>item.middleTitle && !item.boardTaskId
      ? [{section:item.section,value:"map:"+item.id,title:item.middleTitle}] : []),
  ];
  const shortcuts = choices.filter(item=>direct.has(item.value) || use.has(item.value)).sort((a,b)=>compare(a.value,b.value)).slice(0,3);
  for (const section of names) {
    if (shortcuts.length >= 3) break;
    if (sections.has(key(section)) && !shortcuts.some(row=>row.section===section)) shortcuts.push({section,value:"",title:""});
  }
  return {names,shortcuts,allows,parents,entries,byKey,procedures,compareSection,compare};
}
