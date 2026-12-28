import { expect, it } from "vitest";
import { planHelpRequests, requestTargets } from "../src/staff-workflow-help-deliveries";

const dots = Array.from({ length: 7 }, (_, index) => ({ key:"dot-" + index, title:"점 업무 " + index }));
const keys = [0,2,3,6].map(index => dots[index].key);
const targets = requestTargets({ stage:false, keys }, dots);
const files = [
  {id:"stage",dotKey:null}, {id:"f3",dotKey:dots[2].key}, {id:"f4",dotKey:dots[3].key},
  {id:"f1",dotKey:dots[0].key}, {id:"excluded",dotKey:dots[1].key},
];
const selected = files.map(file => file.id);
const recipients = [
  { id:"a", name:"담당자 가", selected, originals:files },
  { id:"b", name:"담당자 나", selected, originals:files.slice(0,2) },
];
const input = {caseId:"case",stepKey:"step",actorId:"me",material:" 자료 ",note:" 확인 바랍니다 ",targets,recipients};
const prior = {caseId:"case",stepKey:"step",senderId:"me",recipientId:"a",state:"requested" as const,dotKey:keys[1],
  note:"확인 바랍니다",material:"자료",sharedFiles:[{id:"f3"}]};

it("expands a subset in original step order and deduplicates recipient IDs without including the sender", () => {
  const reversed = requestTargets({stage:false,keys:[...keys].reverse()},dots);
  const plan = planHelpRequests({...input,targets:reversed,recipients:[...recipients,recipients[0],{...recipients[1],id:"me"}]});
  expect(plan).toHaveLength(8);
  expect(plan.map(row => row.command.expectedDot?.position)).toEqual([1,1,3,3,4,4,7,7]);
  expect(plan.map(row => row.command.recipientId)).toEqual(["a","b","a","b","a","b","a","b"]);
  expect(plan[0].command).toMatchObject({op:"request",note:"확인 바랍니다",material:"자료",dotKey:keys[0]});
  expect(planHelpRequests({...input,targets:[]})).toEqual([]);
});

it("partitions selected authorized originals per DOT and recipient without leaking stage-only or unselected files", () => {
  const plan = planHelpRequests(input);
  expect(plan.map(row => row.command.sharedFileIds)).toEqual([["f1"],undefined,["f3"],["f3"],["f4"],undefined,undefined,undefined]);
  const single = planHelpRequests({...input,recipients:[{...recipients[0],selected:["f4"]}]});
  expect(single.map(row => row.command.sharedFileIds)).toEqual([undefined,undefined,["f4"],undefined]);
});

it("sends the whole stage once per recipient, keeps file consent, and uses the material if the note is blank", () => {
  const all = planHelpRequests({...input,targets:requestTargets({stage:true,keys:[]},dots),note:" "});
  expect(all).toHaveLength(2);
  expect(all[1].command).toEqual({op:"request",caseId:"case",stepKey:"step",recipientId:"b",material:"자료",note:"자료",sharedFileIds:["stage","f3"]});
});

it("excludes exact ongoing duplicates only for their own combination, including answered requests", () => {
  for (const state of ["requested","answered"] as const) {
    const plan = planHelpRequests({...input,existing:[{...prior,state}]});
    expect(plan.filter(row => row.duplicate).map(row => row.command)).toEqual([plan[2].command]);
  }
  const plan = planHelpRequests({...input,existing:[
    {...prior,state:"resolved"},{...prior,sharedFiles:[]},{...prior,senderId:"peer"},
    {...prior,caseId:"earlier"},{...prior,stepKey:"prior"},{...prior,note:"다른 자료"},{...prior,material:"다른 요청"},
  ]});
  expect(plan.every(row => !row.duplicate)).toBe(true);
});

it("공유 대상 검색에서 정확한 이름을 우선하고 초성과 혼합 입력을 허용한다",async()=>{
  const {shareDirectory}=await import("../src/share-directory-search");
  const values=[{name:"실습시간표",team:"교육팀"},{name:"시간표",team:"행정팀"},{name:"준비",team:"행정팀"}];
  expect(shareDirectory(values,"시간표")).toEqual([values[1],values[0]]);
  for(const query of ["ㅅㄱㅍ","시ㄱ표","ᄉᄀᄑ"]) expect(shareDirectory(values,query)).toEqual(values.slice(0,2));
  expect(shareDirectory(values,"행ㅈ팀 시ㄱ표")).toEqual([values[1]]);
  expect(shareDirectory(values,"ㄴㅇ")).toEqual([]);
  expect(shareDirectory(values,"")).toEqual(values);
});
