import { expect,it } from "vitest";
import { dayKey,rankDay,reorderDay } from "../src/calendar-day-order";

it("preserves filtered slots, moves additions, and restores reopened work",()=>{
  const before=["1","hidden","2","3","4","5"];
  const after=reorderDay(before,["1","2","3","4","5"],4,0)!;
  expect(after).toEqual(["5","hidden","1","2","3","4"]);
  const extra=reorderDay(after,["5","1","2","3","4","6"],5,2)!;
  expect(extra).toEqual(["5","hidden","1","6","2","3","4"]);
  const rows=["1","2","4","5","6"].map(key=>({key,title:"동일한 이름",done:key==="5"}));
  expect(rankDay(rows,extra).map(i=>i.key)).toEqual(["1","6","2","4","5"]);
  expect(rankDay(rows.map(row=>({...row,done:false})),extra).map(i=>i.key)).toEqual(["5","1","6","2","4"]);
  expect(rankDay(rows,[]).map(i=>i.key)).toEqual(["1","2","4","6","5"]);
  expect(reorderDay(before,["1","1"],1,0)).toBeNull();
  expect(before).toEqual(["1","hidden","2","3","4","5"]);
});
it("keeps actors, institutions, occurrences and days distinct",()=>{
  const keys=["1234","1134","2234","1244","1235"].map(s=>dayKey(s[0],s[1],s[2],s[3]));
  expect(new Set(keys).size).toBe(5);
});
