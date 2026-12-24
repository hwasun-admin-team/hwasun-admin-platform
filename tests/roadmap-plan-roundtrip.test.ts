import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readProgress, registerPlan, staffSheet } from "../src/roadmap-calendar";
import { initialSheet, newSheetItem, type SheetItem } from "../src/roadmap-sheet-model";
import { appendWeek, newWeeklyPlan, weeklyIssue } from "../src/roadmap-weekly-model";
import { createStaffWorkflowApi } from "../src/staff-workflow-api";
import { setupRoadmapCalendarDatabase } from "./roadmap-calendar-db.fixture";
import { asActor, db, manager, owner, project } from "./staff-workflow-db-fixture";

const scope = { projectId: project, userId: owner };
const lengths = [1, 2, 4, 8];
const items: SheetItem[] = lengths.map(n => ({
  id: "weekly-" + n, title: n + "주간 점검 기록 확인", priority: n === 1 ? "일반" : n === 2 ? "나중" : "우선",
  team: "교육팀", categoryId: "area-1", idea: "예시 자료 대조하기", dueOn: "", assigneeId: "", status: "구상",
}));

// Only replace PostgREST transport. Send the production argument names and
// payloads through the deployed assembly of calendar RPCs in local PostgreSQL.
const client = {
  async rpc(name: string, args: Record<string, unknown>) {
    expect(args).toMatchObject({ p_project_id: project, p_expected_actor_id: owner });
    const keys = Object.keys(args);
    if (!/^portal_[a-z0-9_]+_v1$/.test(name) || !keys.every(key => /^p_[a-z0-9_]+$/.test(key)))
      throw new Error("unexpected RPC");
    const params = keys.map((key, i) => key + " => $" + (i + 1)).join(",");
    const data = await asActor(owner, "select public." + name + "(" + params + ") result", Object.values(args));
    return { data, error: null };
  },
} as unknown as SupabaseClient;

beforeAll(async () => {
  await setupRoadmapCalendarDatabase();
  await asActor(manager,"select public.portal_roadmap_sheet_v1($1,$2,0,$3) result",
    [project, manager, {categories:[{id:"area-1", title:"직원 업무"}], items}]);
}, 90_000);
afterAll(async () => { await db?.close(); });

it.each(lengths)("claims a real sheet item, registers %i weekly tasks, completes them in the calendar and undoes one", async n => {
  const id = "weekly-" + n;
  const { revision } = await staffSheet(client, scope);
  const saved = await staffSheet(client, scope, { id, revision, release: false });
  const item = saved.items.find(entry => entry.id === id)!;
  expect(item.assigneeId).toBe(owner);
  const plan = newWeeklyPlan("2026-12-22", "");
  plan.goal = "확인한 기록을 한 장의 표로 만들기";
  plan.weeks = plan.weeks.slice(0, n);
  while (plan.weeks.length < n) plan.weeks.push(appendWeek(plan.weeks[plan.weeks.length - 1].dueOn, "")!);
  plan.weeks.forEach((week, i) => { week.title = (i + 1) + "주차 기록 검토하기"; });
  expect(weeklyIssue(plan,item.dueOn)).toBeNull();
  const receipt = await registerPlan(client, scope, item, saved.revision, plan, () => true);
  const progress = async () => (await readProgress(client, scope)).rows.find(row => row.itemId === id);
  expect(await progress()).toEqual(receipt);

  const api = createStaffWorkflowApi(client, scope, () => true).dotPlans;
  const dots = (await api.calendar()).filter(row => row.caseId === receipt.dutyId)
    .sort((a, b) => a.startOn!.localeCompare(b.startOn!));
  expect(dots.map(d => ({ title:d.dotTitle, startOn:d.startOn, dueOn:d.dueOn }))).toEqual(plan.weeks);
  for (const [i, dot] of dots.entries()) {
    await api.setDone(dot, true);
    expect(await progress()).toMatchObject({ done:i + 1, total:n });
  }
  const latest = await api.get(dots[0].id);
  expect(latest.done).toBe(true);
  await api.setDone(latest, false);
  expect(await progress()).toMatchObject({ done:n - 1, total:n });
  expect((await staffSheet(client, scope)).revision).toBe(saved.revision);
}, 20_000);

it("tracks 12 guide IDs and an added item, then a new duplicate title, without touching existing tasks",async()=>{
  const doc=initialSheet();
  const extra=()=>({...newSheetItem(doc.categories[0].id),title:doc.items[0].title});
  doc.items.push(extra());
  expect(doc.items).toHaveLength(13);
  const save=async()=>{
    const {revision}=await staffSheet(client,scope);
    await asActor(manager,"select public.portal_roadmap_sheet_v1($1,$2,$3,$4) result",[project,manager,revision,doc]);
  };
  await save();
  const api=createStaffWorkflowApi(client,scope,()=>true).dotPlans;
  const prior=await api.calendar();
  const caseIds=new Set();
  for(let i=0;i<14;i++){
    if(i===13){
      doc.items.push(extra());
      await save();
    }
    const item=doc.items[i];
    const {revision}=await staffSheet(client,scope);
    const claimed=await staffSheet(client,scope,{id:item.id,revision,release:false});
    item.assigneeId=owner;
    const plan=newWeeklyPlan("2026-12-22",item.dueOn);
    plan.goal="점검 결과표 완성";
    plan.weeks.forEach((week,j)=>{week.title=(j+1)+"주차 확인";});
    const receipt=await registerPlan(client,scope,item,claimed.revision,plan,()=>true);
    caseIds.add(receipt.dutyId);
    const [first]= (await api.calendar()).filter(dot=>dot.caseId===receipt.dutyId);
    await api.setDone(first,true);
    const rows=(await readProgress(client,scope)).rows;
    expect(rows).toHaveLength(i+1);
    expect(rows.every(row=>row.total===4 && row.done===1)).toBe(true);
    expect(rows.find(row=>row.itemId===item.id)?.dutyId).toBe(receipt.dutyId);
  }
  expect(caseIds.size).toBe(14);
  const all=await api.calendar();
  expect(all.filter(row=>!caseIds.has(row.caseId))).toEqual(prior);
  expect(all).toHaveLength(prior.length+56);
},60_000);
