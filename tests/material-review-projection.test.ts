import { afterEach, expect, it, vi } from "vitest";
import { gapKey, materialNeedsAlert, pendingRows, type MaterialGap } from "../src/pending-materials";
import { atDot, missingDotMaterial, pendingCaption } from "../src/dot-material-status";

import { materialReminderQueue } from "../src/material-deadline-reminders";

const today="2026-12-24";
const base:MaterialGap={
  caseId:"1181067e-5468-4d14-861b-83a1182543ff",caseTitle:"행사 운영",stepKey:"prepare",stepTitle:"준비",dotKey:"collect",
  dotTitle:"서명 확인",hint:"출석부",dueOn:"2026-12-23",done:true,planId:"c2a47629-4206-4b1a-9862-df862cd4f74b",
  occurrenceOn:"2026-12-23",perDay:true,canUpload:false,role:"monitor",assigneeName:"담당",ownerName:"요청",
};
const submitted:MaterialGap={...base,canReview:true,status:"review",reason:"",reviewerName:"",
  fileId:"6a6b2a77-b594-478d-9fbf-d462fb36e89c",fileName:"출석부.pdf",submittedAt:"2026-12-23T02:00:00Z",reviewedAt:null};
const correction:MaterialGap={...submitted,status:"correction",reason:"서명을 확인해 주세요.",reviewerName:"요청",
  canReview:false,reviewedAt:"2026-12-23T03:00:00Z"};
const approved:MaterialGap={...correction,status:"approved"};
const worker=(row:MaterialGap):MaterialGap=>({...row,role:"delegate",canReview:false,canUpload:row.status==="correction"});
const parse=(...reviews:MaterialGap[])=>pendingRows({items:[],reviews},today);

it("검토·보완 알림을 바로 처리할 한쪽에만 표시하고 완료된 업무의 기한으로 중복 알리지 않는다",()=>{
  const shouldNotify=(row:MaterialGap)=>materialNeedsAlert(parse(row)[0],today);
  for(const done of [true,false]){
    for(const dueOn of [null,"2026-12-20","2026-12-28"]){
      const responses=[submitted,correction,{...submitted,reason:correction.reason},approved].map(row=>({...row,done,dueOn}));
      expect(responses.map(shouldNotify)).toEqual([true,false,true,false]);
      expect(responses.map(worker).map(shouldNotify)).toEqual([false,true,false,false]);
    }
  }
});
it("등록 자료는 검토가 필요해도 미등록으로 표시하지 않고 날짜별로 구분한다",()=>{
  const dot={key:"collect",evidenceHint:"[자료 등록 필요][날짜별] 출석부"};
  const rows=pendingRows({items:[{...base,occurrenceOn:today}],reviews:[correction]},today);
  const byDate=(date:string)=>atDot(rows,base.caseId,"prepare","collect",date);
  expect(missingDotMaterial(dot,[],rows)).toBe(true);
  expect(missingDotMaterial(dot,[],byDate(today))).toBe(true);
  expect(missingDotMaterial(dot,[],byDate("2026-12-23"))).toBe(false);
  expect(pendingCaption(byDate("2026-12-23"))).toContain("재등록 대기");
  expect(pendingCaption([worker(correction)])).toContain("보완 필요");
  expect(pendingCaption([submitted])).toContain("검토 대기");
  expect(pendingCaption([approved])).toContain("검토 완료");
  expect(pendingCaption([approved,correction])).not.toContain("검토 완료");
});
it("이전 제출본을 검토하거나 다른 날짜의 자료를 대신 재등록할 수 없다",()=>{
  const next={...submitted,fileId:"9368d8e6-678c-4bb9-aa90-f2e5de1952c7"};
  expect(new Set([submitted,next,correction,{...correction,occurrenceOn:today}].map(gapKey)).size).toBe(4);
  for (const bad of [{...worker(submitted),canReview:true},{...correction,canUpload:true},
    {...correction,reason:" "},{...submitted,fileId:undefined},{...approved,reviewedAt:null}]){
    expect(()=>parse(bad)).toThrow();
  }
  expect(pendingRows({items:[base]},today)).toEqual([base]);
});

const due:MaterialGap={...submitted,deadlineOn:today,followUp:"due",remindAt:"2026-12-24T00:00:00Z"};
const identity={projectId:"test",userId:"requester"};
const snapshot=(...rows:MaterialGap[])=>({scope:"test:requester",rows:parse(...rows),today,failed:false});
afterEach(()=>vi.unstubAllGlobals());
it("같은 시각 재조회·새로고침은 한 번만 알리고 다음 기한 알림과 새 제출본은 따로 표시한다",()=>{
  const keys=new Map<string,string>();
  vi.stubGlobal("localStorage",{getItem:(k:string)=>keys.get(k),setItem:(k:string,v:string)=>keys.set(k,v)});
  const q=materialReminderQueue(identity);
  expect(q.next(snapshot(due))).toHaveLength(1);
  expect(q.next(snapshot(due))).toHaveLength(1);
  q.close();
  expect(q.next(snapshot(due))).toEqual([]);
  const other=materialReminderQueue(identity);
  expect(other.next(snapshot(due))).toEqual([]);
  const soon:MaterialGap={...due,followUp:"soon",remindAt:"2026-12-24T06:00:00Z"};
  expect(other.next(snapshot(soon))).toHaveLength(1);
  other.close();
  expect(other.next(snapshot({...soon,fileId:"9368d8e6-678c-4bb9-aa90-f2e5de1952c7"}))).toHaveLength(1);
  for(const name of [due.fileName,due.caseTitle,due.dotTitle,correction.reason])expect([...keys.values()].join()).not.toContain(name);
  expect(materialReminderQueue({...identity,userId:"b"}).next({...snapshot(due),scope:"test:b"})).toHaveLength(1);
});
it("다른 사용자, 조회 실패, 만료된 조회 결과, 검토 완료 및 비근무 시간에는 팝업이 없다",()=>{
  const q=materialReminderQueue(identity);
  for(const patch of [{scope:"test:other"},{failed:true},{checkedAt:Date.now()-70_000}]){
    expect(q.next({...snapshot(due),...patch})).toEqual([]);
  }
  for(const item of [worker(due),approved,{...due,remindAt:null},{...due,followUp:"overdue" as const}]){
    expect(q.next(snapshot(item))).toEqual([]);
  }
});
it("보완은 담당자에게 알리고 다음 근무일에는 요청자에게도 안내하되 재등록 권한을 넘기지 않는다",()=>{
  const pending={...due,...correction,escalated:true};
  const late:MaterialGap={...pending,followUp:"late",remindAt:"2026-12-28T00:00:00Z"};
  const waiting=parse(pending)[0];
  expect(materialNeedsAlert(waiting,today)).toBe(false);
  expect(materialReminderQueue(identity).next(snapshot(pending))).toEqual([]);
  expect(materialNeedsAlert(parse(worker(pending))[0],today)).toBe(true);
  const info=parse(late)[0];
  expect(info).toMatchObject({canUpload:false,canReview:false,escalated:true});
  expect(materialNeedsAlert(info,today)).toBe(true);
  expect(materialReminderQueue(identity).next(snapshot(late))).toHaveLength(1);
  expect(parse(worker(late))[0]).toMatchObject({canUpload:true,escalated:false});
});
it("재등록 기한 후보는 검토자에게만 제공하며 유효하지 않은 기한은 거부한다",()=>{
  const read=(returnDates:string[])=>pendingRows({items:[],reviews:[due,worker(due)],returnDates},today);
  expect(read([today]).find(x=>x.canReview)?.returnDates).toEqual([today]);
  expect(read([today]).find(x=>!x.canReview)?.returnDates).toBeUndefined();
  for(const dates of [[today,today],["invalid"],[today,"2026-12-22"]]) expect(()=>read(dates)).toThrow();
  expect(()=>parse({...due,deadlineOn:"invalid"})).toThrow();
});
