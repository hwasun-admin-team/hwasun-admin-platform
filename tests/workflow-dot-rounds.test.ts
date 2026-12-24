import { expect, test } from "vitest";
import { dailyDotRange, dotBatch, invalidDotPeriod, roundGroup } from "../src/workflow-dot-rounds";
import { validWorkflowStepPlan } from "../src/staff-workflow-model";

const period = {startOn: "2026-12-23", dueOn: "2027-02-28"};
const step = {key: "run"};
const id = "7228a3d1-f9c3-4635-a633-bb9a0da92786";
const days = [period.startOn, "2027-01-12", period.dueOn];

test("매일 반복은 양 끝과 주말을 포함하고 366일·띠 기간을 넘을 수 없다",()=>{
  expect(dailyDotRange({startOn:"2028-01-01",dueOn:"2028-12-31"}).count).toBe(366);
  expect(dailyDotRange({startOn:"2028-01-01",dueOn:"2029-01-01"}).error).toContain("366");
  expect(dailyDotRange({startOn:"2027-02-28",dueOn:"2027-03-01"},period).error).toContain("띠 업무");
  expect(dailyDotRange({startOn:"2027-02-28",dueOn:"2027-02-28"},period).count).toBe(1);
  expect(dailyDotRange({startOn:period.dueOn,dueOn:period.startOn},period).error).toContain("빠릅니다");
});

test("같은 단계에서 3회 검토를 서로 다른 점 업무로 만들고 지정한 날짜만 저장한다", () => {
  const batch = dotBatch(step, ["로드맵 검토"], 3, days, period, id);
  if ("error" in batch) throw new Error(batch.error);
  expect(validWorkflowStepPlan({subtasks:batch.dots}, false)).toBe(true);
  expect(new Set(batch.dots.map(dot => dot.key)).size).toBe(3);
  expect(new Set(batch.dots.map(dot => roundGroup(dot.key)))).toEqual(new Set(["round-" + id]));
  for (let i = 0; i < 3; i++) {
    expect(batch.dots[i]).toMatchObject({title: "로드맵 검토 · " + (i+1) + "차", done: false});
    expect(batch.plans[i]).toEqual({stepKey: step.key, dotKey: batch.dots[i].key, startOn: days[i], dueOn: days[i],
      occurrenceOn: null, assigneeId: null, note: ""});
  }
  expect(invalidDotPeriod(batch.plans, {...period, startOn:"2026-12-24"})).toBe(true);
  expect(invalidDotPeriod([...batch.plans].reverse(), period)).toBe(false);
});

test("기존 단계에 4개를 넣되 날짜를 비우면 해당 단계에만 남긴다", () => {
  const titles = ["일정 확인", "자료 준비", "검토", "결과 보고"];
  const batch = dotBatch(step, titles, 0, [days[0],"",days[1],days[2]], period, id);
  if ("error" in batch) throw new Error(batch.error);
  expect(batch.dots.map(row=>row.title)).toEqual(titles);
  expect(batch.plans.map(plan=>plan.dotKey)).toEqual([batch.dots[0].key,batch.dots[2].key,batch.dots[3].key]);
  expect(dotBatch(step, titles, 0, [], period, id)).toMatchObject({plans: []});
});

test("기간 밖·역순·없는 날짜와 단계 한도를 사전에 막는다", () => {
  for (const invalid of [["2026-12-22",""], ["","2027-03-01"], [days[1],days[0]], ["2027-02-29",""]]) {
    expect(dotBatch(step, ["검토"], 2, invalid, period, id)).toHaveProperty("error");
  }
  expect(dotBatch(step, ["검토"], 21, [], period, id)).toHaveProperty("error");
  expect(dotBatch(step, ["검토"], 2, days, {startOn:null,dueOn:period.dueOn}, id)).toHaveProperty("error");
  expect(dotBatch(step, ["가".repeat(200)], 3, [], period, id)).toHaveProperty("error");
});
