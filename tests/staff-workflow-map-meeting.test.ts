import { describe, expect, it } from "vitest";
import { meetingDuties } from "../src/staff-workflow-map-meeting-model";
import type { WorkflowMapEdge, WorkflowMapNode } from "../src/staff-workflow-map";

const duty = (id: string, title: string, patch?: Partial<WorkflowMapNode>): WorkflowMapNode =>
  ({ id: "duty:" + id, kind: "band", dutyId: id, title, done: false, scheduled: false, materialCount: 0, unlinked: true, ...patch });
const stage = (id: string, key: string, title: string, status: WorkflowMapNode["stageStatus"]) =>
  duty(id, title, { id: "duty:" + id + "/stage:" + key, stepKey: key, kind: "stage", stageStatus: status });
const recorded = (a: string, b: string): WorkflowMapEdge => ({
  id: "link:" + a + b, kind: "recorded", parentId: "duty:" + a + "/stage:collect", childId: "duty:" + b,
  link: { id: a + b, caseId: a, stepKey: "collect", dutyId: b, childIndex: null, occurrenceOn: null,
    title: "과거 이름", hasWorkflow: true, wholeCase: true, sourceRevision: 1, revision: 1,
    canMove: false, recurring: false, completedAt: null, startOn: null, dueOn: null, materialCount: 1 },
});
const related = (a: string, b: string): WorkflowMapEdge => ({
  id: "related:" + a + b, kind: "related", parentId: "duty:" + a, childId: "duty:" + b,
  relatedBand: { id: a + b, sourceCaseId: a, targetCaseId: b, revision: 1, fileIds: ["private-file"], canEdit: false },
});
const nodes = [
  duty("b", "내역서", { done: true, assigneeName: "교육 담당" }),
  duty("a", "월 정산", { dueOn: "2031-05-01" }),
  stage("a", "start", "시작", "done"), stage("a", "collect", "증빙 취합", "waiting"),
  duty("a", "예정 회차", { kind: "occurrence", id: "duty:a/date:2031-04-20", scheduled: true }),
  duty("b", "내역서"), duty("c", "급간식"), duty("d", "타 팀 업무"), stage("d", "collect", "비공개 단계", "active"),
];
const allowed = new Set(["a","b","c"]);

describe("회의용 업무 지도", () => {
  it("renders each available calendar duty once in map order, with its actual stage and links", () => {
    const rows = meetingDuties({ nodes, edges: [recorded("a","b"), recorded("a","b"), related("a","c"), related("c","a")] }, allowed);
    expect(rows.map(row => row.title)).toEqual(["내역서","월 정산","급간식"]);
    expect(rows[0]).toMatchObject({ status: "완료", assignee: "교육 담당", links: [{ kind: "상위", number: 2, id: "a" }] });
    expect(rows[1]).toMatchObject({ stage: "증빙 취합", status: "자료 대기", due: "2031-05-01",
      links: [{ kind: "하위", id: "b", number: 1, title: "내역서" }, { kind: "관련", id: "c" }] });
    expect(rows[2].links).toEqual([{ id: "a", number: 2, kind: "관련", title: "월 정산" }]);
    expect(JSON.stringify(rows)).not.toMatch(/private-file|과거 이름|예정 회차|비공개/);
  });
  it("denies filtered, removed and out-of-scope endpoints in titles, counts and both directions", () => {
    const edges = [recorded("a","d"), recorded("d","a"), related("a","d"), related("d","c"), related("a","e")];
    const rows = meetingDuties({ nodes, edges }, new Set([...allowed,"e"]));
    expect(rows).toHaveLength(3);
    expect(rows.flatMap(row => row.links)).toEqual([]);
    expect(JSON.stringify(rows)).not.toMatch(/타 팀|비공개|private-file/);
    expect(meetingDuties({ nodes, edges }, new Set())).toEqual([]);
  });
  it("never invents an inter-duty connection from an identical title, shared step, date or partial link", () => {
    const actual = recorded("a","b");
    const edges: WorkflowMapEdge[] = [
      { ...actual, kind: "stage" }, { ...actual, parentId: "duty:c" },
      { ...actual, link: { ...actual.link!, wholeCase: false } },
      { ...actual, link: { ...actual.link!, dutyId: "c" } },
      { ...actual, link: { ...actual.link!, childIndex: 0 } },
      { ...actual, link: { ...actual.link!, stepKey: "stale" } },
      { ...related("a","b"), childId: "duty:c" },
    ];
    const rows = meetingDuties({ nodes: [...nodes, duty("same","내역서")], edges }, new Set([...allowed,"same"]));
    expect(rows.map(r => r.id)).toEqual(["b","a","c","same"]);
    expect(rows.flatMap(r => r.links)).toEqual([]);
  });
});
