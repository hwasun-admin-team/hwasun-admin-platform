import { expect, it } from "vitest";
import type { WorkflowMapCase, WorkflowMapLink, WorkflowMapStage } from "../src/staff-workflow-map";
import { validWorkflowStepPlan } from "../src/staff-workflow-model";
import { seriesDotKey, seriesLinkedKey, workflowDotSeries } from "../src/workflow-dot-series";
import { caseOutlines, copyOptions, findDots, workDate, type CopyOption } from "../src/workflow-dot-finder";
import type { WorkflowCaseSummary } from "../src/staff-workflow-model";

function dot(key: string, title = "강사비 확인", done = false) {
  return { key, title, done, important: false, materialCount: 0 };
}

function stage(key: string, ...dots: WorkflowMapStage["dots"]): WorkflowMapStage {
  return { key, title: key, status: "active", position: 1, materialCount: 0, dots };
}

function work(id: string, ...stages: WorkflowMapStage[]): WorkflowMapCase {
  return { id, title: id, section: "회계", assigneeId: "staff", assigneeName: "담당자",
    startOn: null, dueOn: null, status: "open", revision: 1, completedAt: null, archiveClass: null,
    expenditure: null, recurring: false, purchaseLinked: false, canEdit: true,
    materialCount: 0, rollupMaterialCount: 0, stages };
}

function link(overrides: Partial<WorkflowMapLink> = {}): WorkflowMapLink {
  return { id: "first", dutyId: "contract", caseId: "nov", stepKey: "run", childIndex: null,
    title: "계약서 확인", hasWorkflow: false, wholeCase: false, occurrenceOn: "2026-11-05",
    sourceRevision: 1, revision: 1, canMove: true, recurring: true, completedAt: null,
    startOn: null, dueOn: null, materialCount: 0, ...overrides };
}

it("점 업무 찾기는 열람 가능한 일정만 날짜별로 세고 같은 원본은 한 번만 제시한다", async () => {
  const snapshot = {
    cases: [work("nov", stage("run")), work("hidden", stage("run", dot("hidden")))],
    links: [link(), link({id:"duplicate"}), link({id:"latest", occurrenceOn:"2026-11-08"}),
      link({id:"next", caseId:"hidden"}), link({id:"case", wholeCase:true, dutyId:"other"})],
  };
  const allowed = new Set(["nov"]);
  const options = await copyOptions(snapshot, allowed);
  expect(options).toHaveLength(1);
  expect(options[0]).toMatchObject({caseId:"nov", repeated:true, dates:2, title:"계약서 확인"});
  const outlines = caseOutlines(snapshot.cases,options,allowed);
  expect(outlines.has("hidden")).toBe(false);
  expect(outlines.get("nov")).toMatchObject({total:1,stages:[{key:"run", count:1}]});
});

it("같은 이름은 분류와 단계가 같아야 합산하고 이름만으로 원본 묶음을 만들지 않는다", () => {
  const work = (id:string, section = "회계"): WorkflowCaseSummary => ({
    id, dutyId:id, title:id, assigneeId:"s", assigneeName:"업무 담당", dueOn:null,
    category:"general", mode:"new", year:2026, basisVersion:"board-v1",
    sourceCaseId:null, status:"open", revision:1, section,
  });
  const current = {...work("this"), sourceCaseId:"prior"};
  const records = new Map([work("latest"), work("prior"), work("other","교육"), work("different")].map(row=>[row.id,row]));
  const options: CopyOption[] = [...records.keys()].map(caseId=>({
    caseId, stage:caseId==="different" ? "준비" : "진행", stepKey:"s", key:"sign", title:"강사 서명", done:false,
  }));
  const search = (order: Parameters<typeof findDots>[4]) => findDots(options,records,current,"진행",order,"ㄱㅅ ㅅㅁ","","");
  expect(search("recommended")[0].entries[0]).toMatchObject({caseId:"prior", reason:"이전 회차"});
  expect(search("latest")[0].entries[0].caseId).toBe("latest");
  const repeated = search("frequent");
  expect(repeated).toHaveLength(1);
  expect(repeated[0].label).toBe("같은 이름 2건");
  expect(repeated[0].entries.every(item=>!item.series)).toBe(true);
});

it("추천에서는 같은 대분류와 반복 횟수가 다른 분류의 이전 회차보다 앞선다", () => {
  const base: WorkflowCaseSummary = {id:"current",dutyId:"current",title:"고지",assigneeId:"s",assigneeName:"담당",
    section:"운영",category:"general",mode:"new",year:2026,sourceCaseId:"prior",status:"open",dueOn:null,revision:1,basisVersion:"v1"};
  const records = new Map(["prior","similar","often"].map(id=>[id,{...base,id,dutyId:id,section:id==="prior" ? "교육" : "운영"}]));
  const choices = [...records.keys()].map((id,i)=>({caseId:id,key:id,stepKey:id,title:id,stage:"진행",done:false,dates:[8,1,4][i]}));
  const order = (mode:Parameters<typeof findDots>[4]) => findDots(choices,records,base,"진행",mode,"","","").map(group=>group.entries[0].caseId);
  expect(order("recommended")).toEqual(["often","similar","prior"]);
  expect(order("frequent")).toEqual(["prior","often"]);
  expect(order("latest")).toEqual(["prior","similar","often"]);
  expect(workDate(base)).toBe("2026년 · 날짜 미지정");
  const completed = {...base,completedAt:"2026-11-30T16:00:00Z"};
  expect(workDate(completed)).toBe("2026년 12월 1일 완료");
  expect(workDate({...completed,dueOn:"2026-12-02"})).toBe("2026년 12월 2일 마감");
});

it("원본과 재복사본은 제목·단계·완료 여부가 달라져도 각 회차의 상태를 유지한다", async () => {
  const december = await seriesDotKey("nov", "run", "sign");
  const january = await seriesDotKey("dec", "prepare", december);
  const snapshot = { links: [], cases: [
    work("nov", stage("evidence", dot("sign", "11월 서명", true))),
    work("dec", stage("prepare", dot(december, "12월 강사비"))),
    work("jan", stage("run", dot(january, "1월 서명"))),
    work("other", stage("run", dot("sign", "11월 서명", true))),
  ] };
  const groups = await workflowDotSeries(snapshot);
  expect(groups).toHaveLength(1);
  expect(groups[0].entries).toHaveLength(3);
  expect(groups[0].entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ caseId: "nov", title: "11월 서명", stepKey: "evidence", original: true, done: true }),
    expect.objectContaining({ caseId: "dec", title: "12월 강사비", original: false, done: false }),
    expect.objectContaining({ caseId: "jan", title: "1월 서명", original: false, done: false }),
  ]));
  expect(await workflowDotSeries(structuredClone(snapshot))).toEqual(groups);
});

it("저장한 ds1 키를 다음 버전에서도 읽고, 긴 원본을 여러 번 복사해도 64자 제한과 고유성을 지킨다", async () => {
  const saved = "ds1_nADXsaGVEhRT8Hvz4tGHgA_0123456789abcdef0123456789abcdef";
  const groups = await workflowDotSeries({ links: [], cases: [work("nov", stage("run", dot("sign"), dot(saved)))] });
  expect(groups[0].entries).toHaveLength(2);
  const source = "s".repeat(64);
  const copies = await Promise.all(Array.from({ length: 20 }, () => seriesDotKey("nov", source, source)));
  expect(new Set(copies).size).toBe(20);
  for (const key of copies) {
    expect(key).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
    expect(key).not.toContain(source);
  }
  expect(validWorkflowStepPlan({ subtasks: copies.map(key => dot(key)) }, false)).toBe(true);
});

it("같은 사례의 서로 다른 단계에서 키가 겹치면 지정한 단계만 묶고 모호한 원본은 추측하지 않는다", async () => {
  const qualified = await seriesDotKey("nov", "run", "sign", true);
  const unqualified = await seriesDotKey("nov", "run", "sign");
  const nov = work("nov", stage("prepare", dot("sign")), stage("run", dot("sign")));
  const dec = work("dec", stage("run", dot(qualified), dot(unqualified)));
  const groups = await workflowDotSeries({ cases: [nov, dec], links: [] });
  expect(groups).toHaveLength(1);
  expect(groups[0].entries.map(entry => entry.dotKey).sort()).toEqual([qualified, "sign"].sort());
  expect(groups[0].entries.find(entry => entry.original)?.stepKey).toBe("run");
  const afterRemoval = await workflowDotSeries({ links: [], cases: [
    work("nov", stage("run", dot("sign"))), work("dec", stage("run", dot(qualified))),
  ] });
  expect(afterRemoval[0].entries).toHaveLength(2);
});

it("원본을 열람할 수 없으면 보이는 복사본만 묶고 단독 회차와 일반 복사본은 제외한다", async () => {
  const first = await seriesDotKey("hidden", "run", "sign");
  const second = await seriesDotKey("hidden", "run", "sign");
  const visible = work("nov", stage("run", dot(first), dot(crypto.randomUUID()), dot("ds1_invalid")));
  expect(await workflowDotSeries({ cases: [visible], links: [] })).toEqual([]);
  const groups = await workflowDotSeries({ links: [], cases: [visible, work("dec", stage("run", dot(second)))] });
  expect(groups).toHaveLength(1);
  expect(groups[0].entries.map(entry => entry.dotKey)).toEqual([first, second]);
  expect(groups[0].entries.some(entry => entry.original)).toBe(false);
});

it("연결된 독립 업무의 여러 날짜는 한 원본으로 세고 띠 업무 전체 연결과 숨겨진 사례는 제외한다", async () => {
  const original = link();
  const copy = await seriesLinkedKey(original);
  const cases = [work("nov", stage("run")), work("dec", stage("prepare", dot(copy)))];
  const excluded = [link({ caseId: "hidden" }), link({ wholeCase: true }), link({ dutyId: "other" })];
  expect(await workflowDotSeries({ cases, links: excluded })).toEqual([]);
  const later = link({ id: "later", occurrenceOn: "2026-11-12" });
  const groups = await workflowDotSeries({ cases, links: [...excluded, original, later] });
  expect(groups).toHaveLength(1);
  expect(groups[0].entries).toHaveLength(2);
  expect(groups[0].entries.find(entry => entry.original)).toMatchObject({ caseId: "nov", title: original.title });
});

it("체크리스트 순서와 연결 단계가 바뀌어도 다른 자식 업무와 섞이지 않는다", async () => {
  const original = link({ id: "child", childIndex: 1 });
  const copy = await seriesLinkedKey(original);
  const moved = { ...original, childIndex: 0, stepKey: "review", title: "서명 검토" };
  const groups = await workflowDotSeries({
    cases: [work("nov", stage("review")), work("dec", stage("run", dot(copy)))],
    links: [link({ id: "replacement", childIndex: 1 }), moved],
  });
  expect(groups).toHaveLength(1);
  expect(groups[0].entries).toHaveLength(2);
  expect(groups[0].entries.find(entry => entry.original)).toMatchObject({
    linkId: "child", stepKey: "review", title: "서명 검토",
  });
});
