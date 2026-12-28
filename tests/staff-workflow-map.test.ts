import { filterOriginals, workflowOriginals } from "../src/workflow-originals";
import { workMapGroups } from "../src/staff-workflow-map-layout";
import { expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import { mapDuplicateNumbers, mapEvidenceCaption, projectWorkflowMap, type WorkflowMapCase, type WorkflowMapLink, type WorkflowMapSnapshot } from "../src/staff-workflow-map";
import { boardImpact } from "../src/staff-workflow-map-geometry";

const span = { start: "2026-12-01", end: "2026-12-05" };
function work(id: string, options: Partial<WorkflowMapCase> = {}): WorkflowMapCase {
  return { id, title: id, section: "예산·회계", assigneeId: "worker", assigneeName: "담당자", status: "open", revision: 1,
    startOn: null, dueOn: null, completedAt: null, archiveClass: null, expenditure: null, recurring: false, purchaseLinked: false,
    canEdit: true, materialCount: 1, rollupMaterialCount: 1, stages: [{ key: "gather", title: "자료 취합", status: "active", position: 1, materialCount: 1,
      dots: [{ key: "check", title: "서류 확인", done: false, important: false, materialCount: 1 }] }], ...options };
}
function link(id: string, caseId: string, dutyId: string, options: Partial<WorkflowMapLink> = {}): WorkflowMapLink {
  return { id, caseId, stepKey: "gather", dutyId, title: dutyId, childIndex: null, occurrenceOn: null, hasWorkflow: true, wholeCase: true,
    sourceRevision: 1, revision: 1, recurring: false, canMove: true, completedAt: null, startOn: null, dueOn: null,
    materialCount: 1, ...options };
}
function daily(id: string): SharedDuty {
  return { id, title: "같은 이름의 기록", assigneeId: "worker", assigneeName: "담당자", assignedByName: "담당자",
    assignedAt: "2026-12-01T01:00:00Z", dueOn: span.start, visibility: "private", completedAt: null, completedByName: null,
    structure: null, calendar: { startOn: span.start, recurring: true, repeat: "daily", importance: "low", color: null } };
}

it("shows reopened work as active even when its evidence archive stays closed", () => {
  const closed = { status: "closed", completedAt: "2026-12-01T03:00:00Z" } as const;
  const cases = [work("local", closed), work("map-only", { ...closed, workCompletedAt: null }), work("legacy", closed)];
  const graph = projectWorkflowMap({ cases, links: [] }, [daily("local")], span);
  const done = (id: string) => graph.nodes.find(node => node.id === "duty:" + id)?.done;
  expect([done("local"), done("map-only"), done("legacy")]).toEqual([false, false, true]);
});

it("connects a ledger to multiple final works while retaining DOT and material provenance", () => {
  const snapshot = { cases: [work("expense", { expenditure: true }), work("other"), work("ledger"), work("daily")],
    links: [link("a","expense","ledger"), link("b","other","ledger"), link("c","ledger","daily")] };
  const graph = projectWorkflowMap(snapshot, [], span);
  expect(graph.nodes.filter(node => node.id === "duty:ledger")).toHaveLength(1);
  expect(graph.edges.filter(edge => edge.childId === "duty:ledger")).toHaveLength(2);
  expect(graph.nodes.find(node => node.id === "duty:daily/stage:gather/dot:check")?.materialCount).toBe(1);
  expect(graph.nodes.filter(node => node.kind === "expense").map(node => node.dutyId)).toEqual(["expense"]);
  const scoped = projectWorkflowMap(snapshot, [], { ...span, rootDutyIds: new Set(["expense"]) });
  expect(scoped.nodes.map(node => node.dutyId)).not.toContain("other");
});

it("distinguishes recorded links from calendar repeats, including days outside the visible range", () => {
  const task = daily("daily");
  task.datePresence = [{ childIndex: null, date: "2026-12-03", visible: false }];
  const snapshot: WorkflowMapSnapshot = { cases: [work("ledger")], links: [
    link("a","ledger","daily",{ occurrenceOn: "2026-12-02", recurring: true, hasWorkflow: false, wholeCase: false }),
    link("b","ledger","daily",{ occurrenceOn: "2026-11-21", recurring: true, hasWorkflow: false, wholeCase: false }),
  ] };
  const graph = projectWorkflowMap(snapshot, [task, { ...daily("other"), title: task.title }], span);
  const get = (day: string) => graph.nodes.find(node => node.dutyId === "daily" && node.date === day);
  expect(get("2026-12-02")?.scheduled).toBe(false);
  expect(get("2026-11-21")?.scheduled).toBe(false);
  expect(get("2026-12-03")).toBeUndefined();
  expect(get("2026-12-04")?.scheduled).toBe(true);
  expect(graph.edges.filter(edge => edge.kind === "recorded").map(edge => edge.childId)).toEqual([
    "duty:daily/date:2026-12-02", "duty:daily/date:2026-11-21"]);
  expect(graph.nodes.find(node => node.id === "duty:other")?.unlinked).toBe(true);
});

it("keeps the base work reachable from a whole-case link and only the selected visit for a dated recurrence", () => {
  const task = daily("daily");
  const graph = projectWorkflowMap({ cases: [work("ledger"), work("second"), work("first"), work("daily", { recurring: true })],
    links: [link("series","ledger","daily",{ occurrenceOn: null, recurring: true, wholeCase: true }),
      link("anchor","first","daily",{ occurrenceOn: span.start, recurring: true, wholeCase: false }),
      link("later","second","daily",{ occurrenceOn: span.end, recurring: true, wholeCase: false })] }, [task], span);
  expect(graph.edges.filter(edge => edge.kind === "recorded").map(edge => edge.childId))
    .toEqual(["duty:daily", "duty:daily/date:" + span.start, "duty:daily/date:" + span.end]);
  expect(graph.nodes.find(node => node.date === "2026-12-04")?.scheduled).toBe(true);
});

it("counts same-title DOTs and their executions by ID even with two routes to a date and a repeated link", () => {
  const first = daily("a"), second = daily("b");
  const dated = link("on-a", "ledger", "a", {wholeCase:false, occurrenceOn:span.start, title:first.title});
  const graph = projectWorkflowMap({
    cases: [work("ledger"), work("a", {title:first.title, stages:[]}), work("b", {title:second.title, stages:[]})],
    links: [link("all-a", "ledger", "a"), dated, {...dated}, {...dated, id:"on-b", dutyId:"b"}],
  }, [second, first], span);
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const same = mapDuplicateNumbers(graph.nodes);
  expect(same).toEqual(mapDuplicateNumbers([...graph.nodes].reverse()));
  expect([same.get("duty:a"), same.get("duty:b")]).toEqual([1,2]);
  const day = "duty:a/date:" + span.start;
  expect([same.get(day), same.get("duty:b/date:" + span.start)]).toEqual([1,2]);
  const goal = boardImpact(graph, "duty:ledger/stage:gather");
  // One parent, one stage DOT and three recorded links. Only six distinct
  // dated cards are in scope (five from the series and one from task B).
  expect(goal.direct).toHaveLength(5);
  expect(goal).toMatchObject({downstream:8, executions:6, upstream:1});
  const visit = boardImpact(graph, day);
  expect(visit.direct).toHaveLength(2);
  expect(visit.direct.filter(edge => edge.link).map(edge => edge.id)).toEqual(["link:on-a"]);
  expect(mapEvidenceCaption(byId.get(day)!, visit.direct)).toBe("연결된 증빙 원본 1건");
  expect(mapEvidenceCaption(byId.get(goal.id)!, goal.direct)).toBe("증빙 원본 1건");
});

it("keeps direct edges, descendants and originals separate, excluding peer branches and repeated files", () => {
  const dated = link("one", "first", "daily", {wholeCase:false, occurrenceOn:span.start});
  const graph = projectWorkflowMap({
    cases: [work("first", {materialCount:0, rollupMaterialCount:1}), work("other")],
    links: [dated, {...dated, id:"two", caseId:"other"}],
    relatedBands: [{id:"peer",sourceCaseId:"first",targetCaseId:"other",revision:1,fileIds:[],canEdit:true}],
  }, [daily("daily")], span);
  const goal = boardImpact(graph, "duty:first");
  expect(goal.direct).toHaveLength(2);
  expect(goal).toMatchObject({downstream:3, executions:1, peers:1});
  expect(goal.nodes.has("duty:other/stage:gather")).toBe(false);
  const day = graph.nodes.find(node => node.date === span.start)!;
  expect(mapEvidenceCaption(day, boardImpact(graph, day.id).direct)).toContain("증빙 연결 2곳");
  expect(mapEvidenceCaption(graph.nodes.find(node => node.id === goal.id)!, goal.direct)).toBe("증빙 원본 1건 (하위 업무 포함)");
});

it("limits a partial map to visible endpoints and terminates on cycles without fabricating a stage", () => {
  const snapshot = { cases: [work("a"),work("b")], links: [link("1","a","b"), link("2","b","a"), link("3","invisible-parent","b")] };
  const graph = projectWorkflowMap(snapshot, [], { ...span, rootDutyIds: new Set(["b"]) });
  expect(new Set(graph.nodes.map(node => node.id)).size).toBe(graph.nodes.length);
  expect(graph.edges.filter(edge => edge.kind === "recorded").map(edge => edge.link?.id)).toEqual(["1","2"]);
  expect(projectWorkflowMap(snapshot, [], { ...span, rootDutyIds: new Set() })).toEqual({ nodes: [], edges: [] });
});

it("reads current visibility and sends both revisions when relocating a stored relation", async () => {
  const { createStaffWorkflowApi } = await import("../src/staff-workflow-api");
  const actor = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
  const goal = crypto.randomUUID(), source = crypto.randomUUID(), target = crypto.randomUUID();
  const original = link(crypto.randomUUID(), goal, source, { sourceRevision: 5, revision: 4 });
  const entry = work(goal, { assigneeId: actor.userId, archiveClass: "evidence", repeat: "monthly" });
  const descendant = { id: crypto.randomUUID(), caseId: source, kind: "material", stepKey: "gather", dotKey: null,
    name: "확인.txt", mime: "text/plain", size: 2, sha256: "a".repeat(64), uploadedAt: "2026-12-03T10:00:00Z", uploaderName: "담당자" };
  const origin = { caseId: source, caseTitle: "일간 업무", stepKey: "gather", stepTitle: "자료 취합", dotKey: null, dotTitle: null,
    kind: "submitted", linkId: null };
  const related = { total: 1, hasMore: false, items: [{ file: descendant, originalCaseTitle: "일간 업무", direct: false, origins: [origin] }] };
  const packets: { rpc: string; parameters: Record<string, unknown> }[] = [];
  let active = true;
  const client = { async rpc(rpc: string, parameters: Record<string, unknown>) {
    packets.push({ rpc, parameters });
    if (rpc === "portal_staff_workflow_map_evidence_v1") return { data: related };
    if (rpc === "portal_staff_workflow_map_classify_v1") return { data: { id: goal, archiveClass: "general", revision: 3 } };
    if (rpc === "portal_staff_workflow_map_move_v1") return { data: { id: original.id } };
    return { data: { cases: [entry], links: [original] } };
  } } as unknown as import("@supabase/supabase-js").SupabaseClient;
  const map = createStaffWorkflowApi(client, actor, () => active).map;
  expect((await map.read()).cases[0]).toMatchObject({ id: goal, archiveClass: "evidence", repeat: "monthly" });
  expect(await map.evidence(goal)).toEqual(related);
  expect(packets.at(-1)?.parameters).toMatchObject({ p_project_id: actor.projectId, p_expected_actor_id: actor.userId, p_case_id: goal, p_offset: 0 });
  await map.move(original, target, "gather");
  expect(packets.at(-1)).toMatchObject({ rpc: "portal_staff_workflow_map_move_v1", parameters: {
    p_project_id: actor.projectId, p_expected_actor_id: actor.userId, p_link_id: original.id,
    p_from_case_id: goal, p_from_step_key: "gather", p_target_case_id: target, p_target_step_key: "gather",
    p_link_revision: 4, p_source_revision: 5,
  } });
  expect(await map.classify(goal, 2, "general")).toEqual({ id: goal, archiveClass: "general", revision: 3 });
  const oldScope = map.read();
  active = false;
  await expect(oldScope).rejects.toMatchObject({ code: "access" });
});

it("renders an explicit neutral relation between visible bands without expanding hierarchy or rolling up evidence", () => {
  const relatedBand = { id: "receipt-link", sourceCaseId: "source", targetCaseId: "goal", fileIds: [], revision: 1, canEdit: true };
  const snapshot = { cases: [work("source"), work("goal")], links: [], relatedBands: [relatedBand] };
  const graph = projectWorkflowMap(snapshot, [], span);
  expect(graph.edges.find(edge => edge.kind === "related")).toEqual({
    id: "related:receipt-link", parentId: "duty:source", childId: "duty:goal", kind: "related", relatedBand,
  });
  const scoped = projectWorkflowMap(snapshot, [], { ...span, rootDutyIds: new Set(["source"]) });
  expect(scoped.nodes.some(node => node.dutyId === "goal")).toBe(false);
  expect(scoped.edges.some(edge => edge.kind === "related")).toBe(false);
});

it("counts distinct direct, downstream and dated map identities and finds authorized Korean dot origins",()=>{
  const target=work("target",{materialCount:0,rollupMaterialCount:0});
  const source=work("allowed"), hidden=work("hidden");
  const task=daily("daily");
  const twin={...task,id:"twin"};
  task.completedOccurrences={"2026-12-03":"2026-12-03T02:00:00Z","2026-12-05":"2026-12-05T02:00:00Z"};
  const snap:WorkflowMapSnapshot={cases:[target,source,hidden],links:[
    link("by-day","target","daily",{occurrenceOn:"2026-12-03",recurring:true,hasWorkflow:false,wholeCase:false}),
  ]};
  const graph=projectWorkflowMap(snap,[task,twin],span);
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const group=workMapGroups(graph).find(g=>g.nodes.some(n=>n.id==="duty:target"))!;
  const impact=boardImpact(group,"duty:target");
  expect(group.edges.filter(e=>e.parentId==="duty:target" || e.childId==="duty:target")).toHaveLength(1);
  expect(impact).toMatchObject({dots:1,executions:1,downstream:3});
  expect(nodes.get("duty:target")?.rollupMaterialCount).toBe(0);
  const data = {nodes, snapshot:snap, tasks:[task,twin], cases:[target, source].map(({id}) => ({id, sourceCaseId:null})),
    destination:nodes.get("duty:target/stage:gather")!};
  const all=workflowOriginals(data,"");
  expect(filterOriginals(all,"서ㄹ ㅎ인","dot").map(row=>row.node.dutyId)).toEqual(["allowed"]);
  expect(filterOriginals(all,"ᄉᄅ ᄒᄋ","dot").map(row=>row.node.dutyId)).toEqual(["allowed"]);
  const day=workflowOriginals(data,"2026-12-03");
  expect(nodes.get("duty:daily/date:2026-12-03")?.done).toBe(true);
  expect(nodes.get("duty:daily/date:2026-12-04")?.done).toBe(false);
  expect(nodes.get("duty:daily/date:2026-12-05")?.done).toBe(true);
  expect(nodes.get("duty:daily")?.done).toBe(false);
  expect(day.find(r=>r.node.dutyId==="daily")?.node.done).toBe(true);
  expect(day.find(r=>r.node.dutyId==="twin")?.node.done).toBe(false);
  expect(filterOriginals(day,"같은 이름","calendar").map(row=>[row.node.id,row.linked])).toEqual([
    ["duty:daily/date:2026-12-03",true],["duty:twin/date:2026-12-03",false],
  ]);
  const exact={...task,id:"single",title:"서류 확인",calendar:{...task.calendar!,recurring:false,repeat:undefined}};
  const fuzzy={...exact,id:"contains",title:"가 서류 확인"};
  const g=projectWorkflowMap(snap,[fuzzy,exact],span);
  const choices=workflowOriginals({...data, nodes:new Map(g.nodes.map(n=>[n.id,n])),tasks:[fuzzy,exact]},"");
  expect(filterOriginals(choices,"서류 확인","calendar").map(row=>row.node.dutyId)).toEqual(["single","contains"]);
});
