import { expect, it } from "vitest";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";
import { rankHelpHistory } from "../src/staff-workflow-help-ranking";

function example(id: string, note: string, file?: string) {
  return {id, note, recipientId:"recipient", files: file ? [{name: file}] : [], requestedAt: "2026-12-01"} as StageHelpRequest;
}
it("matches a Korean document even with different spacing and particles and explains the match", () => {
  const current = example("current","급간식 관리대장을 부탁드립니다");
  const related = example("original","제출 완료","급간식관리대장.pdf");
  const unrelated = example("other","행사장 대관 일정");
  expect(rankHelpHistory(current,[{request:unrelated,reasons:[]},{request:related,reasons:[]}]))
    .toEqual([{request:related,reasons:["요청 내용·파일명의 표현이 비슷함"]}]);
});
it("omits self and unrelated exchanges, explains structural matches and bounds the result", () => {
  const current = example("current","자료 제출");
  const candidates = Array.from({length:8},(_,i) => ({request:example("past-" + i, "파일 확인"),reasons:["stage" as const]}));
  expect(rankHelpHistory(current, [{request:current,reasons:["dot"]},{request:example("other","자료 확인"),reasons:[]},...candidates]))
    .toEqual(candidates.slice(0,5).map(({request}) => ({request,reasons:["같은 단계"]})));
});

it("excludes another recipient and suppresses a partner match with no supporting evidence",()=>{
  const current = {...example("current","거래명세서"),recipientId:"recipient"};
  const other = {...example("foreign","거래명세서"),recipientId:"other"};
  const weak = {...example("weak","일정"),recipientId:"recipient"};
  const authorized = [0,1,2].map(i=>({...example("allowed"+i,"거래명세서"),recipientId:"recipient"}));
  const result=rankHelpHistory(current,[{request:other,reasons:["material"]},{request:weak,reasons:["partner"]},
    ...authorized.map(request=>({request,reasons:["material" as const]}))]);
  expect(result.map(row=>row.request)).toEqual(authorized);
  expect(result.every(row=>row.reasons.includes("같은 요청 자료"))).toBe(true);
});
