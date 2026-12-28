import { expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import { projectWorkflowMap, type WorkflowMapCase, type WorkflowMapLink, type WorkflowMapSnapshot } from "../src/staff-workflow-map";
import { filterOriginals, workflowOriginals } from "../src/workflow-originals";

const anchor = "2026-12-01";
const recorded = "2026-12-04";
const hidden = "2026-12-05";
function task(id: string): SharedDuty {
  return {id,title:"수령 대조",assigneeId:"worker",assigneeName:"교육 담당",assignedByName:"담당자",
    assignedAt:"2026-12-01T01:00:00Z",dueOn:anchor,visibility:"private",completedAt:null,completedByName:null,
    revision:7,structure:null,calendar:{startOn:anchor,importance:"low",recurring:true,repeat:"daily",color:null},
    datePresence:[{date:hidden,childIndex:null,visible:false},{date:"2026-11-30",childIndex:null,visible:true}]};
}
function entry(id: string): WorkflowMapCase {
  return {id,title:"월별 점검",section:"예산",assigneeId:"worker",assigneeName:"담당자",status:"open",revision:1,
    startOn:null,dueOn:anchor,completedAt:null,archiveClass:null,expenditure:null,recurring:false,purchaseLinked:false,
    canEdit:true,materialCount:0,rollupMaterialCount:0,stages:[{key:"review",title:"자료 취합",status:"active",position:1,
      materialCount:0,dots:[{key:"check",title:"수령 대조",done:false,important:false,materialCount:0}]}]};
}
function link(dutyId: string, day: string): WorkflowMapLink {
  return {id:dutyId+day,caseId:"target",stepKey:"review",dutyId,childIndex:null,occurrenceOn:day,title:"과거 제목",
    hasWorkflow:false,wholeCase:false,sourceRevision:7,revision:1,canMove:true,recurring:true,
    completedAt:null,startOn:anchor,dueOn:anchor,materialCount:0};
}
function search(tasks: SharedDuty[], date = "") {
  const current = entry("target");
  current.stages.push({...entry("other").stages[0],key:"second",title:"정산"});
  const snapshot: WorkflowMapSnapshot = {cases:[current,entry("outside"),entry("active"),{...entry("past"),status:"closed"}],
    links:[link("a",recorded),link("a",hidden),link("revoked",anchor),
      {...link("b",anchor),caseId:"past"},{...link("b",recorded),caseId:"outside"}]};
  const graph = projectWorkflowMap(snapshot,tasks,{start:anchor,end:anchor});
  const nodes = new Map(graph.nodes.map(node => [node.id,node]));
  const cases = ["target","active","past","list-only"].map(id => ({id,sourceCaseId:null}));
  return workflowOriginals({tasks,cases,nodes,snapshot,destination:nodes.get("duty:target/stage:review")!},date);
}

it("searches Korean initials and keeps identical titles separate by authorized id, child and occurrence", () => {
  const rows = search([task("b"),task("a")]);
  const matches = filterOriginals(rows,"ㅅㄹ ㄷㅈ 교육", "calendar");
  expect(matches.filter(row => row.date === anchor).map(row => [row.node.id,row.number])).toEqual([
    ["duty:a/date:" + anchor,1],["duty:b/date:" + anchor,2],
  ]);
  expect(matches.filter(row => row.linked).map(row => row.node.id)).toEqual(["duty:a/date:" + recorded]);
  expect(matches.some(row => row.date === "2026-11-30")).toBe(true);
  expect(matches.some(row => row.date === hidden || row.node.dutyId === "revoked")).toBe(false);
  expect(matches.some(row => row.node.id === "duty:b/date:" + recorded)).toBe(false);
  expect(filterOriginals(search([task("a"),task("b")],"2026-12-07"),"","calendar").map(row => row.node.id))
    .toEqual(["duty:a/date:2026-12-07","duty:b/date:2026-12-07"]);
  expect(filterOriginals(search([task("a")],hidden),"","calendar")).toEqual([]);
});

it("shows explicit child DOTs under a band, including an unscheduled child and its independent placement", () => {
  const band = task("band");
  band.calendar!.importance = "high";
  band.structure = {section:"검토",workType:null,checklist:[
    {title:"같은 이름",childKind:"dot",workType:null},{title:"같은 이름",childKind:"dot",workType:null},
    {title:"다른 띠",childKind:"band",workType:null},
  ]};
  band.datePresence = [{date:recorded,childIndex:1,visible:true}];
  expect(filterOriginals(search([band]),"수령 같은","child").map(row => row.node.id)).toEqual([
    "duty:band/child:1/date:" + recorded,"duty:band/child:0","duty:band/child:1",
  ]);
  expect(filterOriginals(search([band],recorded),"","child")).toMatchObject([{node:{childIndex:1,date:recorded},revision:7}]);
});

it("uses the archive and map intersection for stages and follows only their permitted dots and recorded executions", () => {
  const rows = search([task("b")]);
  expect(filterOriginals(rows,"수령","dot").map(row => row.period).sort()).toEqual(["현재 업무","지난 회차","진행 회차"].sort());
  const stages = filterOriginals(rows,"자료 취합","stage");
  expect(stages.map(row => row.node.dutyId)).toEqual(["active","past"]);
  expect(new Set(stages.map(row => row.path)).size).toBe(2);
  expect(filterOriginals(rows,"수령","past").map(row => row.node.id)).toEqual(["duty:past/stage:review/dot:check"]);
  expect(filterOriginals(rows,"자료 취합","stage","duty:past/stage:review").map(row => row.node.id).sort())
    .toEqual(["duty:b/date:" + anchor,"duty:past/stage:review/dot:check"]);
  expect(filterOriginals(rows,"수령","all").map(row => row.node.id)).not.toContain("duty:target/stage:review/dot:check");
});
